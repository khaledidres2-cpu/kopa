import { useEffect, useMemo, useState } from 'react';
import { api, apiUpload, ApiError } from '../../api';
import { errorMessage, pickName, useLang } from '../../i18n';
import type { Doctor, Me, PaymentMethod, Service } from '../../types';
import { Modal } from '../calendar/Dialogs';
import WhatsAppButton from '../crm/WhatsAppButton';
import { SidePanel } from '../workspace/Kit';
import Menu from '../ui/Menu';
import { ArrowLeftRight, Banknote, CalendarClock, ChevronDown, CircleDollarSign, FileSignature, FileText, ListChecks, MoreHorizontal, Plus, ScrollText, Undo2, Wallet } from 'lucide-react';
import { localDay, type Balance, type InstallmentRow, type Invoice, LinesTable, type Payment, type Quote, ScheduleTable,
  schedulePreview, SignaturePad, useMoney, useStatusLabel } from './shared';

type Unbilled = { id: number; name: string; tooth: number | null; price: string; currency: string; plan: string; completed_at: string | null };
export type Account = { patient_id: number; patient_name: string; balance: Balance; usd_rate: string | null; tax_rate: string; invoices: Invoice[];
  payments: Payment[]; quotes: Quote[]; installments: InstallmentRow[]; unbilled: Unbilled[]; plans: { id: number; title: string; status?: string }[] };

const can = (me: Me, p: string) => me.role === 'owner' || me.permissions.includes(p as never);
const day = (iso: string | null, tz: string) => (iso ? localDay(iso, tz) : '');

/** The patient's money in one place: what is owed, work waiting to be billed, one list of all money movements,
 *  and quotes / instalments folded away until needed. */
export default function AccountTab({ me, patient, onChanged }: { me: Me; patient: { id: number; name: string }; onChanged?: () => void }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [acc, setAcc] = useState<Account | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<number[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'invoices' | 'payments' | 'pending'>('all');
  const [dialog, setDialog] = useState<null | { kind: 'checkout'; items?: number[] } | { kind: 'invoice' } | { kind: 'payment'; invoice?: number; installment?: number; refund?: boolean; initial?: boolean } | { kind: 'quote' }>(null);
  const [openInvoice, setOpenInvoice] = useState<number | null>(null);
  const [openPayment, setOpenPayment] = useState<number | null>(null);
  const [openQuote, setOpenQuote] = useState<number | null>(null);
  const [statementOpen, setStatementOpen] = useState(false);
  const load = () => api<Account>(`patients/${patient.id}/account`).then((a) => { setAcc(a); setError(''); onChanged?.(); }).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [patient.id]);
  if (!acc) return error ? <p className="ui-note bad">{error}</p> : (
    <div className="acct"><div className="ui-card acct-summary"><span className="ui-skel" style={{ width: 180, height: 40 }} /><span className="ui-skel" style={{ width: 260 }} /></div></div>
  );
  const b = acc.balance;
  const due = Number(b.due);
  const done = () => { setDialog(null); setPicked(null); load(); };
  const bill = can(me, 'finance.bill');
  const sel = picked ?? acc.unbilled.map((u) => u.id);
  const rate = Number(acc.usd_rate || 0);
  const selTotal = acc.unbilled.filter((u) => sel.includes(u.id)).reduce((x, u) => x + Number(u.price) * (u.currency === 'USD' ? rate : 1), 0);

  type Row = { key: string; at: string; kind: 'invoice' | 'payment' | 'refund'; code: string; what: string; amount: number; status: string; statusLabel: string; open: () => void };
  const rows: Row[] = [
    ...acc.invoices.map((i): Row => ({ key: `i${i.id}`, at: i.issued_at ?? i.created_at, kind: 'invoice', code: i.code ?? t('fin_inv_draft'),
      what: i.status === 'issued' && Number(i.remaining) > 0 ? `${t('finRemaining')} ${money(i.remaining)}` : i.void_reason || (i.lines?.length ? '' : ''),
      amount: Number(i.total), status: i.status, statusLabel: label('inv', i.status), open: () => setOpenInvoice(i.id) })),
    ...acc.payments.map((p): Row => ({ key: `p${p.id}`, at: p.created_at, kind: p.kind, code: p.code, what: `${p.method}${p.reference ? ` · ${p.reference}` : ''}${p.invoice_id ? '' : ` · ${t('finOnAccount')}`}`,
      amount: Number(p.amount_sdg), status: p.status, statusLabel: label('pay', p.status), open: () => setOpenPayment(p.id) })),
  ].filter((r) => filter === 'all' || (filter === 'invoices' && r.kind === 'invoice') || (filter === 'payments' && r.kind !== 'invoice') || (filter === 'pending' && r.status === 'pending'))
    .sort((x, y) => y.at.localeCompare(x.at));
  const pendingCount = acc.payments.filter((p) => p.status === 'pending').length;
  const tone = (st: string) => (['confirmed', 'issued', 'signed', 'paid'].includes(st) ? 'ok' : ['pending', 'draft', 'sent', 'due'].includes(st) ? 'warn' : ['void', 'rejected', 'overdue', 'declined'].includes(st) ? 'bad' : '');

  return (
    <div className="acct">
      {error && <p className="ui-note bad">{error}</p>}
      <section className="ui-card acct-summary">
        <div className="acct-balance">
          <span className="lbl">{due < 0 ? t('finCredit') : t('finDueNow')}</span>
          <strong className={`num ${due > 0 ? 'bad' : due < 0 ? 'ok' : ''}`}>{money(Math.abs(due))}</strong>
          <span className="acct-break">
            <span>{t('finInvoiced')} <b className="num">{money(b.invoiced)}</b></span>
            <span>{t('finPaid')} <b className="num">{money(b.paid)}</b></span>
            {Number(b.pending) > 0 && <span className="warn">{t('finPending')} <b className="num">{money(b.pending)}</b></span>}
          </span>
        </div>
        {bill && (
          <div className="acct-actions">
            {acc.unbilled.length > 0
              ? <button className="ui-btn primary lg" onClick={() => setDialog({ kind: 'checkout' })}><CircleDollarSign size={18} /> {t('flowDoSettle')}</button>
              : <button className="ui-btn primary lg" onClick={() => setDialog({ kind: 'payment', initial: true })}><Wallet size={18} /> {t('flowDoPrepay')}</button>}
            <button className="ui-btn lg" onClick={() => setDialog({ kind: 'payment' })}><Plus size={17} /> {t('finRecordPayment')}</button>
            <Menu label={t('pfMore')} className="ui-btn lg icon" trigger={<MoreHorizontal size={18} />}>
              {(close) => <>
                <button role="menuitem" onClick={() => { close(); setDialog({ kind: 'invoice' }); }}><FileText size={16} /> {t('finNewInvoice')}</button>
                <button role="menuitem" onClick={() => { close(); setDialog({ kind: 'quote' }); }}><FileSignature size={16} /> {t('finNewQuote')}</button>
                <button role="menuitem" onClick={() => { close(); setStatementOpen(true); }}><ScrollText size={16} /> {t('finStatement')}</button>
                {can(me, 'finance.verify') && Number(b.paid) > 0 && <><hr /><button role="menuitem" onClick={() => { close(); setDialog({ kind: 'payment', refund: true }); }}><Undo2 size={16} /> {t('finRefund')}</button></>}
              </>}
            </Menu>
          </div>
        )}
        {!bill && <button className="ui-btn" onClick={() => setStatementOpen(true)}><ScrollText size={16} /> {t('finStatement')}</button>}
      </section>

      {acc.unbilled.length > 0 && (
        <section className="ui-card">
          <div className="ui-card-head"><h3><ListChecks size={18} /> {t('finUnbilled')} <span className="ui-badge warn">{acc.unbilled.length}</span></h3>
            <span className="sub">{t('acctUnbilledHint')}</span></div>
          <div className="ui-card-body">
            <div className="ui-table-wrap"><table className="ui-table">
              <thead><tr>{bill && <th style={{ width: 36 }} />}<th>{t('finItem')}</th><th>{t('finTooth')}</th><th>{t('acctPlan')}</th><th>{t('date')}</th><th className="end">{t('finPrice')}</th></tr></thead>
              <tbody>{acc.unbilled.map((u) => (
                <tr key={u.id} className={bill ? 'click' : ''} onClick={() => bill && setPicked(sel.includes(u.id) ? sel.filter((x) => x !== u.id) : [...sel, u.id])}>
                  {bill && <td><input type="checkbox" checked={sel.includes(u.id)} readOnly aria-label={u.name} style={{ accentColor: 'var(--accent)', width: 17, height: 17 }} /></td>}
                  <td><b>{u.name}</b></td><td className="num">{u.tooth ?? '—'}</td><td className="muted">{u.plan}</td>
                  <td className="num muted">{day(u.completed_at, me.timezone)}</td><td className="end num">{money(u.price, u.currency)}</td>
                </tr>))}</tbody>
            </table></div>
            {bill && <div className="acct-selbar"><span>{t('acctSelected').replace('{n}', String(sel.length))} · <b className="num">{money(selTotal)}</b></span>
              <button className="ui-btn primary" disabled={!sel.length} onClick={() => setDialog({ kind: 'checkout', items: sel })}>{t('flowDoSettle')}</button></div>}
          </div>
        </section>
      )}

      <section className="ui-card">
        <div className="ui-card-head"><h3><ArrowLeftRight size={18} /> {t('acctMoves')}</h3>
          <div className="ui-subtabs" role="tablist">
            {(['all', 'invoices', 'payments', 'pending'] as const).map((f) => (
              <button key={f} role="tab" className="ui-subtab" aria-selected={filter === f} onClick={() => setFilter(f)}>
                {t(({ all: 'all', invoices: 'finInvoices', payments: 'finPayments', pending: 'finPending' } as const)[f])}
                {f === 'pending' && pendingCount > 0 && <span className="ui-badge warn" style={{ marginInlineStart: 6 }}>{pendingCount}</span>}
              </button>))}
          </div></div>
        <div className="ui-card-body">
          {rows.length === 0 ? <div className="ui-empty"><ArrowLeftRight size={26} />{t('acctNoMoves')}</div> : (
            <div className="ui-table-wrap"><table className="ui-table acct-ledger">
              <thead><tr><th>{t('date')}</th><th>{t('finDocument')}</th><th>{t('acctDetails')}</th><th>{t('status')}</th><th className="end">{t('finAmount')}</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.key} className="click" onClick={r.open}>
                  <td className="num muted">{day(r.at, me.timezone)}</td>
                  <td><span className={`acct-kind ${r.kind}`}>{r.kind === 'invoice' ? <FileText size={15} /> : r.kind === 'refund' ? <Undo2 size={15} /> : <Banknote size={15} />}</span>
                    <b className="num">{r.code}</b> <span className="muted">{r.kind === 'invoice' ? t('finInvoice') : r.kind === 'refund' ? t('finRefund') : t('finPaymentWord')}</span></td>
                  <td className="muted">{r.what}</td>
                  <td><span className={`ui-badge ${tone(r.status)}`}>{r.statusLabel}</span></td>
                  <td className={`end num ${r.kind === 'invoice' ? '' : r.kind === 'refund' ? 'acct-out' : 'acct-in'}`}>{r.kind === 'invoice' ? '' : r.kind === 'refund' ? '− ' : '+ '}{money(r.amount)}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </div>
      </section>

      <details className="ui-section" open={acc.quotes.some((q) => q.status === 'draft' || q.status === 'sent')}>
        <summary><FileSignature size={18} /> {t('finQuotes')} <span className="ui-badge">{acc.quotes.length}</span><ChevronDown size={18} className="chev" /></summary>
        <div className="ui-card-body">
          {acc.quotes.length === 0 ? <div className="ui-empty">{t('finNoQuotes')}{bill && <button className="ui-btn sm" onClick={() => setDialog({ kind: 'quote' })}><Plus size={14} /> {t('finNewQuote')}</button>}</div> : (
            <div className="ui-table-wrap"><table className="ui-table"><tbody>{acc.quotes.map((q) => (
              <tr key={q.id} className="click" onClick={() => setOpenQuote(q.id)}><td><b className="num">{q.code}</b></td><td>{q.title}</td>
                <td><span className={`ui-badge ${tone(q.status)}`}>{label('quote', q.status)}</span></td><td className="end num">{money(q.total)}</td></tr>))}</tbody></table></div>
          )}
        </div>
      </details>
      <details className="ui-section" open={acc.installments.some((i) => i.state === 'overdue')}>
        <summary><CalendarClock size={18} /> {t('finInstallments')} <span className="ui-badge">{acc.installments.length}</span>
          {acc.installments.some((i) => i.state === 'overdue') && <span className="ui-badge bad">{t('fin_inst_overdue')}</span>}<ChevronDown size={18} className="chev" /></summary>
        <div className="ui-card-body">
          {acc.installments.length === 0 ? <div className="ui-empty">{t('finNoInstallments')}</div> : (
            <div className="ui-table-wrap"><table className="ui-table"><tbody>{acc.installments.map((r) => (
              <tr key={r.id}><td>{r.seq === 0 ? t('finDownPayment') : `${t('finInstallment')} ${r.seq}`}</td><td className="num muted">{r.due_date}</td>
                <td><span className={`ui-badge ${tone(r.state)}`}>{label('inst', r.state)}</span></td><td className="end num">{money(r.amount)}</td>
                <td className="end">{bill && (r.state === 'due' || r.state === 'overdue') && <button className="ui-btn sm" onClick={() => setDialog({ kind: 'payment', installment: r.id })}>{t('finPay')}</button>}</td></tr>))}</tbody></table></div>
          )}
        </div>
      </details>

      {dialog?.kind === 'checkout' && <CheckoutDialog patient={patient} account={acc} preselected={dialog.items} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'invoice' && <InvoiceDialog patient={patient} account={acc} preselected={sel} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'payment' && <PaymentDialog patient={patient} account={acc} invoiceId={dialog.invoice} installmentId={dialog.installment}
        refund={dialog.refund} initial={dialog.initial} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'quote' && <QuoteDialog patient={patient} account={acc} onClose={() => setDialog(null)} onDone={done} />}
      {openInvoice && <InvoicePanel me={me} id={openInvoice} onClose={() => { setOpenInvoice(null); load(); }}
        onPay={(id) => setDialog({ kind: 'payment', invoice: id })} />}
      {openPayment && (
        <SidePanel title={acc.payments.find((p) => p.id === openPayment)?.code ?? ''} icon="activity" onClose={() => { setOpenPayment(null); load(); }}>
          <PaymentList me={me} rows={acc.payments.filter((p) => p.id === openPayment)} onChanged={load} />
        </SidePanel>
      )}
      {statementOpen && <StatementPanel me={me} patientId={patient.id} onClose={() => setStatementOpen(false)} />}
      {openQuote && <QuotePanel me={me} id={openQuote} onClose={() => { setOpenQuote(null); load(); }} />}
    </div>
  );
}

/** End of visit, in one side sheet with three steps and a running total: (1) what was done — prices editable,
 *  (2) anything else and a discount, (3) what the patient pays now. Earlier balance (an initial payment shows as
 *  credit) is taken into account. Paying 0 still issues the invoice; the rest stays owed. All saved together. */
export function CheckoutDialog({ patient, account, preselected, onClose, onDone }: {
  patient: { id: number; name: string }; account: Account; preselected?: number[]; onClose: () => void; onDone: () => void;
}) {
  const { t } = useLang();
  const money = useMoney();
  const { services, methods } = useCatalog();
  const rate = Number(account.usd_rate || 0);
  const toSdg = (p: string, c: string) => Number(p || 0) * (c === 'USD' ? rate : 1);
  const [items, setItems] = useState<Record<number, string>>(() => Object.fromEntries(account.unbilled
    .filter((u) => !preselected || preselected.includes(u.id)).map((u) => [u.id, String(toSdg(u.price, u.currency))])));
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
  const before = Number(account.balance.due);            // > 0 owed from before, < 0 credit (e.g. initial payment)
  const required = Math.max(0, Math.round((total + before) * 100) / 100);
  const pay = paid ?? String(required);
  const after = Math.round((total + before - Number(pay || 0)) * 100) / 100;
  const m = methods.find((x) => x.id === Number(method));
  const paying = Number(pay) > 0;
  const hasLines = chosen.length > 0 || lines.some((l) => l.service_id || l.description);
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
  const footer = (
    <>
      <div className="ui-sum">
        <div><span>{t('acctThisVisit')}</span><strong>{money(total)}</strong></div>
        {before !== 0 && <div><span>{before < 0 ? t('acctCreditBefore') : t('finEarlierBalance')}</span><strong>{before < 0 ? '− ' : ''}{money(Math.abs(before))}</strong></div>}
        <div><span>{t('acctRequiredNow')}</span><strong>{money(required)}</strong></div>
        <div><span>{t('finPaidNow')}</span><strong>{money(Number(pay || 0))}</strong></div>
        <div className={`big ${after > 0 ? 'bad' : 'ok'}`}><span>{after < 0 ? t('finCredit') : t('acctAfter')}</span><strong>{money(Math.abs(after))}</strong></div>
      </div>
      {dupes ? (
        <div className="ui-note warn" style={{ display: 'grid' }}><strong>{t('finDuplicateTitle')}</strong>
          <ul>{dupes.map((d) => <li key={d.code}><span className="num">{d.code}</span> · {d.patient_name} · <span className="num">{money(d.amount_sdg)}</span></li>)}</ul>
          <div className="row"><button type="button" className="ui-btn" onClick={() => setDupes(null)}>{t('cancel')}</button>
            <button type="button" className="ui-btn primary" disabled={busy} onClick={() => save(true)}>{t('finSaveAnyway')}</button></div>
        </div>
      ) : (
        <button className="ui-btn primary lg" form="checkout-form" disabled={busy || !hasLines}>{paying ? t('finSaveBillAndPay') : t('finSaveBillOnly')}</button>
      )}
      {error && <p className="ui-note bad">{error}</p>}
    </>
  );
  return (
    <SidePanel title={t('flowDoSettle')} subtitle={patient.name} icon="doc" onClose={onClose} footer={footer}>
      <form id="checkout-form" className="ui-steps-v" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="ui-step-block">
          <h4><span className="n">1</span> {t('finDoneWork')}</h4>
          {account.unbilled.length > 0 ? account.unbilled.map((u) => {
            const on = u.id in items;
            return (
              <label key={u.id} className={`ui-check-row ${on ? 'on' : ''}`}>
                <input type="checkbox" checked={on} onChange={(e) => {
                  const next = { ...items }; if (e.target.checked) next[u.id] = String(toSdg(u.price, u.currency)); else delete next[u.id]; setItems(next);
                }} />
                <span className="name"><b>{u.name}</b>{u.tooth && <span className="num"> · {u.tooth}</span>}<small>{u.plan}</small></span>
                {on && <input className="ui-input price num" inputMode="decimal" aria-label={t('finPrice')} value={items[u.id]}
                  onClick={(e) => e.preventDefault()} onChange={(e) => setItems({ ...items, [u.id]: e.target.value })} />}
              </label>
            );
          }) : <p className="ui-empty">{t('finNoDoneWork')}</p>}
          {account.unbilled.length > 0 && <p className="hint" style={{ margin: 0, color: 'var(--ink-3)', fontSize: 12 }}>{t('finPriceEditHint')}</p>}
        </div>
        <div className="ui-step-block">
          <h4><span className="n">2</span> {t('acctExtrasDiscount')}</h4>
          <LinesEditor lines={lines} setLines={setLines} services={services} usd={!!account.usd_rate} />
          <div className="acct-grid2">
            <label className="ui-field">{t('finDiscount')}<input className="num" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
            {Number(discount) > 0 && <label className="ui-field">{t('finDiscountReason')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
          </div>
          {Number(account.tax_rate) > 0 && <p className="hint" style={{ margin: 0, color: 'var(--ink-3)', fontSize: 12 }}>{t('taxIncluded').replace('{n}', String(Number(account.tax_rate)))}</p>}
        </div>
        <div className="ui-step-block">
          <h4><span className="n">3</span> {t('finPaidNow')}</h4>
          <input className="ui-input ui-money num" inputMode="decimal" aria-label={t('finPaidNow')} value={pay} onChange={(e) => setPaid(e.target.value)} />
          <div className="ui-quick">
            <button type="button" className="ui-chip" onClick={() => setPaid(String(required))}>{t('acctPayAll')} · <b className="num">{money(required)}</b></button>
            <button type="button" className="ui-chip" onClick={() => setPaid('0')}>{t('acctPayLater')}</button>
          </div>
          {paying && <MethodPicker methods={methods} value={method} onChange={setMethod} />}
          {paying && m && (m.requires_reference || m.requires_receipt) && <p className="ui-note">{t('finTransferHint')}</p>}
          {paying && m?.requires_reference && <label className="ui-field">{t('finReference')}<input value={reference} required onChange={(e) => setReference(e.target.value)} /></label>}
          {paying && m?.requires_receipt && <label className="ui-field">{t('finReceiptImage')}<input type="file" accept="image/*,application/pdf" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
          {!paying && <p className="ui-note warn">{t('finZeroHint')}</p>}
        </div>
      </form>
    </SidePanel>
  );
}

function MethodPicker({ methods, value, onChange }: { methods: PaymentMethod[]; value: string; onChange: (v: string) => void }) {
  const { t } = useLang();
  if (!methods.length) return <p className="ui-note warn">{t('finNoMethods')}</p>;
  return (
    <div className="ui-segment" role="group" aria-label={t('finMethod')}>
      {methods.map((x) => (
        <button type="button" key={x.id} aria-pressed={String(x.id) === value} onClick={() => onChange(String(x.id))}>
          {x.name}{(x.requires_receipt || x.requires_reference) && <small>{t('acctNeedsCheck')}</small>}
        </button>
      ))}
    </div>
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

/** Take money: an initial payment before treatment (kept as credit on the account), a payment on an invoice or
 *  instalment, or a refund. Side sheet: amount first, then how it was paid. */
export function PaymentDialog({ patient, account, invoiceId, installmentId, refund, initial, onClose, onDone }: {
  patient: { id: number; name: string }; account: Account; invoiceId?: number; installmentId?: number; refund?: boolean; initial?: boolean;
  onClose: () => void; onDone: () => void;
}) {
  const { t } = useLang();
  const money = useMoney();
  const { methods } = useCatalog();
  const open = account.invoices.filter((i) => i.status === 'issued' && Number(i.remaining) > 0);
  const insts = account.installments.filter((i) => i.state === 'due' || i.state === 'overdue');
  const [method, setMethod] = useState('');
  const [invoice, setInvoice] = useState(String(invoiceId ?? (refund || initial ? '' : open[0]?.id ?? '')));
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
  const [note, setNote] = useState(initial ? t('flowPrepay') : '');
  const [dupes, setDupes] = useState<Dupe[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const m = methods.find((x) => x.id === Number(method));
  const due = Number(account.balance.due);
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
  const after = due - (refund ? -1 : 1) * Number(amount || 0) * (currency === 'USD' ? Number(account.usd_rate || 0) : 1);
  const footer = (
    <>
      <div className="ui-sum">
        <div><span>{due < 0 ? t('finCredit') : t('finDueNow')}</span><strong>{money(Math.abs(due))}</strong></div>
        <div className={`big ${after > 0 ? 'bad' : 'ok'}`}><span>{after < 0 ? t('acctCreditAfter') : t('acctAfter')}</span><strong>{money(Math.abs(after))}</strong></div>
      </div>
      {dupes ? (
        <div className="ui-note warn" style={{ display: 'grid' }}><strong>{t('finDuplicateTitle')}</strong>
          <ul>{dupes.map((d) => <li key={d.code}><span className="num">{d.code}</span> · {d.patient_name} · <span className="num">{money(d.amount_sdg)}</span> · {d.same.map((x) => t(x === 'reference' ? 'finSameNumber' : 'finSameImage')).join('، ')}</li>)}</ul>
          <div className="row"><button type="button" className="ui-btn" onClick={() => setDupes(null)}>{t('cancel')}</button>
            <button type="button" className="ui-btn primary" disabled={busy} onClick={() => save(true)}>{t('finSaveAnyway')}</button></div>
        </div>
      ) : <button className="ui-btn primary lg" form="payment-form" disabled={busy || !methods.length || !Number(amount)}>{t('save')}</button>}
      {error && <p className="ui-note bad">{error}</p>}
    </>
  );
  return (
    <SidePanel title={refund ? t('finRefund') : initial ? t('flowDoPrepay') : t('finRecordPayment')} subtitle={patient.name} icon="activity" onClose={onClose} footer={footer}>
      <form id="payment-form" className="ui-steps-v" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {initial && <p className="ui-note">{t('acctPrepayHint')}</p>}
        <div className="ui-step-block">
          <h4><span className="n">1</span> {t('finAmount')}</h4>
          <div className="acct-amount">
            <input className="ui-input ui-money num" inputMode="decimal" required aria-label={t('finAmount')} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
            {account.usd_rate && <select className="ui-input" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label={t('finCurrency')}>
              <option value="SDG">{t('SDG')}</option><option value="USD">{t('USD')}</option></select>}
          </div>
          {currency === 'USD' && <p className="hint" style={{ margin: 0 }}>= <span className="num">{money(Number(amount || 0) * Number(account.usd_rate))}</span> ({t('finRate')} {account.usd_rate})</p>}
          {!refund && due > 0 && <div className="ui-quick"><button type="button" className="ui-chip" onClick={() => setAmount(String(due))}>{t('acctPayAll')} · <b className="num">{money(due)}</b></button></div>}
          {!refund && !initial && (open.length > 0 || insts.length > 0) && (
            <div className="acct-grid2">
              <label className="ui-field">{t('finForInvoice')}<select value={invoice} onChange={(e) => { setInvoice(e.target.value); setInst(''); }}>
                <option value="">{t('finOnAccount')}</option>
                {open.map((i) => <option key={i.id} value={i.id}>{i.code} — {t('finRemaining')} {money(i.remaining)}</option>)}</select></label>
              {insts.length > 0 && <label className="ui-field">{t('finForInstallment')}<select value={inst} onChange={(e) => setInst(e.target.value)}>
                <option value="">—</option>{insts.map((i) => <option key={i.id} value={i.id}>{i.seq === 0 ? t('finDownPayment') : `${t('finInstallment')} ${i.seq}`} · {i.due_date} · {money(i.amount)}</option>)}</select></label>}
            </div>
          )}
        </div>
        <div className="ui-step-block">
          <h4><span className="n">2</span> {t('finMethod')}</h4>
          <MethodPicker methods={methods} value={method} onChange={setMethod} />
          {!refund && m && (m.requires_reference || m.requires_receipt) && <p className="ui-note">{t('finTransferHint')}</p>}
          {((!refund && m?.requires_reference) || reference) && <label className="ui-field">{t('finReference')}<input value={reference} required={!refund && m?.requires_reference}
            onChange={(e) => setReference(e.target.value)} /></label>}
          {!refund && m?.requires_receipt && <label className="ui-field">{t('finReceiptImage')}<input type="file" accept="image/*,application/pdf" required
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
          <label className="ui-field">{t('notes')}<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
      </form>
    </SidePanel>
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
