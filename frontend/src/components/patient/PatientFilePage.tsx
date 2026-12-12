import { remember } from '../../lib/recent';
import AccountTab, { CheckoutDialog, PaymentDialog, type Account } from '../finance/AccountTab';
import { useMoney } from '../finance/shared';
import PatientHeader from './PatientHeader';
import { addDays, todayIn } from '../../lib/clinicTime';
import { Bell, CalendarDays, CalendarPlus, Check, HeartPulse, History, LayoutDashboard, Pencil, Stethoscope, UserRound, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, ApiError, apiUpload } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { Allergy, Appointment, Attachment, Doctor, Me, PatientFile, Room, Severity } from '../../types';

import { CONDITIONS } from '../../lib/medical';
import DentalChart from '../chart/DentalChart';
import PlansTab from '../plans/PlansTab';
import PrescriptionsTab from './PrescriptionsTab';
import LabCenter from '../lab/LabCenter';
import PerioTab from '../clinical/PerioTab';
import EndoTab from '../clinical/EndoTab';
import TimelineTab from '../clinical/TimelineTab';
import ConsentsTab from '../clinical/ConsentsTab';
import { SmartAlerts, type Brief, type SmartAlert } from '../clinical/SmartAlerts';
type Tab = 'details' | 'chart' | 'timeline' | 'plans' | 'perio' | 'endo' | 'rx' | 'lab' | 'consents' | 'medical' | 'allergies' | 'attachments' | 'visits' | 'account';

type Props = { me: Me; patientId: number; rooms: Room[]; onBack: () => void; initialTab?: string | null };

/** Warning shown at the top of the file and wherever the patient appears. */
export function AllergyBanner({ allergies }: { allergies: Allergy[] }) {
  const { t } = useLang();
  if (allergies.length === 0) return null;
  return (
    <div className="allergy-banner" role="alert">
      <strong>⚠ {t('allergyWarning')}:</strong>{' '}
      {allergies.map((a, i) => (
        <span key={a.id}>{i > 0 && '، '}{a.allergen} ({t(`sev_${a.severity}` as TextKey)})</span>
      ))}
    </div>
  );
}

type Group = 'overview' | 'medical' | 'treatment' | 'accounts' | 'history';
const GROUPS: { key: Group; label: TextKey; icon: typeof LayoutDashboard; subs: Tab[] }[] = [
  { key: 'overview', label: 'pfGroupOverview', icon: LayoutDashboard, subs: ['details'] },
  { key: 'medical', label: 'pfGroupMedical', icon: HeartPulse, subs: ['medical', 'allergies', 'attachments'] },
  { key: 'treatment', label: 'pfGroupTreatment', icon: Stethoscope, subs: ['chart', 'plans', 'perio', 'endo', 'rx', 'consents', 'lab'] },
  { key: 'accounts', label: 'pfGroupAccounts', icon: Wallet, subs: ['account'] },
  { key: 'history', label: 'pfGroupHistory', icon: History, subs: ['timeline', 'visits'] },
];
const groupOf = (tab: Tab): Group => GROUPS.find((g) => g.subs.includes(tab))?.key ?? 'overview';
const SUB_LABEL: Record<Tab, TextKey> = { details: 'tabDetails', chart: 'tabChart', plans: 'tabPlans', timeline: 'tabTimeline', perio: 'tabPerio',
  endo: 'tabEndo', rx: 'tabRx', consents: 'tabConsents', account: 'tabAccount', lab: 'tabLab', medical: 'tabMedical', allergies: 'tabAllergies',
  attachments: 'tabAttachments', visits: 'tabVisits' };

/** Patient file: compact header with today's visit path and one next action, then five groups instead of a long row
 *  of tabs. Every tool keeps its existing behaviour; only how it is reached changed. */
export default function PatientFilePage({ me, patientId, rooms, onBack, initialTab, onBook }: Props & { onBook?: (p: { id: number; name: string; phone: string }) => void }) {
  const { lang, t } = useLang();
  const money = useMoney();
  const can = (p: string) => me.role === 'owner' || me.permissions.includes(p as never);
  const [file, setFile] = useState<PatientFile | null>(null);
  const [tab, setTab] = useState<Tab>((initialTab as Tab) || 'details');
  const [alerts, setAlerts] = useState<SmartAlert[]>([]);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [accountKey, setAccountKey] = useState(0);
  const [visit, setVisit] = useState<Appointment | null>(null);
  const [visits, setVisits] = useState<Appointment[] | null>(null);
  const [sheet, setSheet] = useState<null | 'prepay' | 'settle'>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const dateFmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium' });
  const dateTimeFmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const today = todayIn(me.timezone);

  const loadAccount = () => { if (can('finance.view')) api<Account>(`patients/${patientId}/account`).then(setAccount).catch(() => setAccount(null)); };
  const loadVisit = () => {
    if (!can('appointments.view')) return;
    api<Appointment[]>(`appointments?date_from=${today}&date_to=${addDays(today, 1)}`).then((rows) => {
      const mine = rows.filter((a) => a.patient_id === patientId && a.status !== 'cancelled');
      setVisit(mine.find((a) => a.status !== 'completed' && a.status !== 'no_show') ?? mine[0] ?? null);
    }).catch(() => setVisit(null));
  };
  useEffect(() => {
    setFile(null); setTab((initialTab as Tab) || 'details');
    api<PatientFile>(`patients/${patientId}`).then((f) => { setFile(f); remember(me.id, { kind: 'patient', id: f.id, label: f.name, sub: f.phone }); })
      .catch((e) => setError(errorMessage(t, e)));
    if (can('patients.medical')) api<Brief>(`patients/${patientId}/brief`).then((b) => { setBrief(b); setAlerts(b.alerts.filter((a) => a.code !== 'allergy')); }).catch(() => setAlerts([]));
    if (can('appointments.view')) api<Appointment[]>(`patients/${patientId}/visits`).then(setVisits).catch(() => setVisits([]));
    loadAccount(); loadVisit();
  }, [patientId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Always show the latest record when coming back to the window (another account may have changed it).
  const refresh = () => { api<PatientFile>(`patients/${patientId}`).then(setFile).catch(() => {}); loadAccount(); loadVisit(); };
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [patientId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveQuiet(path: string, body: object): Promise<boolean> {
    try { setFile(await api<PatientFile>(path, body)); return true; }
    catch (e) { setError(errorMessage(t, e)); return false; }
  }
  async function save(path: string, body: object) {
    setBusy(true); setError(''); setMessage('');
    try { setFile(await api<PatientFile>(path, body)); setMessage(t('saved')); return true; }
    catch (e) { setError(errorMessage(t, e)); return false; }
    finally { setBusy(false); }
  }
  async function flowAction(a: 'checkin' | 'prepay' | 'settle' | 'finish') {
    setError('');
    if (a === 'prepay' || a === 'settle') { setSheet(a); return; }
    if (!visit) return;
    try { await api(`appointments/${visit.id}/status`, { status: a === 'checkin' ? 'waiting' : 'completed' }); loadVisit(); }
    catch (e) { setError(errorMessage(t, e)); }
  }

  if (!file) return (
    <section className="pf">
      {error ? <p role="alert" className="ui-note bad">{error}</p> : (
        <div className="ui-card pf-header"><div className="pf-id"><span className="avatar lg ui-skel" /><div className="pf-who" style={{ display: 'grid', gap: 8, flex: 1 }}>
          <span className="ui-skel" style={{ width: '40%', height: 22 }} /><span className="ui-skel" style={{ width: '60%' }} /></div></div></div>
      )}
    </section>
  );

  const show: Record<Tab, boolean> = {
    details: true, chart: file.can_see_medical, plans: file.can_see_medical, timeline: file.can_see_medical, perio: file.can_see_medical,
    endo: file.can_see_medical, rx: file.can_see_medical, consents: file.can_see_medical, account: can('finance.view'), lab: can('lab.view'),
    medical: file.can_see_medical, allergies: file.can_see_medical, attachments: file.can_see_medical, visits: can('appointments.view'),
  };
  const groups = GROUPS.map((g) => ({ ...g, subs: g.subs.filter((x) => show[x]) })).filter((g) => g.subs.length);
  const group = groupOf(tab);
  const current = groups.find((g) => g.key === group) ?? groups[0];
  const pick = (g: Group) => { const target = groups.find((x) => x.key === g); if (target) { setTab(target.subs[0]); setMessage(''); setError(''); } };
  const patient = { id: file.id, name: file.name };
  const due = account ? Number(account.balance.due) : 0;
  const nextVisit = (visits ?? []).filter((v) => v.status === 'booked' && new Date(v.start) > new Date()).sort((x, y) => x.start.localeCompare(y.start))[0];

  return (
    <section className="pf">
      <PatientHeader me={me} file={file} rooms={rooms} visit={visit} account={account} alertsCount={alerts.length}
        onBack={onBack} onGroup={(g) => pick(g)} onAction={flowAction}
        onBook={can('appointments.book') && onBook ? () => onBook({ id: file.id, name: file.name, phone: file.phone }) : undefined}
        onEdit={can('patients.edit') ? () => { pick('overview'); setEditing(true); } : undefined} />

      <nav className="ui-tabs pf-groups" role="tablist" aria-label={t('pfSections')}>
        {groups.map((g) => (
          <button key={g.key} role="tab" className="ui-tab" aria-selected={g.key === current.key} onClick={() => pick(g.key)}>
            <g.icon size={17} aria-hidden /> {t(g.label)}
            {g.key === 'medical' && file.allergies && file.allergies.length > 0 && <span className="ui-badge bad">{file.allergies.length}</span>}
            {g.key === 'accounts' && due > 0 && <span className="ui-badge bad">!</span>}
            {g.key === 'overview' && alerts.length > 0 && <span className="ui-badge info">{alerts.length}</span>}
          </button>
        ))}
      </nav>
      {current.subs.length > 1 && (
        <div className="ui-subtabs" role="tablist" aria-label={t(current.label)}>
          {current.subs.map((x) => (
            <button key={x} role="tab" className="ui-subtab" aria-selected={tab === x} onClick={() => { setTab(x); setMessage(''); setError(''); }}>
              {t(SUB_LABEL[x])}{x === 'allergies' && file.allergies && file.allergies.length > 0 && <span className="ui-badge bad" style={{ marginInlineStart: 6 }}>{file.allergies.length}</span>}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="ui-note bad">{error}</p>}
      {message && <p className="ui-note ok">{message}</p>}

      <div className="pf-body">
        {tab === 'details' && (
          <div className="pf-overview">
            <div className="pf-col">
              {can('patients.medical') && (
                <section className="ui-card">
                  <div className="ui-card-head"><h3><Bell size={18} /> {t('smartTitle')}</h3>{alerts.length > 0 && <span className="ui-badge info">{alerts.length}</span>}</div>
                  <div className="ui-card-body">{alerts.length ? <SmartAlerts alerts={alerts} onOpen={(x) => setTab(x as Tab)} /> : <p className="ui-empty"><Check size={22} />{t('csNoAlerts')}</p>}</div>
                </section>
              )}
              <section className="ui-card">
                <div className="ui-card-head"><h3><UserRound size={18} /> {t('pfPersonal')}</h3>
                  {can('patients.edit') && !editing && <button className="ui-btn sm" onClick={() => setEditing(true)}><Pencil size={14} /> {t('edit')}</button>}</div>
                <div className="ui-card-body">
                  {editing ? (
                    <DetailsTab file={file} editable busy={busy} onSave={async (body) => { const ok = await save(`patients/${file.id}`, body); if (ok) setEditing(false); return ok; }} />
                  ) : (
                    <dl className="pf-facts">
                      <div><dt>{t('phone')}</dt><dd className="num" dir="ltr">{file.phone || '—'}</dd></div>
                      <div><dt>{t('birthDate')}</dt><dd className="num">{file.birth_date ?? '—'}</dd></div>
                      <div><dt>{t('email')}</dt><dd>{file.email || '—'}</dd></div>
                      <div><dt>{t('address')}</dt><dd>{file.address || '—'}</dd></div>
                      <div><dt>{t('emergencyName')}</dt><dd>{file.emergency_name || '—'}{file.emergency_phone && <span className="num" dir="ltr"> · {file.emergency_phone}</span>}</dd></div>
                      <div><dt>{t('registeredOn')}</dt><dd>{dateFmt.format(new Date(file.created_at))}</dd></div>
                      {file.notes && <div className="wide"><dt>{t('notes')}</dt><dd>{file.notes}</dd></div>}
                    </dl>
                  )}
                </div>
              </section>
            </div>
            <div className="pf-col">
              {brief && (
                <section className="ui-card">
                  <div className="ui-card-head"><h3><Stethoscope size={18} /> {t('pfTreatmentNow')}</h3><button className="ui-btn sm ghost" onClick={() => setTab('plans')}>{t('csOpen')}</button></div>
                  <div className="ui-card-body">
                    {brief.plan_progress.total > 0 ? (
                      <div className="pf-progress"><div className="bar"><span style={{ width: `${(100 * brief.plan_progress.done) / brief.plan_progress.total}%` }} /></div>
                        <span className="num">{brief.plan_progress.done}/{brief.plan_progress.total}</span></div>
                    ) : <p className="ui-empty">{t('wsNothingPlanned')}</p>}
                    {brief.next_items.length > 0 && <ul className="pf-list">{brief.next_items.slice(0, 4).map((i) => <li key={i.id}>{i.name}{i.tooth && <span className="num muted"> · {i.tooth}</span>}</li>)}</ul>}
                  </div>
                </section>
              )}
              {visits && (
                <section className="ui-card">
                  <div className="ui-card-head"><h3><CalendarDays size={18} /> {t('pfNextVisit')}</h3></div>
                  <div className="ui-card-body">{nextVisit ? <p className="pf-next"><b className="num">{dateTimeFmt.format(new Date(nextVisit.start))}</b></p> : <p className="ui-empty">{t('pfNoNextVisit')}</p>}
                    {!nextVisit && can('appointments.book') && onBook && <button className="ui-btn sm" onClick={() => onBook({ id: file.id, name: file.name, phone: file.phone })}><CalendarPlus size={15} /> {t('newAppointment')}</button>}</div>
                </section>
              )}
              {account && (
                <section className="ui-card">
                  <div className="ui-card-head"><h3><Wallet size={18} /> {t('pfGroupAccounts')}</h3><button className="ui-btn sm ghost" onClick={() => pick('accounts')}>{t('csOpen')}</button></div>
                  <div className="ui-card-body pf-money">
                    <div><span>{due < 0 ? t('finCredit') : t('finDueNow')}</span><b className={`num ${due > 0 ? 'bad' : ''}`}>{money(Math.abs(due))}</b></div>
                    <div><span>{t('finUnbilled')}</span><b className="num">{account.unbilled.length}</b></div>
                  </div>
                </section>
              )}
            </div>
          </div>
        )}
        {tab === 'chart' && <DentalChart me={me} patientId={file.id} patientName={file.name} />}
        {tab === 'plans' && <PlansTab me={me} patient={{ id: file.id, name: file.name, phone: file.phone }} rooms={rooms} />}
        {tab === 'timeline' && <TimelineTab me={me} patient={patient} />}
        {tab === 'account' && <AccountTab key={accountKey} me={me} patient={patient} onChanged={loadAccount} />}
        {tab === 'consents' && <ConsentsTab me={me} patient={patient} />}
        {tab === 'perio' && <PerioTab me={me} patient={patient} />}
        {tab === 'endo' && <EndoTab me={me} patient={patient} />}
        {tab === 'lab' && <LabCenter me={me} rooms={rooms} patientId={file.id} />}
        {tab === 'rx' && <PrescriptionsTab me={me} patient={patient} />}
        {tab === 'medical' && file.medical && <MedicalTab file={file} editable={can('patients.medical.edit')}
          updated={file.medical.updated_at ? `${dateTimeFmt.format(new Date(file.medical.updated_at))}${file.medical.updated_by_name ? ` — ${file.medical.updated_by_name}` : ''}` : null}
          onSave={(body) => saveQuiet(`patients/${file.id}/medical`, body)} />}
        {tab === 'allergies' && <AllergiesTab file={file} editable={can('patients.medical.edit')} busy={busy}
          onAdd={(body) => save(`patients/${file.id}/allergies`, body)}
          onRemove={(id) => save(`patients/${file.id}/allergies/${id}/remove`, {})} />}
        {tab === 'attachments' && <AttachmentsTab patientId={file.id} canUpload={can('attachments.upload')}
          canDelete={me.role === 'owner'} format={(d) => dateTimeFmt.format(new Date(d))} />}
        {tab === 'visits' && <VisitsTab patientId={file.id} rooms={rooms} format={(d) => dateTimeFmt.format(new Date(d))} />}
      </div>

      {sheet === 'prepay' && account && <PaymentDialog patient={patient} account={account} initial onClose={() => setSheet(null)}
        onDone={() => { setSheet(null); loadAccount(); setAccountKey((k) => k + 1); }} />}
      {sheet === 'settle' && account && <CheckoutDialog patient={patient} account={account} onClose={() => setSheet(null)}
        onDone={() => { setSheet(null); loadAccount(); setAccountKey((k) => k + 1); }} />}
    </section>
  );
}

function DetailsTab({ file, editable, busy, onSave }: { file: PatientFile; editable: boolean; busy: boolean; onSave: (b: object) => Promise<boolean> }) {
  const { t } = useLang();
  const [form, setForm] = useState({ ...file, birth_date: file.birth_date ?? '' });
  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [key]: e.target.value });
  const field = (key: keyof typeof form, label: TextKey, type = 'text', max = 150) => (
    <label>{t(label)}<input type={type} maxLength={max} disabled={!editable} value={String(form[key] ?? '')} onChange={set(key)} /></label>
  );
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); onSave({ ...form, birth_date: form.birth_date || null }); }}>
      <div className="form inline">
        {field('name', 'name', 'text', 180)}
        {field('phone', 'phone', 'tel', 40)}
        <label>{t('gender')}
          <select disabled={!editable} value={form.gender} onChange={set('gender')}>
            <option value="">{t('notSpecified')}</option><option value="male">{t('male')}</option><option value="female">{t('female')}</option>
          </select>
        </label>
        {field('birth_date', 'birthDate', 'date')}
        {field('email', 'email', 'email', 254)}
        {field('referral_source', 'referralSource', 'text', 80)}
        {field('emergency_name', 'emergencyName')}
        {field('emergency_phone', 'emergencyPhone', 'tel', 40)}
        <label className="wide">{t('address')}<input maxLength={300} disabled={!editable} value={form.address} onChange={set('address')} /></label>
        <label className="wide">{t('notes')}<textarea rows={3} maxLength={4000} disabled={!editable} value={form.notes} onChange={set('notes')} /></label>
      </div>
      {editable && <div className="row start"><button className="btn primary" disabled={busy}>{t('save')}</button></div>}
    </form>
  );
}

/** Saves by itself: ticks at once, typing after a short pause. Shows clearly whether it is saved. */
function MedicalTab({ file, editable, updated, onSave }: { file: PatientFile; editable: boolean; updated: string | null; onSave: (b: object) => Promise<boolean> }) {
  const { t } = useLang();
  const [conditions, setConditions] = useState<string[]>(file.medical!.conditions);
  const [medications, setMedications] = useState(file.medical!.medications);
  const [notes, setNotes] = useState(file.medical!.notes);
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [typing, setTyping] = useState(0);

  // someone else saved meanwhile and nothing is being edited here: show their version
  useEffect(() => {
    if (state !== 'saved') return;
    setConditions(file.medical!.conditions); setMedications(file.medical!.medications); setNotes(file.medical!.notes);
  }, [file.medical!.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  async function persist(next: { conditions: string[]; medications: string; notes: string }) {
    setState('saving');
    setState((await onSave(next)) ? 'saved' : 'error');
  }
  useEffect(() => {
    if (state !== 'dirty') return;
    const id = setTimeout(() => persist({ conditions, medications, notes }), 900);
    return () => clearTimeout(id);
  }, [typing]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (c: string) => {
    const next = conditions.includes(c) ? conditions.filter((x) => x !== c) : [...conditions, c];
    setConditions(next);
    persist({ conditions: next, medications, notes }); // a tick is saved immediately
  };
  const typed = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setter(e.target.value); setState('dirty'); setTyping((n) => n + 1);
  };
  const status = { saved: t('autoSaved'), dirty: t('autoPending'), saving: t('autoSaving'), error: t('autoFailed') }[state];

  return (
    <div className="form">
      <div className="row">
        {updated && <p className="muted small">{t('lastUpdated')}: <span className="num">{updated}</span></p>}
        {editable && <span className={`save-state ${state}`} role="status" aria-live="polite">{status}</span>}
      </div>
      <fieldset>
        <legend>{t('conditions')}</legend>
        <div className="checks">
          {CONDITIONS.map((c) => (
            <label key={c} className={`check ${conditions.includes(c) ? 'on' : ''}`}>
              <input type="checkbox" disabled={!editable} checked={conditions.includes(c)} onChange={() => toggle(c)} />
              {t(`cond.${c}` as TextKey)}
            </label>
          ))}
        </div>
      </fieldset>
      <label>{t('medications')}<textarea rows={2} maxLength={2000} disabled={!editable} value={medications} onChange={typed(setMedications)} /></label>
      <label>{t('medicalNotes')}<textarea rows={3} maxLength={4000} disabled={!editable} value={notes} onChange={typed(setNotes)} /></label>
      {state === 'error' && <button className="btn primary" onClick={() => persist({ conditions, medications, notes })}>{t('retrySave')}</button>}
    </div>
  );
}

function AllergiesTab({ file, editable, busy, onAdd, onRemove }: { file: PatientFile; editable: boolean; busy: boolean; onAdd: (b: object) => Promise<boolean>; onRemove: (id: number) => void }) {
  const { t } = useLang();
  const [form, setForm] = useState({ allergen: '', reaction: '', severity: 'moderate' as Severity });
  const allergies = file.allergies ?? [];
  return (
    <div className="form">
      {allergies.length === 0 ? <p className="muted">{t('noAllergies')}</p> : (
        <div className="grid">
          {allergies.map((a) => (
            <article key={a.id} className={`tile allergy sev-${a.severity}`}>
              <strong>{a.allergen}</strong>
              <span>{a.reaction || '—'}</span>
              <span className="badge">{t(`sev_${a.severity}` as TextKey)}</span>
              {editable && <button className="btn small ghost" disabled={busy} onClick={() => onRemove(a.id)}>{t('remove')}</button>}
            </article>
          ))}
        </div>
      )}
      {editable && (
        <form className="form inline" onSubmit={async (e) => { e.preventDefault(); if (await onAdd(form)) setForm({ allergen: '', reaction: '', severity: 'moderate' }); }}>
          <label>{t('allergen')}<input required maxLength={120} value={form.allergen} onChange={(e) => setForm({ ...form, allergen: e.target.value })} /></label>
          <label>{t('reaction')}<input maxLength={200} value={form.reaction} onChange={(e) => setForm({ ...form, reaction: e.target.value })} /></label>
          <label>{t('severity')}
            <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value as Severity })}>
              <option value="mild">{t('sev_mild')}</option><option value="moderate">{t('sev_moderate')}</option><option value="severe">{t('sev_severe')}</option>
            </select>
          </label>
          <button className="btn primary" disabled={busy}>{t('addAllergy')}</button>
        </form>
      )}
    </div>
  );
}

export function AttachmentsTab({ patientId, canUpload, canDelete, format }: { patientId: number; canUpload: boolean; canDelete: boolean; format: (d: string) => string }) {
  const { t } = useLang();
  const [items, setItems] = useState<Attachment[]>([]);
  const [category, setCategory] = useState<Attachment['category']>('xray');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = (a: Attachment) => `/api/patients/${patientId}/attachments/${a.id}`;

  async function load() {
    try { setItems(await api<Attachment[]>(`patients/${patientId}/attachments`)); } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => { load(); }, [patientId]);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { setError(t('errUploadSize')); return; }
    setBusy(true); setError('');
    const form = new FormData();
    form.append('file', file); form.append('category', category); form.append('note', note);
    try { await apiUpload(`patients/${patientId}/attachments`, form); setNote(''); await load(); }
    catch (e) {
      const code = e instanceof ApiError ? (e.detail as { code?: string } | null)?.code : undefined;
      setError(code === 'type' ? t('errUploadType') : code === 'too_large' ? t('errUploadSize') : code === 'quota' ? t('errQuota') : errorMessage(t, e));
    } finally { setBusy(false); }
  }

  async function remove(a: Attachment) {
    if (!window.confirm(t('confirmDelete'))) return;
    setBusy(true);
    try { await api(`patients/${patientId}/attachments/${a.id}/delete`, {}); await load(); }
    catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  return (
    <div className="form">
      {error && <p role="alert" className="alert">{error}</p>}
      {canUpload && (
        <fieldset>
          <legend>{t('upload')}</legend>
          <p className="muted small">{t('uploadHint')}</p>
          <div className="row start rule-form">
            <select value={category} onChange={(e) => setCategory(e.target.value as Attachment['category'])}>
              {(['xray', 'photo', 'report', 'other'] as const).map((c) => <option key={c} value={c}>{t(`cat_${c}`)}</option>)}
            </select>
            <input className="note-input" maxLength={300} placeholder={t('notes')} value={note} onChange={(e) => setNote(e.target.value)} />
            <label className="btn primary">
              {t('upload')}
              <input className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" disabled={busy}
                onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </div>
        </fieldset>
      )}
      {items.length === 0 ? <p className="muted">{t('noAttachments')}</p> : (
        <div className="grid attachments">
          {items.map((a) => (
            <article key={a.id} className="tile">
              {a.content_type.startsWith('image/') && a.content_type !== 'image/heic'
                ? <a href={url(a)} target="_blank" rel="noopener"><img className="thumb" loading="lazy" src={url(a)} alt={a.filename} /></a>
                : <div className="thumb file-icon">{a.content_type === 'application/pdf' ? 'PDF' : '⬇'}</div>}
              <span className="badge">{t(`cat_${a.category}`)}</span>
              <strong className="filename">{a.filename}</strong>
              {a.note && <span>{a.note}</span>}
              <span className="muted small num">{format(a.uploaded_at)} · {a.size < 1024 * 1024 ? `${Math.max(1, Math.round(a.size / 1024))} KB` : `${(a.size / 1024 / 1024).toFixed(1)} MB`}</span>
              <div className="actions">
                <a className="btn small" href={url(a)} target="_blank" rel="noopener">{t('open')}</a>
                {canDelete && <button className="btn small ghost" disabled={busy} onClick={() => remove(a)}>{t('delete')}</button>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function VisitsTab({ patientId, rooms, format }: { patientId: number; rooms: Room[]; format: (d: string) => string }) {
  const { t } = useLang();
  const [visits, setVisits] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api<Appointment[]>(`patients/${patientId}/visits`), api<Doctor[]>('doctors')])
      .then(([v, d]) => { setVisits(v); setDoctors(d); }).catch((e) => setError(errorMessage(t, e)));
  }, [patientId]);
  if (error) return <p role="alert" className="alert">{error}</p>;
  if (visits.length === 0) return <p className="muted">{t('noVisits')}</p>;
  return (
    <ol className="timeline">
      {visits.map((v) => (
        <li key={v.id}>
          <span className="num">{format(v.start)}</span>
          <span>{rooms.find((r) => r.id === v.room_id)?.name} · {doctors.find((d) => d.id === v.doctor_id)?.full_name}</span>
          <span className={`badge status-${v.status}`}>{t(v.status)}</span>
          {v.session_started_at && v.session_ended_at && (
            <span className="muted small num">{t('actualSession')}: {Math.max(1, Math.round((new Date(v.session_ended_at).getTime() - new Date(v.session_started_at).getTime()) / 60000))} {t('minutes')}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
