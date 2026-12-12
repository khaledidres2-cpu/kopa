import { remember } from '../../lib/recent';
import AccountTab, { MoneyStrip } from '../finance/AccountTab';
import WhatsAppButton from '../crm/WhatsAppButton';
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

export default function PatientFilePage({ me, patientId, rooms, onBack, initialTab }: Props) {
  const { lang, t } = useLang();
  const can = (p: string) => me.permissions.includes(p as never);
  const [file, setFile] = useState<PatientFile | null>(null);
  const [moneyTick, setMoneyTick] = useState(0);   // account changed → refresh the money strip
  const [accountKey, setAccountKey] = useState(0); // strip checkout → reload the account tab
  const [tab, setTab] = useState<Tab>((initialTab as Tab) || 'details');
  const [alerts, setAlerts] = useState<SmartAlert[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const dateFmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium' });
  const dateTimeFmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => {
    setFile(null); setTab((initialTab as Tab) || 'details');
    api<PatientFile>(`patients/${patientId}`).then((f) => { setFile(f); remember(me.id, { kind: 'patient', id: f.id, label: f.name, sub: f.phone }); })
      .catch((e) => setError(errorMessage(t, e)));
    if (can('patients.medical')) api<Brief>(`patients/${patientId}/brief`).then((b) => setAlerts(b.alerts.filter((a) => a.code !== 'allergy'))).catch(() => setAlerts([]));
  }, [patientId]);

  // Always show the latest record: reload when coming back to the window or switching tabs
  // (another account may have added something meanwhile).
  const refresh = () => api<PatientFile>(`patients/${patientId}`).then(setFile).catch(() => {});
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

  if (!file) return <section className="card">{error ? <p role="alert" className="alert">{error}</p> : null}</section>;

  const age = file.birth_date ? Math.floor((Date.now() - new Date(file.birth_date).getTime()) / (365.25 * 24 * 3600 * 1000)) : null;
  const tabs: { key: Tab; label: TextKey; show: boolean }[] = [
    { key: 'details', label: 'tabDetails', show: true },
    { key: 'chart', label: 'tabChart', show: file.can_see_medical },
    { key: 'plans', label: 'tabPlans', show: file.can_see_medical },
    { key: 'timeline', label: 'tabTimeline', show: file.can_see_medical },
    { key: 'perio', label: 'tabPerio', show: file.can_see_medical },
    { key: 'endo', label: 'tabEndo', show: file.can_see_medical },
    { key: 'rx', label: 'tabRx', show: file.can_see_medical },
    { key: 'consents', label: 'tabConsents', show: file.can_see_medical },
    { key: 'account', label: 'tabAccount', show: can('finance.view') },
    { key: 'lab', label: 'tabLab', show: can('lab.view') },
    { key: 'medical', label: 'tabMedical', show: file.can_see_medical },
    { key: 'allergies', label: 'tabAllergies', show: file.can_see_medical },
    { key: 'attachments', label: 'tabAttachments', show: file.can_see_medical },
    { key: 'visits', label: 'tabVisits', show: can('appointments.view') },
  ];

  return (
    <section className="card">
      <div className="row">
        <div>
          <h1>{file.name}</h1>
          <p className="muted num">
            {file.phone || '—'}{age !== null && <> · {t('age')}: {age} {t('years')}</>}
            {file.phone && <> <WhatsAppButton small phone={file.phone} kind="general" vars={{ name: file.name.split(' ')[0], clinic: me.clinic }} patientId={file.id} /></>}
            {' · '}{t('registeredOn')} {dateFmt.format(new Date(file.created_at))}
          </p>
        </div>
        <button className="btn ghost" onClick={onBack}>{t('backToList')}</button>
      </div>
      {file.allergies && <AllergyBanner allergies={file.allergies} />}
      {can('finance.view') && <MoneyStrip key={`${tab}-${moneyTick}`} me={me} patient={{ id: file.id, name: file.name }} onChanged={() => setAccountKey((k) => k + 1)} />}
      <SmartAlerts alerts={alerts} compact onOpen={(x) => setTab(x as Tab)} />

      <div className="tabs" role="tablist">
        {tabs.filter((x) => x.show).map((x) => (
          <button key={x.key} role="tab" aria-selected={tab === x.key} onClick={() => { setTab(x.key); setMessage(''); setError(''); refresh(); }}>
            {t(x.label)}{x.key === 'allergies' && file.allergies && file.allergies.length > 0 && <span className="count">{file.allergies.length}</span>}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="alert">{error}</p>}
      {message && <p className="success">{message}</p>}

      {tab === 'details' && <DetailsTab file={file} editable={can('patients.edit')} busy={busy}
        onSave={(body) => save(`patients/${file.id}`, body)} />}
      {tab === 'chart' && <DentalChart me={me} patientId={file.id} patientName={file.name} />}
      {tab === 'plans' && <PlansTab me={me} patient={{ id: file.id, name: file.name, phone: file.phone }} rooms={rooms} />}
      {tab === 'timeline' && <TimelineTab me={me} patient={{ id: file.id, name: file.name }} />}
      {tab === 'account' && <AccountTab key={accountKey} me={me} patient={{ id: file.id, name: file.name }} onChanged={() => setMoneyTick((k) => k + 1)} />}
      {tab === 'consents' && <ConsentsTab me={me} patient={{ id: file.id, name: file.name }} />}
      {tab === 'perio' && <PerioTab me={me} patient={{ id: file.id, name: file.name }} />}
      {tab === 'endo' && <EndoTab me={me} patient={{ id: file.id, name: file.name }} />}
      {tab === 'lab' && <LabCenter me={me} rooms={rooms} patientId={file.id} />}
      {tab === 'rx' && <PrescriptionsTab me={me} patient={{ id: file.id, name: file.name }} />}
      {tab === 'medical' && file.medical && <MedicalTab file={file} editable={can('patients.medical.edit')}
        updated={file.medical.updated_at ? `${dateTimeFmt.format(new Date(file.medical.updated_at))}${file.medical.updated_by_name ? ` — ${file.medical.updated_by_name}` : ''}` : null}
        onSave={(body) => saveQuiet(`patients/${file.id}/medical`, body)} />}
      {tab === 'allergies' && <AllergiesTab file={file} editable={can('patients.medical.edit')} busy={busy}
        onAdd={(body) => save(`patients/${file.id}/allergies`, body)}
        onRemove={(id) => save(`patients/${file.id}/allergies/${id}/remove`, {})} />}
      {tab === 'attachments' && <AttachmentsTab patientId={file.id} canUpload={can('attachments.upload')}
        canDelete={me.role === 'owner'} format={(d) => dateTimeFmt.format(new Date(d))} />}
      {tab === 'visits' && <VisitsTab patientId={file.id} rooms={rooms} format={(d) => dateTimeFmt.format(new Date(d))} />}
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
