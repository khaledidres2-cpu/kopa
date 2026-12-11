import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang, type TextKey, pickName } from '../../i18n';
import {
  allowedStatuses, CODE_ORDER, CODES, normalizeSurfaces, rowsFor, STATUS_COLOR, toothNameParts,
  type Dentition, type Status, type Surface,
} from '../../lib/dental';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import type { Me } from '../../types';
import { Modal } from '../calendar/Dialogs';
import type { LibraryItem } from '../library/libraryMeta';
import ToothChart, { ChartDefs, ChartViewport, ToothSvg, useToothSelection, type Jaw, type Mark } from './ToothChart';

export type Finding = {
  id: number; tooth: number; part: string; surfaces: string; code: string; status: Status; note: string;
  recorded_by: number; recorded_at: string; completed_at: string | null; completed_by: number | null;
  resolved_at: string | null; resolved_by_id: number | null; removed_at: string | null; removed_reason: string; removed_by: number | null;
};
type ChartImage = { id: number; filename: string; category: string; content_type: string; uploaded_at: string; teeth: number[] };
export type ChartData = { dentition: Dentition; findings: Finding[]; images: ChartImage[]; staff: Record<string, string> };

type Op =
  | { kind: 'add'; key: string; tooth: number; code: string; status: Status; surfaces: string; note: string }
  | { kind: 'complete'; id: number }
  | { kind: 'remove'; id: number; reason: string }
  | { kind: 'dentition'; value: Dentition };

const isActive = (f: Finding) => !f.removed_at && !f.resolved_at;

type Props = { me: Me; patientId: number; patientName: string; appointmentId?: number | null };

export default function DentalChart({ me, patientId, patientName, appointmentId = null }: Props) {
  const { lang, t } = useLang();
  const canEdit = me.permissions.includes('clinical.edit' as never);
  const draftKey = `chart.${patientId}`;
  const [chart, setChart] = useState<ChartData | null>(null);
  const [ops, setOps] = useState<Op[]>([]);
  const [undone, setUndone] = useState<Op[][]>([]);
  const [history, setHistory] = useState<Op[][]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  const { selection, setSelection, onTooth, onSurface } = useToothSelection(setFocus);
  const [code, setCode] = useState('caries');
  const [status, setStatus] = useState<Status>('diagnosed');
  const [note, setNote] = useState('');
  const [compareDate, setCompareDate] = useState('');
  const [compare, setCompare] = useState<ChartData | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  const [jaw, setJaw] = useState<Jaw>('both');
  const [zoom, setZoom] = useState(1);
  const [layers, setLayers] = useState<Record<Status, boolean>>({ diagnosed: true, planned: true, completed: true, existing: true });
  const [isolate, setIsolate] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [paletteTab, setPaletteTab] = useState<'diagnosis' | 'procedure' | 'codes'>('diagnosis');
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [picked, setPicked] = useState<LibraryItem | null>(null);
  const [planChoice, setPlanChoice] = useState<{ id: number; title: string }[] | null>(null);
  const workspace = useRef<HTMLDivElement>(null);

  const fmt = useMemo(() => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB',
    { timeZone: me.timezone, dateStyle: 'medium' }), [lang, me.timezone]);
  const toothName = useCallback((tooth: number) => {
    const { side, type } = toothNameParts(tooth);
    return `${tooth} — ${t(type as TextKey)} ${t(side as TextKey)}`;
  }, [t]);
  const codeLabel = (c: string) => t(`code_${c}` as TextKey);

  const load = useCallback(() => api<ChartData>(`patients/${patientId}/chart`).then(setChart)
    .catch((e) => setError(errorMessage(t, e))), [patientId, t]);

  useEffect(() => {
    setChart(null); setOps([]); setHistory([]); setUndone([]); setSelection(new Map()); setFocus(null);
    load();
    const draft = loadDraft<Op[]>(me.id, draftKey); // unsaved edits survive a closed tab or a power cut
    if (draft && draft.value.length) { setOps(draft.value); setRestored(true); }
  }, [patientId]); // eslint-disable-line react-hooks/exhaustive-deps

  // coming back to the window: show what others recorded meanwhile (only when nothing is being edited here)
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && ops.length === 0) load(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [ops.length, load]);

  // every change is kept on this device until approved or discarded
  useEffect(() => {
    if (ops.length) saveDraft(me.id, draftKey, ops); else clearDraft(me.id, draftKey);
  }, [ops]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (next: Op[]) => { setHistory((h) => [...h, ops]); setUndone([]); setOps(next); setMessage(''); setError(''); };
  const undo = () => { if (!history.length) return; setUndone((u) => [ops, ...u]); setOps(history[history.length - 1]); setHistory((h) => h.slice(0, -1)); };
  const redo = () => { if (!undone.length) return; setHistory((h) => [...h, ops]); setOps(undone[0]); setUndone((u) => u.slice(1)); };

  const dentition: Dentition = [...ops].reverse().find((o): o is Extract<Op, { kind: 'dentition' }> => o.kind === 'dentition')?.value
    ?? chart?.dentition ?? 'permanent';

  // What the chart shows: saved findings with the pending edits applied on top (dashed).
  const marks: Mark[] = useMemo(() => {
    if (!chart) return [];
    const removed = new Set(ops.filter((o) => o.kind === 'remove').map((o) => (o as { id: number }).id));
    const completed = new Set(ops.filter((o) => o.kind === 'complete').map((o) => (o as { id: number }).id));
    const saved = chart.findings.filter((f) => isActive(f) && !removed.has(f.id)).map((f) => ({
      key: `f${f.id}`, tooth: f.tooth, code: f.code, surfaces: f.surfaces,
      status: completed.has(f.id) ? 'completed' as Status : f.status, pending: completed.has(f.id),
    }));
    const added = ops.filter((o): o is Extract<Op, { kind: 'add' }> => o.kind === 'add')
      .map((o) => ({ key: o.key, tooth: o.tooth, code: o.code, surfaces: o.surfaces, status: o.status, pending: true }));
    return [...saved, ...added];
  }, [chart, ops]);

  function pick(next: string) {
    setCode(next);
    const allowed = allowedStatuses(next);
    if (!allowed.includes(status)) setStatus(allowed[0]);
  }

  function apply() {
    if (selection.size === 0) { setError(t('chartSelectFirst')); return; }
    const scope = CODES[code];
    const adds: Op[] = [];
    const needSurfaces: number[] = [];
    for (const [tooth, sel] of selection) {
      let surfaces = scope === 'surface' ? normalizeSurfaces(sel.surfaces) : '';
      if (scope === 'surface' && !surfaces) {
        if (code === 'sealant') surfaces = 'O'; else { needSurfaces.push(tooth); continue; }
      }
      adds.push({ kind: 'add', key: `p${Date.now()}-${tooth}-${adds.length}`, tooth, code, status, surfaces, note: note.trim() });
    }
    if (needSurfaces.length) { setError(t('chartNeedSurfaces').replace('{teeth}', needSurfaces.join('، '))); return; }
    change([...ops, ...adds]);
    setNote('');
    setSelection(new Map());
  }

  async function approve() {
    if (!ops.length) return;
    setBusy(true); setError(''); setMessage('');
    const body = {
      add: ops.filter((o): o is Extract<Op, { kind: 'add' }> => o.kind === 'add')
        .map(({ tooth, code: c, status: s, surfaces, note: n }) => ({ tooth, code: c, status: s, surfaces, note: n })),
      complete: ops.filter((o) => o.kind === 'complete').map((o) => (o as { id: number }).id),
      remove: ops.filter((o): o is Extract<Op, { kind: 'remove' }> => o.kind === 'remove').map(({ id, reason }) => ({ id, reason })),
      dentition: ops.some((o) => o.kind === 'dentition') ? dentition : null,
      appointment_id: appointmentId,
    };
    try {
      setChart(await api<ChartData>(`patients/${patientId}/chart`, body));
      setOps([]); setHistory([]); setUndone([]); setRestored(false);
      setMessage(t('chartApproved'));
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; id?: number } | null) : null;
      if (d?.code === 'finding_changed') {
        // someone else changed that mark meanwhile: refresh and drop only the edits that touched it
        setOps(ops.filter((o) => !('id' in o) || o.id !== d.id));
        await load();
        setError(t('chartChangedMeanwhile'));
      } else setError(errorMessage(t, e));
    } finally { setBusy(false); }
  }

  function discard() {
    change([]);
    setRestored(false);
  }

  const selectRow = (which: 'upper' | 'lower' | 'all') => {
    const rows = rowsFor(dentition);
    const half = rows.length / 2;
    const chosen = rows.filter((_, i) => which === 'all' || (which === 'upper' ? i < half : i >= half)).flat();
    setSelection(new Map(chosen.map((tooth) => [tooth, { surfaces: new Set<Surface>(), root: false }])));
  };

  // keyboard: Ctrl+Z / Ctrl+Y undo-redo, Ctrl+Enter approve, Esc clears the selection
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select');
      if (e.key === 'Escape') { setSelection(new Map()); return; }
      if (typing || !(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
      else if (e.key === 'Enter' && canEdit) { e.preventDefault(); approve(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function loadCompare(date: string) {
    setCompareDate(date);
    if (!date) { setCompare(null); return; }
    try { setCompare(await api<ChartData>(`patients/${patientId}/chart?at=${date}T23:59:59`)); }
    catch (e) { setError(errorMessage(t, e)); }
  }

  // libraries: diagnoses and procedures that have a chart symbol (favourites and most used first)
  useEffect(() => {
    if (!canEdit) return;
    api<{ items: LibraryItem[] }>('library/all').then((d) => setLibrary(d.items.filter((i) => i.active && (i.kind === 'diagnosis' || i.kind === 'procedure') && i.data.chart_code)
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.usage_count - a.usage_count || a.name.localeCompare(b.name, 'ar')))).catch(() => {});
  }, [canEdit]);

  function pickLibrary(item: LibraryItem) {
    const c = String(item.data.chart_code);
    setPicked(item);
    setCode(c);
    const allowed = allowedStatuses(c);
    const wanted: Status = item.kind === 'diagnosis' ? 'diagnosed' : 'planned';
    setStatus(allowed.includes(wanted) ? wanted : allowed[0]);
    setNote(item.name);
  }

  async function addToPlan(planId: number | 'new') {
    if (!picked || picked.kind !== 'procedure') return;
    if (selection.size === 0) { setError(t('chartSelectFirst')); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const id = planId === 'new'
        ? (await api<{ id: number }>(`patients/${patientId}/plans`, { title: `${t('planFromChart')} — ${fmt.format(new Date())}` })).id
        : planId;
      const surfaces = Object.fromEntries([...selection].map(([tooth, sel]) => [String(tooth), normalizeSurfaces(sel.surfaces)]));
      await api(`plans/${id}/items`, { procedure_id: picked.id, teeth: [...selection.keys()], surfaces });
      setMessage(t('addedToPlan')); setSelection(new Map()); setPlanChoice(null);
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; teeth?: number[] } | null) : null;
      setError(d?.code === 'surfaces_needed' ? t('chartNeedSurfaces').replace('{teeth}', (d.teeth ?? []).join('، ')) : errorMessage(t, e));
    } finally { setBusy(false); }
  }
  async function openPlanChoice() {
    if (selection.size === 0) { setError(t('chartSelectFirst')); return; }
    const data = await api<{ plans: { id: number; title: string; status: string }[] }>(`patients/${patientId}/plans`).catch(() => ({ plans: [] }));
    setPlanChoice(data.plans.filter((p) => p.status === 'proposed' || p.status === 'accepted'));
  }

  function toggleFullscreen() {
    const el = workspace.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  }
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  if (!chart) return error ? <p role="alert" className="alert">{error}</p> : <p className="muted">…</p>;

  const pendingCount = ops.length;
  const activeList = chart.findings.filter(isActive).sort((a, b) => a.tooth - b.tooth || a.id - b.id);
  const shownMarks = marks.filter((m) => layers[m.status]);
  const describe = (tooth: number) => marks.filter((m) => m.tooth === tooth)
    .map((m) => `${codeLabel(m.code)}${m.surfaces ? ` (${m.surfaces})` : ''} — ${t(`fs_${m.status}` as TextKey)}${m.pending ? ` · ${t('chartPending')}` : ''}`).join(' · ');

  // comparison: what changed between the chosen date and now
  const signature = (list: { tooth: number; code: string; status: string; surfaces: string }[], tooth: number) =>
    list.filter((m) => m.tooth === tooth).map((m) => `${m.code}${m.status}${m.surfaces}`).sort().join('|');
  const beforeMarks = compare ? compare.findings.filter(isActive) : [];
  const nowMarks = chart.findings.filter(isActive);
  const changedTeeth = new Set(compare ? [...new Set([...beforeMarks, ...nowMarks].map((m) => m.tooth))]
    .filter((tooth) => signature(beforeMarks, tooth) !== signature(nowMarks, tooth)) : []);
  const since = compare ? new Date(`${compareDate}T23:59:59`).getTime() : 0;
  const after = (d: string | null) => !!d && new Date(d).getTime() > since;
  const events = compare ? chart.findings.flatMap((f) => [
    after(f.recorded_at) && { f, what: 'evAdded', at: f.recorded_at, by: f.recorded_by },
    after(f.completed_at) && f.status === 'completed' && f.completed_at !== f.recorded_at && { f, what: 'evCompleted', at: f.completed_at!, by: f.completed_by },
    after(f.resolved_at) && { f, what: 'evResolved', at: f.resolved_at!, by: null },
    after(f.removed_at) && { f, what: 'evRemoved', at: f.removed_at!, by: f.removed_by },
  ].filter(Boolean) as { f: Finding; what: TextKey; at: string; by: number | null }[]).sort((a, b) => (a.at > b.at ? -1 : 1)) : [];

  const legend = (
    <div className="chart-legend">
      {(['diagnosed', 'planned', 'completed', 'existing'] as Status[]).map((s) => (
        <label key={s} className={`legend-item ${layers[s] ? '' : 'off'}`}>
          <input type="checkbox" className="no-print" checked={layers[s]} onChange={(e) => setLayers({ ...layers, [s]: e.target.checked })} />
          <svg width="16" height="12" aria-hidden="true"><ChartDefs id="legend" /><rect width="16" height="12" rx="2" fill={`url(#legend-st-${s})`} stroke={STATUS_COLOR[s]} strokeDasharray={s === 'planned' ? '3 2' : s === 'existing' ? '1 2' : undefined} /></svg>
          {t(`fs_${s}` as TextKey)}
        </label>
      ))}
      <span className="legend-item"><i className="pending-swatch" />{t('chartPending')}</span>
    </div>
  );
  const iconBtn = (label: TextKey, onClick: () => void, glyph: string, opts: { pressed?: boolean; disabled?: boolean } = {}) => (
    <button type="button" className={`tool ${opts.pressed ? 'on' : ''}`} title={t(label)} aria-label={t(label)} aria-pressed={opts.pressed}
      disabled={opts.disabled} onClick={onClick}><span aria-hidden="true">{glyph}</span></button>
  );

  return (
    <div className={`chart-workspace print-scope ${fullscreen ? 'is-fullscreen' : ''}`} ref={workspace}>
      <div className="print-only print-header">
        {me.has_logo && <img src="/api/clinic/logo" alt="" />}
        <div><strong>{me.clinic}</strong><div>{compare ? t('compareTitle') : t('chartTitle')} — {patientName}</div><div className="num">{fmt.format(new Date())}</div></div>
      </div>

      {restored && pendingCount > 0 && (
        <p className="warning no-print">{t('chartDraftRestored')} <button className="btn small ghost" onClick={discard}>{t('chartDiscard')}</button></p>
      )}

      <div className="chart-toolbar no-print" role="toolbar" aria-label={t('chartTools')}>
        <div className="segmented" role="radiogroup" aria-label={t('dentition')}>
          {(['permanent', 'mixed', 'primary'] as Dentition[]).map((d) => (
            <button key={d} role="radio" aria-checked={dentition === d} className={dentition === d ? 'on' : ''}
              onClick={() => { if (d === dentition) return; if (canEdit) change([...ops, { kind: 'dentition', value: d }]); else setChart({ ...chart, dentition: d }); }}>
              {t(`dent_${d}` as TextKey)}
            </button>
          ))}
        </div>
        <div className="segmented" role="radiogroup" aria-label={t('jawView')}>
          {(['both', 'upper', 'lower'] as Jaw[]).map((j) => (
            <button key={j} role="radio" aria-checked={jaw === j} className={jaw === j ? 'on' : ''} onClick={() => setJaw(j)}>{t(`jaw_${j}` as TextKey)}</button>
          ))}
        </div>
        <div className="tool-group">
          {iconBtn('selUpper', () => selectRow('upper'), '⌃')}
          {iconBtn('selLower', () => selectRow('lower'), '⌄')}
          {iconBtn('selAll', () => selectRow('all'), '▦')}
          {selection.size > 0 && iconBtn('selClear', () => setSelection(new Map()), '✕')}
        </div>
        <div className="tool-group">
          {iconBtn('zoomOut', () => setZoom(Math.max(1, Math.round((zoom - 0.25) * 100) / 100)), '−', { disabled: zoom <= 1 })}
          <span className="num small zoom-level">{Math.round(zoom * 100)}%</span>
          {iconBtn('zoomIn', () => setZoom(Math.min(4, zoom + 0.25)), '+', { disabled: zoom >= 4 })}
          {iconBtn('zoomReset', () => setZoom(1), '⟲', { disabled: zoom === 1 })}
          {iconBtn('isolateTooth', () => setIsolate(true), '◎', { disabled: focus === null })}
          {iconBtn(fullscreen ? 'exitFullscreen' : 'fullscreen', toggleFullscreen, fullscreen ? '⤡' : '⤢', { pressed: fullscreen })}
        </div>
        <div className="tool-group">
          <label className="inline-label small">{t('compareWith')}
            <input type="date" value={compareDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => loadCompare(e.target.value)} />
          </label>
          {canEdit && iconBtn('undo', undo, '↶', { disabled: !history.length })}
          {canEdit && iconBtn('redo', redo, '↷', { disabled: !undone.length })}
          {iconBtn('print', () => window.print(), '⎙')}
        </div>
      </div>

      {message && <p role="status" className="ok no-print">{message}</p>}
      {error && <p role="alert" className="alert no-print">{error}</p>}

      <div className={`ws-grid ${compare ? 'comparing' : ''}`}>
        <div className="ws-main">
          {compare ? (
            <div className="chart-compare">
              <figure><figcaption>{t('chartBefore')} — <span className="num">{fmt.format(new Date(compareDate + 'T12:00:00'))}</span></figcaption>
                <ToothChart id="before" dentition={compare.dentition} jaw={jaw} label={t('chartBefore')} toothLabel={toothName} changed={changedTeeth}
                  marks={beforeMarks.filter((f) => layers[f.status]).map((f) => ({ key: `b${f.id}`, tooth: f.tooth, code: f.code, surfaces: f.surfaces, status: f.status }))} />
              </figure>
              <figure><figcaption>{t('chartNow')} <span className="muted small">({t('changedTeeth').replace('{n}', String(changedTeeth.size))})</span></figcaption>
                <ToothChart id="now" dentition={dentition} jaw={jaw} marks={shownMarks} label={t('chartNow')} toothLabel={toothName} describe={describe} changed={changedTeeth} />
              </figure>
            </div>
          ) : (
            <ChartViewport zoom={zoom} setZoom={setZoom}>
              <ToothChart id="main" dentition={dentition} jaw={jaw} marks={shownMarks} selection={selection} label={t('chartTitle')}
                toothLabel={toothName} describe={describe} onTooth={onTooth} onSurface={onSurface} />
            </ChartViewport>
          )}
          {legend}
          <p className="muted small no-print">{compare ? t('compareHelp') : t('chartHowTo')} {t('chartIllustration')}</p>

          {compare && (
            <section className="changes">
              <h4>{t('changesSince').replace('{date}', fmt.format(new Date(compareDate + 'T12:00:00')))}</h4>
              {events.length === 0 ? <p className="muted small">{t('noChanges')}</p> : (
                <table className="table findings-table">
                  <tbody>{events.map((ev, n) => (
                    <tr key={n}><td className="num">{ev.f.tooth}</td><td>{codeLabel(ev.f.code)}{ev.f.surfaces && <span className="muted num"> {ev.f.surfaces}</span>}</td>
                      <td><span className={`ev ev-${ev.what}`}>{t(ev.what)}</span>{ev.what === 'evRemoved' && ev.f.removed_reason && <span className="muted small">: {ev.f.removed_reason}</span>}</td>
                      <td className="num">{fmt.format(new Date(ev.at))}</td><td className="muted small">{ev.by ? chart.staff[String(ev.by)] ?? '' : ''}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </section>
          )}

          {!compare && (
            <table className="table findings-table">
              <thead><tr><th>{t('tooth')}</th><th>{t('chartWhat')}</th><th>{t('surfacesLabel')}</th><th>{t('colStatus')}</th><th>{t('notesLabel')}</th><th>{t('date')}</th></tr></thead>
              <tbody>
                {activeList.map((f) => (
                  <tr key={f.id} className={focus === f.tooth ? 'selected' : ''} onClick={() => setFocus(f.tooth)}>
                    <td className="num">{f.tooth}</td><td>{codeLabel(f.code)}</td><td className="num">{f.surfaces}</td>
                    <td><span className="status-dot" style={{ background: STATUS_COLOR[f.status] }} />{t(`fs_${f.status}` as TextKey)}</td>
                    <td>{f.note}</td><td className="num">{fmt.format(new Date(f.completed_at ?? f.recorded_at))}</td>
                  </tr>
                ))}
                {activeList.length === 0 && <tr><td colSpan={6} className="muted">{t('chartEmpty')}</td></tr>}
              </tbody>
            </table>
          )}
        </div>

        {!compare && (
          <aside className="ws-side no-print">
            {canEdit && (
              <div className="card chart-palette">
                <div className="segmented small-seg" role="tablist">
                  {(['diagnosis', 'procedure', 'codes'] as const).map((tab) => (
                    <button key={tab} role="tab" aria-selected={paletteTab === tab} className={paletteTab === tab ? 'on' : ''} onClick={() => setPaletteTab(tab)}>
                      {t(tab === 'codes' ? 'chartSymbols' : `lib_${tab}` as TextKey)}
                    </button>
                  ))}
                </div>
                {paletteTab === 'codes' ? (
                  <div className="code-grid" role="radiogroup" aria-label={t('chartWhat')}>
                    {CODE_ORDER.map((c) => (
                      <button key={c} role="radio" aria-checked={code === c && !picked} className={`code-btn ${code === c && !picked ? 'on' : ''}`}
                        onClick={() => { setPicked(null); pick(c); }}>{codeLabel(c)}</button>
                    ))}
                  </div>
                ) : (
                  <div className="code-grid lib-picks">
                    {library.filter((i) => i.kind === paletteTab).slice(0, 24).map((i) => (
                      <button key={i.id} className={`code-btn ${picked?.id === i.id ? 'on' : ''}`} onClick={() => pickLibrary(i)} title={codeLabel(String(i.data.chart_code))}>
                        {i.favorite && <span className="star on">★</span>}{pickName(lang, i.name, i.data?.name_en)}
                      </button>
                    ))}
                    {library.filter((i) => i.kind === paletteTab).length === 0 && <p className="muted small">{t('noLibraryForChart')}</p>}
                  </div>
                )}
                <div className="segmented" role="radiogroup" aria-label={t('colStatus')}>
                  {allowedStatuses(code).map((s) => (
                    <button key={s} role="radio" aria-checked={status === s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>
                      <i className="dot" style={{ background: STATUS_COLOR[s] }} />{t(`fs_${s}` as TextKey)}
                    </button>
                  ))}
                </div>
                <input placeholder={t('chartNote')} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                <div className="row start">
                  <button className="btn primary grow" onClick={apply}>{t('chartAdd')}{selection.size > 0 ? ` (${selection.size})` : ''}</button>
                  {picked?.kind === 'procedure' && <button className="btn" disabled={busy} onClick={openPlanChoice}>{t('addToPlanShort')}</button>}
                </div>
                {planChoice && (
                  <div className="plan-choice">
                    <p className="small">{t('choosePlan')}</p>
                    {planChoice.map((p) => <button key={p.id} className="btn small" disabled={busy} onClick={() => addToPlan(p.id)}>{p.title}</button>)}
                    <button className="btn small primary" disabled={busy} onClick={() => addToPlan('new')}>+ {t('newPlan')}</button>
                    <button className="btn small ghost" onClick={() => setPlanChoice(null)}>{t('cancel')}</button>
                  </div>
                )}
                <div className="row start approve-row">
                  <span className="muted small grow">{pendingCount ? t('chartPendingCount').replace('{n}', String(pendingCount)) : t('chartNothingPending')}</span>
                  {pendingCount > 0 && <button className="btn small ghost" onClick={discard}>{t('chartDiscard')}</button>}
                  <button className="btn primary" disabled={!pendingCount || busy} onClick={approve} title="Ctrl+Enter">{t('chartApprove')}</button>
                </div>
              </div>
            )}
            {focus !== null ? (
              <ToothDetails patientId={patientId} tooth={focus} name={toothName(focus)} chart={chart} ops={ops} canEdit={canEdit} fmt={fmt} codeLabel={codeLabel}
                onComplete={(id) => change([...ops, { kind: 'complete', id }])}
                onRemove={(id, reason) => change([...ops, { kind: 'remove', id, reason }])}
                onDropOp={(op) => change(ops.filter((o) => o !== op))}
                onClose={() => setFocus(null)} />
            ) : <p className="muted small card">{t('pickToothHint')}</p>}
          </aside>
        )}
      </div>

      {isolate && focus !== null && (
        <Modal title={toothName(focus)} onClose={() => setIsolate(false)}>
          <div className="isolated">
            <svg viewBox="-8 -6 62 150" role="group" aria-label={toothName(focus)}>
              <ChartDefs id="iso" />
              <ToothSvg tooth={focus} scale={1} id="iso" label={toothName(focus)} marks={shownMarks.filter((m) => m.tooth === focus)} sel={selection.get(focus)}
                onTooth={canEdit ? onTooth : undefined} onSurface={canEdit ? onSurface : undefined} />
            </svg>
            <div className="small">{describe(focus) || t('chartToothClean')}</div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ToothDetails({ patientId, tooth, name, chart, ops, canEdit, fmt, codeLabel, onComplete, onRemove, onDropOp, onClose }: {
  patientId: number; tooth: number; name: string; chart: ChartData; ops: Op[]; canEdit: boolean; fmt: Intl.DateTimeFormat;
  codeLabel: (c: string) => string; onComplete: (id: number) => void; onRemove: (id: number, reason: string) => void;
  onDropOp: (op: Op) => void; onClose: () => void;
}) {
  const { t } = useLang();
  const [removing, setRemoving] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const findings = chart.findings.filter((f) => f.tooth === tooth);
  const pendingFor = (id: number) => ops.find((o) => 'id' in o && o.id === id);
  const pendingAdds = ops.filter((o): o is Extract<Op, { kind: 'add' }> => o.kind === 'add' && o.tooth === tooth);
  const images = chart.images.filter((i) => i.teeth.includes(tooth));
  const who = (id: number | null) => (id ? chart.staff[String(id)] ?? '' : '');

  async function openImage(id: number) {
    try {
      const response = await fetch(`/api/patients/${patientId}/attachments/${id}`);
      if (!response.ok) throw new Error();
      window.open(URL.createObjectURL(await response.blob()), '_blank', 'noopener');
    } catch { setOpenError(true); }
  }
  const [openError, setOpenError] = useState(false);

  return (
    <aside className="card tooth-details no-print" aria-label={name}>
      <div className="row"><h3>{name}</h3><button className="btn small ghost" onClick={onClose} aria-label={t('close')}>✕</button></div>
      <ul className="finding-list">
        {findings.filter(isActive).map((f) => {
          const pending = pendingFor(f.id);
          return (
            <li key={f.id}>
              <div className="row start">
                <span className="status-dot" style={{ background: STATUS_COLOR[f.status] }} />
                <strong>{codeLabel(f.code)}</strong>{f.surfaces && <span className="num">{f.surfaces}</span>}
                <span className="muted small">{t(`fs_${f.status}` as TextKey)} · {fmt.format(new Date(f.recorded_at))} · {who(f.recorded_by)}</span>
              </div>
              {f.note && <p className="small">{f.note}</p>}
              {pending ? (
                <p className="small pending-note">{pending.kind === 'complete' ? t('chartWillComplete') : `${t('chartWillRemove')}: ${(pending as { reason: string }).reason}`}
                  {' '}<button className="btn small ghost" onClick={() => onDropOp(pending)}>{t('undo')}</button></p>
              ) : canEdit && (
                <div className="row start">
                  {f.status === 'planned' && <button className="btn small" onClick={() => onComplete(f.id)}>{t('chartMarkDone')}</button>}
                  {removing === f.id ? (
                    <form className="row start" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) { onRemove(f.id, reason.trim()); setRemoving(null); setReason(''); } }}>
                      <input autoFocus required minLength={3} maxLength={300} placeholder={t('chartRemoveReason')} value={reason} onChange={(e) => setReason(e.target.value)} />
                      <button className="btn small danger">{t('chartRemove')}</button>
                      <button type="button" className="btn small ghost" onClick={() => setRemoving(null)}>{t('cancel')}</button>
                    </form>
                  ) : <button className="btn small ghost" onClick={() => setRemoving(f.id)}>{t('chartRemove')}</button>}
                </div>
              )}
            </li>
          );
        })}
        {pendingAdds.map((o) => (
          <li key={o.key} className="pending-note">
            <div className="row start">
              <span className="status-dot" style={{ background: STATUS_COLOR[o.status] }} /><strong>{codeLabel(o.code)}</strong>
              {o.surfaces && <span className="num">{o.surfaces}</span>}<span className="muted small">{t('chartPending')}</span>
              <button className="btn small ghost" onClick={() => onDropOp(o)}>{t('undo')}</button>
            </div>
          </li>
        ))}
        {findings.filter(isActive).length === 0 && pendingAdds.length === 0 && <li className="muted">{t('chartToothClean')}</li>}
      </ul>

      {findings.some((f) => !isActive(f)) && (
        <details>
          <summary>{t('chartToothHistory')}</summary>
          <ul className="finding-list history">
            {findings.filter((f) => !isActive(f)).map((f) => (
              <li key={f.id} className="small">
                <strong>{codeLabel(f.code)}</strong> {f.surfaces} — {t(`fs_${f.status}` as TextKey)} {fmt.format(new Date(f.recorded_at))}
                {f.resolved_at && <> · {t('chartResolved')} {fmt.format(new Date(f.resolved_at))}</>}
                {f.removed_at && <> · {t('chartRemoved')} {fmt.format(new Date(f.removed_at))} ({who(f.removed_by)}): {f.removed_reason}</>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {images.length > 0 && (
        <div>
          <h4>{t('chartImages')}</h4>
          <ul className="finding-list">
            {images.map((i) => (
              <li key={i.id} className="small">
                <button className="link" onClick={() => openImage(i.id)}>{t(`cat_${i.category}` as TextKey)} · {i.filename}</button>
                {' · '}<span className="num">{fmt.format(new Date(i.uploaded_at))}</span>
              </li>
            ))}
          </ul>
          {openError && <p className="alert small">{t('errOffline')}</p>}
        </div>
      )}
    </aside>
  );
}
