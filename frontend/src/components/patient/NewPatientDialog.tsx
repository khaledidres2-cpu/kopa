import { useState } from 'react';
import { api, ApiError, apiUpload } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import { CONDITIONS, MAX_UPLOAD } from '../../lib/medical';
import type { Attachment, Me, Patient, Severity } from '../../types';
import { Modal } from '../calendar/Dialogs';
import { queue } from '../../lib/offline';

type AllergyRow = { allergen: string; reaction: string; severity: Severity };
type FileRow = { file: File; category: Attachment['category']; note: string };

const EMPTY = {
  name: '', phone: '', gender: '' as '' | 'male' | 'female', birth_date: '', address: '', email: '',
  emergency_name: '', emergency_phone: '', referral_source: '', notes: '',
};

/** One window for everything about a new patient: details, medical history, allergies, attachments. */
export default function NewPatientDialog({ me, onClose, onCreated }: {
  me: Me; onClose: () => void; onCreated: (patient: Patient, action: 'open' | 'book' | 'close') => void;
}) {
  const { t } = useLang();
  const can = (p: string) => me.permissions.includes(p as never);
  const medicalAllowed = can('patients.medical.edit');
  const uploadAllowed = can('attachments.upload');
  const [form, setForm] = useState(EMPTY);
  const [conditions, setConditions] = useState<string[]>([]);
  const [medications, setMedications] = useState('');
  const [medicalNotes, setMedicalNotes] = useState('');
  const [allergies, setAllergies] = useState<AllergyRow[]>([]);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [duplicates, setDuplicates] = useState<Patient[] | null>(null);
  const [created, setCreated] = useState<Patient | null>(null);
  const [queuedOffline, setQueuedOffline] = useState(false);
  const [uploadProblems, setUploadProblems] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [key]: e.target.value });
  const toggle = (c: string) => setConditions(conditions.includes(c) ? conditions.filter((x) => x !== c) : [...conditions, c]);

  async function save(confirmNotDuplicate: boolean) {
    setBusy(true); setError('');
    const rows = allergies.filter((a) => a.allergen.trim());
    const body = {
      ...form, birth_date: form.birth_date || null, confirm_not_duplicate: confirmNotDuplicate,
      ...(medicalAllowed ? { medical: { conditions, medications, notes: medicalNotes }, allergies: rows } : {}),
    };
    try {
      const patient = await api<Patient>('patients', body);
      setDuplicates(null);
      // Attachments go up one by one after the patient exists; a failed file does not lose the patient.
      const problems: string[] = [];
      for (const row of files) {
        const data = new FormData();
        data.append('file', row.file); data.append('category', row.category); data.append('note', row.note);
        try { await apiUpload(`patients/${patient.id}/attachments`, data); }
        catch (e) {
          const code = e instanceof ApiError ? (e.detail as { code?: string } | null)?.code : undefined;
          problems.push(`${row.file.name}: ${code === 'type' ? t('errUploadType') : code === 'too_large' ? t('errUploadSize') : code === 'quota' ? t('errQuota') : errorMessage(t, e)}`);
        }
      }
      setUploadProblems(problems);
      setCreated(patient);
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: Patient[] }) : null;
      if (d?.code === 'possible_duplicate') setDuplicates(d.matches ?? []);
      else if (e instanceof ApiError && e.status === 0) {
        // No connection: keep it on this device; it is sent (and checked for duplicates) when back online.
        const item = queue({ kind: 'patient', label: form.name.trim(), body });
        setCreated({ id: 0, name: form.name.trim(), phone: form.phone, outbox_ref: item.id });
        setQueuedOffline(true);
      }
      else setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <Modal title={t('patientAdded')} onClose={() => onCreated(created, 'close')}>
        <p><strong>{created.name}</strong> <span className="num muted">{created.phone}</span></p>
        {queuedOffline && <p className="warning">{t('savedOffline')}{files.length > 0 && <><br />{t('savedOfflineFiles')}</>}</p>}
        {uploadProblems.length > 0 && <ul className="alert list" role="alert">{uploadProblems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <div className="row start">
          {can('appointments.book') && <button className="btn primary" onClick={() => onCreated(created, 'book')}>{t('bookForPatient')}</button>}
          {!queuedOffline && <button className="btn" onClick={() => onCreated(created, 'open')}>{t('openFile')}</button>}
          <button className="btn ghost" onClick={() => onCreated(created, 'close')}>{t('done')}</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={t('newPatient')} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <details className="section" open>
          <summary>{t('basicDetails')}</summary>
          <div className="form inline">
            <label>{t('name')} *<input required autoFocus maxLength={180} value={form.name} onChange={set('name')} /></label>
            <label>{t('phone')}<input type="tel" maxLength={40} value={form.phone} onChange={set('phone')} /></label>
            <label>{t('gender')}
              <select value={form.gender} onChange={set('gender')}>
                <option value="">{t('notSpecified')}</option><option value="male">{t('male')}</option><option value="female">{t('female')}</option>
              </select>
            </label>
            <label>{t('birthDate')}<input type="date" value={form.birth_date} onChange={set('birth_date')} /></label>
            <label>{t('referralSource')}<input maxLength={80} value={form.referral_source} onChange={set('referral_source')} /></label>
            <label>{t('email')}<input type="email" maxLength={254} value={form.email} onChange={set('email')} /></label>
            <label>{t('emergencyName')}<input maxLength={150} value={form.emergency_name} onChange={set('emergency_name')} /></label>
            <label>{t('emergencyPhone')}<input type="tel" maxLength={40} value={form.emergency_phone} onChange={set('emergency_phone')} /></label>
            <label className="wide">{t('address')}<input maxLength={300} value={form.address} onChange={set('address')} /></label>
            <label className="wide">{t('notes')}<textarea rows={2} maxLength={4000} value={form.notes} onChange={set('notes')} /></label>
          </div>
        </details>

        {medicalAllowed && (
          <details className="section">
            <summary>{t('tabMedical')}{conditions.length > 0 && <span className="count neutral">{conditions.length}</span>}</summary>
            <div className="checks">
              {CONDITIONS.map((c) => (
                <label key={c} className={`check ${conditions.includes(c) ? 'on' : ''}`}>
                  <input type="checkbox" checked={conditions.includes(c)} onChange={() => toggle(c)} />{t(`cond.${c}` as TextKey)}
                </label>
              ))}
            </div>
            <label>{t('medications')}<textarea rows={2} maxLength={2000} value={medications} onChange={(e) => setMedications(e.target.value)} /></label>
            <label>{t('medicalNotes')}<textarea rows={2} maxLength={4000} value={medicalNotes} onChange={(e) => setMedicalNotes(e.target.value)} /></label>
          </details>
        )}

        {medicalAllowed && (
          <details className="section">
            <summary>{t('tabAllergies')}{allergies.length > 0 && <span className="count">{allergies.length}</span>}</summary>
            {allergies.map((a, i) => (
              <div key={i} className="row start rule-form">
                <input required placeholder={t('allergen')} maxLength={120} value={a.allergen}
                  onChange={(e) => setAllergies(allergies.map((x, j) => j === i ? { ...x, allergen: e.target.value } : x))} />
                <input placeholder={t('reaction')} maxLength={200} value={a.reaction}
                  onChange={(e) => setAllergies(allergies.map((x, j) => j === i ? { ...x, reaction: e.target.value } : x))} />
                <select value={a.severity} onChange={(e) => setAllergies(allergies.map((x, j) => j === i ? { ...x, severity: e.target.value as Severity } : x))}>
                  <option value="mild">{t('sev_mild')}</option><option value="moderate">{t('sev_moderate')}</option><option value="severe">{t('sev_severe')}</option>
                </select>
                <button type="button" className="btn small ghost" onClick={() => setAllergies(allergies.filter((_, j) => j !== i))}>{t('remove')}</button>
              </div>
            ))}
            <div><button type="button" className="btn small" onClick={() => setAllergies([...allergies, { allergen: '', reaction: '', severity: 'moderate' }])}>+ {t('addAllergy')}</button></div>
          </details>
        )}

        {uploadAllowed && (
          <details className="section">
            <summary>{t('tabAttachments')}{files.length > 0 && <span className="count neutral">{files.length}</span>}</summary>
            <p className="muted small">{t('uploadHint')}</p>
            {files.map((f, i) => (
              <div key={i} className="row start rule-form">
                <span className="filename">{f.file.name}</span>
                <select value={f.category} onChange={(e) => setFiles(files.map((x, j) => j === i ? { ...x, category: e.target.value as Attachment['category'] } : x))}>
                  {(['xray', 'photo', 'report', 'other'] as const).map((c) => <option key={c} value={c}>{t(`cat_${c}`)}</option>)}
                </select>
                <input placeholder={t('notes')} maxLength={300} value={f.note} onChange={(e) => setFiles(files.map((x, j) => j === i ? { ...x, note: e.target.value } : x))} />
                <button type="button" className="btn small ghost" onClick={() => setFiles(files.filter((_, j) => j !== i))}>{t('remove')}</button>
              </div>
            ))}
            <label className="btn small">
              + {t('chooseFiles')}
              <input className="visually-hidden" type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                onChange={(e) => {
                  const chosen = Array.from(e.target.files ?? []);
                  const tooBig = chosen.filter((f) => f.size > MAX_UPLOAD);
                  if (tooBig.length) setError(`${tooBig.map((f) => f.name).join('، ')}: ${t('errUploadSize')}`);
                  setFiles([...files, ...chosen.filter((f) => f.size <= MAX_UPLOAD).map((file) => ({ file, category: 'xray' as const, note: '' }))]);
                  e.target.value = '';
                }} />
            </label>
          </details>
        )}

        {duplicates && (
          <div className="warning" role="alert">
            <p>{t('possibleDuplicate')}</p>
            <ul>{duplicates.map((p) => <li key={p.id}>{p.name} · <span className="num">{p.phone}</span></li>)}</ul>
            <button type="button" className="btn small" disabled={busy} onClick={() => save(true)}>{t('saveAnyway')}</button>
          </div>
        )}
        {error && <p role="alert" className="alert">{error}</p>}
        <div className="row start">
          <button className="btn primary" disabled={busy}>{busy ? t('saving') : t('savePatient')}</button>
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
