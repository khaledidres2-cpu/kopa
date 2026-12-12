import { useEffect, useMemo, useState } from 'react';
import { api, apiUpload, ApiError } from '../../api';
import { errorMessage, pickName, useLang } from '../../i18n';
import type { Doctor, Me, PaymentMethod, Service } from '../../types';
import { Modal } from '../calendar/Dialogs';
import WhatsAppButton from '../crm/WhatsAppButton';
import { Card, Kpi, SidePanel } from '../workspace/Kit';
import { localDay, type Balance, type InstallmentRow, type Invoice, LinesTable, type Payment, type Quote, ScheduleTable,
  schedulePreview, SignaturePad, useMoney, useStatusLabel } from './shared';

type Unbilled = { id: number; name: string; tooth: number | null; price: string; currency: string; plan: string; completed_at: string | null };
type Account = { patient_id: number; patient_name: string; balance: Balance; usd_rate: string | null; tax_rate: string; invoices: Invoice[];
  payments: Payment[]; quotes: Quote[]; installments: InstallmentRow[]; unbilled: Unbilled[]; plans: { id: number; title: string }[] };

const can = (me: Me, p: string) => me.role === 'owner' || me.permissions.includes(p as never);
const day = (iso: string | null, tz: string) => (iso ? localDay(iso, tz) : '');

/** The patient's money in one place: balance, work done but not billed, invoices, payments, quotes and instalments. */
export default function AccountTab({ me, patient, onChanged }: { me: Me; patient: { id: number; name: string }; onChanged?: () => void }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [acc, setAcc] = useState<Account | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [dialog, setDialog] = useState<null | { kind: 'checkout' } | { kind: 'invoice' } | { kind: 'payment'; invoice?: number; installment?: number; refund?: boolean } | { kind: 'quote' }>(null);
  const [openInvoice, setOpenInvoice] = useState<number | null>(null);
  const [openQuote, setOpenQuote] = useState<number | null>(null);
  const [statementOpen, setStatementOpen] = useState(false);
  const load = () => api<Account>(`patients/${patient.id}/account`).then((a) => { setAcc(a); setError(''); onChanged?.(); }).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [patient.id]);
  if (!acc) return error ? <p className="alert">{error}</p> : <p className="muted">{t('loading')}</p>;
  const b = acc.balance;
  const due = Number(b.due);
  const done = () => { setDialog(null); setPicked([]); load(); };
  const bill = can(me, 'finance.bill');

  return (
    <div className="kw-page account-tab">
      {error && <p className="alert">{error}</p>}
      <div className="kw-kpis">
        <Kpi icon="doc" label={t('finInvoiced')} value={money(b.invoiced)} />
        <Kpi icon="done" label={t('finPaid')} value={money(b.paid)} tone="good" />
        <Kpi icon="clock" label={t('finPending')} value={money(b.pending)} tone={Number(b.pending) ? 'warn' : ''} />
        <Kpi icon="gauge" label={due < 0 ? t('finCredit') : t('finDueNow')} value={money(Math.abs(due))} tone={due > 0 ? 'bad' : 'good'} />
      </div>
      {bill && (
        <div className="row start kw-actions">
          <button className="btn primary" onClick={() => setDialog({ kind: 'checkout' })}>{t('finCheckout')}</button>
          <button className="btn" onClick={() => setDialog({ kind: 'payment' })}>{t('finRecordPayment')}</button>
          <button className="btn ghost" onClick={() => setDialog({ kind: 'invoice' })}>{t('finNewInvoice')}</button>
          <button className="btn" onClick={() => setDialog({ kind: 'quote' })}>{t('finNewQuote')}</button>
          <button className="btn ghost" onClick={() => setStatementOpen(true)}>{t('finStatement')}</button>
          {can(me, 'finance.verify') && Number(b.paid) > 0 && <button className="btn ghost" onClick={() => setDialog({ kind: 'payment', refund: true })}>{t('finRefund')}</button>}
        </div>
      )}
      <div className="kw-grid">
        <Card icon="tasks" title={t('finUnbilled')} count={acc.unbilled.length} empty={acc.unbilled.length ? false : t('finNoUnbilled')}
          action={bill && picked.length ? { label: `${t('finBillSelected')} (${picked.length})`, onClick: () => setDialog({ kind: 'invoice' }) } : undefined}>
          <ul className="kw-list">{acc.unbilled.map((u) => (
            <li key={u.id}><label className="row start">
              {bill && <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} />}
              <span className="grow">{u.name}{u.tooth && <span className="num"> · {u.tooth}</span>} <span className="muted small">· {u.plan} · {day(u.completed_at, me.timezone)}</span></span>
              <span className="num">{money(u.price, u.currency)}</span></label></li>
          ))}</ul>
        </Card>
        <Card icon="doc" title={t('finInvoices')} count={acc.invoices.length} empty={acc.invoices.length ? false : t('finNoInvoices')}>
          <ul className="kw-list">{acc.invoices.map((i) => (
            <li key={i.id}><button className="link" onClick={() => setOpenInvoice(i.id)}>{i.code ?? t('fin_inv_draft')}</button>
              <span className="muted small num"> · {day(i.issued_at ?? i.created_at, me.timezone)}</span> · <span className="num">{money(i.total)}</span>
              <span className={`badge st-${i.status}`}>{label('inv', i.status)}</span>
              {i.status === 'issued' && Number(i.remaining) > 0 && <span className="badge urgent">{t('finRemaining')} {money(i.remaining)}</span>}</li>
          ))}</ul>
        </Card>
        <Card icon="activity" title={t('finPayments')} count={acc.payments.length} empty={acc.payments.length ? false : t('finNoPayments')}>
          <PaymentList me={me} rows={acc.payments} onChanged={load} />
        </Card>
        <Card icon="doc" title={t('finQuotes')} count={acc.quotes.length} empty={acc.quotes.length ? false : t('finNoQuotes')}>
          <ul className="kw-list">{acc.quotes.map((q) => (
            <li key={q.id}><button className="link" onClick={() => setOpenQuote(q.id)}>{q.code}</button> {q.title}
              <span className="num"> · {money(q.total)}</span> <span className={`badge st-${q.status}`}>{label('quote', q.status)}</span></li>
          ))}</ul>
        </Card>
        <Card icon="calendar" title={t('finInstallments')} count={acc.installments.length} empty={acc.installments.length ? false : t('finNoInstallments')}>
          <ul className="kw-list">{acc.installments.map((r) => (
            <li key={r.id} className="row start"><span className="grow">{r.seq === 0 ? t('finDownPayment') : `${t('finInstallment')} ${r.seq}`}
              <span className="muted small num"> · {r.due_date}</span></span>
              <span className="num">{money(r.amount)}</span><span className={`badge st-${r.state}`}>{label('inst', r.state)}</span>
              {bill && (r.state === 'due' || r.state === 'overdue') && <button className="btn small ghost" onClick={() => setDialog({ kind: 'payment', installment: r.id })}>{t('finPay')}</button>}</li>
          ))}</ul>
        </Card>
      </div>

      {dialog?.kind === 'checkout' && <CheckoutDialog patient={patient} account={acc} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'invoice' && <InvoiceDialog patient={patient} account={acc} preselected={picked} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'payment' && <PaymentDialog patient={patient} account={acc} invoiceId={dialog.invoice} installmentId={dialog.installment}
        refund={dialog.refund} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'quote' && <QuoteDialog patient={patient} account={acc} onClose={() => setDialog(null)} onDone={done} />}
      {openInvoice && <InvoicePanel me={me} id={openInvoice} onClose={() => { setOpenInvoice(null); load(); }}
        onPay={(id) => setDialog({ kind: 'payment', invoice: id })} />}
      {statementOpen && <StatementPanel me={me} patientId={patient.id} onClose={() => setStatementOpen(false)} />}
      {openQuote && <QuotePanel me={me} id={openQuote} onClose={() => { setOpenQuote(null); load(); }} />}
    </div>
  );
}

/** Shown at the top of every patient file (finance.view): what is owed, work not yet billed, and one button for
 *  the end-of-visit bill + payment. */
export function MoneyStrip({ me, patient, onChanged }: { me: Me; patient: { id: number; name: string }; onChanged?: () => void }) {
  const { t } = useLang();
  const money = useMoney();
  const [acc, setAcc] = useState<Account | null>(null);
  const [open, setOpen] = useState(false);
  const load = () => api<Account>(`patients/${patient.id}/account`).then(setAcc).catch(() => setAcc(null));
  useEffect(() => { load(); }, [patient.id]);
  if (!acc) return null;
  const due = Number(acc.balance.due);
  const work = acc.unbilled.reduce((a, u) => a + Number(u.price) * (u.currency === 'USD' ? Number(acc.usd_rate || 0) : 1), 0);
  return (
    <div className={`money-strip ${due > 0 ? 'owes' : ''}`}>
      <span>{due < 0 ? t('finCredit') : t('finDueNow')}: <strong className="num">{money(Math.abs(due))}</strong></span>
      {Number(acc.balance.pending) > 0 && <span className="muted">{t('finPending')}: <span className="num">{money(acc.balance.pending)}</span></span>}
      {acc.unbilled.length > 0 && <span className="badge urgent">{t('finUnbilledShort').replace('{n}', String(acc.unbilled.length))} · <span className="num">{money(work)}</span></span>}
      {due > 0 && <WhatsAppButton small patientId={patient.id} kind="balance" vars={{ name: patient.name.split(' ')[0], clinic: me.clinic, amount: money(due) }} label={t('waBalance')} />}
      {can(me, 'finance.bill') && <button className="btn small primary" onClick={() => setOpen(true)}>{t('finCheckout')}</button>}
      {open && <CheckoutDialog patient={patient} account={acc} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); onChanged?.(); }} />}
    </div>
  );
}

/** End of visit in one window: what was done (prices editable), anything extra, how much the patient pays now (0 is
 *  fine — the invoice is still made and the rest stays owed). Saved all together or not at all. */
export function CheckoutDialog({ patient, account, onClose, onDone }: {
  patient: { id: number; name: string }; account: Account; onClose: () => void; onDone: () => void;
}) {
  const { t } = useLang();
  const money = useMoney();
  const { services, methods } = useCatalog();
  const rate = Number(account.usd_rate || 0);
  const toSdg = (p: string, c: string) => Number(p || 0) * (c === 'USD' ? rate : 1);
  const [items, setItems] = useState<Record<number, string>>(() => Object.fromEntries(account.unbilled.map((u) => [u.id, String(toSdg(u.price, u.currency))])));
  const [lines, setLines] = useState<Draft[]>(account.unbilled.length ? [] : [{ ...emptyLine }]);
  const [discount, setDiscount] = useState('');
  const [reason, setReason] = useState('');
  const [paid, setPaid] = useState<string | null>(null);
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dupes, setDupes] = useState<Dupe[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!method && methods[0]) setMethod(String(methods[0].id)); }, [methods]);
  const chosen = Object.entries(items);
  const net = chosen.reduce((a, [, v]) => a + Number(v || 0), 0) + lines.reduce((a, l) => a + toSdg(l.price, l.currency) * l.qty, 0) - Number(discount || 0);
  const total = Math.round(net * (1 + Number(account.tax_rate) / 100) * 100) / 100;
  const pay = paid ?? String(Math.max(total, 0));
  const m = methods.find((x) => x.id === Number(method));
  const paying = Number(pay) > 0;
  async function save(confirmDuplicate = false) {
    setBusy(true); setError('');
    const changed = Object.fromEntries(chosen.filter(([id, v]) => {
      const u = account.unbilled.find((x) => x.id === Number(id))!; return Number(v) !== toSdg(u.price, u.currency);
    }));
    const body = { patient_id: patient.id, treatment_item_ids: chosen.map(([id]) => Number(id)), item_prices: changed,
      lines: lines.filter((l) => l.service_id || l.description).map(linePayload), discount: discount || '0', discount_reason: reason,
      payment: paying ? { method_id: Number(method), amount: pay, currency: 'SDG', reference, confirm_duplicate: confirmDuplicate } : null };
    const f = new FormData();
    f.set('data', JSON.stringify(body));
    if (paying && file) f.set('receipt', file);
    try { await apiUpload(`patients/${patient.id}/checkout`, f); onDone(); } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: Dupe[] } | null) : null;
      if (d?.code === 'duplicate_transfer') setDupes(d.matches ?? []); else setError(errorMessage(t, e));
    } finally { setBusy(false); }
  }
  return (
    <Modal title={`${t('finCheckout')} — ${patient.name}`} onClose={onClose}>
      <form className="form fin-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {account.unbilled.length > 0 ? <fieldset><legend>{t('finDoneWork')}</legend>
          {account.unbilled.map((u) => (
            <div key={u.id} className="fin-edit-row">
              <label className="row start grow"><input type="checkbox" checked={u.id in items} onChange={(e) => {
                const next = { ...items }; if (e.target.checked) next[u.id] = String(toSdg(u.price, u.currency)); else delete next[u.id]; setItems(next);
              }} /> <span>{u.name}{u.tooth && <span className="num"> · {u.tooth}</span>}</span></label>
              {u.id in items && <input className="num" inputMode="decimal" aria-label={t('finPrice')} value={items[u.id]}
                onChange={(e) => setItems({ ...items, [u.id]: e.target.value })} />}
            </div>
          ))}
          <p className="muted small">{t('finPriceEditHint')}</p>
        </fieldset> : <p className="muted">{t('finNoDoneWork')}</p>}
        <fieldset><legend>{t('finOtherLines')}</legend><LinesEditor lines={lines} setLines={setLines} services={services} usd={!!account.usd_rate} /></fieldset>
        <div className="row start"><label>{t('finDiscount')}<input className="num" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
          {Number(discount) > 0 && <label className="grow">{t('finDiscountReason')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}</div>
        <p className="fin-total">{t('finTotal')}: <strong className="num">{money(total)}</strong>
          {Number(account.tax_rate) > 0 && <span className="muted small"> · {t('taxIncluded').replace('{n}', String(Number(account.tax_rate)))}</span>}
          {Number(account.balance.due) !== 0 && <span className="muted small"> · {t('finEarlierBalance')} <span className="num">{money(account.balance.due)}</span></span>}</p>
        <fieldset><legend>{t('finPaidNow')}</legend>
          <div className="row start">
            <label className="grow">{t('finAmount')}<input className="num" inputMode="decimal" value={pay} onChange={(e) => setPaid(e.target.value)} /></label>
            {paying && <label>{t('finMethod')}<select value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
          </div>
          <p className="muted small">{t('finZeroHint')}</p>
          {paying && m?.requires_reference && <label>{t('finReference')}<input value={reference} required onChange={(e) => setReference(e.target.value)} /></label>}
          {paying && m?.requires_receipt && <label>{t('finReceiptImage')}<input type="file" accept="image/*,application/pdf" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
          {paying && m && (m.requires_reference || m.requires_receipt) && <p className="hint">{t('finTransferHint')}</p>}
        </fieldset>
        {dupes && (
          <div className="warning"><strong>{t('finDuplicateTitle')}</strong>
            <ul>{dupes.map((d) => <li key={d.code}><span className="num">{d.code}</span> · {d.patient_name} · <span className="num">{money(d.amount_sdg)}</span></li>)}</ul>
            <div className="row"><button type="button" className="btn ghost" onClick={() => setDupes(null)}>{t('cancel')}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => save(true)}>{t('finSaveAnyway')}</button></div>
          </div>
        )}
        {error && <p className="alert">{error}</p>}
        {!dupes && <div className="row"><button className="btn primary" disabled={busy || (!chosen.length && !lines.some((l) => l.service_id || l.description))}>
          {paying ? t('finSaveBillAndPay') : t('finSaveBillOnly')}</button></div>}
      </form>
    </Modal>
  );
}

export function PaymentList({ me, rows, onChanged, showPatient }: { me: Me; rows: Payment[]; onChanged: () => void; showPatient?: boolean }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [error, setError] = useState('');
  const [printing, setPrinting] = useState<Payment | null>(null);
  const verify = can(me, 'finance.verify');
  async function act(path: string, body: object) {
    try { await api(path, body); onChanged(); setError(''); } catch (e) { setError(errorMessage(t, e)); }
  }
  const ask = (path: string, extra: object = {}) => {
    const reason = window.prompt(t('finReasonPrompt'));
    if (reason) act(path, { ...extra, reason });
  };
  return (
    <>
      {error && <p className="alert">{error}</p>}
      <ul className="kw-list">{rows.map((p) => (
        <li key={p.id} className="pay-row">
          <div className="row start">
            <span className="num">{p.code}</span>
            {showPatient && <strong>{p.patient_name}</strong>}
            <span className="muted small num">{localDay(p.created_at, me.timezone)}</span>
            <span className="grow">{p.method}{p.reference && <span className="num muted small"> · {p.reference}</span>}</span>
            <strong className="num">{p.kind === 'refund' ? '− ' : ''}{money(p.amount, p.currency)}</strong>
            <span className={`badge st-${p.status}`}>{p.kind === 'refund' ? t('finRefund') + ' · ' : ''}{label('pay', p.status)}</span>
          </div>
          <div className="row start pay-actions">
            {p.has_receipt && <a className="btn small ghost" href={`/api/payments/${p.id}/receipt`} target="_blank" rel="noreferrer">{t('finViewReceipt')}</a>}
            {p.status === 'confirmed' && <button className="btn small ghost" onClick={() => { setPrinting(p); setTimeout(() => window.print(), 80); }}>{t('print')}</button>}
            {verify && p.status === 'pending' && <>
              <button className="btn small primary" onClick={() => act(`payments/${p.id}/verify`, { decision: 'confirm' })}>{t('finConfirm')}</button>
              <button className="btn small ghost" onClick={() => ask(`payments/${p.id}/verify`, { decision: 'reject' })}>{t('finReject')}</button>
            </>}
            {verify && (p.status === 'pending' || p.status === 'confirmed') && <button className="btn small ghost" onClick={() => ask(`payments/${p.id}/void`)}>{t('finVoid')}</button>}
            {(p.reject_reason || p.void_reason) && <span className="muted small">{p.reject_reason || p.void_reason}</span>}
          </div>
        </li>
      ))}</ul>
      {printing && <ReceiptPrint me={me} p={printing} />}
    </>
  );
}

function ReceiptPrint({ me, p }: { me: Me; p: Payment }) {
  const { t } = useLang();
  const money = useMoney();
  return (
    <div className="print-scope print-only-block fin-print">
      <PrintHead me={me} title={p.kind === 'refund' ? t('finRefundReceipt') : t('finReceipt')} code={p.code} date={localDay(p.created_at, me.timezone)} />
      {p.patient_name && <p><strong>{t('patient')}:</strong> {p.patient_name}</p>}
      <p><strong>{t('finAmount')}:</strong> <span className="num">{money(p.amount, p.currency)}</span>
        {p.currency === 'USD' && <span className="num"> = {money(p.amount_sdg)}</span>}</p>
      <p><strong>{t('finMethod')}:</strong> {p.method}{p.reference && <span className="num"> · {p.reference}</span>}</p>
      {p.note && <p>{p.note}</p>}
      <div className="rx-sign"><span>{t('finReceivedBy')}: ____________</span></div>
    </div>
  );
}

export function PrintHead({ me, title, code, date }: { me: Me; title: string; code: string | null; date: string }) {
  return (
    <div className="print-header print-only">
      {me.has_logo && <img src="/api/clinic/logo" alt="" />}
      <div><strong>{me.clinic}</strong><div>{title} <span className="num">{code}</span></div><div className="num">{date}</div></div>
    </div>
  );
}

function useCatalog() {
  const [services, setServices] = useState<Service[]>([]);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  useEffect(() => {
    api<Service[]>('services').then((s) => setServices(s.filter((x) => x.active))).catch(() => {});
    api<PaymentMethod[]>('payment-methods').then((m) => setMethods(m.filter((x) => x.active))).catch(() => {});
    api<Doctor[]>('doctors').then(setDoctors).catch(() => {}); // not every role may list doctors
  }, []);
  return { services, methods, doctors };
}

type Draft = { service_id: number | null; description: string; price: string; currency: string; qty: number; tooth: string };
const emptyLine: Draft = { service_id: null, description: '', price: '', currency: 'SDG', qty: 1, tooth: '' };

function LinesEditor({ lines, setLines, services, usd }: { lines: Draft[]; setLines: (l: Draft[]) => void; services: Service[]; usd: boolean }) {
  const { t, lang } = useLang();
  const set = (i: number, patch: Partial<Draft>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="fin-editor">
      {lines.map((l, i) => (
        <div key={i} className="fin-edit-row">
          <select value={l.service_id ?? ''} aria-label={t('finService')} onChange={(e) => {
            const s = services.find((x) => x.id === Number(e.target.value));
            set(i, s ? { service_id: s.id, description: '', price: s.price, currency: s.currency } : { service_id: null });
          }}>
            <option value="">{t('finFreeLine')}</option>
            {services.map((s) => <option key={s.id} value={s.id}>{pickName(lang, s.name, s.name_en)} — {s.price} {t(s.currency)}</option>)}
          </select>
          {!l.service_id && <>
            <input placeholder={t('finItem')} value={l.description} onChange={(e) => set(i, { description: e.target.value })} />
            <input className="num" inputMode="decimal" placeholder={t('finPrice')} value={l.price} onChange={(e) => set(i, { price: e.target.value })} />
            {usd && <select value={l.currency} onChange={(e) => set(i, { currency: e.target.value })}><option value="SDG">{t('SDG')}</option><option value="USD">{t('USD')}</option></select>}
          </>}
          <input className="num short" type="number" min={1} max={100} value={l.qty} aria-label={t('finQty')} onChange={(e) => set(i, { qty: Number(e.target.value) || 1 })} />
          <input className="num short" inputMode="numeric" placeholder={t('finTooth')} value={l.tooth} onChange={(e) => set(i, { tooth: e.target.value })} />
          <button type="button" className="btn ghost small" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={t('remove')}>✕</button>
        </div>
      ))}
      <button type="button" className="btn small ghost" onClick={() => setLines([...lines, { ...emptyLine }])}>+ {t('finAddLine')}</button>
    </div>
  );
}

const linePayload = (l: Draft) => ({ service_id: l.service_id, description: l.description, price: l.service_id ? null : l.price || null,
  currency: l.currency, qty: l.qty, tooth: l.tooth ? Number(l.tooth) : null });

function InvoiceDialog({ patient, account, preselected, onClose, onDone }: {
  patient: { id: number; name: string }; account: Account; preselected: number[]; onClose: () => void; onDone: () => void;
}) {
  const { t } = useLang();
  const money = useMoney();
  const { services, doctors } = useCatalog();
  const [items, setItems] = useState<number[]>(preselected);
  const [lines, setLines] = useState<Draft[]>(preselected.length ? [] : [{ ...emptyLine }]);
  const [discount, setDiscount] = useState('');
  const [reason, setReason] = useState('');
  const [doctor, setDoctor] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rate = Number(account.usd_rate || 0);
  const est = useMemo(() => {
    const conv = (p: string, c: string) => Number(p || 0) * (c === 'USD' ? rate : 1);
    return account.unbilled.filter((u) => items.includes(u.id)).reduce((a, u) => a + conv(u.price, u.currency), 0)
      + lines.reduce((a, l) => a + conv(l.price, l.currency) * l.qty, 0) - Number(discount || 0);
  }, [items, lines, discount]) * (1 + Number(account.tax_rate) / 100);
  async function save(issue: boolean) {
    setBusy(true); setError('');
    try {
      await api('invoices', { patient_id: patient.id, treatment_item_ids: items, lines: lines.filter((l) => l.service_id || l.description).map(linePayload),
        discount: discount || '0', discount_reason: reason, note, doctor_id: doctor ? Number(doctor) : null, issue });
      onDone();
    } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`${t('finNewInvoice')} — ${patient.name}`} onClose={onClose}>
      <div className="form fin-form">
        {account.unbilled.length > 0 && <fieldset><legend>{t('finUnbilled')}</legend>
          {account.unbilled.map((u) => <label key={u.id} className="row start"><input type="checkbox" checked={items.includes(u.id)}
            onChange={(e) => setItems(e.target.checked ? [...items, u.id] : items.filter((x) => x !== u.id))} />
            <span className="grow">{u.name}{u.tooth && ` · ${u.tooth}`}</span><span className="num">{money(u.price, u.currency)}</span></label>)}
        </fieldset>}
        <fieldset><legend>{t('finOtherLines')}</legend><LinesEditor lines={lines} setLines={setLines} services={services} usd={!!account.usd_rate} /></fieldset>
        {doctors.length > 0 && <label>{t('doctor')}<select value={doctor} onChange={(e) => setDoctor(e.target.value)}>
          <option value="">—</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</select></label>}
        <div className="row start"><label>{t('finDiscount')}<input className="num" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
          {Number(discount) > 0 && <label className="grow">{t('finDiscountReason')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}</div>
        <label>{t('notes')}<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
        <p className="fin-total">{t('finTotal')}: <strong className="num">{money(est)}</strong>
          {account.usd_rate && <span className="muted small"> · {t('finRate')} <span className="num">{account.usd_rate}</span></span>}</p>
        {error && <p className="alert">{error}</p>}
        <div className="row"><button className="btn ghost" disabled={busy} onClick={() => save(false)}>{t('finSaveDraft')}</button>
          <button className="btn primary" disabled={busy} onClick={() => save(true)}>{t('finIssue')}</button></div>
      </div>
    </Modal>
  );
}

type Dupe = { code: string; amount_sdg: string; created_at: string; same: string[]; patient_name: string };

function PaymentDialog({ patient, account, invoiceId, installmentId, refund, onClose, onDone }: {
  patient: { id: number; name: string }; account: Account; invoiceId?: number; installmentId?: number; refund?: boolean;
  onClose: () => void; onDone: () => void;
}) {
  const { t } = useLang();
  const money = useMoney();
  const { methods } = useCatalog();
  const open = account.invoices.filter((i) => i.status === 'issued' && Number(i.remaining) > 0);
  const insts = account.installments.filter((i) => i.state === 'due' || i.state === 'overdue');
  const [method, setMethod] = useState('');
  const [invoice, setInvoice] = useState(String(invoiceId ?? (refund ? '' : open[0]?.id ?? '')));
  const [inst, setInst] = useState(String(installmentId ?? ''));
  const startAmount = () => {
    const i = account.installments.find((x) => x.id === installmentId);
    if (i) return String(Number(i.amount) - Number(i.paid));
    const v = account.invoices.find((x) => x.id === Number(invoice));
    return v?.remaining ? String(Number(v.remaining)) : '';
  };
  const [amount, setAmount] = useState(startAmount);
  const [currency, setCurrency] = useState('SDG');
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [dupes, setDupes] = useState<Dupe[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const m = methods.find((x) => x.id === Number(method));
  useEffect(() => { if (!method && methods[0]) setMethod(String(methods[0].id)); }, [methods]);
  async function save(confirmDuplicate = false) {
    setBusy(true); setError('');
    const f = new FormData();
    f.set('patient_id', String(patient.id)); f.set('method_id', method); f.set('amount', amount); f.set('currency', currency);
    f.set('kind', refund ? 'refund' : 'payment'); f.set('reference', reference); f.set('note', note);
    if (invoice) f.set('invoice_id', invoice);
    if (inst) f.set('installment_id', inst);
    if (file) f.set('receipt', file);
    if (confirmDuplicate) f.set('confirm_duplicate', 'true');
    try { await apiUpload('payments', f); onDone(); } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: Dupe[] } | null) : null;
      if (d?.code === 'duplicate_transfer') setDupes(d.matches ?? []); else setError(errorMessage(t, e));
    } finally { setBusy(false); }
  }
  return (
    <Modal title={`${refund ? t('finRefund') : t('finRecordPayment')} — ${patient.name}`} onClose={onClose}>
      <form className="form fin-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>{t('finMethod')}<select value={method} onChange={(e) => setMethod(e.target.value)} required>
          {methods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        {methods.length === 0 && <p className="warning">{t('finNoMethods')}</p>}
        <div className="row start">
          <label className="grow">{t('finAmount')}<input className="num" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          {account.usd_rate && <label>{t('finCurrency')}<select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="SDG">{t('SDG')}</option><option value="USD">{t('USD')}</option></select></label>}
        </div>
        {currency === 'USD' && <p className="muted small">= <span className="num">{money(Number(amount || 0) * Number(account.usd_rate))}</span> ({t('finRate')} {account.usd_rate})</p>}
        {!refund && <label>{t('finForInvoice')}<select value={invoice} onChange={(e) => { setInvoice(e.target.value); setInst(''); }}>
          <option value="">{t('finOnAccount')}</option>
          {open.map((i) => <option key={i.id} value={i.id}>{i.code} — {t('finRemaining')} {money(i.remaining)}</option>)}</select></label>}
        {!refund && insts.length > 0 && <label>{t('finForInstallment')}<select value={inst} onChange={(e) => setInst(e.target.value)}>
          <option value="">—</option>{insts.map((i) => <option key={i.id} value={i.id}>{i.seq === 0 ? t('finDownPayment') : `${t('finInstallment')} ${i.seq}`} · {i.due_date} · {money(i.amount)}</option>)}</select></label>}
        {!refund && m && (m.requires_reference || m.requires_receipt) && <p className="hint">{t('finTransferHint')}</p>}
        {(!refund && m?.requires_reference) || reference ? <label>{t('finReference')}<input value={reference} required={!refund && m?.requires_reference}
          onChange={(e) => setReference(e.target.value)} /></label> : null}
        {!refund && m?.requires_receipt && <label>{t('finReceiptImage')}<input type="file" accept="image/*,application/pdf" required
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
        <label>{t('notes')}<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
        {dupes && (
          <div className="warning">
            <strong>{t('finDuplicateTitle')}</strong>
            <ul>{dupes.map((d) => <li key={d.code}><span className="num">{d.code}</span> · {d.patient_name} · <span className="num">{money(d.amount_sdg)}</span> · {localDay(d.created_at, Intl.DateTimeFormat().resolvedOptions().timeZone)}
              · {d.same.map((x) => t(x === 'reference' ? 'finSameNumber' : 'finSameImage')).join('، ')}</li>)}</ul>
            <div className="row"><button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => save(true)}>{t('finSaveAnyway')}</button></div>
          </div>
        )}
        {error && <p className="alert">{error}</p>}
        {!dupes && <div className="row"><button className="btn primary" disabled={busy || !methods.length}>{t('save')}</button></div>}
      </form>
    </Modal>
  );
}

function QuoteDialog({ patient, account, onClose, onDone }: { patient: { id: number; name: string }; account: Account; onClose: () => void; onDone: () => void }) {
  const { t } = useLang();
  const money = useMoney();
  const { services } = useCatalog();
  const [plan, setPlan] = useState(String(account.plans[0]?.id ?? ''));
  const [lines, setLines] = useState<Draft[]>(account.plans.length ? [] : [{ ...emptyLine }]);
  const [title, setTitle] = useState('');
  const [discount, setDiscount] = useState('');
  const [valid, setValid] = useState(30);
  const [down, setDown] = useState('');
  const [count, setCount] = useState(0);
  const [every, setEvery] = useState(30);
  const [planTotal, setPlanTotal] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rate = Number(account.usd_rate || 0);
  useEffect(() => {
    if (!plan) { setPlanTotal(0); return; }
    api<{ plans: { id: number; items: { status: string; price: string; currency: string }[] }[] }>(`patients/${patient.id}/plans`).then((d) => {
      const p = d.plans.find((x) => x.id === Number(plan));
      setPlanTotal((p?.items ?? []).filter((i) => i.status !== 'cancelled').reduce((a, i) => a + Number(i.price) * (i.currency === 'USD' ? rate : 1), 0));
    }).catch(() => setPlanTotal(0));
  }, [plan]);
  const total = (planTotal + lines.reduce((a, l) => a + Number(l.price || 0) * l.qty * (l.currency === 'USD' ? rate : 1), 0) - Number(discount || 0)) * (1 + Number(account.tax_rate) / 100);
  const preview = schedulePreview(total, Number(down || 0), count, every);
  async function save() {
    setBusy(true); setError('');
    try {
      await api('quotes', { patient_id: patient.id, plan_id: plan ? Number(plan) : null, title, discount: discount || '0',
        lines: lines.filter((l) => l.service_id || l.description).map(linePayload), valid_days: valid, down_payment: down || '0',
        installments: count, interval_days: every });
      onDone();
    } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`${t('finNewQuote')} — ${patient.name}`} onClose={onClose}>
      <div className="form fin-form">
        <label>{t('finFromPlan')}<select value={plan} onChange={(e) => setPlan(e.target.value)}>
          <option value="">—</option>{account.plans.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
        <label>{t('finQuoteTitle')}<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
        <fieldset><legend>{t('finOtherLines')}</legend><LinesEditor lines={lines} setLines={setLines} services={services} usd={!!account.usd_rate} /></fieldset>
        <div className="row start">
          <label>{t('finDiscount')}<input className="num" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
          <label>{t('finValidDays')}<input className="num short" type="number" min={1} max={365} value={valid} onChange={(e) => setValid(Number(e.target.value) || 30)} /></label>
        </div>
        <fieldset><legend>{t('finCalculator')}</legend>
          <div className="row start">
            <label>{t('finDownPayment')}<input className="num" inputMode="decimal" value={down} onChange={(e) => setDown(e.target.value)} /></label>
            <label>{t('finInstallmentsCount')}<input className="num short" type="number" min={0} max={36} value={count} onChange={(e) => setCount(Math.max(0, Number(e.target.value) || 0))} /></label>
            <label>{t('finEveryDays')}<input className="num short" type="number" min={7} max={120} value={every} onChange={(e) => setEvery(Number(e.target.value) || 30)} /></label>
          </div>
          <ScheduleTable rows={preview} />
        </fieldset>
        <p className="fin-total">{t('finTotal')}: <strong className="num">{money(total)}</strong>
          {Number(account.tax_rate) > 0 && <span className="muted small"> · {t('taxIncluded').replace('{n}', String(Number(account.tax_rate)))}</span>}</p>
        {error && <p className="alert">{error}</p>}
        <div className="row"><button className="btn primary" disabled={busy} onClick={save}>{t('save')}</button></div>
      </div>
    </Modal>
  );
}

export function InvoicePanel({ me, id, onClose, onPay }: { me: Me; id: number; onClose: () => void; onPay?: (id: number) => void }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [error, setError] = useState('');
  const load = () => api<Invoice>(`invoices/${id}`).then(setInv).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [id]);
  async function act(path: string, body: object = {}) {
    try { await api(path, body); if (path.endsWith('/delete')) onClose(); else load(); } catch (e) { setError(errorMessage(t, e)); }
  }
  return (
    <SidePanel title={inv ? `${inv.code ?? t('fin_inv_draft')} — ${inv.patient_name}` : t('loading')} icon="doc" onClose={onClose}>
      {error && <p className="alert">{error}</p>}
      {inv && (
        <div className="print-scope fin-doc">
          <PrintHead me={me} title={t('finInvoice')} code={inv.code} date={localDay(inv.issued_at ?? inv.created_at, me.timezone)} />
          <p className="no-print"><span className={`badge st-${inv.status}`}>{label('inv', inv.status)}</span>
            {inv.void_reason && <span className="muted"> · {inv.void_reason}</span>}</p>
          <p><strong>{t('patient')}:</strong> {inv.patient_name}{inv.patient_phone && <span className="num"> · {inv.patient_phone}</span>}</p>
          <LinesTable lines={inv.lines ?? []} subtotal={inv.subtotal} discount={inv.discount} total={inv.total} taxRate={inv.tax_rate} taxAmount={inv.tax_amount} />
          {inv.discount_reason && <p className="small muted">{t('finDiscountReason')}: {inv.discount_reason}</p>}
          {inv.usd_rate && <p className="small muted">{t('finRate')}: <span className="num">{inv.usd_rate}</span></p>}
          {inv.status === 'issued' && <p><strong>{t('finPaid')}:</strong> <span className="num">{money(inv.paid)}</span> · <strong>{t('finRemaining')}:</strong> <span className="num">{money(inv.remaining)}</span></p>}
          {inv.note && <p>{inv.note}</p>}
          <div className="row start no-print">
            {inv.status === 'draft' && can(me, 'finance.bill') && <>
              <button className="btn primary" onClick={() => act(`invoices/${inv.id}/issue`)}>{t('finIssue')}</button>
              <button className="btn ghost" onClick={() => act(`invoices/${inv.id}/delete`)}>{t('finDeleteDraft')}</button></>}
            {inv.status === 'issued' && <button className="btn" onClick={() => window.print()}>{t('print')}</button>}
            {inv.status === 'issued' && Number(inv.remaining) > 0 && onPay && can(me, 'finance.bill') && <button className="btn primary" onClick={() => { onClose(); onPay(inv.id); }}>{t('finRecordPayment')}</button>}
            {inv.status === 'issued' && can(me, 'finance.verify') && <button className="btn ghost" onClick={() => {
              const reason = window.prompt(t('finReasonPrompt')); if (reason) act(`invoices/${inv.id}/void`, { reason });
            }}>{t('finVoid')}</button>}
          </div>
          {(inv.payments?.length ?? 0) > 0 && <div className="no-print"><h3>{t('finPayments')}</h3><PaymentList me={me} rows={inv.payments!} onChanged={load} /></div>}
        </div>
      )}
    </SidePanel>
  );
}

function QuotePanel({ me, id, onClose }: { me: Me; id: number; onClose: () => void }) {
  const { t } = useLang();
  const label = useStatusLabel();
  const [q, setQ] = useState<Quote | null>(null);
  const [link, setLink] = useState('');
  const [signing, setSigning] = useState(false);
  const [name, setName] = useState('');
  const [sig, setSig] = useState('');
  const [error, setError] = useState('');
  const load = () => api<Quote>(`quotes/${id}`).then((x) => { setQ(x); setName(x.patient_name ?? ''); }).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [id]);
  async function act(path: string, body: object = {}) {
    setError('');
    try {
      const r = await api<Quote>(path, body);
      if (r.token) setLink(`${window.location.origin}/quote/${r.token}`);
      setSigning(false); load();
    } catch (e) { setError(errorMessage(t, e)); }
  }
  const reasonThen = (path: string) => { const reason = window.prompt(t('finReasonPrompt')); if (reason) act(path, { reason }); };
  const bill = can(me, 'finance.bill');
  const open = q && (q.status === 'draft' || q.status === 'sent');
  return (
    <SidePanel title={q ? `${q.code} — ${q.patient_name}` : t('loading')} icon="doc" onClose={onClose}>
      {error && <p className="alert">{error}</p>}
      {q && (
        <div className="print-scope fin-doc">
          <PrintHead me={me} title={t('finQuote')} code={q.code} date={localDay(q.created_at, me.timezone) ?? ''} />
          <p className="no-print"><span className={`badge st-${q.status}`}>{label('quote', q.status)}</span>
            {q.valid_until && <span className="muted small"> · {t('finValidUntil')} <span className="num">{q.valid_until}</span></span>}</p>
          <p><strong>{t('patient')}:</strong> {q.patient_name} {q.title && <>· {q.title}</>}</p>
          <LinesTable lines={q.lines} subtotal={q.subtotal} discount={q.discount} total={q.total} taxRate={q.tax_rate} taxAmount={q.tax_amount} />
          <ScheduleTable rows={q.schedule} />
          {q.status === 'signed' && <div className="fin-signed"><p>{t('finSignedBy')} <strong>{q.signer_name}</strong> · <span className="num">{localDay(q.signed_at, me.timezone)}</span>
            · {t(q.signed_via === 'link' ? 'finViaLink' : 'finViaClinic')}</p>{q.signature && <img src={q.signature} alt={t('signature')} className="sig-img" />}</div>}
          {(q.decline_reason || q.void_reason) && <p className="muted">{q.decline_reason || q.void_reason}</p>}
          <div className="row start no-print">
            <button className="btn" onClick={() => window.print()}>{t('print')}</button>
            {open && bill && <>
              <button className="btn primary" onClick={() => setSigning(true)}>{t('finSignHere')}</button>
              <button className="btn" onClick={() => act(`quotes/${q.id}/send`)}>{q.link_active ? t('finNewLink') : t('finMakeLink')}</button>
              {q.link_active && <button className="btn ghost" onClick={() => act(`quotes/${q.id}/unlink`)}>{t('finStopLink')}</button>}
              <button className="btn ghost" onClick={() => reasonThen(`quotes/${q.id}/decline`)}>{t('finDeclined')}</button></>}
            {q.status !== 'void' && (q.status === 'signed' ? can(me, 'finance.verify') : bill) && <button className="btn ghost" onClick={() => reasonThen(`quotes/${q.id}/void`)}>{t('finVoid')}</button>}
          </div>
          {link && <div className="hint no-print"><p>{t('finLinkHint')}</p><input readOnly value={link} onFocus={(e) => e.target.select()} className="num" />
            <button className="btn small" onClick={() => navigator.clipboard?.writeText(link)}>{t('finCopy')}</button></div>}
          {signing && open && (
            <div className="no-print fin-sign">
              <label>{t('finSignerName')}<input value={name} onChange={(e) => setName(e.target.value)} /></label>
              <SignaturePad onChange={setSig} />
              <button className="btn primary" disabled={!sig || name.trim().length < 2} onClick={() => act(`quotes/${q.id}/sign`, { signer_name: name, signature: sig })}>{t('finAgreeSign')}</button>
            </div>
          )}
        </div>
      )}
    </SidePanel>
  );
}

type Statement = { patient_name: string; patient_phone: string; opening: string; closing: string; tax_number: string;
  rows: { day: string; kind: 'invoice' | 'payment' | 'refund'; code: string; amount: string; counts: boolean; status: string; note: string; balance: string }[] };

/** Patient statement (printable): invoices, payments and refunds in order with the running balance. */
function StatementPanel({ me, patientId, onClose }: { me: Me; patientId: number; onClose: () => void }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [st, setSt] = useState<Statement | null>(null);
  useEffect(() => {
    api<Statement>(`patients/${patientId}/statement?${from ? `date_from=${from}&` : ''}${to ? `date_to=${to}` : ''}`).then(setSt).catch(() => setSt(null));
  }, [from, to]);
  return (
    <SidePanel title={t('finStatement')} icon="doc" onClose={onClose}>
      <div className="row start no-print fin-period">
        <label>{t('from')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>{t('to')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn" onClick={() => window.print()}>{t('print')}</button>
      </div>
      {st && (
        <div className="print-scope fin-doc">
          <PrintHead me={me} title={t('finStatement')} code={null} date={localDay(new Date().toISOString(), me.timezone)} />
          <p><strong>{t('patient')}:</strong> {st.patient_name}{st.patient_phone && <span className="num"> · {st.patient_phone}</span>}</p>
          <table className="fin-lines">
            <thead><tr><th>{t('date')}</th><th>{t('finDocument')}</th><th className="num">{t('finDebit')}</th><th className="num">{t('finCreditCol')}</th><th className="num">{t('finBalance')}</th></tr></thead>
            <tbody>
              <tr><td colSpan={4}>{t('finOpening')}</td><td className="num">{money(st.opening)}</td></tr>
              {st.rows.map((r, i) => (
                <tr key={i} className={r.counts ? '' : 'voided-row'}>
                  <td className="num">{r.day}</td>
                  <td>{r.kind === 'invoice' ? t('finInvoice') : r.kind === 'refund' ? t('finRefund') : t('finPaymentWord')} <span className="num">{r.code}</span>
                    {!r.counts && <span className="muted small"> ({label(r.kind === 'invoice' ? 'inv' : 'pay', r.status)})</span>}
                    {r.note && <span className="muted small"> · {r.note}</span>}</td>
                  <td className="num">{r.kind !== 'payment' ? money(r.amount) : ''}</td>
                  <td className="num">{r.kind === 'payment' ? money(r.amount) : ''}</td>
                  <td className="num">{money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="total"><td colSpan={4}>{Number(st.closing) < 0 ? t('finCredit') : t('finDueNow')}</td><td className="num">{money(Math.abs(Number(st.closing)))}</td></tr></tfoot>
          </table>
          {st.tax_number && <p className="small muted">{t('taxNumber')}: <span className="num">{st.tax_number}</span></p>}
        </div>
      )}
    </SidePanel>
  );
}
