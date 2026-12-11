import { useLang, type TextKey } from '../../i18n';

export type SmartAlert = { level: 'danger' | 'warn' | 'info'; code: string; tab: string | null; params: Record<string, string | number> };
export type Brief = {
  alerts: SmartAlert[]; planned_count: number; last_visit: string | null;
  next_items: { id: number; name: string; tooth: number | null; surfaces: string; phase: number; priority: string; plan_id: number }[];
  tasks: { id: number; kind: string; title: string; due_date: string | null }[];
  notes: { id: number; body: string; tooth: number | null; at: string; by: string }[];
  labs: { id: number; code: string; title: string; status: string; due_on: string | null }[];
  endo: { id: number; tooth: number }[];
  perio: { date: string; bop_pct: number | null; sites_6: number; max_cal: number | null } | null;
  last_rx: { at: string; drugs: string[] } | null;
  plan_progress: { done: number; total: number };
};

const ICON = { danger: '⚠', warn: '◐', info: 'ⓘ' };

/** KOPA Smart Engine alerts: fixed rules over the clinic's own records. They inform; the doctor decides. */
export function SmartAlerts({ alerts, onOpen, compact }: { alerts: SmartAlert[]; onOpen?: (tab: string) => void; compact?: boolean }) {
  const { t } = useLang();
  if (!alerts.length) return null;
  return (
    <ul className={`smart-alerts${compact ? ' compact' : ''}`} aria-label={t('smartTitle')}>
      {alerts.map((a, i) => {
        let text = t(`smart_${a.code}` as TextKey);
        for (const [k, v] of Object.entries(a.params)) text = text.replace(`{${k}}`, String(v));
        return (
          <li key={i} className={`smart ${a.level}`}>
            <span aria-hidden>{ICON[a.level]}</span>
            <span className="grow">{text}</span>
            {onOpen && a.tab && <button type="button" className="btn small ghost" onClick={() => onOpen(a.tab!)}>{t('smartOpen')}</button>}
          </li>
        );
      })}
    </ul>
  );
}
