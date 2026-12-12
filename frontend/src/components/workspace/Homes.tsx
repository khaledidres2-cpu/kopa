// Role workspaces built from the shared kit: owner (executive), reception (panel above the live day), assistant,
// plus the notification centre. All read the one /api/workspace answer — fetched when the screen opens, never polled.
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { roleLabel, useLang, type TextKey } from '../../i18n';
import { zoned, minutesToHHMM } from '../../lib/clinicTime';
import type { Me } from '../../types';
import { useMoney } from '../finance/shared';
import { AttendanceButton } from '../ops/TeamPage';
import { Card, Icon, Kpi, RecentActions, SidePanel, WsHeader, type IconName } from './Kit';

type Row = { patient_id: number; patient_name: string; title: string };
type LabRow = { id: number; code: string; title: string; patient_id: number; patient_name: string; status: string; due_on: string | null; fit_at: string | null };
export type Workspace = {
  role: string; today: string;
  visits: Record<'total' | 'not_arrived' | 'waiting' | 'in_room' | 'at_reception' | 'completed' | 'no_show' | 'cancelled', number>;
  rooms: { id: number; name: string; doctor: string; busy: boolean; status: string; queue_number: number | null; waiting: number }[];
  doctors?: { id: number; name: string; total: number; done: number; in_room: boolean }[];
  current?: { appointment_id: number; patient_id: number; patient_name: string; doctor: string; status: string; started: string | null } | null;
  next?: { patient_id: number; patient_name: string; start: string; doctor: string; status: string }[];
  consents?: Row[]; followups?: (Row & { due: string })[];
  lab_late?: LabRow[]; lab_fit_soon?: LabRow[]; lab_drafts?: LabRow[];
  plans_waiting?: number; plans_waiting_list?: (Row & { since: string })[];
  clinic?: { patients: number; new_today: number; staff: Record<string, number>; storage_used: number; storage_quota: number; subscription_until: string | null };
  recent: { action: string; by: string; at: string }[];
  inventory?: Record<'low' | 'expiring' | 'expired' | 'shortage', { id: number; name: string; stock: string; unit: string }[]>;
  my_tasks?: { id: number; title: string; due_on: string | null; priority: string }[];
  attendance?: { checked_in: boolean; checked_out: boolean };
  crm?: { booking_requests: number; leads_due: { id: number; name: string }[]; rating_avg: number | null; ratings: number };
  finance?: { collected_today: string; payments_today: number; pending_count: number; pending_sum: string; overdue_installments: number };
};
export type Go = {
  page: (p: 'calendar' | 'patients' | 'lab' | 'reports' | 'users' | 'permissions' | 'settings' | 'library' | 'inventory' | 'team') => void;
  patient: (id: number, tab?: string) => void;
  lab: (id: number) => void;
  finance: (tab?: string) => void;
  growth: (tab?: string) => void;
};

export function useWorkspace(reloadKey: unknown) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { api<Workspace>('workspace').then((w) => { setWs(w); setFailed(false); }).catch(() => setFailed(true)); }, [reloadKey]);
  return { ws, failed };
}

/** A clickable list used by every workspace: patient-linked rows open the right tab of the file. */
function Rows({ rows, onOpen, meta }: { rows: Row[]; onOpen: (r: Row) => void; meta?: (r: Row) => string }) {
  return (
    <ul className="kw-list">{rows.map((r, i) => (
      <li key={i}><button type="button" className="link" onClick={() => onOpen(r)}><strong>{r.patient_name}</strong></button> · {r.title}
        {meta && <span className="muted small num"> · {meta(r)}</span>}</li>
    ))}</ul>
  );
}
function LabRows({ rows, go, tz }: { rows: LabRow[]; go: Go; tz: string }) {
  const { t } = useLang();
  return (
    <ul className="kw-list">{rows.map((o) => (
      <li key={o.id}><button type="button" className="link num" onClick={() => go.lab(o.id)}>{o.code}</button> {o.title} · {o.patient_name}
        <span className="muted small"> · {t(`lab_${o.status}` as TextKey)}{o.fit_at && <> · {t('labFit')} <span className="num">{zoned(o.fit_at, tz).date.slice(5)} {minutesToHHMM(zoned(o.fit_at, tz).minutes)}</span></>}
        {!o.fit_at && o.due_on && <> · <span className="num">{o.due_on}</span></>}</span></li>
    ))}</ul>
  );
}

function RoomsCard({ ws }: { ws: Workspace }) {
  const { t } = useLang();
  return (
    <Card icon="room" title={t('wsRooms')} count={ws.rooms.length} empty={ws.rooms.length ? false : t('noRoomsYet')}>
      <div className="kw-rooms">{ws.rooms.map((r) => (
        <div key={r.id} className={`kw-room ${r.busy ? 'busy' : 'free'}`}>
          <strong>{r.name}</strong>
          <span className="small muted">{r.doctor || t('noDoctor')}</span>
          <span className="small">{r.busy ? <>{t('wsBusy')} <span className="num">#{r.queue_number ?? '—'}</span></> : t('wsFree')}
            {r.waiting > 0 && <> · {t('waiting')} <span className="num">{r.waiting}</span></>}</span>
        </div>
      ))}</div>
    </Card>
  );
}

const bytes = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;

/** Owner executive workspace. Every figure opens what it counts. */
export function OwnerHome({ me, go }: { me: Me; go: Go }) {
  const { t, lang } = useLang();
  const money = useMoney();
  const { ws, failed } = useWorkspace(0);
  const [list, setList] = useState<'plans' | 'consents' | 'followups' | 'late' | null>(null);
  if (!ws) return <p className="muted">{failed ? t('wsFailed') : t('loading')}</p>;
  const c = ws.clinic!;
  const v = ws.visits;
  const fmtDay = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const usedPct = c.storage_quota ? Math.round((100 * c.storage_used) / c.storage_quota) : 0;
  const alerts: { icon: IconName; text: string; tone: string; open: () => void }[] = [];
  if (ws.lab_late?.length) alerts.push({ icon: 'lab', tone: 'bad', text: t('wsAlertLabLate').replace('{n}', String(ws.lab_late.length)), open: () => setList('late') });
  if (ws.followups?.length) alerts.push({ icon: 'clock', tone: 'warn', text: t('wsAlertFollow').replace('{n}', String(ws.followups.length)), open: () => setList('followups') });
  if (ws.plans_waiting) alerts.push({ icon: 'plans', tone: 'warn', text: t('wsAlertPlans').replace('{n}', String(ws.plans_waiting)), open: () => setList('plans') });
  if (usedPct >= 80) alerts.push({ icon: 'files', tone: 'warn', text: t('wsAlertStorage').replace('{n}', String(usedPct)), open: () => go.page('settings') });
  if (ws.finance?.pending_count) alerts.push({ icon: 'shield', tone: 'warn', text: t('wsAlertTransfers').replace('{n}', String(ws.finance.pending_count)), open: () => go.finance('verify') });
  if (ws.finance?.overdue_installments) alerts.push({ icon: 'calendar', tone: 'warn', text: t('wsAlertInstallments').replace('{n}', String(ws.finance.overdue_installments)), open: () => go.finance('installments') });
  const inv = ws.inventory;
  if (inv && (inv.low.length || inv.expired.length)) alerts.push({ icon: 'grid', tone: 'bad', text: t('wsAlertStock').replace('{n}', String(inv.low.length + inv.expired.length)), open: () => go.page('inventory') });
  if (inv?.expiring.length) alerts.push({ icon: 'clock', tone: 'warn', text: t('wsAlertExpiring').replace('{n}', String(inv.expiring.length)), open: () => go.page('inventory') });
  if (ws.crm?.booking_requests) alerts.push({ icon: 'calendar', tone: 'warn', text: t('wsAlertRequests').replace('{n}', String(ws.crm.booking_requests)), open: () => go.growth('requests') });
  if (ws.rooms.some((r) => !r.doctor)) alerts.push({ icon: 'room', tone: 'info', text: t('wsAlertRoomNoDoctor'), open: () => go.page('users') });

  return (
    <div className="kw-page">
      <WsHeader title={t('wsOwnerTitle')} sub={`${me.clinic} · ${fmtDay.format(new Date())}`}><AttendanceButton tz={me.timezone} /></WsHeader>
      <div className="kw-kpis">
        <Kpi icon="patients" label={t('wsKpiPatients')} value={c.patients} onClick={() => go.page('patients')} />
        <Kpi icon="newPatient" label={t('wsKpiNewToday')} value={c.new_today} onClick={() => go.page('patients')} />
        <Kpi icon="calendar" label={t('csKpiToday')} value={v.total} onClick={() => go.page('calendar')} />
        <Kpi icon="clock" label={t('waiting')} value={v.waiting} tone={v.waiting > 5 ? 'warn' : ''} onClick={() => go.page('calendar')} />
        <Kpi icon="done" label={t('csKpiDone')} value={v.completed} tone="good" onClick={() => go.page('calendar')} />
        <Kpi icon="plans" label={t('csKpiPlansWaiting')} value={ws.plans_waiting ?? 0} onClick={() => setList('plans')} />
        <Kpi icon="lab" label={t('wsKpiLabLate')} value={ws.lab_late?.length ?? 0} tone={ws.lab_late?.length ? 'bad' : ''} onClick={() => setList('late')} />
        {ws.finance && <Kpi icon="done" label={t('finCollectedToday')} value={money(ws.finance.collected_today)} tone="good" onClick={() => go.finance('daily')} />}
        {ws.finance && <Kpi icon="shield" label={t('finTabVerify')} value={ws.finance.pending_count} tone={ws.finance.pending_count ? 'warn' : ''} onClick={() => go.finance('verify')} />}
        {ws.crm && <Kpi icon="done" label={t('crmAvgRating30')} value={ws.crm.rating_avg !== null ? `${ws.crm.rating_avg} ★` : '—'} onClick={() => go.growth('ratings')} />}
        <Kpi icon="reports" label={t('navReports')} value="↗" onClick={() => go.page('reports')} />
      </div>
      <div className="kw-grid">
        <Card icon="alert" title={t('wsAdminAlerts')} count={alerts.length} empty={alerts.length ? false : t('wsAllClear')} className="span2">
          <ul className="kw-alerts">{alerts.map((a, i) => (
            <li key={i} className={a.tone}><button type="button" onClick={a.open}><Icon name={a.icon} /> {a.text}</button></li>
          ))}</ul>
        </Card>
        <RoomsCard ws={ws} />
        <MyWorkCards ws={ws} go={go} />
        <Card icon="doctor" title={t('wsDoctors')} count={ws.doctors?.length} empty={ws.doctors?.length ? false : t('wsNoDoctors')}>
          <ul className="kw-list">{ws.doctors?.map((d) => (
            <li key={d.id}><span className={`dot ${d.in_room ? 'busy' : 'free'}`} /> <strong>{d.name}</strong>
              <span className="muted small num"> · {d.done}/{d.total} {t('wsVisits')}</span></li>
          ))}</ul>
        </Card>
        <Card icon="patients" title={t('navUsers')} action={{ label: t('csOpen'), onClick: () => go.page('users') }}>
          <ul className="kw-chips">{Object.entries(c.staff).map(([r, n]) => <li key={r}>{roleLabel(t, r)} <span className="num">{n}</span></li>)}</ul>
          <div className="row start kw-links">
            <button className="btn small ghost" onClick={() => go.page('permissions')}><Icon name="shield" size={15} /> {t('navPermissions')}</button>
            <button className="btn small ghost" onClick={() => go.page('settings')}><Icon name="settings" size={15} /> {t('navSettings')}</button>
          </div>
        </Card>
        <Card icon="gauge" title={t('wsSystem')}>
          <ul className="kw-list">
            <li>{t('wsStorage')}: <span className="num">{bytes(c.storage_used)} / {bytes(c.storage_quota)}</span>
              <span className="bar small-bar"><span style={{ width: `${Math.min(usedPct, 100)}%` }} /></span></li>
            {c.subscription_until && <li>{t('wsSubUntil')}: <span className="num">{c.subscription_until}</span></li>}
            <li className="muted small">{t('wsBackupNote')}</li>
          </ul>
        </Card>
        <RecentActions rows={ws.recent} />
      </div>

      {list && (
        <SidePanel title={t(({ plans: 'csKpiPlansWaiting', consents: 'wsConsents', followups: 'wsFollowups', late: 'wsKpiLabLate' } as const)[list])}
          icon={list === 'late' ? 'lab' : 'tasks'} onClose={() => setList(null)}>
          {list === 'late' ? (ws.lab_late?.length ? <LabRows rows={ws.lab_late} go={go} tz={me.timezone} /> : <p className="kw-empty">{t('wsNothing')}</p>)
            : (() => {
              const rows: Row[] = (list === 'plans' ? ws.plans_waiting_list : list === 'consents' ? ws.consents : ws.followups) ?? [];
              const tab = list === 'plans' ? 'plans' : list === 'consents' ? 'consents' : 'timeline';
              return rows.length ? <Rows rows={rows} onOpen={(r) => go.patient(r.patient_id, tab)} /> : <p className="kw-empty">{t('wsNothing')}</p>;
            })()}
        </SidePanel>
      )}
    </div>
  );
}

/** Reception: follow-up lists above the live day (TodayPage already shows the day's figures and rooms; the top bar
 *  holds New patient / New appointment / search). No medical details. */
export function ReceptionPanel({ me, go, reloadKey }: { me: Me; go: Go; reloadKey: unknown }) {
  const { t } = useLang();
  const { ws } = useWorkspace(reloadKey);
  return (
    <div className="kw-page reception-kw">
      <WsHeader title={t('wsReceptionTitle')}><AttendanceButton tz={me.timezone} /></WsHeader>
      {ws && (
        <div className="kw-grid three">
          <Card icon="consents" title={t('wsConsents')} count={ws.consents?.length ?? 0} empty={ws.consents?.length ? false : t('wsNoConsents')}>
            <Rows rows={ws.consents ?? []} onOpen={(r) => go.patient(r.patient_id, 'consents')} />
          </Card>
          <Card icon="clock" title={t('wsFollowups')} count={ws.followups?.length ?? 0} empty={ws.followups?.length ? false : t('wsNoFollowups')}>
            <Rows rows={ws.followups ?? []} onOpen={(r) => go.patient(r.patient_id)} meta={(r) => (r as Row & { due: string }).due} />
          </Card>
          <MyWorkCards ws={ws} go={go} />
          {ws.crm && (
            <Card icon="calendar" title={t('crmRequests')} count={ws.crm.booking_requests} empty={ws.crm.booking_requests ? false : t('crmNoRequests')}
              action={ws.crm.booking_requests ? { label: t('csOpen'), onClick: () => go.growth('requests') } : undefined}>
              <p className="small">{t('wsRequestsWaiting').replace('{n}', String(ws.crm.booking_requests))}</p>
            </Card>
          )}
          {ws.crm && (
            <Card icon="patients" title={t('wsLeadsDue')} count={ws.crm.leads_due.length} empty={ws.crm.leads_due.length ? false : t('wsNoLeadsDue')}
              action={{ label: t('csOpen'), onClick: () => go.growth('leads') }}>
              <ul className="kw-list">{ws.crm.leads_due.map((l) => <li key={l.id}>{l.name}</li>)}</ul>
            </Card>
          )}
          {me.permissions.includes('lab.view' as never) && (
            <Card icon="lab" title={t('wsLabForVisits')} count={(ws.lab_fit_soon?.length ?? 0) + (ws.lab_late?.length ?? 0)}
              empty={ws.lab_fit_soon?.length || ws.lab_late?.length ? false : t('wsNoLabSoon')}>
              <LabRows rows={[...(ws.lab_late ?? []), ...(ws.lab_fit_soon ?? [])]} go={go} tz={me.timezone} />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

/** Assistant: the patient their doctor is with, what comes next, and what to prepare. No clinical approvals here. */
export function AssistantHome({ me, go }: { me: Me; go: Go }) {
  const { t } = useLang();
  const [tick, setTick] = useState(0);
  const { ws, failed } = useWorkspace(tick);
  useEffect(() => { const id = setInterval(() => setTick((n) => n + 1), 30000); return () => clearInterval(id); }, []); // light refresh
  if (!ws) return <p className="muted">{failed ? t('wsFailed') : t('loading')}</p>;
  const time = (iso: string) => minutesToHHMM(zoned(iso, me.timezone).minutes);
  return (
    <div className="kw-page">
      <WsHeader title={t('wsAssistantTitle')} sub={me.full_name}><AttendanceButton tz={me.timezone} /></WsHeader>
      <div className="kw-kpis">
        <Kpi icon="calendar" label={t('csKpiToday')} value={ws.visits.total} onClick={() => go.page('calendar')} />
        <Kpi icon="clock" label={t('waiting')} value={ws.visits.waiting} />
        <Kpi icon="done" label={t('csKpiDone')} value={ws.visits.completed} tone="good" />
        <Kpi icon="consents" label={t('wsConsents')} value={ws.consents?.length ?? 0} tone={ws.consents?.length ? 'warn' : ''} />
      </div>
      <div className="kw-grid">
        <Card icon="doctor" title={t('wsNowWith')} empty={ws.current ? false : t('wsNoCurrent')} className="span2">
          {ws.current && (
            <div className="row start">
              <button className="link cs-name" onClick={() => go.patient(ws.current!.patient_id)}>{ws.current.patient_name}</button>
              <span className="muted">{t('doctor')}: {ws.current.doctor}</span>
              <span className="badge">{t(ws.current.status as TextKey)}</span>
              {ws.current.started && <span className="muted small num">{time(ws.current.started)}</span>}
            </div>
          )}
        </Card>
        <Card icon="calendar" title={t('wsNextSessions')} count={ws.next?.length} empty={ws.next?.length ? false : t('csNoneLeft')}>
          <ul className="kw-list">{ws.next?.map((a, i) => (
            <li key={i}><span className="num">{time(a.start)}</span> <button className="link" onClick={() => go.patient(a.patient_id)}><strong>{a.patient_name}</strong></button>
              <span className="muted small"> · {a.doctor} · {t(a.status as TextKey)}</span></li>
          ))}</ul>
        </Card>
        <Card icon="consents" title={t('wsConsents')} count={ws.consents?.length ?? 0} empty={ws.consents?.length ? false : t('wsNoConsents')}>
          <Rows rows={ws.consents ?? []} onOpen={(r) => go.patient(r.patient_id, 'consents')} />
        </Card>
        {me.permissions.includes('lab.view' as never) && (
          <Card icon="lab" title={t('wsLabForVisits')} empty={ws.lab_fit_soon?.length || ws.lab_late?.length ? false : t('wsNoLabSoon')}>
            <LabRows rows={[...(ws.lab_late ?? []), ...(ws.lab_fit_soon ?? [])]} go={go} tz={me.timezone} />
          </Card>
        )}
        <RoomsCard ws={ws} />
        <MyWorkCards ws={ws} go={go} />
        <RecentActions rows={ws.recent} />
      </div>
    </div>
  );
}

/** Unified notification centre: one bell, refreshed when the person changes screen (no polling). */
export function NotificationBell({ me, go, reloadKey }: { me: Me; go: Go; reloadKey: unknown }) {
  const { t } = useLang();
  const { ws } = useWorkspace(reloadKey);
  const [open, setOpen] = useState(false);
  type Note = { key: string; icon: IconName; text: string; open: () => void };
  const notes: Note[] = [];
  ws?.lab_late?.forEach((o) => notes.push({ key: `ll${o.id}`, icon: 'lab', text: `${t('wsKpiLabLate')}: ${o.code} · ${o.patient_name}`, open: () => go.lab(o.id) }));
  ws?.lab_fit_soon?.forEach((o) => notes.push({ key: `lf${o.id}`, icon: 'lab', text: `${t('labFit')}: ${o.code} · ${o.patient_name}`, open: () => go.lab(o.id) }));
  ws?.lab_drafts?.forEach((o) => notes.push({ key: `ld${o.id}`, icon: 'lab', text: `${t('labAlertDrafts')}: ${o.code} · ${o.patient_name}`, open: () => go.lab(o.id) }));
  ws?.followups?.forEach((r, i) => notes.push({ key: `f${i}`, icon: 'clock', text: `${t('wsFollowups')}: ${r.patient_name} · ${r.title}`, open: () => go.patient(r.patient_id) }));
  ws?.consents?.forEach((r, i) => notes.push({ key: `c${i}`, icon: 'consents', text: `${t('wsConsents')}: ${r.patient_name} · ${r.title}`, open: () => go.patient(r.patient_id, 'consents') }));
  if (ws?.finance?.pending_count && (me.role === 'owner' || me.permissions.includes('finance.verify' as never)))
    notes.push({ key: 'fv', icon: 'shield', text: t('wsAlertTransfers').replace('{n}', String(ws.finance.pending_count)), open: () => go.finance('verify') });
  if (ws?.finance?.overdue_installments)
    notes.push({ key: 'fi', icon: 'calendar', text: t('wsAlertInstallments').replace('{n}', String(ws.finance.overdue_installments)), open: () => go.finance('installments') });
  ws?.my_tasks?.forEach((x) => notes.push({ key: `t${x.id}`, icon: 'tasks', text: `${t('wsMyTasks')}: ${x.title}`, open: () => go.page('team') }));
  if (ws?.inventory && (ws.inventory.low.length || ws.inventory.expired.length))
    notes.push({ key: 'st', icon: 'grid', text: t('wsAlertStock').replace('{n}', String(ws.inventory.low.length + ws.inventory.expired.length)), open: () => go.page('inventory') });
  if (ws?.crm?.booking_requests) notes.push({ key: 'br', icon: 'calendar', text: t('wsAlertRequests').replace('{n}', String(ws.crm.booking_requests)), open: () => go.growth('requests') });
  if (ws?.crm?.leads_due.length) notes.push({ key: 'ld', icon: 'patients', text: `${t('wsLeadsDue')}: ${ws.crm.leads_due.length}`, open: () => go.growth('leads') });
  if (me.role !== 'owner') ws?.plans_waiting_list?.forEach((r, i) => notes.push({ key: `p${i}`, icon: 'plans', text: `${t('csKpiPlansWaiting')}: ${r.patient_name}`, open: () => go.patient(r.patient_id, 'plans') }));
  return (
    <>
      <button className="btn ghost light bell" onClick={() => setOpen(true)} aria-label={t('wsNotifications')} title={t('wsNotifications')}>
        <Icon name="bell" />{notes.length > 0 && <span className="bell-count num">{notes.length > 99 ? '99+' : notes.length}</span>}
      </button>
      {open && (
        <SidePanel title={t('wsNotifications')} icon="bell" onClose={() => setOpen(false)}>
          {notes.length === 0 ? <p className="kw-empty">{t('wsAllClear')}</p> : (
            <ul className="kw-alerts">{notes.map((n) => (
              <li key={n.key}><button type="button" onClick={() => { setOpen(false); n.open(); }}><Icon name={n.icon} /> {n.text}</button></li>
            ))}</ul>
          )}
        </SidePanel>
      )}
    </>
  );
}

/** Accountant: money first — today's takings, transfers to verify, overdue instalments, then quick ways in. */
export function AccountantHome({ me, go }: { me: Me; go: Go }) {
  const { t } = useLang();
  const money = useMoney();
  const { ws, failed } = useWorkspace(0);
  if (!ws) return <p className="muted">{failed ? t('wsFailed') : t('loading')}</p>;
  const f = ws.finance;
  const can = (p: string) => me.permissions.includes(p as never);
  return (
    <div className="kw-page">
      <WsHeader title={t('wsAccountantTitle')} sub={me.full_name}><AttendanceButton tz={me.timezone} /></WsHeader>
      {f && (
        <div className="kw-kpis">
          <Kpi icon="done" label={t('finCollectedToday')} value={money(f.collected_today)} tone="good" onClick={can('finance.reports') ? () => go.finance('daily') : undefined} />
          <Kpi icon="activity" label={t('finPaymentsToday')} value={f.payments_today} onClick={() => go.finance('payments')} />
          <Kpi icon="shield" label={t('finTabVerify')} value={f.pending_count} tone={f.pending_count ? 'warn' : ''} hint={money(f.pending_sum)}
            onClick={can('finance.verify') ? () => go.finance('verify') : undefined} />
          <Kpi icon="calendar" label={t('finOverdueInstallments')} value={f.overdue_installments} tone={f.overdue_installments ? 'bad' : ''} onClick={() => go.finance('installments')} />
        </div>
      )}
      <div className="kw-grid">
        <Card icon="grid" title={t('wsQuickAccess')}>
          <div className="row start kw-links">
            <button className="btn small" onClick={() => go.finance('invoices')}><Icon name="doc" size={15} /> {t('finInvoices')}</button>
            {can('finance.reports') && <button className="btn small" onClick={() => go.finance('reports')}><Icon name="reports" size={15} /> {t('finTabReports')}</button>}
            {can('finance.reports') && <button className="btn small" onClick={() => go.finance('shares')}><Icon name="doctor" size={15} /> {t('finTabShares')}</button>}
            {can('finance.expenses') && <button className="btn small" onClick={() => go.finance('expenses')}><Icon name="tasks" size={15} /> {t('finTabExpenses')}</button>}
            {can('lab.costs') && <button className="btn small" onClick={() => go.page('lab')}><Icon name="lab" size={15} /> {t('navLab')}</button>}
          </div>
        </Card>
        <MyWorkCards ws={ws} go={go} />
        <RecentActions rows={ws.recent} />
      </div>
    </div>
  );
}

/** Shared by every home: my open tasks (and stock alerts when the person may see stock). */
export function MyWorkCards({ ws, go }: { ws: Workspace; go: Go }) {
  const { t } = useLang();
  const inv = ws.inventory;
  const stock = inv ? [...inv.expired, ...inv.low, ...inv.expiring] : [];
  return (
    <>
      <Card icon="tasks" title={t('wsMyTasks')} count={ws.my_tasks?.length ?? 0} empty={ws.my_tasks?.length ? false : t('teamNoTasks')}
        action={{ label: t('csOpen'), onClick: () => go.page('team') }}>
        <ul className="kw-list">{ws.my_tasks?.map((x) => <li key={x.id}>{x.priority === 'high' && <span className="badge urgent">!</span>} {x.title}
          {x.due_on && <span className="muted small num"> · {x.due_on}</span>}</li>)}</ul>
      </Card>
      {inv && (
        <Card icon="grid" title={t('wsStock')} count={stock.length} empty={stock.length ? false : t('wsStockOk')} action={{ label: t('csOpen'), onClick: () => go.page('inventory') }}>
          <ul className="kw-list">{[...new Map(stock.map((x) => [x.id, x])).values()].slice(0, 8).map((x) => (
            <li key={x.id}>{x.name} · <span className="num">{Number(x.stock)}</span> {x.unit}
              {inv.expired.some((e) => e.id === x.id) ? <span className="badge inv-expired">{t('inv_expired')}</span>
                : inv.expiring.some((e) => e.id === x.id) ? <span className="badge inv-expiring">{t('inv_expiring')}</span> : <span className="badge inv-low">{t('inv_low')}</span>}</li>))}</ul>
        </Card>
      )}
    </>
  );
}
