import WhatsAppButton from '../crm/WhatsAppButton';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import { isoToLocalValue, localValue, zoned } from '../../lib/clinicTime';
import { canMove, nextSteps } from '../../lib/visitFlow';
import { queue, useConnection } from '../../lib/offline';
import type { Appointment, Assistant, Conflict, Doctor, Me, Patient, Room } from '../../types';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="row"><h2>{title}</h2><button className="btn ghost small" onClick={onClose} aria-label="×">✕</button></div>
        {children}
      </div>
    </div>
  );
}

type Slot = { start: string; room_id?: number; doctor_id?: number };
const DURATIONS = [10, 15, 20, 30, 45, 60, 90, 120];

/** Shows other bookings at about the same time; reception decides whether to go ahead. */
function OverlapWarning({ conflicts, me, actionLabel, busy, onAccept }: {
  conflicts: Conflict[]; me: Me; actionLabel: string; busy: boolean; onAccept: () => void;
}) {
  const { lang, t } = useLang();
  const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, hour: '2-digit', minute: '2-digit' });
  return (
    <div className="warning" role="alert">
      <p>{t('overlapTitle')}</p>
      <ul>{conflicts.map((c) => (
        <li key={c.id}><span className="num">{fmt.format(new Date(c.start))}</span> — {c.patient_name} ({c.same.map((x) => t(`overlapSame_${x}` as never)).join('، ')})</li>
      ))}</ul>
      <button type="button" className="btn small" disabled={busy} onClick={onAccept}>{actionLabel}</button>
    </div>
  );
}

const conflictsOf = (e: unknown): Conflict[] | null => {
  const d = e instanceof ApiError ? (e.detail as { code?: string; conflicts?: Conflict[] } | null) : null;
  return d?.code === 'time_taken' && d.conflicts?.length ? d.conflicts : null;
};

export function BookingDialog({ me, slot, rooms, doctors, assistants, onClose, onBooked, initialPatient }: {
  me: Me; slot: Slot; rooms: Room[]; doctors: Doctor[]; assistants: Assistant[]; onClose: () => void; onBooked: (created?: { id: number }) => void;
  initialPatient?: Patient;
}) {
  const { t } = useLang();
  const [patient, setPatient] = useState<Patient | null>(initialPatient ?? null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Patient[]>([]);
  const [newPhone, setNewPhone] = useState('');
  const [duplicates, setDuplicates] = useState<Patient[] | null>(null);
  // Each room has its doctor: pick the doctor, the room follows (it can still be changed for exceptions).
  const initialDoctor = slot.doctor_id ?? doctors.find((d) => slot.room_id && d.room_id === slot.room_id)?.id ?? doctors[0]?.id;
  const roomOf = (doctorId: number | undefined) => doctors.find((d) => d.id === doctorId)?.room_id ?? null;
  const [form, setForm] = useState({
    doctor: String(initialDoctor ?? ''), room: String(slot.room_id ?? roomOf(initialDoctor) ?? rooms[0]?.id ?? ''),
    assistant: '', start: slot.start, minutes: '',
  });
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queuedOffline, setQueuedOffline] = useState(false);
  const { offline } = useConnection();

  useEffect(() => {
    if (!q.trim() || patient) { setResults([]); return; }
    const timer = setTimeout(() => api<Patient[]>('patients?limit=6&q=' + encodeURIComponent(q)).then(setResults).catch(() => {}), 200);
    return () => clearTimeout(timer);
  }, [q, patient]);

  async function createPatient(confirm: boolean) {
    setBusy(true); setError('');
    try {
      setPatient(await api<Patient>('patients', { name: q, phone: newPhone, confirm_not_duplicate: confirm }));
      setDuplicates(null);
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: Patient[] }) : null;
      if (d?.code === 'possible_duplicate') setDuplicates(d.matches ?? []);
      else if (e instanceof ApiError && e.status === 0) {
        const item = queue({ kind: 'patient', label: q.trim(), body: { name: q.trim(), phone: newPhone, confirm_not_duplicate: confirm } });
        setPatient({ id: 0, name: q.trim(), phone: newPhone, outbox_ref: item.id });
      }
      else setError(errorMessage(t, e));
    } finally { setBusy(false); }
  }

  async function book(allowOverlap: boolean) {
    if (!patient) return;
    setBusy(true); setError('');
    const body = { patient_id: patient.outbox_ref ? null : patient.id, room_id: Number(form.room), doctor_id: Number(form.doctor),
      assistant_id: form.assistant === '' ? null : Number(form.assistant), start: form.start,
      minutes: form.minutes ? Number(form.minutes) : null, allow_overlap: allowOverlap };
    const keepOnDevice = () => {
      queue({ kind: 'appointment', label: `${patient.name} · ${form.start.replace('T', ' ')}`, body, patientRef: patient.outbox_ref });
      setQueuedOffline(true);
    };
    // A patient that is itself still waiting on this device: the booking waits with it.
    if (patient.outbox_ref) { keepOnDevice(); setBusy(false); return; }
    try {
      const created = await api<{ id: number }>('appointments', body);
      onBooked(created);
    } catch (e) {
      const found = conflictsOf(e);
      if (found) setConflicts(found);
      else if (e instanceof ApiError && e.status === 0) keepOnDevice();
      else setError(errorMessage(t, e));
    } finally { setBusy(false); }
  }

  if (queuedOffline) {
    return (
      <Modal title={t('newAppointment')} onClose={onBooked}>
        <p><strong>{patient?.name}</strong> <span className="num muted">{form.start.replace('T', ' ')}</span></p>
        <p className="warning">{t('savedOffline')}</p>
        <div className="row start"><button className="btn primary" onClick={() => onBooked()}>{t('done')}</button></div>
      </Modal>
    );
  }

  return (
    <Modal title={t('newAppointment')} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); book(false); }}>
        {error && <p role="alert" className="alert">{error}</p>}
        <fieldset>
          <legend>{t('patient')}</legend>
          {patient ? (
            <div className="row start"><strong>{patient.name}</strong><span className="num muted">{patient.phone}</span>
              <button type="button" className="btn small ghost" onClick={() => { setPatient(null); setQ(''); }}>{t('change')}</button></div>
          ) : (
            <>
              <input autoFocus placeholder={t('searchOrNewPatient')} value={q} onChange={(e) => { setQ(e.target.value); setDuplicates(null); }} />
              {offline && <p className="muted small">{t('offlineSearchHint')}</p>}
              {results.length > 0 && (
                <ul className="pick-list">
                  {results.map((p) => <li key={p.id}><button type="button" onClick={() => setPatient(p)}><strong>{p.name}</strong> <span className="num muted">{p.phone}</span></button></li>)}
                </ul>
              )}
              {q.trim().length > 1 && (
                <div className="row start rule-form">
                  <input type="tel" placeholder={t('phone')} value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
                  <button type="button" className="btn small" disabled={busy} onClick={() => createPatient(false)}>{t('addAsNewPatient')}</button>
                </div>
              )}
              {duplicates && (
                <div className="warning">
                  <p>{t('possibleDuplicate')}</p>
                  <ul className="pick-list">{duplicates.map((p) => <li key={p.id}><button type="button" onClick={() => { setPatient(p); setDuplicates(null); }}>{p.name} · <span className="num">{p.phone}</span></button></li>)}</ul>
                  <button type="button" className="btn small" onClick={() => createPatient(true)}>{t('saveAnyway')}</button>
                </div>
              )}
            </>
          )}
        </fieldset>
        <div className="form inline">
          <label>{t('doctor')}<select value={form.doctor} onChange={(e) => {
            const room = roomOf(Number(e.target.value));
            setForm({ ...form, doctor: e.target.value, room: room ? String(room) : form.room }); setConflicts(null);
          }}>{doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</select></label>
          <label>{t('roomFromDoctor')}<select value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label>{t('assistant')}
            <select value={form.assistant} onChange={(e) => setForm({ ...form, assistant: e.target.value })}>
              <option value="">{t('assistantAuto')}</option><option value="0">{t('noAssistant')}</option>
              {assistants.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
            </select>
          </label>
          <label>{t('time')}<input type="datetime-local" required value={form.start}
            onChange={(e) => { setForm({ ...form, start: e.target.value }); setConflicts(null); }} /></label>
          <label>{t('duration')}
            <select value={form.minutes} onChange={(e) => { setForm({ ...form, minutes: e.target.value }); setConflicts(null); }}>
              <option value="">{t('durationAuto')}</option>
              {DURATIONS.map((m) => <option key={m} value={m}>{m} {t('minutes')}</option>)}
            </select>
          </label>
        </div>
        <p className="muted small">{t('durationNote')}</p>
        {conflicts && <OverlapWarning conflicts={conflicts} me={me} actionLabel={t('bookAnyway')} busy={busy} onAccept={() => book(true)} />}
        <div className="row start"><button className="btn primary" disabled={busy || !patient}>{t('book')}</button></div>
      </form>
    </Modal>
  );
}

export function AppointmentDialog({ me, appt, rooms, doctors, assistants, onClose, onChanged, onOpenPatient }: {
  me: Me; appt: Appointment; rooms: Room[]; doctors: Doctor[]; assistants: Assistant[];
  onClose: () => void; onChanged: () => void; onOpenPatient: (id: number) => void;
}) {
  const { lang, t } = useLang();
  const [moving, setMoving] = useState(false);
  const [form, setForm] = useState({ room: String(appt.room_id), doctor: String(appt.doctor_id),
    start: isoToLocalValue(appt.start, me.timezone), minutes: '' });
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'full', timeStyle: 'short' });
  const duration = Math.round((new Date(appt.end).getTime() - new Date(appt.start).getTime()) / 60000);
  const name = (list: { id: number; full_name: string }[], id: number | null) => list.find((x) => x.id === id)?.full_name ?? '—';

  async function run(path: string, body: object) {
    setBusy(true); setError('');
    try { await api(path, body); onChanged(); }
    catch (e) { const found = conflictsOf(e); if (found) setConflicts(found); else setError(errorMessage(t, e)); }
    finally { setBusy(false); }
  }
  const moveBody = (allowOverlap: boolean) => ({ room_id: Number(form.room), doctor_id: Number(form.doctor), start: form.start,
    minutes: form.minutes ? Number(form.minutes) : duration, allow_overlap: allowOverlap });
  const actual = appt.session_started_at
    ? Math.max(1, Math.round(((appt.session_ended_at ? new Date(appt.session_ended_at).getTime() : Date.now()) - new Date(appt.session_started_at).getTime()) / 60000))
    : null;

  return (
    <Modal title={appt.patient_name ?? t('appointment')} onClose={onClose}>
      {error && <p role="alert" className="alert">{error}</p>}
      <dl className="facts">
        <dt>{t('time')}</dt><dd className="num">{fmt.format(new Date(appt.start))}</dd>
        {actual !== null && <><dt>{t('actualSession')}</dt><dd className="num">{actual} {t('minutes')}{!appt.session_ended_at && ` (${t('inSessionNow')})`}</dd></>}
        <dt>{t('room')}</dt><dd>{rooms.find((r) => r.id === appt.room_id)?.name}</dd>
        <dt>{t('doctor')}</dt><dd>{name(doctors, appt.doctor_id)}</dd>
        <dt>{t('assistant')}</dt><dd>{name(assistants, appt.assistant_id)}</dd>
        <dt>{t('status')}</dt><dd><span className={`badge status-${appt.status}`}>{t(appt.status)}</span></dd>
      </dl>
      <div className="actions">
        {me.permissions.includes('patients.view') && <button className="btn small" onClick={() => onOpenPatient(appt.patient_id)}>{t('patientFile')}</button>}
        {me.permissions.includes('patients.view') && appt.status === 'booked' && (
          <WhatsAppButton small patientId={appt.patient_id} kind="reminder" label={t('waReminder')} vars={{
            name: (appt.patient_name ?? '').split(' ')[0], clinic: me.clinic, doctor: doctors.find((d) => d.id === appt.doctor_id)?.full_name,
            date: new Date(appt.start).toLocaleDateString(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, weekday: 'long', day: 'numeric', month: 'long' }),
            time: new Date(appt.start).toLocaleTimeString('en-GB', { timeZone: me.timezone, hour: '2-digit', minute: '2-digit', hour12: false }) }} />
        )}
        {nextSteps(me, appt).map((s) => (
          <button key={s.to} className={`btn small ${s.undo ? 'ghost' : s.danger ? '' : 'primary'}`} disabled={busy}
            onClick={() => run(`appointments/${appt.id}/status`, { status: s.to })}>{t(s.label)}</button>
        ))}
        {canMove(me, appt) && !moving && <button className="btn small ghost" onClick={() => setMoving(true)}>{t('reschedule')}</button>}
      </div>
      {moving && (
        <form className="form inline" onSubmit={(e) => { e.preventDefault(); run(`appointments/${appt.id}/move`, moveBody(false)); }}>
          <label>{t('room')}<select value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label>{t('doctor')}<select value={form.doctor} onChange={(e) => setForm({ ...form, doctor: e.target.value })}>{doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</select></label>
          <label>{t('time')}<input type="datetime-local" required value={form.start} onChange={(e) => { setForm({ ...form, start: e.target.value }); setConflicts(null); }} /></label>
          <label>{t('duration')}
            <select value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })}>
              <option value="">{duration} {t('minutes')}</option>
              {DURATIONS.filter((m) => m !== duration).map((m) => <option key={m} value={m}>{m} {t('minutes')}</option>)}
            </select>
          </label>
          <button className="btn primary" disabled={busy}>{t('save')}</button>
        </form>
      )}
      {moving && conflicts && <OverlapWarning conflicts={conflicts} me={me} actionLabel={t('saveAnywayMove')} busy={busy}
        onAccept={() => run(`appointments/${appt.id}/move`, moveBody(true))} />}
    </Modal>
  );
}

/** Booking from anywhere (top bar, patient list): loads doctors/assistants and starts at the next quarter hour. */
export function QuickBooking({ me, rooms, patient, onClose, onBooked, date, doctorId }: {
  me: Me; rooms: Room[]; patient?: Patient; onClose: () => void; onBooked: (created?: { id: number }) => void;
  date?: string; doctorId?: number | null; // e.g. a follow-up visit prepared from a treatment
}) {
  const [staff, setStaff] = useState<{ doctors: Doctor[]; assistants: Assistant[] } | null>(null);
  useEffect(() => {
    // The assistant list is optional (e.g. offline with no saved copy): booking still works without it.
    Promise.all([api<Doctor[]>('doctors'), api<Assistant[]>('assistants').catch(() => [] as Assistant[])])
      .then(([doctors, assistants]) => setStaff({ doctors, assistants })).catch(onClose);
  }, []);
  if (!staff) return null;
  const now = zoned(new Date(), me.timezone);
  const next = Math.min(23 * 60 + 45, Math.ceil((now.minutes + 1) / 15) * 15);
  const start = date && date > now.date ? localValue(date, 9 * 60) : localValue(now.date, next);
  return <BookingDialog me={me} slot={{ start, doctor_id: doctorId ?? undefined }} rooms={rooms} doctors={staff.doctors}
    assistants={staff.assistants} initialPatient={patient} onClose={onClose} onBooked={onBooked} />;
}

/** Day-of-week index and minute helpers re-exported for the grid. */
export { zoned };
