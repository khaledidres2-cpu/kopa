import { Fragment, useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import { api, ApiError } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import { loadTemplates } from '../../lib/whatsapp';
import { localDay } from '../finance/shared';
import type { Doctor, Me, Room } from '../../types';
import { Card, Kpi, SidePanel, WsHeader } from '../workspace/Kit';
import WhatsAppButton from './WhatsAppButton';

type Tab = 'leads' | 'requests' | 'recall' | 'ratings' | 'settings';
const STAGES = ['new', 'contacted', 'interested', 'booked', 'won', 'lost'] as const;
const SOURCES = ['walk_in', 'phone', 'whatsapp', 'facebook', 'instagram', 'tiktok', 'referral', 'website', 'online_booking', 'other'];
type Lead = { id: number; name: string; phone: string; source: string; interest: string; stage: typeof STAGES[number]; owner_id: number | null;
  owner: string; follow_up_on: string | null; lost_reason: string; patient_id: number | null; created_at: string;
  activities?: { kind: string; text: string; by: string; at: string }[] };
const can = (me: Me, p: string) => me.role === 'owner' || me.permissions.includes(p as never);
const todayLocal = () => new Date().toLocaleDateString('en-CA');

/** Growth & contact: leads board, online booking requests, recall list, ratings, and (owner) settings. */
export default function GrowthPage({ me, rooms, onOpenPatient, initialTab }: { me: Me; rooms: Room[]; onOpenPatient: (id: number, tab?: string) => void; initialTab?: string }) {
  const { t } = useLang();
  const tabs: [Tab, TextKey, boolean][] = [['leads', 'crmLeads', true], ['requests', 'crmRequests', true], ['recall', 'crmRecall', true],
    ['ratings', 'crmRatings', true], ['settings', 'crmSettings', me.role === 'owner']];
  const shown = tabs.filter((x) => x[2]);
  const [tab, setTab] = useState<Tab>((shown.find((x) => x[0] === initialTab)?.[0]) ?? 'leads');
  return (
    <div className="kw-page growth-page">
      <WsHeader title={t('navGrowth')} />
      <div className="tabs" role="tablist">
        {shown.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t(label)}</button>)}
      </div>
      {tab === 'leads' && <LeadsBoard me={me} onOpenPatient={onOpenPatient} />}
      {tab === 'requests' && <Requests me={me} rooms={rooms} onOpenPatient={onOpenPatient} />}
      {tab === 'recall' && <Recall me={me} onOpenPatient={onOpenPatient} />}
      {tab === 'ratings' && <Ratings onOpenPatient={onOpenPatient} />}
      {tab === 'settings' && <GrowthSettings />}
    </div>
  );
}

function LeadsBoard({ me, onOpenPatient }: { me: Me; onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const manage = can(me, 'crm.manage');
  const load = () => api<Lead[]>('leads').then(setLeads).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, []);
  async function move(id: number, stage: string) {
    const lead = leads.find((l) => l.id === id);
    if (!lead || lead.stage === stage) return;
    if (stage === 'won' && !lead.patient_id) { setOpen(id); setError(t('crmWonNeedsPatient')); return; }
    let reason = '';
    if (stage === 'lost') { reason = window.prompt(t('crmLostReason')) ?? ''; if (reason.trim().length < 3) return; }
    try { await api(`leads/${id}/stage`, { stage, reason }); setError(''); load(); } catch (e) { setError(errorMessage(t, e)); }
  }
  const today = todayLocal();
  return (
    <>
      <div className="row start">
        {manage && <button className="btn primary" onClick={() => setAdding(true)}>+ {t('crmNewLead')}</button>}
        <span className="muted small">{t('crmDragHint')}</span>
      </div>
      {error && <p className="alert">{error}</p>}
      <div className="kanban">
        {STAGES.map((st) => {
          const col = leads.filter((l) => l.stage === st);
          return (
            <section key={st} className={`kanban-col stage-${st} ${over === st ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(st); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); const id = Number(e.dataTransfer.getData('text/plain')); if (id) move(id, st); }}>
              <h3>{t(`lead_${st}` as TextKey)} <span className="count num">{col.length}</span></h3>
              {col.length === 0 && <p className="kw-empty small">{t('crmEmptyCol')}</p>}
              {col.map((l) => (
                <article key={l.id} className={`lead-card ${dragging === l.id ? 'dragging' : ''}`} draggable={manage}
                  onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(l.id)); e.dataTransfer.effectAllowed = 'move'; setTimeout(() => setDragging(l.id), 0); }}
                  onDragEnd={() => setDragging(null)} onClick={() => setOpen(l.id)}>
                  <strong>{l.name}</strong>
                  {l.interest && <div className="small">{l.interest}</div>}
                  <div className="small muted">{t(`src_${l.source}` as TextKey)}{l.owner && ` · ${l.owner}`}</div>
                  {l.follow_up_on && <div className={`small num ${l.follow_up_on <= today && !['won', 'lost'].includes(l.stage) ? 'due' : 'muted'}`}>⏰ {l.follow_up_on}</div>}
                </article>
              ))}
            </section>
          );
        })}
      </div>
      {adding && <LeadForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
      {open && <LeadPanel me={me} id={open} onClose={() => { setOpen(null); load(); }} onOpenPatient={onOpenPatient} />}
    </>
  );
}

function LeadForm({ lead, onClose, onSaved }: { lead?: Lead; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang();
  const [f, setF] = useState({ name: lead?.name ?? '', phone: lead?.phone ?? '', source: lead?.source ?? 'whatsapp', interest: lead?.interest ?? '',
    follow_up_on: lead?.follow_up_on ?? '', note: '' });
  const [error, setError] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try {
      await api(lead ? `leads/${lead.id}` : 'leads', { ...f, follow_up_on: f.follow_up_on || null, owner_id: lead?.owner_id ?? null });
      onSaved();
    } catch (err) { setError(errorMessage(t, err)); }
  }
  return (
    <SidePanel title={lead ? lead.name : t('crmNewLead')} icon="newPatient" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label>{t('name')}<input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>{t('phone')}<input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <label>{t('crmSource')}<select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
          {SOURCES.map((s) => <option key={s} value={s}>{t(`src_${s}` as TextKey)}</option>)}</select></label>
        <label>{t('crmInterest')}<input maxLength={200} value={f.interest} onChange={(e) => setF({ ...f, interest: e.target.value })} /></label>
        <label>{t('crmFollowUp')}<input type="date" value={f.follow_up_on} onChange={(e) => setF({ ...f, follow_up_on: e.target.value })} /></label>
        <label>{t('notes')}<input maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        {error && <p className="alert">{error}</p>}
        <button className="btn primary">{t('save')}</button>
      </form>
    </SidePanel>
  );
}

function LeadPanel({ me, id, onClose, onOpenPatient }: { me: Me; id: number; onClose: () => void; onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const [lead, setLead] = useState<Lead | null>(null);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [dupes, setDupes] = useState<{ id: number; name: string; phone: string }[] | null>(null);
  const [error, setError] = useState('');
  const manage = can(me, 'crm.manage');
  const load = () => api<Lead>(`leads/${id}`).then(setLead).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [id]);
  async function act(path: string, body: object) {
    setError('');
    try { await api(path, body); setNote(''); load(); } catch (e) { setError(errorMessage(t, e)); }
  }
  async function makePatient(confirm = false, existing?: number) {
    if (!lead) return;
    setError('');
    try {
      const pid = existing ?? (await api<{ id: number }>('patients', { name: lead.name, phone: lead.phone, referral_source: lead.source, confirm_not_duplicate: confirm })).id;
      await api(`leads/${lead.id}/link`, { patient_id: pid }); setDupes(null); load();
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: { id: number; name: string; phone: string }[] } | null) : null;
      if (d?.code === 'possible_duplicate') setDupes(d.matches ?? []); else setError(errorMessage(t, e));
    }
  }
  if (editing && lead) return <LeadForm lead={lead} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />;
  return (
    <SidePanel title={lead?.name ?? t('loading')} icon="patients" onClose={onClose}>
      {error && <p className="alert">{error}</p>}
      {lead && (
        <div className="kw-page">
          <p><span className={`badge stage-${lead.stage}`}>{t(`lead_${lead.stage}` as TextKey)}</span> · {t(`src_${lead.source}` as TextKey)}
            {lead.phone && <> · <span className="num" dir="ltr">{lead.phone}</span></>}</p>
          {lead.interest && <p>{t('crmInterest')}: {lead.interest}</p>}
          {lead.follow_up_on && <p className="small">{t('crmFollowUp')}: <span className="num">{lead.follow_up_on}</span></p>}
          {lead.lost_reason && <p className="muted">{lead.lost_reason}</p>}
          <div className="row start kw-actions">
            {lead.phone && <WhatsAppButton phone={lead.phone} kind="lead" vars={{ name: lead.name.split(' ')[0], clinic: me.clinic }} leadId={lead.id} onSent={load} />}
            {manage && <button className="btn ghost" onClick={() => act(`leads/${lead.id}/note`, { kind: 'call', text: '' })}>{t('crmLogCall')}</button>}
            {manage && <button className="btn ghost" onClick={() => setEditing(true)}>{t('edit')}</button>}
            {lead.patient_id ? <button className="btn" onClick={() => onOpenPatient(lead.patient_id!)}>{t('crmOpenPatient')}</button>
              : manage && can(me, 'patients.create') && <button className="btn primary" onClick={() => makePatient()}>{t('crmMakePatient')}</button>}
          </div>
          {dupes && (
            <div className="warning"><strong>{t('possibleDuplicate')}</strong>
              <ul>{dupes.map((d) => <li key={d.id}>{d.name} <span className="num">{d.phone}</span> <button className="btn small" onClick={() => makePatient(false, d.id)}>{t('outboxSamePatient')}</button></li>)}</ul>
              <button className="btn small" onClick={() => makePatient(true)}>{t('crmNewPersonAnyway')}</button>
            </div>
          )}
          {manage && <form className="row start" onSubmit={(e) => { e.preventDefault(); if (note.trim()) act(`leads/${lead.id}/note`, { kind: 'note', text: note }); }}>
            <input className="grow" maxLength={500} placeholder={t('crmAddNote')} value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="btn">{t('add')}</button></form>}
          <Card icon="timeline" title={t('crmHistory')} empty={lead.activities?.length ? false : t('wsNothing')}>
            <ul className="kw-list">{lead.activities?.map((a, i) => (
              <li key={i} className="small"><span className="num muted">{localDay(a.at, me.timezone)}</span> · {t(`lact_${a.kind}` as TextKey)}{a.text && `: ${a.text}`} <span className="muted">· {a.by}</span></li>
            ))}</ul>
          </Card>
        </div>
      )}
    </SidePanel>
  );
}

type Req = { id: number; name: string; phone: string; doctor_id: number | null; doctor: string; start: string; note: string; status: string; created_at: string };

function Requests({ me, rooms, onOpenPatient }: { me: Me; rooms: Room[]; onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const [rows, setRows] = useState<Req[] | null>(null);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [error, setError] = useState('');
  const [pick, setPick] = useState<Record<number, string>>({});
  const [dupes, setDupes] = useState<{ req: number; matches: { id: number; name: string; phone: string }[] } | null>(null);
  const [overlap, setOverlap] = useState<number | null>(null);
  const load = () => api<Req[]>('booking-requests').then(setRows).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); api<Doctor[]>('doctors').then(setDoctors).catch(() => {}); }, []);
  const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: me.timezone, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  async function confirm(r: Req, extra: object = {}) {
    setError('');
    const doctor = Number(pick[r.id] ?? r.doctor_id ?? doctors[0]?.id);
    const doc = doctors.find((d) => d.id === doctor);
    try {
      await api(`booking-requests/${r.id}/confirm`, { doctor_id: doctor, room_id: doc?.room_id ?? rooms[0]?.id ?? null, ...extra });
      setDupes(null); setOverlap(null); load();
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: { id: number; name: string; phone: string }[] } | null) : null;
      if (d?.code === 'possible_duplicate') setDupes({ req: r.id, matches: d.matches ?? [] });
      else if (d?.code === 'time_taken') setOverlap(r.id);
      else setError(errorMessage(t, e));
    }
  }
  return (
    <Card icon="calendar" title={t('crmRequests')} count={rows?.length} empty={rows && !rows.length ? t('crmNoRequests') : false}>
      {error && <p className="alert">{error}</p>}
      <ul className="kw-list">{rows?.map((r) => (
        <li key={r.id} className="req-row">
          <div className="row start"><strong>{r.name}</strong><span className="num muted" dir="ltr">{r.phone}</span>
            <span className="grow num">{fmt(r.start)}</span>{r.note && <span className="muted small">{r.note}</span>}</div>
          {can(me, 'crm.manage') && <div className="row start">
            <select value={pick[r.id] ?? String(r.doctor_id ?? doctors[0]?.id ?? '')} onChange={(e) => setPick({ ...pick, [r.id]: e.target.value })} aria-label={t('doctor')}>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</select>
            <button className="btn small primary" onClick={() => confirm(r)}>{t('crmConfirmBooking')}</button>
            <button className="btn small ghost" onClick={() => { const reason = window.prompt(t('finReasonPrompt')); if (reason) api(`booking-requests/${r.id}/decline`, { reason }).then(load).catch((e) => setError(errorMessage(t, e))); }}>{t('crmDecline')}</button>
            <WhatsAppButton small phone={r.phone} kind="general" vars={{ name: r.name.split(' ')[0], clinic: me.clinic }} />
          </div>}
          {dupes?.req === r.id && <div className="warning"><strong>{t('possibleDuplicate')}</strong>
            <ul>{dupes.matches.map((m) => <li key={m.id}>{m.name} <span className="num">{m.phone}</span> <button className="btn small" onClick={() => confirm(r, { patient_id: m.id })}>{t('outboxSamePatient')}</button>
              <button className="btn small ghost" onClick={() => onOpenPatient(m.id)}>{t('crmOpenPatient')}</button></li>)}</ul>
            <button className="btn small" onClick={() => confirm(r, { confirm_not_duplicate: true })}>{t('crmNewPersonAnyway')}</button></div>}
          {overlap === r.id && <div className="warning">{t('errTimeTaken')} <button className="btn small" onClick={() => confirm(r, { allow_overlap: true })}>{t('bookAnyway')}</button></div>}
        </li>
      ))}</ul>
    </Card>
  );
}

type RecallRow = { patient_id: number; name: string; phone: string; last_visit: string; months_since: number; last_contact: string | null };

function Recall({ me, onOpenPatient }: { me: Me; onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const [data, setData] = useState<{ months: number; patients: RecallRow[] } | null>(null);
  const [months, setMonths] = useState<number | null>(null);
  const load = () => api<{ months: number; patients: RecallRow[] }>(`crm/recall${months ? `?months=${months}` : ''}`).then((d) => { setData(d); if (!months) setMonths(d.months); }).catch(() => {});
  useEffect(() => { load(); }, [months]);
  return (
    <Card icon="clock" title={t('crmRecall')} count={data?.patients.length} empty={data && !data.patients.length ? t('crmNoRecall') : false}>
      <div className="row start"><label>{t('crmRecallMonths')}<input className="num short" type="number" min={1} max={36} value={months ?? ''} onChange={(e) => setMonths(Number(e.target.value) || null)} /></label>
        <span className="muted small">{t('crmRecallHint')}</span></div>
      <ul className="kw-list">{data?.patients.map((p) => (
        <li key={p.patient_id} className="row start">
          <button className="link" onClick={() => onOpenPatient(p.patient_id)}><strong>{p.name}</strong></button>
          <span className="muted small">{t('crmLastVisit')} <span className="num">{localDay(p.last_visit, me.timezone)}</span> ({p.months_since} {t('crmMonthsAgo')})</span>
          <span className="grow" />
          {p.last_contact && <span className="badge">{t('crmContacted')} <span className="num">{localDay(p.last_contact, me.timezone)}</span></span>}
          <WhatsAppButton small phone={p.phone} kind="recall" vars={{ name: p.name.split(' ')[0], clinic: me.clinic }} patientId={p.patient_id} onSent={load} />
        </li>
      ))}</ul>
    </Card>
  );
}

type RatingReport = { count: number; links_sent: number; average: number | null; distribution: Record<string, number>;
  doctors: { doctor_id: number; name: string; average: number; count: number }[];
  recent: { stars: number; comment: string; doctor: string; patient_name: string; patient_id: number; at: string }[] };

function Ratings({ onOpenPatient }: { onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const [r, setR] = useState<RatingReport | null>(null);
  useEffect(() => { api<RatingReport>('crm/ratings').then(setR).catch(() => {}); }, []);
  if (!r) return null;
  const max = Math.max(1, ...Object.values(r.distribution));
  return (
    <div className="kw-page">
      <div className="kw-kpis">
        <Kpi icon="done" label={t('crmAvgRating')} value={r.average !== null ? `${r.average} ★` : '—'} tone="good" />
        <Kpi icon="activity" label={t('crmRatingsCount')} value={r.count} />
        <Kpi icon="doc" label={t('crmLinksSent')} value={r.links_sent} />
      </div>
      <div className="kw-grid">
        <Card icon="reports" title={t('crmDistribution')}>
          {[5, 4, 3, 2, 1].map((k) => <div key={k} className="dist-row"><span className="num">{k} ★</span>
            <span className="bar"><span style={{ width: `${(100 * (r.distribution[k] ?? 0)) / max}%` }} /></span><span className="num">{r.distribution[k] ?? 0}</span></div>)}
        </Card>
        <Card icon="doctor" title={t('wsDoctors')} empty={r.doctors.length ? false : t('wsNothing')}>
          <ul className="kw-list">{r.doctors.map((d) => <li key={d.doctor_id}>{d.name}: <strong className="num">{d.average} ★</strong> <span className="muted small num">({d.count})</span></li>)}</ul>
        </Card>
      </div>
      <Card icon="note" title={t('crmComments')} empty={r.recent.length ? false : t('crmNoRatings')}>
        <ul className="kw-list">{r.recent.map((x, i) => (
          <li key={i}><span className="stars">{'★'.repeat(x.stars)}<span className="off">{'★'.repeat(5 - x.stars)}</span></span>
            {x.comment && <> “{x.comment}”</>} <span className="muted small">· <button className="link" onClick={() => onOpenPatient(x.patient_id)}>{x.patient_name}</button> · {x.doctor}</span></li>
        ))}</ul>
      </Card>
    </div>
  );
}

type Settings = { enabled: boolean; booking_days: number; booking_note: string; recall_months: number; token?: string };
const KINDS = ['reminder', 'booking', 'recall', 'balance', 'rating', 'lead', 'general'];

function GrowthSettings() {
  const { t } = useLang();
  const [s, setS] = useState<Settings | null>(null);
  const [link, setLink] = useState('');
  const [tpl, setTpl] = useState<{ templates: Record<string, string>; country_code: string } | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api<Settings>('crm/settings').then(setS).catch(() => {}); loadTemplates(true).then(setTpl).catch(() => {}); }, []);
  async function run(fn: () => Promise<unknown>) { setMsg(''); setError(''); try { await fn(); setMsg(t('saved')); } catch (e) { setError(errorMessage(t, e)); } }
  if (!s || !tpl) return null;
  return (
    <div className="kw-grid">
      <Card icon="calendar" title={t('crmOnlineBooking')}>
        <p className="small">{s.enabled ? t('crmBookingOn') : t('crmBookingOff')}</p>
        <div className="row start">
          <button className="btn primary" onClick={() => run(async () => { const r = await api<Settings>('crm/booking-link', {}); setS(r); setLink(`${window.location.origin}/book/${r.token}`); })}>{s.enabled ? t('crmNewBookingLink') : t('crmTurnOnBooking')}</button>
          {s.enabled && <button className="btn ghost" onClick={() => run(async () => { setS(await api<Settings>('crm/booking-off', {})); setLink(''); })}>{t('crmTurnOffBooking')}</button>}
        </div>
        {link && <div className="hint"><p>{t('crmBookingLinkHint')}</p><input readOnly value={link} className="num" onFocus={(e) => e.target.select()} />
          <div className="qr" dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 1 }) }} />
          <button className="btn small" onClick={() => window.print()}>{t('print')}</button></div>}
        <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => setS(await api<Settings>('crm/settings', { recall_months: s.recall_months, booking_days: s.booking_days, booking_note: s.booking_note }))); }}>
          <label>{t('crmBookingDays')}<input className="num short" type="number" min={1} max={60} value={s.booking_days} onChange={(e) => setS({ ...s, booking_days: Number(e.target.value) || 14 })} /></label>
          <label>{t('crmBookingNote')}<input maxLength={300} value={s.booking_note} onChange={(e) => setS({ ...s, booking_note: e.target.value })} /></label>
          <label>{t('crmRecallMonths')}<input className="num short" type="number" min={1} max={36} value={s.recall_months} onChange={(e) => setS({ ...s, recall_months: Number(e.target.value) || 6 })} /></label>
          <button className="btn">{t('save')}</button>
        </form>
      </Card>
      <Card icon="note" title={t('crmTemplates')}>
        <p className="muted small">{t('crmTemplatesHint')}</p>
        <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => setTpl(await api('messages/templates', tpl))); }}>
          <label>{t('crmCountryCode')}<input className="num short" value={tpl.country_code} onChange={(e) => setTpl({ ...tpl, country_code: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></label>
          {KINDS.map((k) => <Fragment key={k}><label>{t(`tpl_${k}` as TextKey)}<textarea rows={2} value={tpl.templates[k] ?? ''} onChange={(e) => setTpl({ ...tpl, templates: { ...tpl.templates, [k]: e.target.value } })} /></label></Fragment>)}
          <button className="btn primary">{t('save')}</button>
        </form>
      </Card>
      {error && <p className="alert">{error}</p>}{msg && <p className="success">{msg}</p>}
    </div>
  );
}
