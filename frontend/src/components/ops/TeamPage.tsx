import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, roleLabel, useLang } from '../../i18n';
import type { Me } from '../../types';
import { Card, WsHeader } from '../workspace/Kit';

type Task = { id: number; title: string; details: string; assignee_id: number; assignee: string; due_on: string | null; priority: string;
  status: string; note: string; created_by: string; done_by: string; done_at: string | null };
type Staff = { id: number; full_name: string; role: string; active: boolean };
const can = (me: Me, p: string) => me.role === 'owner' || me.permissions.includes(p as never);

/** Team: tasks (mine, and everyone's for whoever assigns tasks) and attendance. */
export default function TeamPage({ me }: { me: Me }) {
  const { t } = useLang();
  const [tab, setTab] = useState<'tasks' | 'attendance'>('tasks');
  return (
    <div className="kw-page">
      <WsHeader title={t('navTeam')}><AttendanceButton tz={me.timezone} /></WsHeader>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>{t('teamTasks')}</button>
        <button role="tab" aria-selected={tab === 'attendance'} onClick={() => setTab('attendance')}>{t('teamAttendance')}</button>
      </div>
      {tab === 'tasks' ? <Tasks me={me} /> : <AttendanceReport me={me} />}
    </div>
  );
}

function Tasks({ me }: { me: Me }) {
  const { t } = useLang();
  const manage = can(me, 'tasks.manage');
  const [scope, setScope] = useState(manage ? 'all' : 'mine');
  const [status, setStatus] = useState('open');
  const [rows, setRows] = useState<Task[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [f, setF] = useState({ title: '', details: '', assignee_id: String(me.id), due_on: '', priority: 'normal' });
  const [error, setError] = useState('');
  const load = () => api<Task[]>(`tasks?scope=${scope}&status=${status}`).then(setRows).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [scope, status]);
  useEffect(() => { if (manage) api<Staff[]>('users').then((u) => setStaff(u.filter((x) => x.active))).catch(() => {}); }, []);
  async function act(id: number, s: string) { try { await api(`tasks/${id}/status`, { status: s }); load(); } catch (e) { setError(errorMessage(t, e)); } }
  return (
    <>
      <Card icon="tasks" title={t('teamNewTask')}>
        <form className="row start fin-expense-form" onSubmit={async (e) => {
          e.preventDefault(); setError('');
          try { await api('tasks', { ...f, assignee_id: Number(f.assignee_id), due_on: f.due_on || null }); setF({ ...f, title: '', details: '' }); load(); }
          catch (err) { setError(errorMessage(t, err)); }
        }}>
          <input className="grow" required minLength={2} placeholder={t('teamTaskTitle')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          {manage && <select value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: e.target.value })} aria-label={t('teamAssignee')}>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select>}
          <input type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} aria-label={t('teamDue')} />
          <select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="normal">{t('teamNormal')}</option><option value="high">{t('teamHigh')}</option></select>
          <button className="btn primary">{t('add')}</button>
        </form>
      </Card>
      <div className="row start">
        {manage && <select value={scope} onChange={(e) => setScope(e.target.value)}><option value="all">{t('teamAll')}</option><option value="mine">{t('teamMine')}</option></select>}
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">{t('teamOpen')}</option><option value="done">{t('teamDone')}</option><option value="">{t('all')}</option></select>
      </div>
      {error && <p className="alert">{error}</p>}
      <Card icon="tasks" title={t('teamTasks')} count={rows.length} empty={rows.length ? false : t('teamNoTasks')}>
        <ul className="kw-list">{rows.map((x) => (
          <li key={x.id} className="row start">
            <input type="checkbox" checked={x.status === 'done'} disabled={x.status === 'cancelled'} onChange={(e) => act(x.id, e.target.checked ? 'done' : 'open')} aria-label={t('teamDone')} />
            <span className={`grow ${x.status !== 'open' ? 'muted' : ''}`}>{x.priority === 'high' && <span className="badge urgent">!</span>} {x.title}
              {scope === 'all' && <span className="muted small"> · {x.assignee}</span>}</span>
            {x.due_on && <span className={`num small ${x.status === 'open' && x.due_on < new Date().toLocaleDateString('en-CA') ? 'due' : 'muted'}`}>{x.due_on}</span>}
            {x.status === 'done' && <span className="muted small">✓ {x.done_by}</span>}
            {manage && x.status === 'open' && <button className="btn small ghost" onClick={() => act(x.id, 'cancelled')}>{t('teamCancel')}</button>}
          </li>))}</ul>
      </Card>
    </>
  );
}

type Att = { day: string; record: { check_in: string | null; check_out: string | null; hours: number | null } | null };

/** Check in / check out for the person signed in. */
export function AttendanceButton({ tz }: { tz: string }) {
  const { t } = useLang();
  const [a, setA] = useState<Att | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Att>('attendance/me').then(setA).catch(() => {}); }, []);
  if (!a) return null;
  const inside = a.record?.check_in && !a.record?.check_out;
  const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }) : '');
  return (
    <span className="att-btn">
      {a.record?.check_in && <span className="muted small">{t('attIn')} <span className="num">{time(a.record.check_in)}</span>{a.record.check_out && <> · {t('attOut')} <span className="num">{time(a.record.check_out)}</span></>}</span>}
      <button className={`btn small ${inside ? 'ghost' : 'primary'}`} onClick={async () => {
        setError('');
        try { setA(await api<Att>(`attendance/check?action=${a.record?.check_in ? 'out' : 'in'}`, {})); } catch (e) { setError(errorMessage(t, e)); }
      }}>{a.record?.check_in ? t('attCheckOut') : t('attCheckIn')}</button>
      {error && <span className="alert small">{error}</span>}
    </span>
  );
}

type Report = { from: string; to: string; summary: { user_id: number; name: string; role: string; days_present: number; days_absent: number; days_leave: number; hours: number; open_days: number }[];
  rows: { user_id: number; name: string; day: string; check_in: string | null; check_out: string | null; hours: number | null; status: string; note: string; edited: boolean }[] };

function AttendanceReport({ me }: { me: Me }) {
  const { t } = useLang();
  const today = new Date().toLocaleDateString('en-CA');
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const [r, setR] = useState<Report | null>(null);
  const [fix, setFix] = useState({ user_id: '', day: today, status: 'present', check_in: '', check_out: '', note: '' });
  const [error, setError] = useState('');
  const load = () => api<Report>(`attendance?date_from=${from}&date_to=${to}`).then(setR).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [from, to]);
  const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: me.timezone, hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
  return (
    <div className="kw-page print-scope">
      <div className="row start no-print fin-period">
        <label>{t('from')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>{t('to')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn" onClick={() => window.print()}>{t('print')}</button>
      </div>
      {error && <p className="alert">{error}</p>}
      {r && <Card icon="patients" title={t('attSummary')}>
        <table className="fin-table"><thead><tr><th>{t('name')}</th><th className="num">{t('attPresent')}</th><th className="num">{t('attAbsent')}</th><th className="num">{t('attLeave')}</th><th className="num">{t('attHours')}</th><th className="num">{t('attOpenDays')}</th></tr></thead>
          <tbody>{r.summary.map((s) => <tr key={s.user_id}><td>{s.name} <span className="muted small">· {roleLabel(t, s.role)}</span></td><td className="num">{s.days_present}</td>
            <td className="num">{s.days_absent}</td><td className="num">{s.days_leave}</td><td className="num">{s.hours}</td><td className="num">{s.open_days || ''}</td></tr>)}</tbody></table>
      </Card>}
      {r && <Card icon="calendar" title={t('attDays')} empty={r.rows.length ? false : t('wsNothing')}>
        <table className="fin-table"><thead><tr><th>{t('date')}</th><th>{t('name')}</th><th>{t('attIn')}</th><th>{t('attOut')}</th><th className="num">{t('attHours')}</th><th>{t('status')}</th></tr></thead>
          <tbody>{r.rows.map((x, i) => <tr key={i}><td className="num">{x.day}</td><td>{x.name}</td><td className="num">{time(x.check_in)}</td><td className="num">{time(x.check_out)}</td>
            <td className="num">{x.hours ?? ''}</td><td>{t(`att_${x.status}` as never)}{x.edited && <span className="muted small" title={x.note}> ✎ {x.note}</span>}</td></tr>)}</tbody></table>
      </Card>}
      {me.role === 'owner' && r && (
        <Card icon="settings" title={t('attFix')}>
          <form className="row start fin-expense-form no-print" onSubmit={async (e) => {
            e.preventDefault(); setError('');
            try { await api('attendance/fix', { ...fix, user_id: Number(fix.user_id), check_in: fix.check_in || null, check_out: fix.check_out || null }); load(); }
            catch (err) { setError(errorMessage(t, err)); }
          }}>
            <select required value={fix.user_id} onChange={(e) => setFix({ ...fix, user_id: e.target.value })}><option value="">{t('name')}</option>
              {r.summary.map((s) => <option key={s.user_id} value={s.user_id}>{s.name}</option>)}</select>
            <input type="date" value={fix.day} max={today} onChange={(e) => setFix({ ...fix, day: e.target.value })} />
            <select value={fix.status} onChange={(e) => setFix({ ...fix, status: e.target.value })}>{['present', 'absent', 'leave'].map((s) => <option key={s} value={s}>{t(`att_${s}` as never)}</option>)}</select>
            {fix.status === 'present' && <><input type="time" value={fix.check_in} onChange={(e) => setFix({ ...fix, check_in: e.target.value })} aria-label={t('attIn')} />
              <input type="time" value={fix.check_out} onChange={(e) => setFix({ ...fix, check_out: e.target.value })} aria-label={t('attOut')} /></>}
            <input className="grow" required minLength={3} placeholder={t('invReason')} value={fix.note} onChange={(e) => setFix({ ...fix, note: e.target.value })} />
            <button className="btn">{t('save')}</button>
          </form>
          <p className="muted small">{t('attFixHint')}</p>
        </Card>
      )}
    </div>
  );
}
