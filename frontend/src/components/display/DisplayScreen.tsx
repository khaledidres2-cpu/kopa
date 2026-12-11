import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../i18n';
import { chime, unlockSound } from '../../lib/chime';

type Entry = { key: string; number: number; room: string; room_id: number; stage: string; first_name?: string; called_at?: string | null };
type State = {
  clinic: string; has_logo: boolean; timezone: string; server_time: string;
  rooms: { id: number; name: string; current: Entry[]; waiting: Entry[] }[];
  called: Entry[]; reception: Entry[]; done: Entry[];
};

const POLL_MS = 3000;
const STALE_MS = 12000;     // after this, show the "connection lost" warning
const HIDE_MS = 60000;      // after this, stop showing old numbers at all

/** Full-screen, read-only waiting-room TV. Opened with the clinic's secret link; no sign-in. */
export default function DisplayScreen({ token }: { token: string }) {
  const { lang, t } = useLang();
  const [state, setState] = useState<State | null>(null);
  const [lastOk, setLastOk] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [notFound, setNotFound] = useState(false);
  const [started, setStarted] = useState(false);
  const [flash, setFlash] = useState<Entry | null>(null);
  const announced = useRef<Set<string> | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const response = await fetch(`/api/display/${encodeURIComponent(token)}`, { cache: 'no-store' });
        if (response.status === 404) { if (!cancelled) setNotFound(true); return; }
        if (!response.ok) throw new Error(String(response.status));
        const data: State = await response.json();
        if (cancelled) return;
        // Announce each new call once (number + room), with a chime and a large banner.
        const keys = data.called.map((c) => `${c.key}:${c.called_at}`);
        if (announced.current) {
          const fresh = data.called.filter((c) => !announced.current!.has(`${c.key}:${c.called_at}`));
          if (fresh.length) {
            setFlash(fresh[fresh.length - 1]);
            chime(2);
            speak(fresh[fresh.length - 1]);
          }
        }
        announced.current = new Set(keys);
        setState(data); setLastOk(Date.now()); setNotFound(false);
      } catch { /* keep the last time we heard from the server; the warning appears by itself */ }
    }
    poll();
    const timer = setInterval(poll, POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { cancelled = true; clearInterval(timer); clearInterval(clock); };
  }, [token]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 12000);
    return () => clearTimeout(timer);
  }, [flash]);

  function speak(e: Entry) {
    try {
      const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang));
      if (!voice) return; // only if the TV has a voice for this language; the chime always plays
      const u = new SpeechSynthesisUtterance(`${t('number')} ${e.number}، ${t('pleaseEnter')} ${t('toRoom')} ${e.room}`);
      u.voice = voice; u.lang = voice.lang;
      speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }

  function start() {
    unlockSound();
    setStarted(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
  }

  if (notFound) return <div className="tv tv-message">{t('screenNotFound')}</div>;
  const age = lastOk ? now - lastOk : Infinity;
  const stale = age > STALE_MS;
  const hidden = age > HIDE_MS;
  const clock = state ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', {
    timeZone: state.timezone, hour: '2-digit', minute: '2-digit' }).format(now) : '';
  const label = (e: Entry) => <>{e.number}{e.first_name && <small> {e.first_name}</small>}</>;

  return (
    <div className={`tv ${stale ? 'stale' : ''}`} onClick={!started ? start : undefined}>
      <header className="tv-header">
        <div className="tv-brand">
          {state?.has_logo && <img src={`/api/display/${encodeURIComponent(token)}/logo`} alt="" />}
          <strong>{state?.clinic ?? ''}</strong>
        </div>
        <span className="tv-clock num">{clock}</span>
      </header>

      {stale && <div className="tv-offline" role="alert">{hidden ? t('connectionLostLong') : t('connectionLost')}</div>}

      {state && !hidden && (
        <main className="tv-body">
          {flash && (
            <div className="tv-flash" role="status">
              <span>{t('pleaseEnter')}</span>
              <strong className="num">{t('number')} {label(flash)}</strong>
              <span>{t('toRoom')} {flash.room}</span>
            </div>
          )}
          <div className="tv-rooms">
            {state.rooms.map((r) => (
              <section key={r.id} className="tv-room">
                <h2>{r.name}</h2>
                {r.current.length ? r.current.map((e) => (
                  <div key={e.key} className={`tv-current ${e.stage}`}>
                    <strong className="num">{label(e)}</strong>
                    <span>{t(`stage_${e.stage}` as never)}</span>
                  </div>
                )) : <div className="tv-current empty">—</div>}
                <div className="tv-next">
                  <span>{t('nextNumbers')}</span>
                  <div className="num">{r.waiting.slice(0, 6).map((e) => <b key={e.key}>{label(e)}</b>)}</div>
                </div>
              </section>
            ))}
          </div>
          {state.reception.length > 0 && (
            <div className="tv-strip">
              <span>{t('stage_reception')}</span>
              <div className="num">{state.reception.map((e) => <b key={e.key}>{label(e)}</b>)}</div>
            </div>
          )}
        </main>
      )}

      {!started && <button className="tv-start" onClick={start}>{t('screenStart')}</button>}
    </div>
  );
}
