import type { ReactNode } from 'react';
import { formatMoney } from '../../api';
import type { TextKey } from '../../i18n';

export const LIBRARY_KINDS = ['diagnosis', 'procedure', 'medication', 'lab', 'note', 'template', 'instruction', 'consent'] as const;
export type LibraryKind = typeof LIBRARY_KINDS[number];
export type Data = Record<string, unknown>;
export type LibraryItem = {
  id: number; kind: LibraryKind; name: string; data: Data; active: boolean; needs_review: boolean;
  usage_count: number; favorite: boolean; last_used_at: string | null; price?: string; currency?: string; service_name?: string;
  created_at?: string | null; created_by?: number | null; updated_at?: string | null; updated_by?: number | null;
};
export type T = (k: TextKey) => string;

export const EMPTY: Record<LibraryKind, Data> = {
  diagnosis: { name_en: '', code: '', chart_code: '', category: '', notes: '' },
  procedure: { name_en: '', code: '', service_id: null, chart_code: '', category: '', minutes: null, needs_lab: false, follow_up_days: null, instruction_id: null, consent_id: null },
  medication: { name_en: '', code: '', generic: '', form: '', strength: '', dose: '', route: '', frequency: '', duration: '', instructions: '', allergens: [] },
  lab: { name_en: '', code: '', phone: '', contact: '', address: '', turnaround_days: null, notes: '' },
  note: { name_en: '', code: '', category: '', body: '' },
  template: { name_en: '', code: '', description: '', steps: [] },
  instruction: { name_en: '', code: '', body: '' },
  consent: { name_en: '', code: '', body: '', guardian_allowed: true },
};

/** Simple line icons (no external icon set), drawn in the current text colour. */
const ICON_PATHS: Record<LibraryKind, string> = {
  diagnosis: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4-4M8 11h6M11 8v6',
  procedure: 'M7 3c-2 0-3 2-3 4 0 3 1 5 2 8 1 3 1 6 3 6s2-3 3-6c1 3 1 6 3 6s2-3 3-6c1-3 2-5 2-8 0-2-1-4-3-4s-3 1-5 1-3-1-5-1z',
  medication: 'M10.5 20.5a5 5 0 0 1-7-7l6-6a5 5 0 0 1 7 7zM8.5 8.5l7 7',
  lab: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 14h9',
  note: 'M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h6',
  template: 'M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v4H4zM14 15h6v4h-6zM10 8h4M17 11v4',
  instruction: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5',
  consent: 'M4 4h11l5 5v11H4zM8 13l2.5 2.5L16 10',
};
export function KindIcon({ kind, size = 26 }: { kind: LibraryKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[kind]} /></svg>
  );
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const firstLine = (v: unknown) => str(v).split('\n')[0];

export type Column = {
  key: string; label: TextKey; sort?: (i: LibraryItem) => string | number;
  render: (i: LibraryItem, ctx: { t: T; hl: (s: string) => ReactNode; all: Map<number, LibraryItem> }) => ReactNode;
  defaultHidden?: boolean; searchable?: (i: LibraryItem) => string;
};

const name: Column = {
  key: 'name', label: 'itemName', sort: (i) => i.name,
  render: (i, { hl }) => <><strong>{hl(i.name)}</strong>{str(i.data.name_en) && <div className="muted small" dir="ltr">{hl(str(i.data.name_en))}</div>}</>,
};
const code: Column = { key: 'code', label: 'codeLabel', sort: (i) => str(i.data.code), render: (i, { hl }) => <span className="num">{hl(str(i.data.code))}</span> };
const category: Column = { key: 'category', label: 'category', sort: (i) => str(i.data.category), render: (i, { hl }) => hl(str(i.data.category)) };
const chart: Column = { key: 'chart', label: 'chartSymbol', sort: (i) => str(i.data.chart_code), render: (i, { t }) => (i.data.chart_code ? t(`code_${i.data.chart_code}` as TextKey) : '—') };
const usage: Column = { key: 'usage', label: 'usageCol', sort: (i) => i.usage_count, render: (i) => <span className="num">{i.usage_count || '—'}</span> };
const updated: Column = { key: 'updated', label: 'updatedCol', sort: (i) => i.updated_at ?? '', defaultHidden: true,
  render: (i) => <span className="num small">{i.updated_at ? i.updated_at.slice(0, 10) : ''}</span> };
const excerpt = (field: string): Column => ({ key: field, label: 'textLabel', render: (i, { hl }) => <span className="excerpt">{hl(firstLine(i.data[field]))}</span> });
const usedBy = (field: 'instruction_id' | 'consent_id'): Column => ({
  key: 'usedBy', label: 'linkedProcedures',
  sort: (i) => 0,
  render: (i, { all }) => { const n = [...all.values()].filter((p) => p.kind === 'procedure' && p.data[field] === i.id).length; return <span className="num">{n || '—'}</span>; },
});

export const COLUMNS: Record<LibraryKind, Column[]> = {
  diagnosis: [name, code, chart, category, usage, updated],
  procedure: [name, code,
    { key: 'price', label: 'price', sort: (i) => Number(i.price ?? -1),
      render: (i, { t }) => (i.price !== undefined ? <span className="num">{formatMoney(i.price)} {i.currency}</span> : <span className="warn-text small">{t('noPriceLinked')}</span>) },
    chart, category,
    { key: 'minutes', label: 'estMinutes', sort: (i) => Number(i.data.minutes ?? 0), render: (i) => <span className="num">{str(i.data.minutes) || '—'}</span> },
    { key: 'lab', label: 'needsLab', sort: (i) => Number(!!i.data.needs_lab), render: (i) => (i.data.needs_lab ? '✓' : '') },
    { key: 'follow', label: 'followUpDays', sort: (i) => Number(i.data.follow_up_days ?? 0), render: (i) => <span className="num">{str(i.data.follow_up_days) || '—'}</span>, defaultHidden: true },
    usage, updated],
  medication: [name,
    { key: 'generic', label: 'generic', sort: (i) => str(i.data.generic), render: (i, { hl }) => <span dir="ltr">{hl(str(i.data.generic))}</span> },
    { key: 'strength', label: 'strength', sort: (i) => str(i.data.strength), render: (i) => <span className="num">{str(i.data.strength)}</span> },
    { key: 'form', label: 'medForm', sort: (i) => str(i.data.form), render: (i) => str(i.data.form) },
    { key: 'regimen', label: 'regimen', render: (i) => [i.data.dose, i.data.frequency, i.data.duration].map(str).filter(Boolean).join(' · ') },
    { key: 'allergens', label: 'allergensLabel', render: (i) => (i.data.allergens as string[]).join('، '), defaultHidden: true },
    code, usage, updated],
  lab: [name,
    { key: 'phone', label: 'phone', render: (i) => <span className="num" dir="ltr">{str(i.data.phone)}</span> },
    { key: 'contact', label: 'contactPerson', sort: (i) => str(i.data.contact), render: (i) => str(i.data.contact) },
    { key: 'turnaround', label: 'turnaroundDays', sort: (i) => Number(i.data.turnaround_days ?? 0), render: (i) => <span className="num">{str(i.data.turnaround_days) || '—'}</span> },
    { key: 'address', label: 'address', render: (i) => str(i.data.address), defaultHidden: true }, usage],
  note: [name, category, excerpt('body'), usage, updated],
  template: [name,
    { key: 'steps', label: 'stepsCount', sort: (i) => (i.data.steps as unknown[]).length, render: (i) => <span className="num">{(i.data.steps as unknown[]).length}</span> },
    { key: 'phases', label: 'phasesCount', sort: (i) => new Set((i.data.steps as { phase: number }[]).map((s) => s.phase)).size,
      render: (i) => <span className="num">{new Set((i.data.steps as { phase: number }[]).map((s) => s.phase)).size}</span> },
    { key: 'total', label: 'planTotal', render: (i, { all }) => templateTotal(i, all) },
    { key: 'desc', label: 'descriptionLabel', render: (i, { hl }) => <span className="excerpt">{hl(firstLine(i.data.description))}</span> },
    usage, updated],
  instruction: [name, excerpt('body'), usedBy('instruction_id'), updated],
  consent: [name, excerpt('body'),
    { key: 'guardian', label: 'guardianAllowed', render: (i) => (i.data.guardian_allowed ? '✓' : '') },
    usedBy('consent_id'), updated],
};

export function templateTotal(i: LibraryItem, all: Map<number, LibraryItem>): string {
  const sums: Record<string, number> = {};
  for (const s of i.data.steps as { procedure_id: number }[]) {
    const p = all.get(s.procedure_id);
    if (p?.price !== undefined) sums[p.currency!] = (sums[p.currency!] ?? 0) + Number(p.price);
  }
  return Object.entries(sums).map(([c, v]) => `${formatMoney(String(v))} ${c}`).join(' + ') || '—';
}

/** All text of an item that search looks at. */
export function searchText(i: LibraryItem): string {
  const d = i.data;
  return [i.name, d.name_en, d.code, d.category, d.generic, d.strength, d.form, d.contact, d.phone, firstLine(d.body), firstLine(d.description)]
    .map(str).join(' ');
}

export function summaryLine(i: LibraryItem, t: T): string {
  const d = i.data;
  switch (i.kind) {
    case 'procedure': return [i.price !== undefined ? `${formatMoney(i.price)} ${i.currency}` : t('noPriceLinked'),
      d.minutes ? `${d.minutes} ${t('minutesShort')}` : '', d.needs_lab ? t('needsLab') : ''].filter(Boolean).join(' · ');
    case 'medication': return [d.strength, d.dose, d.frequency, d.duration].map(str).filter(Boolean).join(' · ');
    case 'diagnosis': return [d.chart_code ? t(`code_${d.chart_code}` as TextKey) : '', str(d.category)].filter(Boolean).join(' · ');
    case 'lab': return [str(d.phone), str(d.contact)].filter(Boolean).join(' · ');
    case 'template': return `${(d.steps as unknown[]).length} ${t('stepsCount')}`;
    default: return firstLine(d.body ?? d.description);
  }
}
