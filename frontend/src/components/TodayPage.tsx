import RatingDialog from './crm/RatingDialog';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang } from '../i18n';
import { chime } from '../lib/chime';
import { addDays, formatDay, minutesToHHMM, todayIn, zoned } from '../lib/clinicTime';
import { nextSteps, type Step } from '../lib/visitFlow';
import type { Appointment, Doctor, Me, Room } from '../types';

const POLL_MS = 5000;

/** Home page = reception's control panel for today: arrivals, each room's line, and the doctor's "room ready" alerts. */
export default function TodayPage({ me, rooms, reloadKey, onOpenPatient }: {
  me: Me; rooms: Room[]; reloadKey: number; onOpenPatient: (id: number, tab?: string) => void;
}) {
  const { lang, t } = useLang();
  const today = todayIn(me.timezone);
  const canFlow = me.permissions.includes('appointments.flow');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  const [rating, setRating] = useState<Appointment | null>(null);
  const [stale, setStale] = useState<Appointment[]>([]);
  const [alerts, setAlerts] = useState<{ id: number; roomId: number; text: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const previous = useRef<Map<number, string> | null>(null);

  async function load() {
    try {
      const [a, d] = await Promise.all([
        api<Appointment[]>(`appointments?date_from=${today}&date_to=${addDays(today, 1)}`), api<Doctor[]>('doctors')]);
      // Doctor pressed "End session": tell reception straight away (sound + banner).
      if (previous.current && canFlow) {
        const fresh = a.filter((x) => x.status === 'reception' && previous.current!.get(x.id) === 'with_doctor');
        if (fresh.length) {
          chime(1);
          setAlerts((list) => [...list, ...fresh.map((x) => ({
            id: x.id, roomId: x.room_id, text: `${rooms.find((r) => r.id === x.room_id)?.name ?? ''} — ${t('roomReady')} (${x.patient_name})`,
          }))]);
        }
      }
      previous.current = new Map(a.map((x) => [x.id, x.status]));
      setAppointments(a); setDoctors(d);
      if (canFlow) setStale(await api<Appointment[]>('appointments/stale'));
      if (me.permissions.includes('patients.medical')) setFlags(await api<number[]>('patients/allergy-flags'));
      setError('');
    } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [reloadKey]);

  async function act(path: string, body: object) {
    setBusy(true); setError('');
    try { await api(path, body); await load(); }
    catch (e) { setError(errorMessage(t, e)); await load(); }   // refresh so the screen matches reality
    finally { setBusy(false); }
  }

  const active = appointments.filter((a) => a.status !== 'cancelled');
  const by = (...s: string[]) => active.filter((a) => s.includes(a.status));
  const time = (a: Appointment) => minutesToHHMM(zoned(a.start, me.timezone).minutes);
  const doctorName = (id: number) => doctors.find((d) => d.id === id)?.full_name ?? '';
  const roomName = (id: number) => rooms.find((r) => r.id === id)?.name ?? '';

  // "Undo finish" is only possible for 30 minutes after the visit was closed.
  const fresh = (a: Appointment) => !a.status_changed_at || Date.now() - new Date(a.status_changed_at).getTime() < 30 * 60000;
  // Steps that put a patient in a room are disabled while that room (or doctor) has someone else.
  const blocker = (a: Appointment): 'roomOccupiedHint' | 'doctorOccupiedHint' | null => {
    const others = active.filter((x) => x.id !== a.id && (x.status === 'called' || x.status === 'with_doctor'));
    if (others.some((x) => x.room_id === a.room_id)) return 'roomOccupiedHint';
    if (others.some((x) => x.doctor_id === a.doctor_id)) return 'doctorOccupiedHint';
    return null;
  };
  const buttons = (a: Appointment) => {
    const steps = nextSteps(me, a).filter((s) => s.label !== 'undo_finish' || fresh(a));
    const block = blocker(a);
    const needsRoom = (s: Step) => s.to === 'called' || (s.to === 'with_doctor' && a.status !== 'called');
    return <>
      {steps.map((s: Step) => (
        <button key={s.to} className={`btn small ${s.undo ? 'ghost' : s.danger ? 'subtle' : 'primary'}`}
          disabled={busy || (needsRoom(s) && block !== null)} title={needsRoom(s) && block ? t(block) : undefined}
          onClick={() => act(`appointments/${a.id}/status`, { status: s.to })}>{t(s.label)}</button>
      ))}
      {block && steps.some(needsRoom) && <span className="muted small">({t(block)})</span>}
    </>;
  };
  const who = (a: Appointment, extra?: string) => (
    <>
      <button className="link" onClick={() => onOpenPatient(a.patient_id)}><strong>{a.patient_name}</strong></button>
      {flags.includes(a.patient_id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}
      <span className="muted small">{extra ?? doctorName(a.doctor_id)}</span>
    </>
  );

  const cards = [
    { label: t('todayAppointments'), value: active.filter((a) => a.status !== 'no_show').length },
    { label: t('waitingNow'), value: by('waiting', 'called').length },
    { label: t('withDoctorNow'), value: by('with_doctor').length },
    { label: t('completedToday'), value: by('completed').length },
  ];
  const showRoom = (r: Room) => (me.role !== 'doctor' && me.role !== 'assistant') || active.some((a) => a.room_id === r.id);

  return (
    <>
      <h1>{t('todayTitle')} <span className="muted small">{formatDay(today, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h1>
      {alerts.map((al) => {
        const next = by('waiting').filter((a) => a.room_id === al.roomId).sort((x, y) => (x.queue_order ?? 0) - (y.queue_order ?? 0))[0];
        const dismiss = () => setAlerts((list) => list.filter((x) => x !== al));
        return (
          <div key={al.id} className="ready-alert" role="alert">
            <strong>🔔 {al.text}</strong>
            <div className="actions">
              {canFlow && next && (
                <button className="btn small primary" disabled={busy} onClick={async () => { dismiss(); await act(`rooms/${al.roomId}/call-next`, {}); }}>
                  {t('callNext')} — {t('number')} {next.queue_number}
                </button>
              )}
              <button className="btn small" onClick={dismiss}>{t('dismiss')}</button>
            </div>
          </div>
        );
      })}
      <div className="stat-cards">
        {cards.map((c) => <div key={c.label} className="stat"><span className="muted">{c.label}</span><strong className="num">{c.value}</strong></div>)}
      </div>
      {error && <p role="alert" className="alert">{error}</p>}

      {by('booked').length > 0 && (
        <section className="card">
          <h2>{t('notArrived')}</h2>
          <div className="visit-rows">
            {by('booked').map((a) => (
              <div key={a.id} className="visit-row">
                <span className="num visit-time">{time(a)}</span>
                <div className="visit-who">{who(a, `${roomName(a.room_id)} · ${doctorName(a.doctor_id)}`)}</div>
                <div className="actions">{buttons(a)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="room-columns">
        {rooms.filter(showRoom).map((room) => {
          const inRoom = by('called', 'with_doctor').filter((a) => a.room_id === room.id);
          const line = by('waiting').filter((a) => a.room_id === room.id)
            .sort((x, y) => (x.queue_order ?? 0) - (y.queue_order ?? 0));
          return (
            <section key={room.id} className="card room-day">
              <div className="row">
                <h2>{room.name} <span className="muted small">{doctors.filter((d) => d.room_id === room.id).map((d) => d.full_name).join('، ')}</span></h2>
                <span className={`badge ${inRoom.length ? 'status-with_doctor' : ''}`}>{inRoom.length ? t('roomBusy') : t('roomFree')}</span>
              </div>
              {canFlow && (
                <button className="btn primary" disabled={busy || inRoom.length > 0 || line.length === 0}
                  onClick={() => act(`rooms/${room.id}/call-next`, {})}>
                  {t('callNext')}{line[0] ? ` — ${t('number')} ${line[0].queue_number}` : ''}
                </button>
              )}
              {inRoom.map((a) => (
                <article key={a.id} className={`visit status-${a.status}`}>
                  <div className="row"><span className="queue-no num">{a.queue_number ?? '—'}</span><span className={`badge status-${a.status}`}>{t(a.status)}</span></div>
                  {who(a)}
                  <div className="actions">{buttons(a)}</div>
                </article>
              ))}
              <p className="muted small">{t('waitingLine')}: {line.length || t('noOneWaiting')}</p>
              {line.map((a, i) => (
                <article key={a.id} className="visit status-waiting">
                  <div className="row"><span className="queue-no num">{a.queue_number}</span><span className="num muted small">{time(a)}</span></div>
                  {who(a)}
                  <div className="actions">
                    {buttons(a)}
                    {canFlow && <>
                      <button className="btn small ghost" disabled={busy || i === 0} onClick={() => act(`appointments/${a.id}/queue`, { action: 'up' })} aria-label={t('moveUp')}>▲</button>
                      <button className="btn small ghost" disabled={busy || i === line.length - 1} onClick={() => act(`appointments/${a.id}/queue`, { action: 'down' })} aria-label={t('moveDown')}>▼</button>
                      <button className="btn small subtle" disabled={busy || i === 0} onClick={() => act(`appointments/${a.id}/queue`, { action: 'emergency' })}>{t('emergency')}</button>
                      <button className="btn small ghost" disabled={busy || i === line.length - 1} onClick={() => act(`appointments/${a.id}/queue`, { action: 'skip' })}>{t('skip')}</button>
                    </>}
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>

      {by('reception').length > 0 && (
        <section className="card">
          <h2>{t('atReceptionList')}</h2>
          <div className="visit-rows">
            {by('reception').map((a) => (
              <div key={a.id} className="visit-row">
                <span className="queue-no num">{a.queue_number ?? '—'}</span>
                <div className="visit-who">{who(a, `${roomName(a.room_id)} · ${doctorName(a.doctor_id)}`)}</div>
                <div className="actions">
                  {me.permissions.includes('finance.bill' as never) && <button className="btn small primary" onClick={() => onOpenPatient(a.patient_id, 'account')}>{t('finCheckout')}</button>}
                  <button className="btn small ghost" onClick={() => setRating(a)}>{t('crmAskRating')}</button>
                  {buttons(a)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {stale.length > 0 && (
        <details className="card">
          <summary><strong>{t('staleTitle')}</strong> <span className="num muted">({stale.length})</span></summary>
          <p className="muted small">{t('staleHint')}</p>
          <div className="visit-rows">
            {stale.map((a) => (
              <div key={a.id} className="visit-row">
                <span className="num small">{a.start.slice(0, 10)}</span>
                <div className="visit-who">{who(a, `${roomName(a.room_id)} · ${t(a.status)}`)}</div>
                <button className="btn small" disabled={busy} onClick={() => act(`appointments/${a.id}/close-stale`, {})}>{t('closeVisit')}</button>
              </div>
            ))}
          </div>
        </details>
      )}

      {by('completed', 'no_show').length > 0 && (
        <details className="card">
          <summary><strong>{t('completedList')}</strong> <span className="num muted">({by('completed', 'no_show').length})</span></summary>
          <div className="visit-rows">
            {by('completed', 'no_show').map((a) => (
              <div key={a.id} className="visit-row dimmed-row">
                <span className="num visit-time">{time(a)}</span>
                <div className="visit-who">{who(a)}</div>
                <span className={`badge status-${a.status}`}>{t(a.status)}</span>
                <div className="actions">{buttons(a)}</div>
              </div>
            ))}
          </div>
        </details>
      )}
      {rating && <RatingDialog me={me} appointmentId={rating.id} patient={{ id: rating.patient_id, name: rating.patient_name ?? '' }} onClose={() => setRating(null)} />}
    </>
  );
}
