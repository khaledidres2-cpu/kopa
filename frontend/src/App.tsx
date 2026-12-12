import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { LangContext, makeTranslate, roleLabel, type Lang, type TextKey } from './i18n';
import type { Me, Patient, Room } from './types';
import LoginForm from './components/LoginForm';
import TodayPage from './components/TodayPage';
import DoctorPage from './components/DoctorPage';
import UsersPage from './components/UsersPage';
import PermissionsPage from './components/PermissionsPage';
import AccountPage from './components/AccountPage';
import SetupPage from './components/setup/SetupPage';
import PatientFilePage from './components/patient/PatientFilePage';
import Sidebar, { initialsOf, type NavPage } from './components/shell/Sidebar';
import Menu from './components/ui/Menu';
import { CalendarPlus, CircleUserRound, Languages, LogOut, Menu as MenuIcon, Moon, Plus, Sun, UserPlus } from 'lucide-react';
import QuickSearch, { type QuickSearchHandle } from './components/patient/QuickSearch';
import { AccountantHome, AssistantHome, NotificationBell, OwnerHome, ReceptionPanel, type Go } from './components/workspace/Homes';
import { clearRecent, remember, type RecentItem } from './lib/recent';
import CalendarPage from './components/calendar/CalendarPage';
import { QuickBooking } from './components/calendar/Dialogs';
import DisplayScreen from './components/display/DisplayScreen';
import AdminApp from './components/admin/AdminApp';
import LibraryPage from './components/library/LibraryPage';
import LabCenter from './components/lab/LabCenter';
import FinancePage from './components/finance/FinancePage';
import PublicQuote from './components/finance/PublicQuote';
import GrowthPage from './components/crm/GrowthPage';
import InventoryPage from './components/ops/InventoryPage';
import TeamPage from './components/ops/TeamPage';
import { PublicBooking, PublicRating } from './components/crm/PublicPages';
import ReportsPage from './components/clinical/ReportsPage';
import UpdateNotice from './components/UpdateNotice';
import PatientsPage from './components/patient/PatientsPage';
import NewPatientDialog from './components/patient/NewPatientDialog';
import OfflineBar from './components/OfflineBar';
import { clearCopy, clearOutbox, outboxCount, setOutboxOwner } from './lib/offline';
import { clearAllDrafts } from './lib/drafts';

type Page = 'home' | 'today' | 'finance' | 'growth' | 'inventory' | 'team' | 'calendar' | 'patients' | 'patient' | 'library' | 'lab' | 'reports' | 'users' | 'permissions' | 'settings' | 'account';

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
  const [patientId, setPatientId] = useState<number | null>(null);
  const [patientTab, setPatientTab] = useState<string | null>(null);
  const [labOrder, setLabOrder] = useState<number | null>(null);
  const [collapsed, setCollapsedState] = useState(() => { try { return localStorage.getItem('kopa.sidebar') === 'collapsed'; } catch { return false; } });
  const setCollapsed = (v: boolean) => { setCollapsedState(v); try { localStorage.setItem('kopa.sidebar', v ? 'collapsed' : 'open'); } catch { /* blocked */ } };
  const [mobileNav, setMobileNav] = useState(false);
  const [financeTab, setFinanceTab] = useState<string | null>(null);
  const [growthTab, setGrowthTab] = useState<string | null>(null);
  const search = useRef<QuickSearchHandle>(null);
  const [checked, setChecked] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [newPatientOpen, setNewPatientOpen] = useState(false);
  const [booking, setBooking] = useState<{ patient?: Patient } | null>(null);
  const t = useMemo(() => makeTranslate(lang), [lang]);

  async function loadSession() {
    const current = await api<Me>('me');
    setOutboxOwner(current.id);
    setMe(current);
    setRooms(await api<Room[]>('rooms'));
    // Keep a copy of the booking lists on this device so booking also works without internet.
    if (current.permissions.includes('appointments.book')) {
      api('doctors').catch(() => {}); api('assistants').catch(() => {});
    }
    return current;
  }

  // The waiting-room TV opens /display/<secret>: no sign-in, no menus.
  const displayToken = window.location.pathname.startsWith('/display/')
    ? decodeURIComponent(window.location.pathname.slice('/display/'.length)) : null;

  // Kopa's own administration lives at /admin, with its own sign-in.
  const isAdmin = window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');

  useEffect(() => {
    if (displayToken || isAdmin || /^\/(quote|book|rate)\//.test(window.location.pathname)) return;
    loadSession().catch(() => setMe(null)).finally(() => setChecked(true));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.classList.toggle('dark', dark);
    saveSetting('kopa.lang', lang);
    saveSetting('kopa.theme', dark ? 'dark' : 'light');
  }, [lang, dark]);

  async function signOut() {
    const unsent = outboxCount();
    if (unsent > 0 && !window.confirm(t('signOutUnsent').replace('{n}', String(unsent)))) return;
    await api('logout', {}).catch(() => {});
    // Nothing about this person's day stays on the device.
    clearOutbox();
    clearCopy();
    if (me) { clearAllDrafts(me.id); clearRecent(me.id); }
    setOutboxOwner(null);
    setMe(null);
    setRooms([]);
    setPage('home');
  }

  function openPatient(id: number, tab?: string) {
    setPatientId(id); setPatientTab(tab ?? null);
    setPage('patient');
  }
  function openLab(id: number) { setLabOrder(id); setPage('lab'); }
  function openFound(item: RecentItem) {
    if (me) remember(me.id, item);
    if (item.kind === 'lab') openLab(item.id); else openPatient(item.id);
  }
  const go: Go = { page: (p) => setPage(p), patient: openPatient, lab: openLab,
    finance: (tab) => { setFinanceTab(tab ?? null); setPage('finance'); },
    growth: (tab) => { setGrowthTab(tab ?? null); setPage('growth'); } };

  // Keyboard shortcuts: "/" search, Alt+N new patient, Alt+B new booking (ignored while typing or inside a window).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (!me || el.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('.modal-backdrop')) return;
      if (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); search.current?.focus(); }
      else if (e.altKey && e.code === 'KeyN' && me.permissions.includes('patients.create' as never)) { e.preventDefault(); setNewPatientOpen(true); }
      else if (e.altKey && e.code === 'KeyB' && me.permissions.includes('appointments.book' as never)) { e.preventDefault(); setBooking({}); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [me]);

  const can = (permission: string) => me?.permissions.includes(permission as never) ?? false;
  const isOwner = me?.role === 'owner';
  const inWizard = isOwner && !me?.setup_completed;
  // Menu items appear only for what this person may use (the API enforces the same rules).

  // A patient opens /quote/<secret> from the link the clinic sent: no sign-in, only that quote.
  const quoteToken = window.location.pathname.startsWith('/quote/') ? decodeURIComponent(window.location.pathname.slice('/quote/'.length)) : null;
  if (quoteToken) {
    return <LangContext.Provider value={{ lang, t }}><PublicQuote token={quoteToken} /></LangContext.Provider>;
  }
  // Public pages the clinic shares: online booking (/book/<link>) and post-visit rating (/rate/<link>).
  const publicPage = window.location.pathname.match(/^\/(book|rate)\/(.+)$/);
  if (publicPage) {
    const token = decodeURIComponent(publicPage[2]);
    return <LangContext.Provider value={{ lang, t }}>{publicPage[1] === 'book' ? <PublicBooking token={token} /> : <PublicRating token={token} />}</LangContext.Provider>;
  }
  if (displayToken) {
    return <LangContext.Provider value={{ lang, t }}><DisplayScreen token={displayToken} /></LangContext.Provider>;
  }
  if (isAdmin) {
    return (
      <LangContext.Provider value={{ lang, t }}>
        <header className="topbar">
          <strong className="brand">{t('adminTitle')}</strong>
          <div className="row">
            <button className="btn ghost light" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{t('switchLang')}</button>
            <button className="btn ghost light" aria-pressed={dark} onClick={() => setDark(!dark)}>{t('theme')}</button>
          </div>
        </header>
        <AdminApp />
      </LangContext.Provider>
    );
  }
  const sub = me?.subscription;
  const subDate = sub?.ends_on ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB',
    { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(sub.ends_on + 'T12:00:00')) : '';

  const goNav = (p: NavPage) => { setLabOrder(null); setFinanceTab(null); setGrowthTab(null); setMobileNav(false); setPage(p as Page); };
  const banners = (
    <div className="app-banners">
      <UpdateNotice signedIn={!!me} />
      {me && <OfflineBar me={me} onSent={() => setReloadKey((k) => k + 1)} />}
      {sub?.warn && (
        <p className="sub-banner" role="status">
          {(sub.status === 'expired' ? t('subExpired') : sub.status === 'active' ? t('subPaidEnds') : t('subTrialEnds'))
            .replace('{n}', String(sub.days_left ?? 0)).replace('{date}', subDate)}
        </p>
      )}
    </div>
  );

  if (checked && !me) {
    return (
      <LangContext.Provider value={{ lang, t }}>
        <header className="topbar">
          <strong className="brand">{t('appName')}</strong>
          <div className="row">
            <button className="btn ghost light" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{t('switchLang')}</button>
            <button className="btn ghost light" aria-pressed={dark} onClick={() => setDark(!dark)}>{t('theme')}</button>
          </div>
        </header>
        <p className="banner">{t('previewBanner')}</p>
        <main className="page"><LoginForm onSignedIn={async () => { await loadSession(); }} /></main>
      </LangContext.Provider>
    );
  }

  return (
    <LangContext.Provider value={{ lang, t }}>
      {!checked || !me ? null : (
        <div className={`app ${collapsed ? 'collapsed' : ''} ${mobileNav ? 'mobile-open' : ''}`}>
          <Sidebar me={me} page={inWizard ? '' : page} disabled={inWizard} collapsed={collapsed}
            onToggle={() => setCollapsed(!collapsed)} onGo={goNav} />
          <div className="sb-backdrop" onClick={() => setMobileNav(false)} />
          <div className="app-main">
            <header className="app-topbar">
              <button className="ui-btn ghost icon sb-toggle mobile-only" aria-label={t('navMenu')} onClick={() => setMobileNav(true)}><MenuIcon size={20} /></button>
              {(can('patients.view') || can('lab.view')) && !inWizard ? <QuickSearch ref={search} me={me} onOpen={openFound} /> : <span className="grow" />}
              <span className="grow" />
              <span className="env-pill" title={t('previewBanner')}>{t('envTrial')}</span>
              {!inWizard && (can('patients.create') || can('appointments.book')) && (
                <Menu label={t('newMenu')} className="ui-btn primary" trigger={<><Plus size={17} /><span className="new-label">{t('newMenu')}</span></>}>
                  {(close) => <>
                    {can('patients.create') && <button role="menuitem" onClick={() => { close(); setNewPatientOpen(true); }}><UserPlus size={16} /> {t('newPatient')}<span className="kbd">Alt+N</span></button>}
                    {can('appointments.book') && <button role="menuitem" onClick={() => { close(); setBooking({}); }}><CalendarPlus size={16} /> {t('newAppointment')}<span className="kbd">Alt+B</span></button>}
                  </>}
                </Menu>
              )}
              {!inWizard && <NotificationBell me={me} go={go} reloadKey={`${page}-${reloadKey}`} />}
              <Menu label={t('navAccount')} className="ui-btn ghost icon" trigger={<span className="avatar">{initialsOf(me.full_name || me.email)}</span>}>
                {(close) => <>
                  <div className="head">{me.full_name || me.email}<br />{roleLabel(t, me.role)} · {me.clinic}</div>
                  <hr />
                  <button role="menuitem" onClick={() => { close(); goNav('account'); }}><CircleUserRound size={16} /> {t('navAccount')}</button>
                  <button role="menuitem" onClick={() => { close(); setLang(lang === 'ar' ? 'en' : 'ar'); }}><Languages size={16} /> {t('switchLang')}</button>
                  <button role="menuitem" aria-pressed={dark} onClick={() => { close(); setDark(!dark); }}>{dark ? <Sun size={16} /> : <Moon size={16} />} {dark ? t('lightMode') : t('theme')}</button>
                  <hr />
                  <button role="menuitem" onClick={() => { close(); signOut(); }}><LogOut size={16} /> {t('signOut')}</button>
                </>}
              </Menu>
            </header>
            {banners}
          <main className="page app-content">
            {/* A clinic that has not finished setup opens the wizard for its owner. */}
            {inWizard ? (
              <SetupPage me={me} rooms={rooms} mode="wizard" onRoomsChanged={async () => { await loadSession(); }}
                onFinished={async () => { await loadSession(); setPage('home'); }} />
            ) : <>
            {page === 'home' && (me.role === 'doctor' ? <DoctorPage me={me} rooms={rooms} onOpenPatient={openPatient} />
              : me.role === 'owner' ? <OwnerHome me={me} go={go} />
              : me.role === 'assistant' ? <AssistantHome me={me} go={go} />
              : me.role === 'accountant' ? <AccountantHome me={me} go={go} />
              : <>
                {can('appointments.view') && <ReceptionPanel me={me} go={go} reloadKey={reloadKey} />}
                <TodayPage me={me} rooms={rooms} reloadKey={reloadKey} onOpenPatient={openPatient} />
              </>)}
            {page === 'inventory' && can('inventory.view') && <InventoryPage me={me} />}
            {page === 'team' && <TeamPage me={me} />}
            {page === 'growth' && can('crm.view') && <GrowthPage key={growthTab ?? ''} me={me} rooms={rooms} onOpenPatient={openPatient} initialTab={growthTab ?? undefined} />}
            {page === 'finance' && can('finance.view') && <FinancePage key={financeTab ?? ''} me={me} onOpenPatient={openPatient} initialTab={financeTab ?? undefined} />}
            {page === 'today' && <TodayPage me={me} rooms={rooms} reloadKey={reloadKey} onOpenPatient={openPatient} />}
            {page === 'patients' && can('patients.view') && (
              <PatientsPage me={me} reloadKey={reloadKey} onOpen={openPatient} onNew={() => setNewPatientOpen(true)}
                onBook={(patient) => setBooking({ patient })} />
            )}
            {page === 'calendar' && can('appointments.view') && <CalendarPage me={me} rooms={rooms} onOpenPatient={openPatient} />}
            {page === 'patient' && patientId !== null && (
              <PatientFilePage key={`${patientId}-${patientTab}`} me={me} patientId={patientId} rooms={rooms} initialTab={patientTab} onBack={() => setPage('home')}
                onBook={(p) => setBooking({ patient: p as never })} />
            )}
            {page === 'lab' && (can('lab.view') || can('lab.costs')) && <LabCenter me={me} rooms={rooms} onOpenPatient={openPatient} openOrderId={labOrder} />}
            {page === 'reports' && <ReportsPage me={me} onOpenPatient={openPatient} />}
            {page === 'users' && isOwner && <UsersPage myEmail={me.email} />}
            {page === 'permissions' && isOwner && <PermissionsPage />}
            {page === 'library' && me && <LibraryPage me={me} onOpenPrices={isOwner ? () => setPage('settings') : undefined} />}
            {page === 'settings' && isOwner && (
              <SetupPage me={me} rooms={rooms} mode="settings" onRoomsChanged={async () => { await loadSession(); }}
                onFinished={async () => { await loadSession(); }} />
            )}
            {page === 'account' && <AccountPage me={me} />}
            </>}
          </main>
          </div>
        </div>
      )}

      {me && newPatientOpen && (
        <NewPatientDialog me={me} onClose={() => setNewPatientOpen(false)} onCreated={(patient, action) => {
          setNewPatientOpen(false);
          setReloadKey((k) => k + 1);
          if (action === 'open') openPatient(patient.id);
          if (action === 'book') setBooking({ patient });
        }} />
      )}
      {me && booking && (
        <QuickBooking me={me} rooms={rooms} patient={booking.patient} onClose={() => setBooking(null)}
          onBooked={() => { setBooking(null); setReloadKey((k) => k + 1); }} />
      )}
    </LangContext.Provider>
  );
}
