import { useEffect, useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang, type TextKey } from '../i18n';
import { addDays, minutesToHHMM, todayIn, zoned } from '../lib/clinicTime';
import type { Appointment, Me, PatientFile, Room } from '../types';
import { AllergyBanner } from './patient/PatientFilePage';

const POLL_MS = 5000;

/** The doctor's own screen (tablet by the chair): current patient, one big button, next in line. */
export default function DoctorPage({ me, rooms, onOpenPatient }: { me: Me; rooms: Room[]; onOpenPatient: (id: number) => void }) {
  const { t } = useLang();
  const today = todayIn(me.timezone);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  const [file, setFile] = useState<PatientFile | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const room = rooms.find((r) => r.id === me.room_id);

  async function load() {
    try {
      setAppointments(await api<Appointment[]>(`appointments?date_from=${today}&date_to=${addDays(today, 1)}`));
      if (me.permissions.includes('patients.medical')) setFlags(await api<number[]>('patients/allergy-flags'));
      setError('');
    } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, []);

  const current = appointments.find((a) => a.status === 'with_doctor') ?? appointments.find((a) => a.status === 'called');
  const line = appointments.filter((a) => a.status === 'waiting').sort((x, y) => (x.queue_order ?? 0) - (y.queue_order ?? 0));
  const myLine = line.filter((a) => a.room_id === me.room_id);
  const notArrived = appointments.filter((a) => a.status === 'booked');
  const seen = appointments.filter((a) => a.status === 'reception' || a.status === 'completed');

  // Medical summary of the patient in the chair (allergies first).
  useEffect(() => {
    if (!current || !me.permissions.includes('patients.medical')) { setFile(null); return; }
    api<PatientFile>(`patients/${current.patient_id}`).then(setFile).catch(() => setFile(null));
  }, [current?.patient_id]);

  async function act(path: string, body: object = {}) {
    setBusy(true); setError('');
    try { await api(path, body); await load(); } catch (e) { setError(errorMessage(t, e)); await load(); } finally { setBusy(false); }
  }
  const setStatus = (a: Appointment, status: string) => act(`appointments/${a.id}/status`, { status });
  const time = (a: Appointment) => minutesToHHMM(zoned(a.start, me.timezone).minutes);
  const elapsed = current?.session_started_at ? Math.floor((now - new Date(current.session_started_at).getTime()) / 1000) : 0;

  return (
    <div className="doctor-page">
      <div className="row">
        <h1>{room ? `${t('myRoom')}: ${room.name}` : t('todayTitle')}</h1>
        <span className="muted">{me.full_name}</span>
      </div>
      {!me.room_id && <p className="warning">{t('noRoomAssigned')}</p>}
      {error && <p role="alert" className="alert">{error}</p>}

      <section className={`card doctor-current ${current ? `status-${current.status}` : 'empty'}`}>
        <h2 className="muted">{t('currentPatient')}</h2>
        {current ? (
          <>
            <div className="doctor-patient">
              <span className="queue-no big num">{current.queue_number ?? '—'}</span>
              <div>
                <button className="link" onClick={() => onOpenPatient(current.patient_id)}><strong className="doctor-name">{current.patient_name}</strong></button>
                <div className="muted">{current.status === 'called' ? t('waitingForPatient') : `${t('sessionTime')}: `}
                  {current.status === 'with_doctor' && <span className="num">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>}
                </div>
              </div>
            </div>
            {file?.allergies && <AllergyBanner allergies={file.allergies} />}
            {file?.medical && (
              <p className="small">
                <strong>{t('medicalSummary')}: </strong>
                {file.medical.conditions.length ? file.medical.conditions.map((c) => t(`cond.${c}` as TextKey)).join('، ') : t('noMedicalNotes')}
                {file.medical.medications && <> — {t('medications')}: {file.medical.medications}</>}
              </p>
            )}
            <div className="doctor-actions">
              {current.status === 'called' && <>
                <button className="btn primary huge" disabled={busy} onClick={() => setStatus(current, 'with_doctor')}>{t('act_start_session')}</button>
                <button className="btn ghost" disabled={busy} onClick={() => setStatus(current, 'waiting')}>{t('undo_call')}</button>
              </>}
              {current.status === 'with_doctor' && (
                <button className="btn end-session huge" disabled={busy} onClick={() => setStatus(current, 'reception')}>{t('act_end_session')}</button>
              )}
              <button className="btn" onClick={() => onOpenPatient(current.patient_id)}>{t('patientFile')}</button>
            </div>
          </>
        ) : (
          <div className="doctor-empty">
            <p>{t('roomEmpty')}</p>
            {me.room_id && myLine[0] ? (
              <button className="btn primary huge" disabled={busy} onClick={() => act(`rooms/${me.room_id}/call-next`)}>
                {t('callNextDoctor')} — {t('number')} {myLine[0].queue_number} ({myLine[0].patient_name})
              </button>
            ) : <p className="muted">{t('noOneWaiting')}</p>}
          </div>
        )}
      </section>

      <div className="doctor-lists">
        <section className="card">
          <h2>{t('nextInLine')} <span className="muted num">({line.length})</span></h2>
          {line.length === 0 ? <p className="muted">{t('noOneWaiting')}</p> : line.map((a) => (
            <div key={a.id} className="visit-row">
              <span className="queue-no num">{a.queue_number}</span>
              <div className="visit-who">
                <button className="link" onClick={() => onOpenPatient(a.patient_id)}><strong>{a.patient_name}</strong></button>
                {flags.includes(a.patient_id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}
              </div>
              <span className="muted small num">{time(a)}</span>
            </div>
          ))}
        </section>
        <section className="card">
          <h2>{t('notArrived')} <span className="muted num">({notArrived.length})</span></h2>
          {notArrived.map((a) => (
            <div key={a.id} className="visit-row"><span className="num visit-time">{time(a)}</span><div className="visit-who"><strong>{a.patient_name}</strong></div><span /></div>
          ))}
          {seen.length > 0 && <p className="muted small">{t('finishedWithMe')}: {seen.length}</p>}
          {seen.filter((a) => a.status === 'reception').map((a) => (
            <div key={a.id} className="visit-row">
              <span className="queue-no num">{a.queue_number ?? '—'}</span>
              <div className="visit-who"><strong>{a.patient_name}</strong></div>
              <button className="btn small ghost" disabled={busy || !!current} onClick={() => setStatus(a, 'with_doctor')}>{t('undo_end_session')}</button>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
