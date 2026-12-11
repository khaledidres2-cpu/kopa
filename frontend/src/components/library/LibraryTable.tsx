import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import { matches } from '../../lib/search';
import type { Me } from '../../types';
import { Highlight, type EditorTarget } from './LibraryPage';
import { COLUMNS, KindIcon, searchText, summaryLine, type LibraryItem, type LibraryKind } from './libraryMeta';

type StatusFilter = 'active' | 'all' | 'archived' | 'review' | 'favorites' | 'recent';
type Prefs = { sort: { key: string; dir: 1 | -1 } | null; hidden: string[]; status: StatusFilter; category: string;
  flag: string; view: 'table' | 'cards'; presets: { name: string; status: StatusFilter; category: string; flag: string; q: string }[] };
const PAGE = 25;

// kind-specific quick filters
const FLAGS: Partial<Record<LibraryKind, { key: string; label: TextKey; test: (i: LibraryItem) => boolean }[]>> = {
  procedure: [{ key: 'lab', label: 'needsLab', test: (i) => !!i.data.needs_lab }, { key: 'noprice', label: 'noPriceLinked', test: (i) => i.price === undefined },
    { key: 'follow', label: 'followUpDays', test: (i) => !!i.data.follow_up_days }],
  medication: [{ key: 'allergens', label: 'hasAllergyWords', test: (i) => (i.data.allergens as string[]).length > 0 }],
  diagnosis: [{ key: 'chart', label: 'onChart', test: (i) => !!i.data.chart_code }],
  consent: [{ key: 'guardian', label: 'guardianAllowed', test: (i) => !!i.data.guardian_allowed }],
};

function loadPrefs(userId: number, kind: LibraryKind): Prefs {
  const base: Prefs = { sort: null, hidden: COLUMNS[kind].filter((c) => c.defaultHidden).map((c) => c.key), status: 'active',
    category: '', flag: '', view: 'table', presets: [] };
  try { return { ...base, ...JSON.parse(localStorage.getItem(`kopa.prefs.${userId}.library.${kind}`) ?? '{}') }; } catch { return base; }
}

export default function LibraryTable({ me, kind, items, all, canEdit, onBack, onEdit, onChanged, message, setMessage }: {
  me: Me; kind: LibraryKind; items: LibraryItem[]; all: Map<number, LibraryItem>; canEdit: boolean; onBack: () => void;
  onEdit: (t: EditorTarget) => void; onChanged: () => void; message: string; setMessage: (m: string) => void;
}) {
  const { t } = useLang();
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs(me.id, kind));
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [menu, setMenu] = useState<number | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [presetName, setPresetName] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { // personal filters and columns are remembered on this device
    try { localStorage.setItem(`kopa.prefs.${me.id}.library.${kind}`, JSON.stringify(prefs)); } catch { /* ignore */ }
  }, [prefs, me.id, kind]);
  useEffect(() => { setPage(0); setSelected(new Set()); }, [q, prefs.status, prefs.category, prefs.flag]);
  const set = (p: Partial<Prefs>) => setPrefs({ ...prefs, ...p });

  const columns = COLUMNS[kind];
  const visible = columns.filter((c) => !prefs.hidden.includes(c.key));
  const categories = [...new Set(items.map((i) => String(i.data.category ?? '')).filter(Boolean))].sort();
  const flags = FLAGS[kind] ?? [];

  const rows = useMemo(() => {
    const flag = flags.find((f) => f.key === prefs.flag);
    let r = items.filter((i) => {
      if (prefs.status === 'active' && !i.active) return false;
      if (prefs.status === 'archived' && i.active) return false;
      if (prefs.status === 'review' && !(i.needs_review && i.active)) return false;
      if (prefs.status === 'favorites' && !i.favorite) return false;
      if (prefs.status === 'recent' && !i.last_used_at) return false;
      if (prefs.category && i.data.category !== prefs.category) return false;
      if (flag && !flag.test(i)) return false;
      return matches(searchText(i), q);
    });
    const col = prefs.sort && columns.find((c) => c.key === prefs.sort!.key);
    if (col?.sort) {
      const dir = prefs.sort!.dir;
      r = [...r].sort((a, b) => { const x = col.sort!(a), y = col.sort!(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
    } else if (prefs.status === 'recent') {
      r = [...r].sort((a, b) => (b.last_used_at! > a.last_used_at! ? 1 : -1));
    } else { // default: favourites, most used, name
      r = [...r].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.usage_count - a.usage_count || a.name.localeCompare(b.name, 'ar'));
    }
    return r;
  }, [items, q, prefs, columns, flags]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  const allShownSelected = shown.length > 0 && shown.every((i) => selected.has(i.id));

  async function bulk(action: string, ids: number[]) {
    setError(''); setMessage('');
    try {
      const r = await api<{ updated: number }>('library/bulk', { ids, action });
      setMessage(t('bulkDone').replace('{n}', String(r.updated)));
      setSelected(new Set()); setMenu(null); onChanged();
    } catch (e) { setError(errorMessage(t, e)); }
  }
  const sortBy = (key: string) => set({ sort: prefs.sort?.key === key ? (prefs.sort.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 } });
  const hl = (s: string) => <Highlight text={s} query={q} />;
  const ctx = { t, hl, all };

  const statusChip = (i: LibraryItem) => (
    !i.active ? <span className="status-tag sub-suspended" title={t('archived')}>⏸ {t('archived')}</span>
      : i.needs_review ? <span className="status-tag sub-expired" title={t('needsReview')}>⚠ {t('kpiReviewShort')}</span>
        : <span className="status-tag sub-active">✓ {t('kpiActiveShort')}</span>
  );
  const quickMenu = (i: LibraryItem) => (
    <div className="menu-wrap">
      <button className="btn small ghost" aria-haspopup="menu" aria-expanded={menu === i.id} aria-label={t('actions')}
        onClick={(e) => { e.stopPropagation(); setMenu(menu === i.id ? null : i.id); }}>⋯</button>
      {menu === i.id && (
        <div className="menu" role="menu" onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => { setMenu(null); onEdit({ kind, item: i }); }}>{canEdit ? t('edit') : t('view')}</button>
          {canEdit && <button role="menuitem" onClick={() => { setMenu(null); onEdit({ kind, item: null, copyFrom: i }); }}>{t('copyAsNew')}</button>}
          <button role="menuitem" onClick={() => bulk(i.favorite ? 'unfavorite' : 'favorite', [i.id])}>{i.favorite ? t('unfavorite') : t('favorite')}</button>
          {canEdit && i.needs_review && <button role="menuitem" onClick={() => bulk('mark_reviewed', [i.id])}>{t('markReviewed')}</button>}
          {canEdit && <button role="menuitem" onClick={() => bulk(i.active ? 'archive' : 'activate', [i.id])}>{i.active ? t('archiveItem') : t('activateItem')}</button>}
          <button role="menuitem" onClick={() => { setMenu(null); onEdit({ kind, item: i, section: 'history' }); }}>{t('historyLabel')}</button>
        </div>
      )}
    </div>
  );

  return (
    <div className="stack lib-table-view" onClick={() => { setMenu(null); setColumnsOpen(false); }}>
      <div className="row">
        <div className="row start">
          <button className="btn small ghost" onClick={onBack}>← {t('navLibrary')}</button>
          <span className="lib-icon"><KindIcon kind={kind} /></span>
          <h2 className="no-margin">{t(`lib_${kind}` as TextKey)}</h2>
          <span className="muted small num">({rows.length})</span>
        </div>
        {canEdit && <button className="btn primary" onClick={() => onEdit({ kind, item: null })}>+ {t('addItem')}</button>}
      </div>

      <div className="filters row start">
        <input type="search" className="grow" placeholder={t('tableSearch')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('tableSearch')} />
        <select aria-label={t('colStatus')} value={prefs.status} onChange={(e) => set({ status: e.target.value as StatusFilter })}>
          {(['active', 'all', 'review', 'favorites', 'recent', 'archived'] as StatusFilter[]).map((s) => <option key={s} value={s}>{t(`flt_${s}` as TextKey)}</option>)}
        </select>
        {categories.length > 0 && (
          <select aria-label={t('category')} value={prefs.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">{t('allCategories')}</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
        {flags.length > 0 && (
          <select aria-label={t('moreFilters')} value={prefs.flag} onChange={(e) => set({ flag: e.target.value })}>
            <option value="">{t('moreFilters')}</option>
            {flags.map((f) => <option key={f.key} value={f.key}>{t(f.label)}</option>)}
          </select>
        )}
        <div className="segmented" role="radiogroup" aria-label={t('viewMode')}>
          {(['table', 'cards'] as const).map((v) => <button key={v} role="radio" aria-checked={prefs.view === v} className={prefs.view === v ? 'on' : ''} onClick={() => set({ view: v })}>{t(v === 'table' ? 'viewTable' : 'viewCards')}</button>)}
        </div>
        <div className="menu-wrap">
          <button className="btn small ghost" aria-expanded={columnsOpen} onClick={(e) => { e.stopPropagation(); setColumnsOpen(!columnsOpen); }}>{t('columnsLabel')}</button>
          {columnsOpen && (
            <div className="menu" onClick={(e) => e.stopPropagation()}>
              {columns.filter((c) => c.key !== 'name').map((c) => (
                <label key={c.key} className="check"><input type="checkbox" checked={!prefs.hidden.includes(c.key)}
                  onChange={(e) => set({ hidden: e.target.checked ? prefs.hidden.filter((h) => h !== c.key) : [...prefs.hidden, c.key] })} />{t(c.label)}</label>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="row start presets">
        {prefs.presets.map((p, n) => (
          <span key={n} className="preset">
            <button className="link" onClick={() => { set({ status: p.status, category: p.category, flag: p.flag }); setQ(p.q); }}>{p.name}</button>
            <button className="link muted" aria-label={t('remove')} onClick={() => set({ presets: prefs.presets.filter((_, j) => j !== n) })}>×</button>
          </span>
        ))}
        {presetName === null ? <button className="link small" onClick={() => setPresetName('')}>+ {t('savePreset')}</button> : (
          <form className="row start" onSubmit={(e) => { e.preventDefault(); if (presetName.trim()) set({ presets: [...prefs.presets, { name: presetName.trim().slice(0, 40), status: prefs.status, category: prefs.category, flag: prefs.flag, q }] }); setPresetName(null); }}>
            <input autoFocus maxLength={40} placeholder={t('presetName')} value={presetName} onChange={(e) => setPresetName(e.target.value)} />
            <button className="btn small">{t('save')}</button><button type="button" className="btn small ghost" onClick={() => setPresetName(null)}>{t('cancel')}</button>
          </form>
        )}
      </div>

      {message && <p role="status" className="ok">{message}</p>}
      {error && <p role="alert" className="alert">{error}</p>}

      {selected.size > 0 && (
        <div className="bulk-bar" role="region" aria-label={t('bulkActions')}>
          <strong className="num">{t('selectedCount').replace('{n}', String(selected.size))}</strong>
          <button className="btn small" onClick={() => bulk('favorite', [...selected])}>★ {t('favorite')}</button>
          {canEdit && <>
            <button className="btn small" onClick={() => bulk('mark_reviewed', [...selected])}>{t('markReviewed')}</button>
            <button className="btn small" onClick={() => bulk('archive', [...selected])}>{t('archiveItem')}</button>
            <button className="btn small" onClick={() => bulk('activate', [...selected])}>{t('activateItem')}</button>
          </>}
          <button className="btn small ghost" onClick={() => setSelected(new Set())}>{t('selClear')}</button>
        </div>
      )}

      {prefs.view === 'table' ? (
        <div className="table-wrap">
          <table className="table lib-table">
            <thead><tr>
              <th className="sel"><input type="checkbox" aria-label={t('selAll')} checked={allShownSelected}
                onChange={() => setSelected(allShownSelected ? new Set([...selected].filter((id) => !shown.some((i) => i.id === id))) : new Set([...selected, ...shown.map((i) => i.id)]))} /></th>
              <th aria-label={t('favorite')}>★</th>
              {visible.map((c) => (
                <th key={c.key} aria-sort={prefs.sort?.key === c.key ? (prefs.sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  {c.sort ? <button className="sort" onClick={() => sortBy(c.key)}>{t(c.label)} {prefs.sort?.key === c.key ? (prefs.sort.dir === 1 ? '▲' : '▼') : '↕'}</button> : t(c.label)}
                </th>
              ))}
              <th>{t('colStatus')}</th><th />
            </tr></thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id} className={`${selected.has(i.id) ? 'selected' : ''} ${i.active ? '' : 'dimmed'}`} onDoubleClick={() => onEdit({ kind, item: i })}>
                  <td className="sel"><input type="checkbox" aria-label={i.name} checked={selected.has(i.id)}
                    onChange={() => { const s = new Set(selected); if (s.has(i.id)) s.delete(i.id); else s.add(i.id); setSelected(s); }} /></td>
                  <td><button className={`star ${i.favorite ? 'on' : ''}`} aria-pressed={i.favorite} aria-label={t('favorite')} onClick={() => bulk(i.favorite ? 'unfavorite' : 'favorite', [i.id])}>★</button></td>
                  {visible.map((c) => <td key={c.key}>{c.render(i, ctx)}</td>)}
                  <td>{statusChip(i)}</td>
                  <td>{quickMenu(i)}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={visible.length + 4} className="muted">{q ? t('noResults') : t('libraryEmpty')}</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="lib-item-cards">
          {shown.map((i) => (
            <article key={i.id} className={`card lib-item-card ${i.active ? '' : 'dimmed'}`}>
              <div className="row">
                <button className={`star ${i.favorite ? 'on' : ''}`} aria-pressed={i.favorite} aria-label={t('favorite')} onClick={() => bulk(i.favorite ? 'unfavorite' : 'favorite', [i.id])}>★</button>
                {statusChip(i)}{quickMenu(i)}
              </div>
              <h4><Highlight text={i.name} query={q} /></h4>
              <p className="muted small">{summaryLine(i, t)}</p>
              {i.usage_count > 0 && <p className="muted small">{t('usedTimes').replace('{n}', String(i.usage_count))}</p>}
              <button className="btn small" onClick={() => onEdit({ kind, item: i })}>{canEdit ? t('edit') : t('view')}</button>
            </article>
          ))}
          {shown.length === 0 && <p className="muted">{q ? t('noResults') : t('libraryEmpty')}</p>}
        </div>
      )}

      {pages > 1 && (
        <div className="row start pager">
          <button className="btn small ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('prevPage')}</button>
          <span className="num small">{page + 1} / {pages}</span>
          <button className="btn small ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{t('nextPage')}</button>
        </div>
      )}
    </div>
  );
}
