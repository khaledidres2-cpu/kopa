import { Fragment, useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me, PaymentMethod } from '../../types';
import { Card, Kpi, WsHeader } from '../workspace/Kit';
import { InvoicePanel, PaymentList } from './AccountTab';
import { localDay, type InstallmentRow, type Invoice, type Payment, useMoney, useStatusLabel } from './shared';

type Tab = 'verify' | 'invoices' | 'payments' | 'installments' | 'daily' | 'reports' | 'shares' | 'expenses';
const can = (me: Me, p: string) => me.role === 'owner' || me.permissions.includes(p as never);
const todayLocal = () => new Date().toLocaleDateString('en-CA');
const monthStart = () => todayLocal().slice(0, 8) + '01';

/** The clinic's money: transfers to verify, invoices, payments, instalments, daily close, reports, doctor shares, expenses. */
export default function FinancePage({ me, onOpenPatient, initialTab }: { me: Me; onOpenPatient: (id: number, tab?: string) => void; initialTab?: string }) {
  const { t } = useLang();
  const tabs: [Tab, string, boolean][] = [
    ['verify', t('finTabVerify'), can(me, 'finance.verify')], ['invoices', t('finInvoices'), true], ['payments', t('finPayments'), true],
    ['installments', t('finInstallments'), true], ['daily', t('finTabDaily'), can(me, 'finance.reports')],
    ['reports', t('finTabReports'), can(me, 'finance.reports')], ['shares', t('finTabShares'), can(me, 'finance.reports')],
    ['expenses', t('finTabExpenses'), can(me, 'finance.expenses')],
  ];
  const shown = tabs.filter((x) => x[2]);
  const [tab, setTab] = useState<Tab>((shown.find((x) => x[0] === initialTab)?.[0]) ?? shown[0][0]);
  return (
    <div className="kw-page finance-page">
      <WsHeader title={t('navFinance')} />
      <div className="tabs" role="tablist">
        {shown.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'verify' && <PaymentsTab me={me} status="pending" />}
      {tab === 'payments' && <PaymentsTab me={me} status="" />}
      {tab === 'invoices' && <InvoicesTab me={me} />}
      {tab === 'installments' && <InstallmentsTab onOpenPatient={onOpenPatient} />}
      {tab === 'daily' && <DailyTab />}
      {tab === 'reports' && <ReportsTab onOpenPatient={onOpenPatient} />}
      {tab === 'shares' && <SharesTab />}
      {tab === 'expenses' && <ExpensesTab />}
    </div>
  );
}

function Period({ from, to, set }: { from: string; to: string; set: (f: string, t: string) => void }) {
  const { t } = useLang();
  return (
    <div className="row start fin-period">
      <label>{t('from')}<input type="date" value={from} onChange={(e) => set(e.target.value, to)} /></label>
      <label>{t('to')}<input type="date" value={to} onChange={(e) => set(from, e.target.value)} /></label>
    </div>
  );
}

function PaymentsTab({ me, status }: { me: Me; status: string }) {
  const { t } = useLang();
  const [rows, setRows] = useState<Payment[] | null>(null);
  const [from, setFrom] = useState(status ? '' : monthStart());
  const [to, setTo] = useState(status ? '' : todayLocal());
  const [error, setError] = useState('');
  const load = () => api<Payment[]>(`payments?status=${status}${from ? `&date_from=${from}` : ''}${to ? `&date_to=${to}` : ''}`)
    .then(setRows).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [status, from, to]);
  return (
    <Card icon={status ? 'shield' : 'activity'} title={status ? t('finTabVerify') : t('finPayments')} count={rows?.length}
      empty={rows && !rows.length ? (status ? t('finNothingToVerify') : t('wsNothing')) : false}>
      {status && <p className="hint">{t('finVerifyHint')}</p>}
      {!status && <Period from={from} to={to} set={(f, x) => { setFrom(f); setTo(x); }} />}
      {error && <p className="alert">{error}</p>}
      {rows && <PaymentList me={me} rows={rows} onChanged={load} showPatient />}
    </Card>
  );
}

function InvoicesTab({ me }: { me: Me }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [rows, setRows] = useState<Invoice[] | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const load = () => api<Invoice[]>(`invoices?status=${status}&q=${encodeURIComponent(q)}`).then(setRows).catch(() => setRows([]));
  useEffect(() => { const id = setTimeout(load, 250); return () => clearTimeout(id); }, [q, status]);
  return (
    <Card icon="doc" title={t('finInvoices')} count={rows?.length}>
      <div className="row start">
        <input type="search" placeholder={t('finSearchInvoices')} value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('all')}</option>{['draft', 'issued', 'void'].map((s) => <option key={s} value={s}>{label('inv', s)}</option>)}</select>
      </div>
      {rows && !rows.length && <p className="kw-empty">{t('finNoInvoices')}</p>}
      {rows && rows.length > 0 && (
        <table className="fin-table"><thead><tr><th>{t('finNumber')}</th><th>{t('patient')}</th><th>{t('date')}</th>
          <th className="num">{t('finTotal')}</th><th className="num">{t('finPaid')}</th><th className="num">{t('finRemaining')}</th><th>{t('status')}</th></tr></thead>
          <tbody>{rows.map((i) => (
            <tr key={i.id} onClick={() => setOpen(i.id)} className="clickable">
              <td className="num">{i.code ?? '—'}</td><td>{i.patient_name}</td><td className="num">{localDay(i.issued_at ?? i.created_at, me.timezone)}</td>
              <td className="num">{money(i.total)}</td><td className="num">{money(i.paid)}</td><td className="num">{money(i.remaining)}</td>
              <td><span className={`badge st-${i.status}`}>{label('inv', i.status)}</span></td></tr>
          ))}</tbody></table>
      )}
      {open && <InvoicePanel me={me} id={open} onClose={() => { setOpen(null); load(); }} />}
    </Card>
  );
}

function InstallmentsTab({ onOpenPatient }: { onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const money = useMoney();
  const label = useStatusLabel();
  const [rows, setRows] = useState<InstallmentRow[] | null>(null);
  useEffect(() => { api<InstallmentRow[]>('installments?state=overdue,due').then(setRows).catch(() => setRows([])); }, []);
  return (
    <Card icon="calendar" title={t('finInstallmentsDue')} count={rows?.length} empty={rows && !rows.length ? t('finNoInstallmentsDue') : false}>
      <ul className="kw-list">{rows?.map((r) => (
        <li key={r.id} className="row start"><button className="link" onClick={() => onOpenPatient(r.patient_id, 'account')}><strong>{r.patient_name}</strong></button>
          <span className="grow muted small num">{r.due_date}</span><span className="num">{money(Number(r.amount) - Number(r.paid))}</span>
          <span className={`badge st-${r.state}`}>{label('inst', r.state)}</span></li>
      ))}</ul>
    </Card>
  );
}

type Daily = { day: string; methods: { method: string; in: string; out: string; expenses: string; pending: string; net: string; count: number }[];
  people: { name: string; net: string }[]; totals: Record<'in' | 'out' | 'expenses' | 'pending' | 'net', string>; invoices_issued: number };

function DailyTab() {
  const { t } = useLang();
  const money = useMoney();
  const [day, setDay] = useState(todayLocal());
  const [d, setD] = useState<Daily | null>(null);
  useEffect(() => { api<Daily>(`finance/daily?day=${day}`).then(setD).catch(() => setD(null)); }, [day]);
  return (
    <div className="print-scope kw-page">
      <div className="row start no-print"><label>{t('date')}<input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <button className="btn" onClick={() => window.print()}>{t('print')}</button></div>
      <h2 className="print-only-block">{t('finTabDaily')} <span className="num">{day}</span></h2>
      {d && <>
        <div className="kw-kpis">
          <Kpi icon="done" label={t('finIn')} value={money(d.totals.in)} tone="good" />
          <Kpi icon="activity" label={t('finOut')} value={money(d.totals.out)} />
          <Kpi icon="doc" label={t('finTabExpenses')} value={money(d.totals.expenses)} />
          <Kpi icon="gauge" label={t('finNet')} value={money(d.totals.net)} />
          <Kpi icon="clock" label={t('finPending')} value={money(d.totals.pending)} tone={Number(d.totals.pending) ? 'warn' : ''} />
        </div>
        <Card icon="reports" title={t('finByMethod')} empty={d.methods.length ? false : t('finNoMoneyToday')}>
          <table className="fin-table"><thead><tr><th>{t('finMethod')}</th><th className="num">{t('finIn')}</th><th className="num">{t('finOut')}</th>
            <th className="num">{t('finTabExpenses')}</th><th className="num">{t('finNet')}</th><th className="num">{t('finPending')}</th></tr></thead>
            <tbody>{d.methods.map((m, i) => <tr key={i}><td>{m.method || t('finNoMethod')}</td><td className="num">{money(m.in)}</td><td className="num">{money(m.out)}</td>
              <td className="num">{money(m.expenses)}</td><td className="num"><strong>{money(m.net)}</strong></td><td className="num">{money(m.pending)}</td></tr>)}</tbody></table>
        </Card>
        <Card icon="patients" title={t('finByPerson')} empty={d.people.length ? false : t('wsNothing')}>
          <ul className="kw-list">{d.people.map((p, i) => <li key={i}>{p.name}: <span className="num">{money(p.net)}</span></li>)}</ul>
        </Card>
        <p className="muted small">{t('finCloseNote')}</p>
      </>}
    </div>
  );
}

type Summary = { totals: Record<string, string | number>; days: { day: string; invoiced: string; collected: string; expenses: string }[];
  methods: { method: string; amount: string }[]; expense_categories: { category: string; amount: string }[];
  services: { name: string; count: number; amount: string }[]; debtors: { patient_id: number; patient_name: string; due: string }[] };

function ReportsTab({ onOpenPatient }: { onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const money = useMoney();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayLocal());
  const [r, setR] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Summary>(`finance/summary?date_from=${from}&date_to=${to}`).then((x) => { setR(x); setError(''); }).catch((e) => setError(errorMessage(t, e))); }, [from, to]);
  const max = Math.max(1, ...(r?.days ?? []).map((d) => Math.max(Number(d.collected), Number(d.invoiced))));
  return (
    <div className="kw-page">
      <Period from={from} to={to} set={(f, x) => { setFrom(f); setTo(x); }} />
      {error && <p className="alert">{error}</p>}
      {r && <>
        <div className="kw-kpis">
          <Kpi icon="doc" label={t('finInvoiced')} value={money(r.totals.invoiced)} />
          <Kpi icon="done" label={t('finCollected')} value={money(r.totals.collected)} tone="good" />
          <Kpi icon="activity" label={t('finTabExpenses')} value={money(r.totals.expenses)} />
          <Kpi icon="gauge" label={t('finNet')} value={money(r.totals.net)} />
          <Kpi icon="alert" label={t('finOutstanding')} value={money(r.totals.outstanding)} tone={Number(r.totals.outstanding) ? 'warn' : ''} />
          <Kpi icon="tasks" label={t('finDiscounts')} value={money(r.totals.discounts)} />
          {Number(r.totals.tax) > 0 && <Kpi icon="doc" label={t('taxCollected')} value={money(r.totals.tax)} />}
        </div>
        <Performance from={from} to={to} />
        <Card icon="reports" title={t('finByDay')} empty={r.days.length ? false : t('wsNothing')}>
          <div className="fin-bars" role="img" aria-label={t('finByDay')}>{r.days.map((d) => (
            <div key={d.day} className="fin-bar" title={`${d.day} · ${t('finCollected')} ${money(d.collected)} · ${t('finInvoiced')} ${money(d.invoiced)}`}>
              <span className="inv" style={{ height: `${(100 * Number(d.invoiced)) / max}%` }} />
              <span className="col" style={{ height: `${(100 * Math.max(0, Number(d.collected))) / max}%` }} />
              <small className="num">{d.day.slice(8)}</small>
            </div>))}</div>
          <p className="small muted"><span className="dot-key inv" /> {t('finInvoiced')} <span className="dot-key col" /> {t('finCollected')}</p>
        </Card>
        <div className="kw-grid">
          <Card icon="activity" title={t('finByMethod')} empty={r.methods.length ? false : t('wsNothing')}>
            <ul className="kw-list">{r.methods.map((m, i) => <li key={i} className="row start"><span className="grow">{m.method}</span><span className="num">{money(m.amount)}</span></li>)}</ul>
          </Card>
          <Card icon="chart" title={t('finTopServices')} empty={r.services.length ? false : t('wsNothing')}>
            <ul className="kw-list">{r.services.map((s, i) => <li key={i} className="row start"><span className="grow">{s.name} <span className="muted small num">× {s.count}</span></span><span className="num">{money(s.amount)}</span></li>)}</ul>
          </Card>
          <Card icon="doc" title={t('finExpenseCats')} empty={r.expense_categories.length ? false : t('wsNothing')}>
            <ul className="kw-list">{r.expense_categories.map((c, i) => <li key={i} className="row start"><span className="grow">{t(`exp_${c.category}` as never)}</span><span className="num">{money(c.amount)}</span></li>)}</ul>
          </Card>
          <Card icon="alert" title={t('finDebtors')} empty={r.debtors.length ? false : t('finNoDebtors')}>
            <ul className="kw-list">{r.debtors.map((d) => <li key={d.patient_id} className="row start"><button className="link grow" onClick={() => onOpenPatient(d.patient_id, 'account')}>{d.patient_name}</button><span className="num">{money(d.due)}</span></li>)}</ul>
          </Card>
        </div>
      </>}
    </div>
  );
}

type Shares = { basis: string; deduct_costs: boolean; doctors: { doctor_id: number; name: string; base: string; costs: string; share: string; lines: number; no_rule: number;
  items: { invoice: string; description: string; base: string; share: string; rule: string }[] }[] };

function SharesTab() {
  const { t } = useLang();
  const money = useMoney();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayLocal());
  const [r, setR] = useState<Shares | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { api<Shares>(`finance/doctor-shares?date_from=${from}&date_to=${to}`).then(setR).catch(() => setR(null)); }, [from, to]);
  return (
    <div className="kw-page print-scope">
      <div className="no-print row start"><Period from={from} to={to} set={(f, x) => { setFrom(f); setTo(x); }} />
        <button className="btn" onClick={() => window.print()}>{t('print')}</button></div>
      {r && <p className="hint">{t(r.basis === 'invoiced' ? 'finBasisInvoiced' : 'finBasisCollected')}{r.deduct_costs ? ` · ${t('finCostsDeducted')}` : ''}</p>}
      <Card icon="doctor" title={t('finTabShares')} empty={r && !r.doctors.length ? t('finNoShares') : false}>
        <table className="fin-table"><thead><tr><th>{t('doctor')}</th><th className="num">{t('finShareBase')}</th><th className="num">{t('finCosts')}</th><th className="num">{t('finShare')}</th><th /></tr></thead>
          <tbody>{r?.doctors.map((d) => (<Fragment key={d.doctor_id}>
            <tr className="clickable" onClick={() => setOpen(open === d.doctor_id ? null : d.doctor_id)}>
              <td>{d.name}{d.no_rule > 0 && <span className="badge urgent">{t('finNoRule')} {d.no_rule}</span>}</td>
              <td className="num">{money(d.base)}</td><td className="num">{money(d.costs)}</td><td className="num"><strong>{money(d.share)}</strong></td><td>{open === d.doctor_id ? '▾' : '▸'}</td></tr>
            {open === d.doctor_id && d.items.map((it, i) => <tr key={`${d.doctor_id}-${i}`} className="sub"><td className="small">{it.invoice} · {it.description}</td>
              <td className="num small">{money(it.base)}</td><td className="small">{it.rule}</td><td className="num small">{money(it.share)}</td><td /></tr>)}
          </Fragment>))}</tbody></table>
      </Card>
    </div>
  );
}

type Expense = { id: number; spent_on: string; category: string; description: string; amount: string; method_id: number | null; void: boolean; void_reason: string };
const CATS = ['rent', 'salaries', 'materials', 'lab', 'utilities', 'maintenance', 'marketing', 'other'];

function ExpensesTab() {
  const { t } = useLang();
  const money = useMoney();
  const [rows, setRows] = useState<Expense[]>([]);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [form, setForm] = useState({ category: 'materials', description: '', amount: '', method_id: '', spent_on: todayLocal() });
  const [error, setError] = useState('');
  const load = () => api<Expense[]>('expenses').then(setRows).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); api<PaymentMethod[]>('payment-methods').then((m) => setMethods(m.filter((x) => x.active))).catch(() => {}); }, []);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try {
      await api('expenses', { ...form, method_id: form.method_id ? Number(form.method_id) : null });
      setForm({ ...form, description: '', amount: '' }); load();
    } catch (err) { setError(errorMessage(t, err)); }
  }
  return (
    <Card icon="doc" title={t('finTabExpenses')} count={rows.length}>
      <form className="row start fin-expense-form" onSubmit={add}>
        <input type="date" value={form.spent_on} max={todayLocal()} onChange={(e) => setForm({ ...form, spent_on: e.target.value })} aria-label={t('date')} />
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} aria-label={t('finCategory')}>
          {CATS.map((c) => <option key={c} value={c}>{t(`exp_${c}` as never)}</option>)}</select>
        <input className="grow" placeholder={t('finDescription')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <input className="num" inputMode="decimal" required placeholder={t('finAmount')} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <select value={form.method_id} onChange={(e) => setForm({ ...form, method_id: e.target.value })} aria-label={t('finMethod')}>
          <option value="">{t('finNoMethod')}</option>{methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <button className="btn primary">{t('add')}</button>
      </form>
      {error && <p className="alert">{error}</p>}
      {!rows.length ? <p className="kw-empty">{t('finNoExpenses')}</p> : (
        <ul className="kw-list">{rows.map((x) => (
          <li key={x.id} className={`row start ${x.void ? 'voided' : ''}`}><span className="num muted small">{x.spent_on}</span>
            <span className="tag">{t(`exp_${x.category}` as never)}</span><span className="grow">{x.description}</span><span className="num">{money(x.amount)}</span>
            {x.void ? <span className="muted small">{t('fin_inv_void')} · {x.void_reason}</span>
              : <button className="btn small ghost" onClick={() => { const reason = window.prompt(t('finReasonPrompt')); if (reason) api(`expenses/${x.id}/void`, { reason }).then(load).catch((e) => setError(errorMessage(t, e))); }}>{t('finVoid')}</button>}</li>
        ))}</ul>
      )}
    </Card>
  );
}

type Perf = { totals: { completed: number; no_show: number; cancelled: number; booked: number }; no_show_rate: number | null;
  doctors: { doctor_id: number; name: string; completed: number; no_show: number; cancelled: number; booked: number; revenue: string; no_show_rate: number | null }[] };

/** Doctor performance and no-shows for the same period (counts only). */
function Performance({ from, to }: { from: string; to: string }) {
  const { t } = useLang();
  const money = useMoney();
  const [p, setP] = useState<Perf | null>(null);
  useEffect(() => { api<Perf>(`finance/performance?date_from=${from}&date_to=${to}`).then(setP).catch(() => setP(null)); }, [from, to]);
  if (!p) return null;
  return (
    <Card icon="doctor" title={t('perfTitle')} empty={p.doctors.length ? false : t('wsNothing')}>
      <p className="small">{t('perfVisits')}: <span className="num">{p.totals.completed}</span> · {t('perfNoShow')}: <span className="num">{p.totals.no_show}</span>
        {p.no_show_rate !== null && <> (<span className="num">{p.no_show_rate}%</span>)</>} · {t('perfCancelled')}: <span className="num">{p.totals.cancelled}</span></p>
      <table className="fin-table"><thead><tr><th>{t('doctor')}</th><th className="num">{t('perfVisits')}</th><th className="num">{t('perfNoShow')}</th>
        <th className="num">{t('perfCancelled')}</th><th className="num">{t('perfRevenue')}</th></tr></thead>
        <tbody>{p.doctors.map((d) => <tr key={d.doctor_id}><td>{d.name}</td><td className="num">{d.completed}</td>
          <td className="num">{d.no_show}{d.no_show_rate !== null && <span className="muted small"> ({d.no_show_rate}%)</span>}</td>
          <td className="num">{d.cancelled}</td><td className="num">{money(d.revenue)}</td></tr>)}</tbody></table>
    </Card>
  );
}
