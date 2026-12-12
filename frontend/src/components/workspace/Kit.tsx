// Unified Smart Workspace kit: the building blocks every role's home screen uses (see CLAUDE.md "Workspace standard").
import {
  Activity, AlertTriangle, Bell, CalendarDays, CheckCircle2, ClipboardList, Clock, FileSignature, FileText, FlaskConical,
  Gauge, History, Info, LayoutGrid, NotebookPen, Paperclip, Pill, Search, Settings, Shield, Stethoscope, Users, Waves, Wifi,
  WifiOff, X, type LucideIcon, Smile, Route, Building2, DoorOpen, ListChecks, BarChart3, UserPlus, CalendarPlus,
} from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { hasText, useLang } from '../../i18n';
import { useConnection, useOutbox } from '../../lib/offline';

/** One icon set for the whole system (open-source, drawn as SVG, tree-shaken). */
export const ICONS = {
  chart: Smile, perio: Waves, endo: Route, plans: ClipboardList, rx: Pill, lab: FlaskConical, consents: FileSignature,
  timeline: History, note: NotebookPen, files: Paperclip, calendar: CalendarDays, patients: Users, alert: AlertTriangle,
  info: Info, done: CheckCircle2, clock: Clock, bell: Bell, search: Search, settings: Settings, shield: Shield,
  doctor: Stethoscope, gauge: Gauge, activity: Activity, grid: LayoutGrid, doc: FileText, clinic: Building2, room: DoorOpen,
  tasks: ListChecks, reports: BarChart3, newPatient: UserPlus, newBooking: CalendarPlus,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const C = ICONS[name];
  return <C size={size} strokeWidth={1.9} aria-hidden />;
}

/** A number that leads somewhere: every figure can be clicked to see what makes it. */
export function Kpi({ icon, label, value, tone, onClick, hint }: {
  icon: IconName; label: string; value: number | string | null; tone?: 'bad' | 'warn' | 'good' | ''; onClick?: () => void; hint?: string;
}) {
  return (
    <button type="button" className={`kw-kpi ${tone ?? ''}`} onClick={onClick} disabled={!onClick} title={hint}>
      <span className="kw-kpi-icon"><Icon name={icon} size={20} /></span>
      <span className="kw-kpi-text"><KpiValue value={value} /><span>{label}</span></span>
    </button>
  );
}

/** Big figures (Sudanese amounts run to millions): the currency word drops to a small suffix and long numbers
 *  shrink a step, so a figure never spills out of its box. */
function KpiValue({ value }: { value: number | string | null }) {
  if (value === null || value === undefined) return <strong className="num">—</strong>;
  const text = String(value);
  const m = /^([\d.,\s+\-−%]+)\s+(\D.*)$/.exec(text);
  const num = m ? m[1].trim() : text;
  const size = num.length > 11 ? 'xl' : num.length > 8 ? 'l' : '';
  return <strong className={`num kw-kpi-value ${size}`}>{num}{m && <small className="kw-kpi-unit">{m[2]}</small>}</strong>;
}

/** A card that is always shown: when empty it says so (never silently hidden). */
export function Card({ icon, title, count, empty, children, action, className }: {
  icon: IconName; title: string; count?: number; empty?: string | false; children?: ReactNode;
  action?: { label: string; onClick: () => void }; className?: string;
}) {
  return (
    <section className={`kw-card ${className ?? ''}`}>
      <header>
        <h3><Icon name={icon} /> {title}{count !== undefined && <span className="count num">{count}</span>}</h3>
        {action && <button type="button" className="btn small ghost" onClick={action.onClick}>{action.label}</button>}
      </header>
      {empty ? <p className="kw-empty">{empty}</p> : children}
    </section>
  );
}

/** Opens a tool beside the work instead of leaving the page. Escape or the backdrop closes it. */
export function SidePanel({ title, icon, onClose, wide, children, footer, subtitle }: {
  title: string; icon?: IconName; onClose: () => void; wide?: boolean; children: ReactNode; footer?: ReactNode; subtitle?: string;
}) {
  const { t } = useLang();
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className={`kw-panel${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="kw-panel-head">
          <div><h2>{icon && <Icon name={icon} size={20} />} {title}</h2>{subtitle && <p className="kw-panel-sub">{subtitle}</p>}</div>
          <button className="btn ghost" onClick={onClose} aria-label={t('close')}><X size={20} /></button>
        </header>
        <div className="kw-panel-body">{children}</div>
        {footer && <div className="kw-panel-foot">{footer}</div>}
      </aside>
    </>
  );
}

/** Connection and unsent-work indicator, shared by all workspaces. */
export function SyncBadge() {
  const { t } = useLang();
  const conn = useConnection();
  const outbox = useOutbox();
  const waiting = outbox.length;
  return (
    <span className={`sync-badge ${conn.offline ? 'off' : waiting ? 'wait' : 'ok'}`} role="status">
      {conn.offline ? <WifiOff size={15} /> : <Wifi size={15} />}
      {conn.offline ? t('syncOffline') : waiting ? t('syncWaiting').replace('{n}', String(waiting)) : t('syncOk')}
    </span>
  );
}

/** Header row of a workspace: title, who/when, and the sync state. */
export function WsHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="kw-header">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      <div className="row start">{children}<SyncBadge /></div>
    </div>
  );
}

export function RecentActions({ rows }: { rows: { action: string; by: string; at: string }[] }) {
  const { t } = useLang();
  const fmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <Card icon="activity" title={t('wsRecent')} empty={rows.length ? false : t('wsNothing')}>
      <ul className="kw-list">{rows.map((r, i) => (
        <li key={i}><span className="num muted">{fmt.format(new Date(r.at))}</span> {actionLabel(t, r.action)} <span className="muted small">· {r.by}</span></li>
      ))}</ul>
    </Card>
  );
}

/** "lab.move" → "المختبر: تحديث" — built from two small word lists, so any action reads in the person's language. */
export function actionLabel(t: (k: never) => string, action: string): string {
  const [area, verb = ''] = action.split('.');
  const a = `area_${area}`, v = `verb_${verb.split('_')[0]}`;
  const tt = t as unknown as (k: string) => string;
  return `${hasText(a) ? tt(a) : tt('area_other')}: ${hasText(v) ? tt(v) : tt('verb_update')}`;
}
