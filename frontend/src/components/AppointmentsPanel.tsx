import { useEffect, useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang } from '../i18n';
import type { Appointment, AppointmentStatus, Assistant, Doctor, Me, Patient, Room } from '../types';

// Mirrors the rules enforced by the API (backend/app/routers/appointments.py).
const STAFF_NEXT: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
  booked: ['waiting', 'cancelled', 'no_show'],
  waiting: ['called', 'cancelled', 'no_show'],
  called: ['with_doctor', 'waiting'],
  reception: ['completed'],
};
const DOCTOR_NEXT: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
  called: ['with_doctor'],
  with_doctor: ['reception'],
};

type Props = { me: Me; rooms: Room[]; reloadKey: number; onOpenPatient: (id: number) => void };

export default function AppointmentsPanel({ me, rooms, reloadKey, onOpenPatient }: Props) {
  const { lang, t } = useLang();
  const canBook = me.permissions.includes('appointments.book');
  const canFlow = me.permissions.includes('appointments.flow');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [assistants, setAssistants] = useState<Assistant[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  // assistant: '' = automatic (doctor's default), '0' = none, otherwise an assistant id
  const [form, setForm] = useState({ patient: '', room: '', doctor: '', assistant: '', start: '', end: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // All times are shown in the clinic's timezone, whatever the device is set to.
  const timeFormat = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', {
    timeZone: me.timezone, dateStyle: 'medium', timeStyle: 'short',
  });

  async function load() {
    try {
      const [a, p, d, s] = await Promise.all([
        api<Appointment[]>('appointments'),
        me.permissions.includes('patients.view') ? api<Patient[]>('patients?limit=200') : Promise.resolve([]),
        api<Doctor[]>('doctors'),
        api<Assistant[]>('assistants'),
      ]);
      setAppointments(a);
      setPatients(p);
      setDoctors(d);
      setAssistants(s);
      setFlags(await api<number[]>('patients/allergy-flags'));
    } catch (e) {
      setError(errorMessage(t, e));
    }
  }
  useEffect(() => { load(); }, [reloadKey]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  // Values are local clinic time "YYYY-MM-DDTHH:mm"; string order equals time order.
  function addMinutes(value: string, minutes: number): string {
    const d = new Date(value);
    d.setMinutes(d.getMinutes() + minutes);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function changeStart(e: React.ChangeEvent<HTMLInputElement>) {
    const start = e.target.value;
    // Suggest a 30-minute visit whenever the end is empty or no longer after the start.
    const end = start && (!form.end || form.end <= start) ? addMinutes(start, 30) : form.end;
    setForm({ ...form, start, end });
  }

  function book(event: React.FormEvent) {
    event.preventDefault();
    if (form.end <= form.start) {
      setError(t('errEndBeforeStart'));
      return;
    }
    // datetime-local gives "2027-01-01T09:00" with no zone; the API reads it as clinic time.
    run(() => api('appointments', {
      patient_id: Number(form.patient), room_id: Number(form.room), doctor_id: Number(form.doctor),
      assistant_id: form.assistant === '' ? null : Number(form.assistant),
      start: form.start, end: form.end,
    }));
  }

  const nextSteps = (a: Appointment) =>
    (me.role === 'doctor' ? DOCTOR_NEXT[a.status] : canFlow ? STAFF_NEXT[a.status] : undefined) ?? [];
  const nameOf = (list: { id: number; full_name: string }[], id: number | null) => list.find((x) => x.id === id)?.full_name;
  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [field]: e.target.value });

  return (
    <section className="card">
      <div className="row">
        <h2>{t('appointments')}</h2>
        <button className="btn ghost" disabled={busy} onClick={() => run(load)}>{t('refresh')}</button>
      </div>
      {error && <p role="alert" className="alert">{error}</p>}

      {canBook && (
        <form onSubmit={book} className="form inline">
          <label>{t('patient')}
            <select required value={form.patient} onChange={set('patient')}>
              <option value="">—</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>{t('room')}
            <select required value={form.room} onChange={set('room')}>
              <option value="">—</option>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label>{t('doctor')}
            <select required value={form.doctor} onChange={set('doctor')}>
              <option value="">—</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
          </label>
          <label>{t('assistant')}
            <select value={form.assistant} onChange={set('assistant')}>
              <option value="">{t('assistantAuto')}</option>
              <option value="0">{t('noAssistant')}</option>
              {assistants.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
            </select>
          </label>
          <label>{t('start')} ({t('clinicTime')})
            <input required type="datetime-local" value={form.start} onChange={changeStart} />
          </label>
          <label>{t('end')}
            <input required type="datetime-local" value={form.end} onChange={set('end')} />
          </label>
          <button className="btn primary" disabled={busy}>{t('book')}</button>
          <p className="muted hint">{t('durationHint')}</p>
        </form>
      )}

      {appointments.length === 0 ? <p className="muted">{t('noAppointments')}</p> : (
        <div className="grid">
          {appointments.map((a) => (
            <article key={a.id} className="tile">
              <button className="link" onClick={() => onOpenPatient(a.patient_id)}>
                <strong>{patients.find((p) => p.id === a.patient_id)?.name ?? `#${a.patient_id}`}</strong>
              </button>
              {flags.includes(a.patient_id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}
              <span className="muted">
                {rooms.find((r) => r.id === a.room_id)?.name} · {nameOf(doctors, a.doctor_id)}
                {a.assistant_id && <> · {nameOf(assistants, a.assistant_id)}</>}
              </span>
              <span className="num">{timeFormat.format(new Date(a.start))}</span>
              <span className={`badge status-${a.status}`}>{t(a.status)}</span>
              <div className="actions">
                {nextSteps(a).map((s) => (
                  <button key={s} className="btn small" disabled={busy}
                    onClick={() => run(() => api(`appointments/${a.id}/status`, { status: s }))}>
                    {t(s)}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
