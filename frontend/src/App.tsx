import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { LangContext, makeTranslate, roleLabel, type Lang, type TextKey } from './i18n';
import type { Me, Room } from './types';
import LoginForm from './components/LoginForm';
import RoomsPanel from './components/RoomsPanel';
import PatientsPanel from './components/PatientsPanel';
import AppointmentsPanel from './components/AppointmentsPanel';
import UsersPage from './components/UsersPage';
import PermissionsPage from './components/PermissionsPage';
import AccountPage from './components/AccountPage';

type Page = 'home' | 'users' | 'permissions' | 'account';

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
  const [page, setPage] = useState<Page>('home');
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
    setPage('home');
  }

  const can = (permission: string) => me?.permissions.includes(permission as never) ?? false;
  const isOwner = me?.role === 'owner';
  // Menu items appear only for what this person may use (the API enforces the same rules).
  const menu: { page: Page; label: TextKey; show: boolean }[] = [
    { page: 'home', label: 'navHome', show: true },
    { page: 'users', label: 'navUsers', show: isOwner },
    { page: 'permissions', label: 'navPermissions', show: isOwner },
    { page: 'account', label: 'navAccount', show: true },
  ];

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

      {!checked ? null : !me ? (
        <main className="page"><LoginForm onSignedIn={loadSession} /></main>
      ) : (
        <div className="shell">
          <nav className="sidebar" aria-label={t('appName')}>
            <div className="who">
              <strong>{me.clinic}</strong>
              <span className="muted">{me.full_name || me.email}</span>
              <span className="muted">{roleLabel(t, me.role)}</span>
            </div>
            {menu.filter((m) => m.show).map((m) => (
              <button key={m.page} className={`nav-item ${page === m.page ? 'current' : ''}`}
                aria-current={page === m.page ? 'page' : undefined} onClick={() => setPage(m.page)}>
                {t(m.label)}
              </button>
            ))}
          </nav>

          <main className="page">
            {page === 'home' && (
              <>
                <RoomsPanel rooms={rooms} canAdd={isOwner} onChanged={loadSession} />
                {can('patients.view') && (
                  <PatientsPanel canAdd={can('patients.create')} onChanged={() => setReloadKey((k) => k + 1)} />
                )}
                {can('appointments.view') && <AppointmentsPanel me={me} rooms={rooms} reloadKey={reloadKey} />}
              </>
            )}
            {page === 'users' && isOwner && <UsersPage myEmail={me.email} />}
            {page === 'permissions' && isOwner && <PermissionsPage />}
            {page === 'account' && <AccountPage me={me} />}
          </main>
        </div>
      )}
    </LangContext.Provider>
  );
}
