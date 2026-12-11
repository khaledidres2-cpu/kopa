import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { LangContext, makeTranslate, roleLabel, type Lang } from './i18n';
import type { Me, Room } from './types';
import LoginForm from './components/LoginForm';
import RoomsPanel from './components/RoomsPanel';
import PatientsPanel from './components/PatientsPanel';
import AppointmentsPanel from './components/AppointmentsPanel';

// Remember language/theme on this device only. Storage can be unavailable, so never let it crash the app.
function readSetting(key: string, fallback: string) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function saveSetting(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => (readSetting('kopa.lang', 'ar') === 'en' ? 'en' : 'ar'));
  const [dark, setDark] = useState(() => readSetting('kopa.theme', 'light') === 'dark');
  const [me, setMe] = useState<Me | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [checked, setChecked] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const t = useMemo(() => makeTranslate(lang), [lang]);

  async function loadSession() {
    setMe(await api<Me>('me'));
    setRooms(await api<Room[]>('rooms'));
  }

  useEffect(() => { loadSession().catch(() => setMe(null)).finally(() => setChecked(true)); }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.classList.toggle('dark', dark);
    saveSetting('kopa.lang', lang);
    saveSetting('kopa.theme', dark ? 'dark' : 'light');
  }, [lang, dark]);

  async function signOut() {
    await api('logout', {}).catch(() => {});
    setMe(null);
    setRooms([]);
  }

  const canManagePatients = me?.role === 'owner' || me?.role === 'reception';
  const seesClinicalLists = me && ['owner', 'reception', 'doctor'].includes(me.role);

  return (
    <LangContext.Provider value={{ lang, t }}>
      <header className="topbar">
        <strong className="brand">{t('appName')}</strong>
        <div className="row">
          <button className="btn ghost light" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{t('switchLang')}</button>
          <button className="btn ghost light" aria-pressed={dark} onClick={() => setDark(!dark)}>{t('theme')}</button>
          {me && <button className="btn ghost light" onClick={signOut}>{t('signOut')}</button>}
        </div>
      </header>
      <p className="banner">{t('previewBanner')}</p>

      <main className="page">
        {!checked ? null : !me ? (
          <LoginForm onSignedIn={loadSession} />
        ) : (
          <>
            <div className="heading">
              <h1>{me.clinic}</h1>
              <p className="muted">{me.full_name || me.email} · {roleLabel(t, me.role)}</p>
            </div>
            <RoomsPanel rooms={rooms} canAdd={me.role === 'owner'} onChanged={loadSession} />
            {seesClinicalLists && (
              <>
                <PatientsPanel canAdd={canManagePatients} onChanged={() => setReloadKey((k) => k + 1)} />
                <AppointmentsPanel me={me} rooms={rooms} reloadKey={reloadKey} />
              </>
            )}
          </>
        )}
      </main>
    </LangContext.Provider>
  );
}
