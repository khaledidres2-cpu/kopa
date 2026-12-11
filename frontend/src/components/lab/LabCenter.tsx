import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import { matches } from '../../lib/search';
import type { Me, Room } from '../../types';
import LabStats from './LabStats';
import MoveDialog from './MoveDialog';
import NewOrderDialog from './NewOrderDialog';
import OrderDrawer from './OrderDrawer';
import {
  BOARD, CLINICAL, MOVES, NEEDS_FORM, OPEN, progress, STATUS_COLOR, STATUS_ICON, statusLabel, teethText, WORK_ICON,
  WORK_TYPES, workLabel, type LabAlerts, type LabOrder, type LabStatus,
} from './labMeta';

type View = 'board' | 'table' | 'calendar' | 'stats';
type Filters = { q: string; status: string; lab: string; doctor: string; work: string; from: string; to: string; closed: boolean };
const NO_FILTERS: Filters = { q: '', status: '', lab: '', doctor: '', work: '', from: '', to: '', closed: false };

/** KOPA Smart Lab Management Center. With `patientId` it is the lab list inside a patient file. */
export default function LabCenter({ me, rooms, patientId, onOpenPatient, openOrderId }: {
  me: Me; rooms: Room[]; patientId?: number; onOpenPatient?: (id: number) => void; openOrderId?: number | null;
}) {
  const { t } = useLang();
  const can = (p: string) => me.role === 'owner' || me.permissions.includes(p as never);
  const isDoctor = me.role === 'doctor' && can('clinical.edit');
  const [orders, setOrders] = useState<LabOrder[] | null>(null);
  const [alerts, setAlerts] = useState<LabAlerts | null>(null);
  const [view, setView] = useState<View>(patientId ? 'table' : (me.role === 'owner' || me.permissions.includes('lab.view' as never)) ? 'board' : 'stats');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [openId, setOpenId] = useState<number | null>(openOrderId ?? null);
  useEffect(() => { if (openOrderId) setOpenId(openOrderId); }, [openOrderId]);
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<{ order: LabOrder; to: LabStatus } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const listing = can('lab.view');

  const load = useCallback(async () => {
    setTick((n) => n + 1);
    if (!listing) { setOrders([]); return; }
    const qs = new URLSearchParams();
    if (patientId) qs.set('patient_id', String(patientId));
    if (filters.closed || patientId) qs.set('closed', 'true');
    try {
      const [list, al] = await Promise.all([
        api<LabOrder[]>(`lab/orders?${qs}`), patientId ? Promise.resolve(null) : api<LabAlerts>('lab/alerts'),
      ]);
      setOrders(list); setAlerts(al); setError('');
    } catch (e) { setError(errorMessage(t, e)); }
  }, [patientId, filters.closed, t, listing]);
  useEffect(() => { load(); }, [load]);

  // Filters run on the device (the list is already small); the text search covers number, patient, work, lab, teeth.
  const shown = useMemo(() => (orders ?? []).filter((o) =>
    (!filters.q || matches([o.code, o.patient_name, o.title, o.lab_name, o.doctor_name, o.material, o.teeth.join(' '), t(workLabel(o.work_type))].join(' '), filters.q))
    && (!filters.status || (filters.status === 'late' ? o.late : filters.status === 'urgent' ? o.priority === 'urgent' : o.status === filters.status))
    && (!filters.lab || String(o.lab_id) === filters.lab)
    && (!filters.doctor || String(o.doctor_id) === filters.doctor)
    && (!filters.work || o.work_type === filters.work)
    && (!filters.from || (o.due_on ?? o.sent_on ?? o.created_at.slice(0, 10)) >= filters.from)
    && (!filters.to || (o.due_on ?? o.sent_on ?? o.created_at.slice(0, 10)) <= filters.to)), [orders, filters, t]);

  const labs = useMemo(() => uniq(orders, (o) => o.lab_id, (o) => o.lab_name), [orders]);
  const doctors = useMemo(() => uniq(orders, (o) => o.doctor_id, (o) => o.doctor_name), [orders]);

  function allowed(o: LabOrder, to: LabStatus) {
    return (MOVES[o.status] ?? []).includes(to) && (!CLINICAL.includes(to) || isDoctor) && can('lab.manage');
  }
  async function request(o: LabOrder, to: LabStatus) {
    if (!allowed(o, to)) { setError(CLINICAL.includes(to) && !isDoctor ? t('labDoctorOnly') : t('labStepNotAllowed')); return; }
    if (NEEDS_FORM.includes(to)) { setPending({ order: o, to }); return; }
    try { await api(`lab/orders/${o.id}/move`, { to }); await load(); } catch (e) { setError(errorMessage(t, e)); }
  }

  const counts = useMemo(() => ({
    open: (orders ?? []).filter((o) => OPEN.includes(o.status)).length,
    away: (orders ?? []).filter((o) => o.status === 'at_lab' || o.status === 'in_production').length,
    late: alerts?.late.length ?? (orders ?? []).filter((o) => o.late).length,
    soon: alerts?.fit_soon_not_received.length ?? 0,
  }), [orders, alerts]);

  const columns = filters.closed ? BOARD : BOARD.filter((s) => s !== 'cancelled');
  return (
    <section className={patientId ? 'lab-center embedded' : 'card lab-center'}>
      {!patientId && (
        <header className="lab-head">
          <div>
            <h1>{t('labCenter')}</h1>
            <p className="muted small">{t('labCenterHint')}</p>
          </div>
          <div className="row">
            {can('lab.manage') && listing && <button className="btn primary" onClick={() => setCreating(true)}>+ {t('labNew')}</button>}
          </div>
        </header>
      )}
      {patientId && can('lab.manage') && (
        <div className="row"><h2>{t('tabLab')}</h2><button className="btn" onClick={() => setCreating(true)}>+ {t('labNew')}</button></div>
      )}

      {!patientId && listing && (
        <div className="lab-kpis">
          <Kpi label={t('labKpiOpen')} value={counts.open} onClick={() => setFilters({ ...NO_FILTERS })} />
          <Kpi label={t('labKpiAway')} value={counts.away} onClick={() => setFilters({ ...NO_FILTERS, status: 'at_lab' })} />
          <Kpi label={t('labKpiLate')} value={counts.late} tone={counts.late ? 'bad' : ''} onClick={() => setFilters({ ...NO_FILTERS, status: 'late' })} />
          <Kpi label={t('labKpiSoon')} value={counts.soon} tone={counts.soon ? 'warn' : ''} />
        </div>
      )}

      {alerts && <AlertCenter alerts={alerts} onOpen={setOpenId} isDoctor={isDoctor} />}

      <div className="lab-toolbar">
        <div className="segmented" role="tablist">
          {([...(listing ? ['board', 'table', 'calendar'] : []), ...(can('lab.costs') && !patientId ? ['stats'] : [])] as View[]).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}>{t(`labView_${v}` as never)}</button>
          ))}
        </div>
        {view !== 'stats' && (
          <div className="lab-filters">
            <input type="search" placeholder={t('labSearch')} aria-label={t('labSearch')} value={filters.q}
              onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
            <select aria-label={t('status')} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">{t('labAllStatuses')}</option>
              <option value="late">⚠ {t('labLate')}</option>
              <option value="urgent">! {t('labUrgent')}</option>
              {BOARD.map((s) => <option key={s} value={s}>{STATUS_ICON[s]} {t(statusLabel(s))}</option>)}
            </select>
            {!patientId && <select aria-label={t('labLab')} value={filters.lab} onChange={(e) => setFilters({ ...filters, lab: e.target.value })}>
              <option value="">{t('labAllLabs')}</option>
              {labs.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>}
            {!patientId && me.role !== 'doctor' && <select aria-label={t('doctor')} value={filters.doctor} onChange={(e) => setFilters({ ...filters, doctor: e.target.value })}>
              <option value="">{t('labAllDoctors')}</option>
              {doctors.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>}
            <select aria-label={t('labWorkType')} value={filters.work} onChange={(e) => setFilters({ ...filters, work: e.target.value })}>
              <option value="">{t('labAllWork')}</option>
              {WORK_TYPES.map((w) => <option key={w} value={w}>{t(workLabel(w))}</option>)}
            </select>
            <label className="inline-field">{t('labFrom')}<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
            <label className="inline-field">{t('labTo')}<input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
            {!patientId && <label className="check"><input type="checkbox" checked={filters.closed} onChange={(e) => setFilters({ ...filters, closed: e.target.checked })} /> {t('labShowClosed')}</label>}
            {JSON.stringify(filters) !== JSON.stringify(NO_FILTERS) && <button className="btn ghost small" onClick={() => setFilters(NO_FILTERS)}>{t('clearFilters')}</button>}
          </div>
        )}
      </div>

      {error && <p role="alert" className="alert">{error}</p>}
      {!orders && !error && <p className="muted">…</p>}

      {orders && view === 'board' && (
        <div className="lab-board" role="list">
          {columns.map((status) => {
            const list = shown.filter((o) => o.status === status);
            const target = dragging !== null ? orders.find((o) => o.id === dragging) : null;
            const droppable = !!target && allowed(target, status);
            return (
              <section key={status} className={`lab-col${droppable ? ' droppable' : ''}`} aria-label={t(statusLabel(status))}
                onDragOver={(e) => e.preventDefault() /* a refused drop explains why instead of doing nothing */}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = Number(e.dataTransfer.getData('text/plain')) || dragging;
                  const o = orders.find((x) => x.id === id);
                  setDragging(null);
                  if (o && o.status !== status) request(o, status);
                }}>
                <h3 style={{ borderColor: STATUS_COLOR[status] }}>
                  <span aria-hidden>{STATUS_ICON[status]}</span> {t(statusLabel(status))} <span className="count">{list.length}</span>
                </h3>
                {list.map((o) => (
                  <OrderCard key={o.id} o={o} onOpen={() => setOpenId(o.id)} draggable={can('lab.manage')}
                    onDragStart={() => setDragging(o.id)} onDragEnd={() => setDragging(null)}
                    next={(MOVES[o.status] ?? []).filter((s) => allowed(o, s) && s !== 'cancelled' && !isUndo(o.status, s))}
                    onMove={(to) => request(o, to)} />
                ))}
                {list.length === 0 && <p className="muted small empty">—</p>}
              </section>
            );
          })}
        </div>
      )}

      {orders && view === 'table' && <OrderTable orders={shown} onOpen={setOpenId} />}
      {orders && view === 'calendar' && <LabCalendar orders={shown} tz={me.timezone} onOpen={setOpenId} />}
      {view === 'stats' && <LabStats me={me} />}

      {openId !== null && (
        <OrderDrawer me={me} rooms={rooms} id={openId} tick={tick} isDoctor={isDoctor} onClose={() => setOpenId(null)} onChanged={load}
          onMove={(o, to) => request(o, to)} onOpenPatient={onOpenPatient} />
      )}
      {creating && <NewOrderDialog me={me} patientId={patientId} onClose={() => setCreating(false)}
        onCreated={(id) => { setCreating(false); load(); if (id) setOpenId(id); }} />}
      {pending && <MoveDialog me={me} order={pending.order} to={pending.to} onClose={() => setPending(null)}
        onDone={() => { setPending(null); load(); }} />}
    </section>
  );
}

function isUndo(from: LabStatus, to: LabStatus) {
  return (from === 'ready' && to === 'draft') || (from === 'at_lab' && to === 'ready') || (from === 'in_production' && to === 'at_lab')
    || (from === 'try_in' && to === 'received');
}

function uniq(orders: LabOrder[] | null, id: (o: LabOrder) => number | null, name: (o: LabOrder) => string): [number, string][] {
  const map = new Map<number, string>();
  for (const o of orders ?? []) { const k = id(o); if (k) map.set(k, name(o)); }
  return [...map].sort((a, b) => a[1].localeCompare(b[1]));
}

function Kpi({ label, value, tone = '', onClick }: { label: string; value: number; tone?: string; onClick?: () => void }) {
  return (
    <button type="button" className={`lab-kpi ${tone}`} onClick={onClick} disabled={!onClick}>
      <strong className="num">{value}</strong><span>{label}</span>
    </button>
  );
}

function AlertCenter({ alerts, onOpen, isDoctor }: { alerts: LabAlerts; onOpen: (id: number) => void; isDoctor: boolean }) {
  const { t } = useLang();
  const groups: [string, LabOrder[], string][] = [
    [t('labAlertFitSoon'), alerts.fit_soon_not_received, 'bad'],
    [t('labAlertLate'), alerts.late, 'bad'],
    [t('labAlertReceivedNoFit'), alerts.received_no_fit, 'warn'],
    ...(isDoctor ? [[t('labAlertDrafts'), alerts.drafts, 'info'] as [string, LabOrder[], string]] : []),
  ];
  const any = groups.some(([, list]) => list.length);
  if (!any) return null;
  return (
    <div className="lab-alerts" role="status">
      {groups.filter(([, list]) => list.length).map(([title, list, tone]) => (
        <div key={title} className={`lab-alert ${tone}`}>
          <strong>{tone === 'bad' ? '⚠' : tone === 'warn' ? '◐' : '✎'} {title} ({list.length})</strong>
          <span className="lab-alert-list">
            {list.slice(0, 6).map((o) => (
              <button key={o.id} type="button" className="chip" onClick={() => onOpen(o.id)}>
                <span className="num">{o.code}</span> · {o.patient_name}{o.days_late ? ` · +${o.days_late}` : ''}
              </button>
            ))}
            {list.length > 6 && <span className="muted small">+{list.length - 6}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function OrderCard({ o, onOpen, draggable, onDragStart, onDragEnd, next, onMove }: {
  o: LabOrder; onOpen: () => void; draggable: boolean; onDragStart: () => void; onDragEnd: () => void;
  next: LabStatus[]; onMove: (to: LabStatus) => void;
}) {
  const { t } = useLang();
  return (
    <article role="listitem" className={`lab-card${o.late ? ' late' : ''}${o.priority === 'urgent' ? ' urgent' : ''}`}
      draggable={draggable} onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(o.id)); e.dataTransfer.effectAllowed = 'move';
        setTimeout(onDragStart, 0); // changing the page during dragstart cancels the drag in Chrome
      }} onDragEnd={onDragEnd}
      style={{ borderInlineStartColor: STATUS_COLOR[o.status] }}>
      <div role="button" tabIndex={0} className="lab-card-main" onClick={onOpen} aria-label={`${o.code} ${o.patient_name}`}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
        <div className="lab-card-top">
          <span className="num code">{o.code}</span>
          {o.priority === 'urgent' && <span className="badge urgent">! {t('labUrgent')}</span>}
          {o.late && <span className="badge late">⚠ +{o.days_late}</span>}
          {o.fit_soon_not_received && <span className="badge late">◷ {t('labFitSoonShort')}</span>}
          {o.attempt > 1 && <span className="badge">⟲ {o.attempt}</span>}
        </div>
        <strong className="lab-card-patient">{o.patient_name}</strong>
        <div className="lab-card-work"><span aria-hidden>{WORK_ICON[o.work_type]}</span> {o.title} · <span className="num">{teethText(o, t)}</span></div>
        <div className="muted small">
          {o.lab_name || t('labNoLab')}{o.due_on && <> · {t('labDue')} <span className="num">{o.due_on}</span></>}
          {o.shades.length > 0 && <> · <span className="num">{o.shades.join('/')}</span></>}
        </div>
        <div className="lab-progress" aria-hidden><span style={{ width: `${progress(o.status)}%`, background: STATUS_COLOR[o.status] }} /></div>
      </div>
      {next.length > 0 && (
        <div className="lab-card-actions">
          {next.slice(0, 2).map((s) => (
            <button key={s} type="button" className="btn small ghost" onClick={() => onMove(s)} title={t(statusLabel(s))}>
              {STATUS_ICON[s]} {t(`labGo_${s}` as never)}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

function OrderTable({ orders, onOpen }: { orders: LabOrder[]; onOpen: (id: number) => void }) {
  const { t } = useLang();
  const [sort, setSort] = useState<{ key: keyof LabOrder; dir: 1 | -1 }>({ key: 'number', dir: -1 });
  const sorted = [...orders].sort((a, b) => String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''), undefined, { numeric: true }) * sort.dir);
  const th = (key: keyof LabOrder, label: string) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="sort" onClick={() => setSort({ key, dir: sort.key === key ? (sort.dir === 1 ? -1 : 1) : 1 })}>
        {label}{sort.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button></th>
  );
  if (!orders.length) return <p className="muted">{t('labNone')}</p>;
  return (
    <div className="table-wrap">
      <table className="table lab-table">
        <thead><tr>{th('number', t('labNumber'))}{th('patient_name', t('patient'))}{th('title', t('labWork'))}<th>{t('labTeeth')}</th>
          {th('lab_name', t('labLab'))}{th('doctor_name', t('doctor'))}{th('status', t('status'))}{th('due_on', t('labDue'))}</tr></thead>
        <tbody>{sorted.map((o) => (
          <tr key={o.id} className={o.late ? 'late' : ''} onClick={() => onOpen(o.id)} tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter') onOpen(o.id); }}>
            <td className="num">{o.code}{o.priority === 'urgent' && ' !'}</td><td>{o.patient_name}</td>
            <td>{WORK_ICON[o.work_type]} {o.title}</td><td className="num">{teethText(o, t)}</td><td>{o.lab_name || '—'}</td>
            <td>{o.doctor_name || '—'}</td>
            <td><span className="lab-status" style={{ color: STATUS_COLOR[o.status] }}>{STATUS_ICON[o.status]} {t(statusLabel(o.status))}</span>
              {o.late && <span className="badge late"> ⚠ +{o.days_late}</span>}</td>
            <td className="num">{o.due_on ?? '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** Month view of expected delivery dates (and booked try-ins). */
function LabCalendar({ orders, tz, onOpen }: { orders: LabOrder[]; tz: string; onOpen: (id: number) => void }) {
  const { t, lang } = useLang();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const startPad = (first.getUTCDay() + 1) % 7; // weeks start on Saturday
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(startPad).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const fitDay = (o: LabOrder) => (o.fit_at ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(o.fit_at)) : null);
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 7)); };
  const title = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, 6 + i))));
  return (
    <div className="lab-calendar">
      <div className="row"><button className="btn ghost" onClick={() => shift(-1)} aria-label={t('previous')}>‹</button>
        <strong>{title}</strong><button className="btn ghost" onClick={() => shift(1)} aria-label={t('next')}>›</button></div>
      <p className="muted small">{t('labCalendarHint')}</p>
      <div className="month-grid">
        {weekdays.map((w) => <div key={w} className="month-head">{w}</div>)}
        {cells.map((d, i) => (
          <div key={i} className={`month-cell${d === today ? ' today' : ''}${d ? '' : ' other'}`}>
            {d && <span className="num day-number">{Number(d.slice(8))}</span>}
            {d && orders.filter((o) => o.due_on === d || fitDay(o) === d).map((o) => (
              <button key={o.id} type="button" className={`cal-chip${o.late ? ' late' : ''}`} style={{ borderColor: STATUS_COLOR[o.status] }}
                onClick={() => onOpen(o.id)} title={`${o.code} · ${o.patient_name}`}>
                {fitDay(o) === d ? '◐' : STATUS_ICON[o.status]} {o.patient_name}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** On the home screen (no polling: once per visit): work that should be back for a try-in soon, and late work. */
export function LabAlertBanner({ onOpen }: { onOpen: () => void }) {
  const { t } = useLang();
  const [a, setA] = useState<LabAlerts | null>(null);
  useEffect(() => { api<LabAlerts>('lab/alerts').then(setA).catch(() => {}); }, []);
  if (!a || (!a.fit_soon_not_received.length && !a.late.length)) return null;
  return (
    <div className="lab-home-alert" role="status">
      <span>⚠ {t('labHomeAlert').replace('{soon}', String(a.fit_soon_not_received.length)).replace('{late}', String(a.late.length))}</span>
      {a.fit_soon_not_received.slice(0, 3).map((o) => <span key={o.id} className="chip">{o.patient_name} · <span className="num">{o.code}</span></span>)}
      <button className="btn small" onClick={onOpen}>{t('labOpenCenter')}</button>
    </div>
  );
}
