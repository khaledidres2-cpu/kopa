import {
  BarChart3, BookOpen, CalendarClock, CalendarDays, ChevronsLeft, ChevronsRight, CircleUserRound, FlaskConical, Home, Megaphone,
  Package, Settings, ShieldCheck, UserCog, Users, UsersRound, Wallet, type LucideIcon,
} from 'lucide-react';
import { useLang, roleLabel, type TextKey } from '../../i18n';
import type { Me } from '../../types';

export type NavPage = 'home' | 'today' | 'calendar' | 'patients' | 'lab' | 'reports' | 'library' | 'finance' | 'growth' | 'inventory' | 'team'
  | 'users' | 'permissions' | 'settings' | 'account';
type Item = { page: NavPage; label: TextKey; icon: LucideIcon; show: boolean };

/** Grouped, permission-aware navigation. Collapses to icons on desktop; slides in as a drawer on phones. */
export default function Sidebar({ me, page, disabled, collapsed, onToggle, onGo }: {
  me: Me; page: string; disabled: boolean; collapsed: boolean; onToggle: () => void; onGo: (p: NavPage) => void;
}) {
  const { t, lang } = useLang();
  const can = (p: string) => me.role === 'owner' || me.permissions.includes(p as never);
  const owner = me.role === 'owner';
  const groups: { title?: TextKey; items: Item[] }[] = [
    { items: [
      { page: 'home', label: 'navHome', icon: Home, show: true },
      { page: 'today', label: 'navToday', icon: CalendarClock, show: owner },
      { page: 'calendar', label: 'navCalendar', icon: CalendarDays, show: can('appointments.view') },
      { page: 'patients', label: 'patients', icon: Users, show: can('patients.view') },
    ] },
    { title: 'navGroupClinical', items: [
      { page: 'lab', label: 'navLab', icon: FlaskConical, show: can('lab.view') || can('lab.costs') },
      { page: 'reports', label: 'navReports', icon: BarChart3, show: can('patients.medical') || can('reports.view') },
      { page: 'library', label: 'navLibrary', icon: BookOpen, show: me.role !== 'accountant' },
    ] },
    { title: 'navGroupBusiness', items: [
      { page: 'finance', label: 'navFinance', icon: Wallet, show: can('finance.view') },
      { page: 'growth', label: 'navGrowth', icon: Megaphone, show: can('crm.view') },
      { page: 'inventory', label: 'navInventory', icon: Package, show: can('inventory.view') },
      { page: 'team', label: 'navTeam', icon: UsersRound, show: true },
    ] },
    { title: 'navGroupAdmin', items: [
      { page: 'users', label: 'navUsers', icon: UserCog, show: owner },
      { page: 'permissions', label: 'navPermissions', icon: ShieldCheck, show: owner },
      { page: 'settings', label: 'navSettings', icon: Settings, show: owner },
    ] },
  ];
  const initials = initialsOf(me.full_name || me.email);
  const Collapse = (lang === 'ar') === collapsed ? ChevronsLeft : ChevronsRight;
  return (
    <aside className="app-sidebar" aria-label={t('appName')}>
      <div className="sb-brand">
        {me.has_logo ? <img src="/api/clinic/logo" alt="" /> : <span className="mark">K</span>}
        <span className="name"><strong>{me.clinic}</strong><span>{t('appTagline')}</span></span>
      </div>
      <nav className="sb-nav">
        {groups.map((g, gi) => {
          const items = g.items.filter((i) => i.show);
          if (!items.length) return null;
          return (
            <div key={gi} role="group" aria-label={g.title ? t(g.title) : undefined} style={{ display: 'contents' }}>
              {g.title && <div className="sb-group">{t(g.title)}</div>}
              {items.map((i) => (
                <button key={i.page} className="sb-item" aria-current={page === i.page ? 'page' : undefined} disabled={disabled}
                  title={collapsed ? t(i.label) : undefined} onClick={() => onGo(i.page)}>
                  <i.icon size={19} strokeWidth={1.8} aria-hidden /><span className="label">{t(i.label)}</span>
                </button>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="sb-foot">
        <button className="sb-user" aria-current={page === 'account' ? 'page' : undefined} onClick={() => onGo('account')} title={t('navAccount')}>
          <span className="avatar" aria-hidden>{initials}</span>
          <span className="sb-who"><strong>{me.full_name || me.email}</strong><span>{roleLabel(t, me.role)}</span></span>
          {!collapsed && <CircleUserRound size={16} className="sb-foot-icon" aria-hidden style={{ marginInlineStart: 'auto', color: 'var(--ink-3)' }} />}
        </button>
        <button className="sb-item sb-collapse" onClick={onToggle} title={collapsed ? t('navExpand') : t('navCollapse')} aria-label={collapsed ? t('navExpand') : t('navCollapse')}>
          <Collapse size={18} aria-hidden /><span className="label">{t('navCollapse')}</span>
        </button>
      </div>
    </aside>
  );
}

/** "د. أحمد علي" → "أع", "Sara Omar" → "SO": first letters of the first two real words (Arabic "ال" skipped). */
export function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 || /\p{L}/u.test(w)).filter(Boolean);
  const firstLetter = (w: string) => (w.startsWith('ال') && w.length > 3 ? w[2] : w[0]);
  return words.slice(0, 2).map(firstLetter).join('').toUpperCase() || '•';
}
