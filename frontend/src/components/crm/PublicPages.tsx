import { useEffect, useState } from 'react';
import { ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';

async function call<T>(path: string, body?: object): Promise<T> {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, data?.detail ?? null);
  return data as T;
}

type BookingPage = { clinic: string; address: string; phone: string; note: string; doctors: { id: number; name: string }[];
  minutes: number; slots: { date: string; times: string[] }[] };

/** The clinic's public booking page (/book/<link>): pick a day and time, leave a name and phone. Reception confirms. */
export function PublicBooking({ token }: { token: string }) {
  const { t, lang } = useLang();
  const [page, setPage] = useState<BookingPage | null>(null);
  const [missing, setMissing] = useState(false);
  const [doctor, setDoctor] = useState('');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [form, setForm] = useState({ name: '', phone: '', note: '', website: '' });
  const [done, setDone] = useState<{ date: string; time: string; phone: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => call<BookingPage>(`public/booking/${encodeURIComponent(token)}${doctor ? `?doctor_id=${doctor}` : ''}`)
    .then((p) => { setPage(p); if (!p.slots.find((s) => s.date === day)) { setDay(p.slots[0]?.date ?? ''); setTime(''); } }).catch(() => setMissing(true));
  useEffect(() => { load(); }, [doctor]);
  const fmtDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  async function send(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await call<{ date: string; time: string; phone: string }>(`public/booking/${encodeURIComponent(token)}`,
        { ...form, doctor_id: doctor ? Number(doctor) : null, date: day, time });
      setDone(r);
    } catch (err) { setError(errorMessage(t, err)); load(); } finally { setBusy(false); }
  }
  if (missing) return <main className="page public-quote"><p className="alert">{t('bookLinkGone')}</p></main>;
  if (!page) return <main className="page public-quote"><p className="muted">{t('loading')}</p></main>;
  const slots = page.slots.find((s) => s.date === day)?.times ?? [];
  return (
    <main className="page public-quote">
      <header className="pq-head"><div><h1>{page.clinic}</h1><p className="muted small">{page.address} {page.phone && <span className="num" dir="ltr">· {page.phone}</span>}</p></div></header>
      <h2>{t('bookTitle')}</h2>
      {page.note && <p className="hint">{page.note}</p>}
      {done ? (
        <p className="success">{t('bookDone').replace('{date}', fmtDay(done.date)).replace('{time}', done.time)}</p>
      ) : (
        <form className="form" onSubmit={send}>
          {page.doctors.length > 1 && <label>{t('doctor')}<select value={doctor} onChange={(e) => setDoctor(e.target.value)}>
            <option value="">{t('bookAnyDoctor')}</option>{page.doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
          {page.slots.length === 0 ? <p className="muted">{t('bookNoSlots')}</p> : <>
            <div className="day-pills">{page.slots.map((s) => <button type="button" key={s.date} className={`pill ${s.date === day ? 'on' : ''}`} onClick={() => { setDay(s.date); setTime(''); }}>{fmtDay(s.date)}</button>)}</div>
            <div className="time-grid">{slots.map((x) => <button type="button" key={x} className={`pill num ${x === time ? 'on' : ''}`} onClick={() => setTime(x)}>{x}</button>)}</div>
          </>}
          <label>{t('name')}<input required minLength={2} maxLength={150} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" /></label>
          <label>{t('phone')}<input required type="tel" minLength={7} maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" /></label>
          <label>{t('bookReason')}<input maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
          <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
          {error && <p className="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !day || !time}>{t('bookSend')}</button>
          <p className="muted small">{t('bookPrivacy')}</p>
        </form>
      )}
    </main>
  );
}

/** Post-visit rating page (/rate/<link>, opened from the QR or WhatsApp). */
export function PublicRating({ token }: { token: string }) {
  const { t } = useLang();
  const [info, setInfo] = useState<{ clinic: string; doctor: string; done: boolean } | null>(null);
  const [missing, setMissing] = useState(false);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { call<{ clinic: string; doctor: string; done: boolean }>(`public/rate/${encodeURIComponent(token)}`).then(setInfo).catch(() => setMissing(true)); }, [token]);
  if (missing) return <main className="page public-quote"><p className="alert">{t('rateLinkGone')}</p></main>;
  if (!info) return <main className="page public-quote"><p className="muted">{t('loading')}</p></main>;
  return (
    <main className="page public-quote rate-page">
      <header className="pq-head"><div><h1>{info.clinic}</h1></div></header>
      {info.done || sent ? <p className="success">{t('rateThanks')}</p> : (
        <form className="form" onSubmit={async (e) => {
          e.preventDefault(); setError('');
          try { await call(`public/rate/${encodeURIComponent(token)}`, { stars, comment }); setSent(true); } catch (err) { setError(errorMessage(t, err)); }
        }}>
          <h2>{t('rateTitle')}</h2>
          {info.doctor && <p className="muted">{t('doctor')}: {info.doctor}</p>}
          <div className="star-pick" role="radiogroup" aria-label={t('rateTitle')}>
            {[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} role="radio" aria-checked={stars === n} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)} aria-label={String(n)}>★</button>)}
          </div>
          <label>{t('rateComment')}<textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
          {error && <p className="alert">{error}</p>}
          <button className="btn primary" disabled={!stars}>{t('rateSend')}</button>
        </form>
      )}
    </main>
  );
}
