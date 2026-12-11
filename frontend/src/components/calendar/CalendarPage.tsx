import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import {
  addDays, addMonths, formatDay, localValue, minutesToHHMM, monthGridStart, startOfMonth, startOfWeek, todayIn,
  WEEK_DAYS, weekdayOf, zoned,
} from '../../lib/clinicTime';
import type { Appointment, Assistant, Clinic, Doctor, Me, Room } from '../../types';
import { AppointmentDialog, BookingDialog } from './Dialogs';

type View = 'day' | 'week' | 'month';
const SLOT = 15;            // minutes per row
const ROW = 18;             // pixels per row
const COLORS = ['#05533d', '#b28b3c', '#2f6db3', '#7a4fb5', '#1f8a8a', '#b24a6b'];

type Props = { me: Me; rooms: Room[]; onOpenPatient: (id: number) => void };

export default function CalendarPage({ me, rooms, onOpenPatient }: Props) {
  const { lang, t } = useLang();
  const tz = me.timezone;
  const [view, setView] = useState<View>('day');
  const [anchor, setAnchor] = useState(() => todayIn(tz));
  const [groupBy, setGroupBy] = useState<'room' | 'doctor'>('room');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [assistants, setAssistants] = useState<Assistant[]>([]);
  const [hours, setHours] = useState<Clinic['working_hours'] | null>(null);
  const [booking, setBooking] = useState<{ start: string; room_id?: number; doctor_id?: number } | null>(null);
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [error, setError] = useState('');
  const canBook = me.permissions.includes('appointments.book');

  const range = useMemo(() => {
    if (view === 'day') return [anchor, addDays(anchor, 1)];
    if (view === 'week') { const s = startOfWeek(anchor); return [s, addDays(s, 7)]; }
    const s = monthGridStart(anchor); return [s, addDays(s, 42)];
  }, [view, anchor]);

  async function load() {
    setError('');
    try {
      const params = new URLSearchParams({ date_from: range[0], date_to: range[1] });
      if (doctorFilter && view !== 'day') params.set('doctor_id', doctorFilter);
      const [a, d, s] = await Promise.all([api<Appointment[]>('appointments?' + params), api<Doctor[]>('doctors'), api<Assistant[]>('assistants')]);
      setAppointments(a.filter((x) => x.status !== 'cancelled')); setDoctors(d); setAssistants(s);
    } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => { load(); }, [range[0], range[1], doctorFilter]);
  useEffect(() => { api<Clinic>('clinic').then((c) => setHours(c.working_hours)).catch(() => {}); }, []);

  // Vertical span: the clinic's widest opening hours, stretched to fit any appointment outside them.
  const [dayStart, dayEnd] = useMemo(() => {
    const spans = Object.values(hours ?? {}).filter(Boolean) as [string, string][];
    let lo = spans.length ? Math.min(...spans.map((s) => toMin(s[0]))) : 8 * 60;
    let hi = spans.length ? Math.max(...spans.map((s) => toMin(s[1]))) : 20 * 60;
    for (const a of appointments) {
      const s = zoned(a.start, tz), e = zoned(a.end, tz);
      lo = Math.min(lo, s.minutes); hi = Math.max(hi, e.date !== s.date ? 24 * 60 : e.minutes);
    }
    return [Math.floor(lo / 60) * 60, Math.min(24 * 60, Math.ceil(hi / 60) * 60)];
  }, [hours, appointments]);

  const colorOf = (doctorId: number) => COLORS[Math.max(0, doctors.findIndex((d) => d.id === doctorId)) % COLORS.length];
  const isClosed = (date: string) => hours ? hours[WEEK_DAYS[weekdayOf(date)]] === null : false;
  const step = (dir: number) => setAnchor(view === 'day' ? addDays(anchor, dir) : view === 'week' ? addDays(anchor, 7 * dir) : addMonths(anchor, dir));

  const title = view === 'day' ? formatDay(anchor, lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : view === 'week' ? `${formatDay(range[0], lang, { day: 'numeric', month: 'short' })} – ${formatDay(addDays(range[1], -1), lang, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : formatDay(startOfMonth(anchor), lang, { month: 'long', year: 'numeric' });

  // --- a time grid (day or week) -------------------------------------------------
  function TimeGrid({ columns }: { columns: { key: string; label: string; date: string; match: (a: Appointment) => boolean; slot: object; closed: boolean }[] }) {
    const rows = (dayEnd - dayStart) / SLOT;
    const today = todayIn(tz);
    const now = zoned(new Date(), tz).minutes;
    return (
      <div className="cal-grid" style={{ gridTemplateColumns: `60px repeat(${columns.length}, minmax(130px, 1fr))` }}>
        <div className="cal-head" />
        {columns.map((c) => <div key={c.key} className={`cal-head ${c.date === today && view === 'week' ? 'today' : ''}`}>{c.label}</div>)}
        <div className="cal-times" style={{ height: rows * ROW }}>
          {Array.from({ length: rows / 4 }, (_, i) => <span key={i} className="num" style={{ top: i * 4 * ROW }}>{minutesToHHMM(dayStart + i * 60)}</span>)}
        </div>
        {columns.map((c) => (
          <div key={c.key} className={`cal-col ${c.closed ? 'closed' : ''}`} style={{ height: rows * ROW }}
            onClick={(e) => {
              if (!canBook || e.target !== e.currentTarget) return;
              const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
              const minutes = dayStart + Math.floor(y / ROW) * SLOT;
              setBooking({ start: localValue(c.date, minutes), ...c.slot });
            }}>
            {c.date === today && now >= dayStart && now <= dayEnd && <div className="now-line" style={{ top: ((now - dayStart) / SLOT) * ROW }} />}
            {appointments.filter(c.match).map((a) => {
              const s = zoned(a.start, tz), e = zoned(a.end, tz);
              const startMin = s.date === c.date ? s.minutes : dayStart;
              const endMin = e.date === c.date ? e.minutes : dayEnd;
              return (
                <button key={a.id} className={`cal-event status-${a.status}`} title={a.patient_name}
                  style={{ top: ((startMin - dayStart) / SLOT) * ROW, height: Math.max(ROW, ((endMin - startMin) / SLOT) * ROW - 2), borderInlineStartColor: colorOf(a.doctor_id) }}
                  onClick={() => setSelected(a)}>
                  <strong>{a.patient_name}</strong>
                  <span className="num">{minutesToHHMM(s.minutes)}</span>
                  {groupBy === 'room' || view === 'week' ? <span>{doctors.find((d) => d.id === a.doctor_id)?.full_name}</span> : <span>{rooms.find((r) => r.id === a.room_id)?.name}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    );
  }

  const onDay = (date: string) => (a: Appointment) => zoned(a.start, tz).date === date || zoned(a.end, tz).date === date && zoned(a.end, tz).minutes > 0;

  let body: React.ReactNode;
  if (view === 'day') {
    const cols = groupBy === 'room'
      ? rooms.map((r) => ({ key: `r${r.id}`, label: r.name, date: anchor, match: (a: Appointment) => a.room_id === r.id && onDay(anchor)(a), slot: { room_id: r.id }, closed: isClosed(anchor) }))
      : doctors.map((d) => ({ key: `d${d.id}`, label: d.full_name, date: anchor, match: (a: Appointment) => a.doctor_id === d.id && onDay(anchor)(a), slot: { doctor_id: d.id }, closed: isClosed(anchor) }));
    body = cols.length ? <TimeGrid columns={cols} /> : <p className="muted">{t('noAppointments')}</p>;
  } else if (view === 'week') {
    const cols = Array.from({ length: 7 }, (_, i) => addDays(range[0], i)).map((date) => ({
      key: date, label: formatDay(date, lang, { weekday: 'short', day: 'numeric' }), date, match: onDay(date),
      slot: doctorFilter ? { doctor_id: Number(doctorFilter) } : {}, closed: isClosed(date),
    }));
    body = <TimeGrid columns={cols} />;
  } else {
    const month = anchor.slice(0, 7);
    const today = todayIn(tz);
    body = (
      <div className="month-grid">
        {WEEK_DAYS.map((d) => <div key={d} className="month-head">{t(`day_${d}` as never)}</div>)}
        {Array.from({ length: 42 }, (_, i) => addDays(range[0], i)).map((date) => {
          const list = appointments.filter((a) => zoned(a.start, tz).date === date);
          return (
            <button key={date} className={`month-cell ${date.slice(0, 7) !== month ? 'other' : ''} ${date === today ? 'today' : ''} ${isClosed(date) ? 'closed' : ''}`}
              onClick={() => { setAnchor(date); setView('day'); }}>
              <span className="num day-number">{Number(date.slice(8))}</span>
              {list.slice(0, 3).map((a) => <span key={a.id} className="month-event" style={{ borderInlineStartColor: colorOf(a.doctor_id) }}><span className="num">{minutesToHHMM(zoned(a.start, tz).minutes)}</span> {a.patient_name}</span>)}
              {list.length > 3 && <span className="muted small">+{list.length - 3}</span>}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section className="card">
      <div className="row cal-toolbar">
        <div className="row start">
          <button className="btn small" onClick={() => step(-1)} aria-label={t('previous')}>{lang === 'ar' ? '→' : '←'}</button>
          <button className="btn small" onClick={() => setAnchor(todayIn(tz))}>{t('today')}</button>
          <button className="btn small" onClick={() => step(1)} aria-label={t('nextPeriod')}>{lang === 'ar' ? '←' : '→'}</button>
          <h2 className="cal-title">{title}</h2>
        </div>
        <div className="row start">
          <div className="segmented" role="tablist">
            {(['day', 'week', 'month'] as View[]).map((v) => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}>{t(`view_${v}` as never)}</button>)}
          </div>
          {view === 'day' ? (
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'room' | 'doctor')} aria-label={t('groupBy')}>
              <option value="room">{t('byRoom')}</option><option value="doctor">{t('byDoctor')}</option>
            </select>
          ) : me.role !== 'doctor' && (
            <select value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)} aria-label={t('doctor')}>
              <option value="">{t('allDoctors')}</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
          )}
          {canBook && <button className="btn primary small" onClick={() => setBooking({ start: localValue(anchor, Math.max(dayStart, 9 * 60)) })}>{t('newAppointment')}</button>}
        </div>
      </div>
      {canBook && view !== 'month' && <p className="muted small">{t('calendarHint')}</p>}
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="cal-scroll">{body}</div>

      {booking && <BookingDialog me={me} slot={booking} rooms={rooms} doctors={doctors} assistants={assistants}
        onClose={() => setBooking(null)} onBooked={() => { setBooking(null); load(); }} />}
      {selected && <AppointmentDialog me={me} appt={selected} rooms={rooms} doctors={doctors} assistants={assistants}
        onClose={() => setSelected(null)} onChanged={() => { setSelected(null); load(); }}
        onOpenPatient={(id) => { setSelected(null); onOpenPatient(id); }} />}
    </section>
  );
}

function toMin(s: string) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }
