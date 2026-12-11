import { useEffect, useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang } from '../i18n';
import { addDays, formatDay, minutesToHHMM, todayIn, zoned } from '../lib/clinicTime';
import { nextSteps } from '../lib/visitFlow';
import type { Appointment, Doctor, Me, Room } from '../types';

/** Home page: today's visits per room, with the next step for each visit one click away. */
export default function TodayPage({ me, rooms, reloadKey, onOpenPatient }: {
  me: Me; rooms: Room[]; reloadKey: number; onOpenPatient: (id: number) => void;
}) {
  const { lang, t } = useLang();
  const today = todayIn(me.timezone);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [a, d] = await Promise.all([
        api<Appointment[]>(`appointments?date_from=${today}&date_to=${addDays(today, 1)}`), api<Doctor[]>('doctors')]);
      setAppointments(a); setDoctors(d);
      if (me.permissions.includes('patients.medical')) setFlags(await api<number[]>('patients/allergy-flags'));
      setError('');
    } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000); // keep the day fresh until live updates arrive
    return () => clearInterval(timer);
  }, [reloadKey]);

  async function setStatus(a: Appointment, status: string) {
    setBusy(true);
    try { await api(`appointments/${a.id}/status`, { status }); await load(); } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  const active = appointments.filter((a) => a.status !== 'cancelled');
  const count = (...s: string[]) => active.filter((a) => s.includes(a.status)).length;
  const cards = [
    { label: t('todayAppointments'), value: active.filter((a) => a.status !== 'no_show').length },
    { label: t('waitingNow'), value: count('waiting', 'called') },
    { label: t('withDoctorNow'), value: count('with_doctor') },
    { label: t('completedToday'), value: count('completed') },
  ];
  const visibleRooms = rooms.filter((r) => me.role !== 'doctor' && me.role !== 'assistant' || active.some((a) => a.room_id === r.id));

  return (
    <>
      <div className="row">
        <h1>{t('todayTitle')} <span className="muted small">{formatDay(today, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h1>
      </div>
      <div className="stat-cards">
        {cards.map((c) => <div key={c.label} className="stat"><span className="muted">{c.label}</span><strong className="num">{c.value}</strong></div>)}
      </div>
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="room-columns">
        {visibleRooms.map((room) => {
          const list = active.filter((a) => a.room_id === room.id);
          return (
            <section key={room.id} className="card room-day">
              <h2>{room.name}</h2>
              {list.length === 0 ? <p className="muted small">{t('noAppointments')}</p> : list.map((a) => (
                <article key={a.id} className={`visit status-${a.status}`}>
                  <div className="row">
                    <span className="num visit-time">{minutesToHHMM(zoned(a.start, me.timezone).minutes)}</span>
                    <span className={`badge status-${a.status}`}>{t(a.status)}</span>
                  </div>
                  <button className="link" onClick={() => onOpenPatient(a.patient_id)}><strong>{a.patient_name}</strong></button>
                  {flags.includes(a.patient_id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}
                  <span className="muted small">{doctors.find((d) => d.id === a.doctor_id)?.full_name}</span>
                  <div className="actions">
                    {nextSteps(me, a).map((s) => <button key={s} className="btn small" disabled={busy} onClick={() => setStatus(a, s)}>{t(s)}</button>)}
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
