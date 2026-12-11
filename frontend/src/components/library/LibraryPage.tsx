import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import { highlightParts, matches } from '../../lib/search';
import type { Me } from '../../types';
import ItemEditor from './ItemEditor';
import LibraryTable from './LibraryTable';
import { KindIcon, LIBRARY_KINDS, searchText, summaryLine, type LibraryItem, type LibraryKind } from './libraryMeta';

export { LIBRARY_KINDS } from './libraryMeta';
export type { LibraryItem, LibraryKind } from './libraryMeta';

export function Highlight({ text, query }: { text: string; query: string }) {
  return <>{highlightParts(text, query).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

export type EditorTarget = { kind: LibraryKind; item: LibraryItem | null; copyFrom?: LibraryItem; section?: 'history' };

/** Libraries: a dashboard of the eight lists, one search across all of them, and a table per list.
 * Everything is loaded once and searched/sorted/filtered on the device (no request per keystroke). */
export default function LibraryPage({ me, onOpenPrices }: { me: Me; onOpenPrices?: () => void }) {
  const { lang, t } = useLang();
  const canEdit = me.permissions.includes('library.edit' as never);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [staff, setStaff] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<LibraryKind | null>(null);
  const [q, setQ] = useState('');
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => api<{ items: LibraryItem[]; staff: Record<string, string> }>('library/all')
    .then((d) => { setItems(d.items); setStaff(d.staff); }).catch((e) => setError(errorMessage(t, e))), [t]);
  useEffect(() => { load(); }, [load]);

  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const fmt = useMemo(() => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium' }), [lang, me.timezone]);

  async function addStarter() {
    setError(''); setMessage('');
    try {
      const { added } = await api<{ added: Record<string, number> }>('library/starter', {});
      const total = Object.values(added).reduce((a, b) => a + b, 0);
      setMessage(total ? t('starterAdded').replace('{n}', String(total)) : t('starterNothing'));
      load();
    } catch (e) { setError(errorMessage(t, e)); }
  }

  const editorEl = editor && items && (
    <ItemEditor me={me} target={editor} all={byId} staff={staff} onClose={() => setEditor(null)}
      onSaved={(msg) => { setEditor(null); setMessage(msg); load(); }} onCopy={(it) => setEditor({ kind: it.kind, item: null, copyFrom: it })} />
  );

  if (!items) return <section className="card">{error ? <p role="alert" className="alert">{error}</p> : <p className="muted">…</p>}</section>;

  if (kind) {
    return (
      <section className="card stack">
        <LibraryTable me={me} kind={kind} items={items.filter((i) => i.kind === kind)} all={byId} canEdit={canEdit}
          onBack={() => { setKind(null); setMessage(''); }} onEdit={(target) => setEditor(target)} onChanged={load}
          message={message} setMessage={setMessage} />
        {editorEl}
      </section>
    );
  }

  const count = (k: LibraryKind) => {
    const mine = items.filter((i) => i.kind === k);
    return { total: mine.length, active: mine.filter((i) => i.active).length, archived: mine.filter((i) => !i.active).length,
      review: mine.filter((i) => i.needs_review && i.active).length };
  };
  const totals = { total: items.length, active: items.filter((i) => i.active).length, archived: items.filter((i) => !i.active).length,
    review: items.filter((i) => i.needs_review && i.active).length, favorites: items.filter((i) => i.favorite).length,
    used30: items.filter((i) => i.last_used_at && Date.now() - new Date(i.last_used_at).getTime() < 30 * 864e5).length };
  const results = q.trim() ? items.filter((i) => i.active && matches(searchText(i), q)) : [];
  const recentUsed = items.filter((i) => i.last_used_at && i.active).sort((a, b) => (b.last_used_at! > a.last_used_at! ? 1 : -1)).slice(0, 6);
  const recentEdited = items.filter((i) => i.updated_at).sort((a, b) => (b.updated_at! > a.updated_at! ? 1 : -1)).slice(0, 6);
  const openItem = (i: LibraryItem) => setEditor({ kind: i.kind, item: i });

  return (
    <section className="stack library-home">
      <div className="row">
        <h1>{t('navLibrary')}</h1>
        {me.role === 'owner' && <button className="btn small" onClick={addStarter} title={t('starterHelp')}>{t('starterButton')}</button>}
      </div>
      <p className="muted small">{t('libraryIntro')} {onOpenPrices ? <button className="link" onClick={onOpenPrices}>{t('pricesLiveIn')}</button> : t('pricesLiveIn')}</p>
      {message && <p role="status" className="ok">{message}</p>}
      {error && <p role="alert" className="alert">{error}</p>}

      <div className="kpis">
        <Kpi label={t('kpiTotal')} value={totals.total} />
        <Kpi label={t('kpiActive')} value={totals.active} tone="green" />
        <Kpi label={t('kpiReview')} value={totals.review} tone={totals.review ? 'amber' : undefined} />
        <Kpi label={t('archived')} value={totals.archived} tone="gray" />
        <Kpi label={t('kpiFavorites')} value={totals.favorites} tone="gold" />
        <Kpi label={t('kpiUsed30')} value={totals.used30} />
      </div>

      <div className="unified-search">
        <input type="search" className="big-search" placeholder={t('unifiedSearch')} value={q} onChange={(e) => setQ(e.target.value)}
          aria-label={t('unifiedSearch')} />
        {q.trim() && (
          <div className="card search-results" role="listbox">
            {results.length === 0 && <p className="muted">{t('noResults')}</p>}
            {LIBRARY_KINDS.filter((k) => results.some((i) => i.kind === k)).map((k) => (
              <div key={k}>
                <h4><KindIcon kind={k} size={16} /> {t(`lib_${k}` as TextKey)} <span className="muted small num">({results.filter((i) => i.kind === k).length})</span></h4>
                <ul>
                  {results.filter((i) => i.kind === k).slice(0, 6).map((i) => (
                    <li key={i.id}><button className="result" onClick={() => openItem(i)}>
                      <Highlight text={i.name} query={q} />
                      {Boolean(i.data.name_en) && <span className="muted small" dir="ltr"> · <Highlight text={String(i.data.name_en)} query={q} /></span>}
                      <span className="muted small"> · {summaryLine(i, t)}</span>
                    </button></li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="lib-cards">
        {LIBRARY_KINDS.map((k) => {
          const c = count(k);
          return (
            <article key={k} className={`lib-card kind-${k}`} role="button" tabIndex={0} onClick={() => setKind(k)}
              onKeyDown={(e) => { if (e.key === 'Enter') setKind(k); }} aria-label={t(`lib_${k}` as TextKey)}>
              <div className="lib-card-head">
                <span className="lib-icon"><KindIcon kind={k} /></span>
                <div className="grow"><h3>{t(`lib_${k}` as TextKey)}</h3><p className="muted small">{t(`libDesc_${k}` as TextKey)}</p></div>
                {canEdit && <button className="btn small primary quick-add" aria-label={`${t('addItem')} — ${t(`lib_${k}` as TextKey)}`}
                  onClick={(e) => { e.stopPropagation(); setEditor({ kind: k, item: null }); }}>+</button>}
              </div>
              <div className="lib-card-stats">
                <span><b className="num">{c.total}</b>{t('kpiTotalShort')}</span>
                <span><b className="num">{c.active}</b>{t('kpiActiveShort')}</span>
                <span><b className="num">{c.archived}</b>{t('archived')}</span>
                <span className={c.review ? 'needs' : ''}><b className="num">{c.review}</b>{t('kpiReviewShort')}</span>
              </div>
            </article>
          );
        })}
      </div>

      <div className="two-cols">
        <RecentList title={t('recentUsed')} items={recentUsed} empty={t('recentEmpty')} onOpen={openItem}
          meta={(i) => `${t(`lib_${i.kind}` as TextKey)} · ${t('usedTimes').replace('{n}', String(i.usage_count))}`} />
        <RecentList title={t('recentEdited')} items={recentEdited} empty={t('recentEmpty')} onOpen={openItem}
          meta={(i) => `${t(`lib_${i.kind}` as TextKey)} · ${fmt.format(new Date(i.updated_at!))}${i.updated_by && staff[String(i.updated_by)] ? ` · ${staff[String(i.updated_by)]}` : ''}`} />
      </div>
      {editorEl}
    </section>
  );
}

function Kpi({ label, value, tone }: { label: string; value: number; tone?: 'green' | 'amber' | 'gray' | 'gold' }) {
  return <div className={`kpi ${tone ?? ''}`}><b className="num">{value}</b><span>{label}</span></div>;
}

function RecentList({ title, items, empty, onOpen, meta }: { title: string; items: LibraryItem[]; empty: string; onOpen: (i: LibraryItem) => void; meta: (i: LibraryItem) => ReactNode }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      {items.length === 0 ? <p className="muted small">{empty}</p> : (
        <ul className="recent">
          {items.map((i) => (
            <li key={i.id}><button className="result" onClick={() => onOpen(i)}><KindIcon kind={i.kind} size={16} /> <strong>{i.name}</strong>
              <span className="muted small"> · {meta(i)}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
