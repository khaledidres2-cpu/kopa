import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import { crownOutline, rootOutline } from '../../lib/anatomy';
import { LOWER_PERMANENT, onViewerLeft, ROOT_H, UPPER_PERMANENT } from '../../lib/dental';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import type { Me } from '../../types';

type Site = { pd: number | null; gm: number | null; bop: boolean; sup: boolean; plq: boolean };
type SiteKey = 'mb' | 'b' | 'db' | 'ml' | 'l' | 'dl';
type Tooth = { missing?: boolean; implant?: boolean; mobility?: number | null; furcation?: { b?: number | null; l?: number | null };
  sites: Partial<Record<SiteKey, Site>> };
type Data = { teeth: Record<string, Tooth> };
type Summary = { teeth_charted: number; sites: number; mean_pd: number | null; mean_cal: number | null; max_cal: number | null;
  bop_pct: number | null; plaque_pct: number | null; pus_sites: number; sites_4: number; sites_6: number; mobile_teeth: number; furcation_teeth: number };
type Exam = { id: number; exam_date: string; status: 'draft' | 'final' | 'voided'; doctor_name: string; notes: string; data: Data;
  summary: Summary; created_by_name: string; finalized_by_name: string; finalized_at: string | null; voided_by_name: string;
  void_reason: string; updated_at: string };
type Field = 'pd' | 'gm';
type Side = 'buccal' | 'lingual';

const COL = 54, MID = 12, K = 2.6; // column width, midline gap, pixels per mm in the drawing
const MOLARS = new Set([16, 17, 18, 26, 27, 28, 36, 37, 38, 46, 47, 48]);
const empty = (): Site => ({ pd: null, gm: null, bop: false, sup: false, plq: false });

/** Sites of one side of a tooth, left to right as drawn (mesial faces the midline). */
function sitesOf(tooth: number, side: Side): SiteKey[] {
  const row: SiteKey[] = side === 'buccal' ? ['db', 'b', 'mb'] : ['dl', 'l', 'ml'];
  return onViewerLeft(tooth) ? row : [...row].reverse();
}
const colX = (i: number) => i * COL + (i >= 8 ? MID : 0);
const WIDTH = 16 * COL + MID;

/** Same figures as the server, live while typing. */
function summarize(data: Data): Summary {
  let measured = 0, bleeding = 0, plaque = 0, pus = 0, d4 = 0, d6 = 0, pd = 0, cal = 0, maxCal = 0, mobile = 0, furc = 0, present = 0;
  for (const t of Object.values(data.teeth)) {
    if (t.missing) continue;
    present++;
    if ((t.mobility ?? 0) > 0) mobile++;
    if (Object.values(t.furcation ?? {}).some((v) => (v ?? 0) > 0)) furc++;
    for (const s of Object.values(t.sites)) {
      if (!s) continue;
      if (s.pd !== null && s.pd !== undefined) {
        measured++; pd += s.pd; if (s.pd >= 4) d4++; if (s.pd >= 6) d6++;
        const c = s.pd + (s.gm ?? 0); cal += c; maxCal = Math.max(maxCal, c);
      }
      if (s.bop) bleeding++; if (s.plq) plaque++; if (s.sup) pus++;
    }
  }
  const pct = (n: number) => (measured ? Math.round((100 * n) / measured) : null);
  return { teeth_charted: present, sites: measured, mean_pd: measured ? Math.round((pd / measured) * 10) / 10 : null,
    mean_cal: measured ? Math.round((cal / measured) * 10) / 10 : null, max_cal: measured ? maxCal : null, bop_pct: pct(bleeding),
    plaque_pct: pct(plaque), pus_sites: pus, sites_4: d4, sites_6: d6, mobile_teeth: mobile, furcation_teeth: furc };
}

export default function PerioTab({ me, patient }: { me: Me; patient: { id: number; name: string } }) {
  const { t } = useLang();
  const canEdit = me.permissions.includes('clinical.edit' as never);
  const isDoctor = me.role === 'doctor' && canEdit;
  const [exams, setExams] = useState<Exam[] | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [compareId, setCompareId] = useState<number | ''>('');
  const [data, setData] = useState<Data>({ teeth: {} });
  const [notes, setNotes] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'offline'>('saved');
  const [error, setError] = useState('');
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async (select?: number) => {
    try {
      const list = await api<Exam[]>(`patients/${patient.id}/perio`);
      setExams(list);
      const pick = select ?? list.find((e) => e.status !== 'voided')?.id ?? null;
      setCurrent(pick);
    } catch (e) { setError(errorMessage(t, e)); }
  }, [patient.id, t]);
  useEffect(() => { load(); }, [load]);

  const exam = exams?.find((e) => e.id === current) ?? null;
  const editable = !!exam && exam.status === 'draft' && canEdit;
  const draftKey = exam ? `perio.${exam.id}` : '';
  useEffect(() => { // device copy first (a power cut mid-charting loses nothing), else the saved exam
    if (!exam) return;
    const local = editable ? loadDraft<{ data: Data; notes: string }>(me.id, draftKey) : null;
    const newer = local && local.at > Date.parse(exam.updated_at);
    setData(newer ? local!.value.data : exam.data); setNotes(newer ? local!.value.notes : exam.notes);
    setSaveState(newer ? 'unsaved' : 'saved');
  }, [exam?.id]);

  function change(next: Data, nextNotes = notes) {
    setData(next); setNotes(nextNotes);
    if (!exam || !editable) return;
    saveDraft(me.id, draftKey, { data: next, notes: nextNotes });
    setSaveState('unsaved');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => persist(next, nextNotes), 1500);
  }
  async function persist(d = data, n = notes) {
    if (!exam) return;
    setSaveState('saving');
    try {
      const saved = await api<Exam>(`perio/${exam.id}`, { data: d, notes: n });
      setExams((list) => list?.map((e) => (e.id === saved.id ? saved : e)) ?? null);
      clearDraft(me.id, draftKey); setSaveState('saved'); setError('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) setSaveState('offline');
      else { setSaveState('unsaved'); setError((e as { detail?: { code?: string } }).detail?.code === 'out_of_range' ? t('perioOutOfRange') : errorMessage(t, e)); }
    }
  }
  useEffect(() => { // send what waits when the connection returns
    const retry = () => { if (saveState === 'offline' || saveState === 'unsaved') persist(); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  });

  async function act(path: string, body: object = {}, select?: number) {
    setError('');
    try { const r = await api<Exam>(path, body); await load(select ?? r.id); } catch (e) {
      const code = (e as { detail?: { code?: string } }).detail?.code;
      setError(code === 'empty' ? t('perioEmpty') : errorMessage(t, e));
    }
  }
  async function newExam() {
    const last = exams?.find((e) => e.status === 'final');
    if (saveState !== 'saved') await persist();
    await act(`patients/${patient.id}/perio`, { copy_from: last?.id ?? null, client_key: `${me.id}-${Date.now()}` });
  }
  async function finalize() {
    if (saveState !== 'saved') await persist();
    if (window.confirm(t('perioFinalizeConfirm'))) await act(`perio/${exam!.id}/finalize`, {}, exam!.id);
  }
  async function voidExam() {
    const reason = window.prompt(t('voidReasonPrompt'))?.trim();
    if (reason) await act(`perio/${exam!.id}/void`, { reason }, exam!.id);
  }

  const summary = useMemo(() => summarize(data), [data]);
  const compare = exams?.find((e) => e.id === compareId) ?? null;
  const others = (exams ?? []).filter((e) => e.id !== current && e.status === 'final');

  return (
    <div className="perio-tab">
      <div className="row">
        <h2>{t('perioTitle')}</h2>
        <div className="row start">
          {exams && exams.length > 0 && (
            <select aria-label={t('perioExam')} value={current ?? ''} onChange={(e) => setCurrent(Number(e.target.value))}>
              {exams.map((e) => <option key={e.id} value={e.id}>{e.exam_date} · {t(`perio_${e.status}` as never)}</option>)}
            </select>
          )}
          {canEdit && <button className="btn primary" onClick={newExam}>+ {t('perioNew')}</button>}
        </div>
      </div>
      {error && <p role="alert" className="alert">{error}</p>}
      {exams && exams.length === 0 && <p className="muted">{t('perioNone')}</p>}

      {exam && (
        <>
          <div className="perio-bar">
            <span className={`pill-status st-${exam.status}`}>{t(`perio_${exam.status}` as never)}</span>
            {exam.status === 'final' && <span className="muted small">{t('perioFinalBy')} {exam.finalized_by_name}</span>}
            {exam.status === 'voided' && <span className="alert small">{t('voided')}: {exam.void_reason} · {exam.voided_by_name}</span>}
            {editable && <span className={`save-state ${saveState}`} role="status">{t(`save_${saveState}` as never)}</span>}
            <span className="grow" />
            {others.length > 0 && (
              <label className="inline-field">{t('perioCompare')}
                <select value={compareId} onChange={(e) => setCompareId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">—</option>{others.map((e) => <option key={e.id} value={e.id}>{e.exam_date}</option>)}
                </select></label>
            )}
            {editable && isDoctor && <button className="btn" onClick={finalize}>✓ {t('perioFinalize')}</button>}
            {isDoctor && exam.status !== 'voided' && <button className="btn ghost small" onClick={voidExam}>{t('voidRecord')}</button>}
            <button className="btn ghost small" onClick={() => window.print()}>⎙ {t('print')}</button>
          </div>
          {editable && <p className="muted small">{t('perioKeys')}</p>}

          <div className="print-scope">
            <div className="print-only print-header"><strong>{me.clinic}</strong><div>{t('perioTitle')} — {patient.name} · <span className="num">{exam.exam_date}</span></div></div>
            <PerioSummary s={summary} prev={compare?.summary ?? null} />
            <div className="perio-chart" dir="ltr">
              <ArchBlock teeth={UPPER_PERMANENT} upper data={data} compare={compare?.data ?? null} editable={editable} onChange={change} />
              <ArchBlock teeth={LOWER_PERMANENT} upper={false} data={data} compare={compare?.data ?? null} editable={editable} onChange={change} />
            </div>
            <label className="perio-notes">{t('notes')}
              <textarea rows={2} value={notes} readOnly={!editable} maxLength={4000} onChange={(e) => change(data, e.target.value)} /></label>
            <p className="muted small">{t('perioLegend')}</p>
          </div>
        </>
      )}
    </div>
  );
}

function PerioSummary({ s, prev }: { s: Summary; prev: Summary | null }) {
  const { t } = useLang();
  const delta = (a: number | null, b: number | null | undefined, worseUp = true) => {
    if (a === null || b === null || b === undefined || a === b) return null;
    const worse = worseUp ? a > b : a < b;
    return <span className={`delta ${worse ? 'worse' : 'better'}`}>{a > b ? '▲' : '▼'} {Math.abs(Math.round((a - b) * 10) / 10)}</span>;
  };
  const tile = (label: string, v: number | null, unit = '', p?: number | null, tone?: string) => (
    <div className={`lab-kpi static ${tone ?? ''}`}><strong className="num">{v ?? '—'}{v !== null ? unit : ''}</strong><span>{label}</span>{delta(v, p)}</div>
  );
  // Periodontitis staging by the worst attachment loss (2017 classification) — a hint only; the doctor decides.
  const hint = s.max_cal === null ? '' : s.max_cal >= 5 ? t('perioHint34') : s.max_cal >= 3 ? t('perioHint2') : s.max_cal >= 1 ? t('perioHint1') : '';
  return (
    <>
      <div className="lab-kpis perio-kpis">
        {tile(t('perioBop'), s.bop_pct, '%', prev?.bop_pct, (s.bop_pct ?? 0) >= 10 ? 'bad' : '')}
        {tile(t('perioPlaque'), s.plaque_pct, '%', prev?.plaque_pct)}
        {tile(t('perioMeanPd'), s.mean_pd, '', prev?.mean_pd)}
        {tile(t('perioSites4'), s.sites_4, '', prev?.sites_4, s.sites_4 ? 'warn' : '')}
        {tile(t('perioSites6'), s.sites_6, '', prev?.sites_6, s.sites_6 ? 'bad' : '')}
        {tile(t('perioMaxCal'), s.max_cal, '', prev?.max_cal)}
        {tile(t('perioMobile'), s.mobile_teeth, '', prev?.mobile_teeth)}
        {tile(t('perioFurc'), s.furcation_teeth, '', prev?.furcation_teeth)}
      </div>
      {hint && <p className="hint small">ⓘ {hint}</p>}
    </>
  );
}

function ArchBlock({ teeth, upper, data, compare, editable, onChange }: {
  teeth: number[]; upper: boolean; data: Data; compare: Data | null; editable: boolean; onChange: (d: Data) => void;
}) {
  const { t } = useLang();
  const sides: Side[] = upper ? ['buccal', 'lingual'] : ['lingual', 'buccal'];
  const tooth = (n: number): Tooth => data.teeth[n] ?? { sites: {} };
  const setTooth = (n: number, patch: Partial<Tooth>) => onChange({ teeth: { ...data.teeth, [n]: { ...tooth(n), ...patch } } });
  const setSite = (n: number, s: SiteKey, patch: Partial<Site>) => {
    const tt = tooth(n);
    setTooth(n, { sites: { ...tt.sites, [s]: { ...(tt.sites[s] ?? empty()), ...patch } } });
  };
  return (
    <section className={`perio-arch ${upper ? 'upper' : 'lower'}`} aria-label={t(upper ? 'perioUpper' : 'perioLower')}>
      <ToothHeader teeth={teeth} data={data} editable={editable} setTooth={setTooth} />
      {sides.map((side, i) => (
        <div key={side} className="perio-side">
          {/* rows furthest from the drawing first, so numbers sit next to the line they describe */}
          {(i === 0 ? ['flags', 'gm', 'pd'] : ['pd', 'gm', 'flags']).map((row) => row === 'flags'
            ? <FlagRow key={row} teeth={teeth} side={side} data={data} editable={editable} setSite={setSite} />
            : <NumRow key={row} teeth={teeth} side={side} field={row as Field} arch={upper ? 'u' : 'l'} data={data} compare={compare}
                editable={editable} setSite={setSite} />)}
          {i === 0 && <PerioGraph teeth={teeth} upper={upper} sides={sides} data={data} />}
        </div>
      ))}
    </section>
  );
}

function ToothHeader({ teeth, data, editable, setTooth }: { teeth: number[]; data: Data; editable: boolean;
  setTooth: (n: number, p: Partial<Tooth>) => void }) {
  const { t } = useLang();
  return (
    <div className="perio-row head" style={{ width: WIDTH }}>
      <span className="row-label">{t('perioTooth')}</span>
      {teeth.map((n, i) => {
        const tt = data.teeth[n] ?? { sites: {} };
        return (
          <div key={n} className={`perio-tooth${tt.missing ? ' missing' : ''}${tt.implant ? ' implant' : ''}`} style={{ left: colX(i) }}>
            <div className="tline">
              <button type="button" className="tnum num" disabled={!editable} title={t('perioMissingToggle')}
                onClick={() => setTooth(n, { missing: !tt.missing })}>{n}</button>
              {editable && !tt.missing && <button type="button" className={`tiny${tt.implant ? ' on' : ''}`} title={t('perioImplantToggle')}
                aria-pressed={!!tt.implant} onClick={() => setTooth(n, { implant: !tt.implant })}>⊥</button>}
              {!editable && tt.implant && <span className="tiny on">⊥</span>}
            </div>
            {!tt.missing && (
              <div className="tmeta">
                <select aria-label={`${t('perioMobility')} ${n}`} title={t('perioMobility')} disabled={!editable} value={tt.mobility ?? ''}
                  onChange={(e) => setTooth(n, { mobility: e.target.value === '' ? null : Number(e.target.value) })}>
                  <option value="">·</option>{[0, 1, 2, 3].map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
                {MOLARS.has(n) && (['b', 'l'] as const).map((k) => (
                  <select key={k} className="furc" aria-label={`${t('perioFurcation')} ${k} ${n}`} title={t('perioFurcation')} disabled={!editable}
                    value={tt.furcation?.[k] ?? ''}
                    onChange={(e) => setTooth(n, { furcation: { ...tt.furcation, [k]: e.target.value === '' ? null : Number(e.target.value) } })}>
                    <option value="">{k === 'b' ? 'ᐯ' : 'ᐱ'}</option>{[0, 1, 2, 3].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function NumRow({ teeth, side, field, arch, data, compare, editable, setSite }: {
  teeth: number[]; side: Side; field: Field; arch: 'u' | 'l'; data: Data; compare: Data | null; editable: boolean;
  setSite: (n: number, s: SiteKey, p: Partial<Site>) => void;
}) {
  const { t } = useLang();
  const pending = useRef<{ key: string; at: number; neg: boolean } | null>(null);
  const move = (el: HTMLElement, dir: 1 | -1) => {
    const all = Array.from(document.querySelectorAll<HTMLInputElement>(`.perio-chart input[data-field="${field}"]:not(:disabled)`));
    all[all.indexOf(el as HTMLInputElement) + dir]?.focus();
  };
  function onKey(e: React.KeyboardEvent<HTMLInputElement>, n: number, s: SiteKey) {
    const el = e.currentTarget, key = `${n}${s}`, digit = /^(Digit|Numpad)(\d)$/.exec(e.code)?.[2] ?? (/^\d$/.test(e.key) ? e.key : null);
    const cur = data.teeth[n]?.sites[s];
    if (digit !== null) {
      e.preventDefault();
      const d = Number(digit), p = pending.current?.key === key && Date.now() - pending.current.at < 900 ? pending.current : null;
      pending.current = null;
      if (p && !p.neg) { setSite(n, s, { [field]: Math.min(15, 10 + d) }); move(el, 1); return; } // "1" then a digit: 10-15
      if (p && p.neg) { setSite(n, s, { [field]: -Math.min(d, 5) }); move(el, 1); return; }        // "-" then a digit: overgrowth
      setSite(n, s, { [field]: d });
      if (d === 1) { pending.current = { key, at: Date.now(), neg: false }; return; } // wait: maybe 10-15
      move(el, 1); return;
    }
    if ((e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') && field === 'gm') {
      e.preventDefault();
      let target: HTMLElement = el;
      if (pending.current?.key === key && !pending.current.neg) { // "1" then "-": the 1 stays, the minus is for the next site
        const all = Array.from(document.querySelectorAll<HTMLInputElement>(`.perio-chart input[data-field="gm"]:not(:disabled)`));
        target = all[all.indexOf(el as HTMLInputElement) + 1] ?? el; target.focus();
      }
      pending.current = { key: target.dataset.id ?? key, at: Date.now(), neg: true }; return;
    }
    const flag = ({ KeyB: 'bop', KeyP: 'plq', KeyS: 'sup' } as const)[e.code as 'KeyB'];
    if (flag) { e.preventDefault(); setSite(n, s, { [flag]: !(cur?.[flag]) }); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); setSite(n, s, { [field]: null }); return; }
    if (e.key === 'ArrowRight' || e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); pending.current = null; move(el, 1); }
    if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); pending.current = null; move(el, -1); }
  }
  return (
    <div className={`perio-row ${field}`} style={{ width: WIDTH }}>
      <span className="row-label">{t(field === 'pd' ? 'perioPd' : 'perioGm')}</span>
      {teeth.map((n, i) => {
        const tt = data.teeth[n];
        return (
          <div key={n} className="perio-cells" style={{ left: colX(i) }}>
            {sitesOf(n, side).map((s) => {
              const v = tt?.sites[s]?.[field] ?? null;
              const old = compare?.teeth[n]?.sites[s]?.[field] ?? null;
              const diff = field === 'pd' && v !== null && old !== null ? v - old : 0;
              const level = field === 'pd' && v !== null ? (v >= 6 ? 'deep6' : v >= 4 ? 'deep4' : '') : '';
              return (
                <input key={s} className={`cell num ${level}${diff >= 2 ? ' worse' : diff <= -2 ? ' better' : ''}`}
                  data-field={field} data-arch={arch} data-id={`${n}${s}`} inputMode="numeric" disabled={!editable || tt?.missing} value={v ?? ''}
                  aria-label={`${n} ${s} ${t(field === 'pd' ? 'perioPd' : 'perioGm')}`}
                  title={old !== null ? `${t('perioBefore')}: ${old}` : undefined}
                  onKeyDown={(e) => onKey(e, n, s)}
                  onChange={(e) => { // touch keyboards (no key codes): accept a typed number
                    const x = e.target.value.replace(/[^\d-]/g, '');
                    const num = x === '' || x === '-' ? null : Math.max(field === 'gm' ? -5 : 0, Math.min(15, Number(x)));
                    setSite(n, s, { [field]: num });
                  }} />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function FlagRow({ teeth, side, data, editable, setSite }: { teeth: number[]; side: Side; data: Data; editable: boolean;
  setSite: (n: number, s: SiteKey, p: Partial<Site>) => void }) {
  const { t } = useLang();
  return (
    <div className="perio-row flags" style={{ width: WIDTH }}>
      <span className="row-label">{t('perioFlags')}</span>
      {teeth.map((n, i) => (
        <div key={n} className="perio-cells" style={{ left: colX(i) }}>
          {sitesOf(n, side).map((s) => {
            const site = data.teeth[n]?.sites[s];
            return (
              <span key={s} className="flags-cell">
                <button type="button" className={`dot bop${site?.bop ? ' on' : ''}`} disabled={!editable || data.teeth[n]?.missing}
                  aria-pressed={!!site?.bop} aria-label={`${n} ${s} ${t('perioBopShort')}`} onClick={() => setSite(n, s, { bop: !site?.bop })} />
                <button type="button" className={`dot plq${site?.plq ? ' on' : ''}`} disabled={!editable || data.teeth[n]?.missing}
                  aria-pressed={!!site?.plq} aria-label={`${n} ${s} ${t('perioPlaqueShort')}`} onClick={() => setSite(n, s, { plq: !site?.plq })} />
                {site?.sup && <span className="sup" title={t('perioSup')}>•</span>}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Teeth drawn with the gingival margin (red) and pocket depth (blue) lines, for both sides of the arch. */
function PerioGraph({ teeth, upper, sides, data }: { teeth: number[]; upper: boolean; sides: Side[]; data: Data }) {
  const H = 96, cej = 50;
  const lines = (side: Side) => {
    const gm: string[] = [], pocket: string[] = [];
    let gmSeg: string[] = [], pdSeg: string[] = [];
    const flush = () => { if (gmSeg.length > 1) gm.push(gmSeg.join(' ')); if (pdSeg.length > 1) pocket.push(pdSeg.join(' ')); gmSeg = []; pdSeg = []; };
    teeth.forEach((n, i) => {
      const tt = data.teeth[n];
      if (tt?.missing) { flush(); return; }
      sitesOf(n, side).forEach((s, k) => {
        const site = tt?.sites[s];
        const x = colX(i) + 9 + k * 18;
        if (!site || site.pd === null || site.pd === undefined) { flush(); return; }
        const g = cej - (site.gm ?? 0) * K, p = g - site.pd * K;
        gmSeg.push(`${x},${g}`); pdSeg.push(`${x},${p}`);
      });
    });
    flush();
    return { gm, pocket };
  };
  return (
    <svg className="perio-graph" width={WIDTH} height={H * 2} viewBox={`0 0 ${WIDTH} ${H * 2}`} role="img" aria-label="perio">
      {sides.map((side, si) => {
        const { gm, pocket } = lines(side);
        // First view: crowns down; second view mirrored (crowns up), as on a printed perio chart.
        const flip = si === 1;
        return (
          <g key={side} transform={`translate(0 ${si * H}) ${flip ? `translate(0 ${H}) scale(1 -1)` : ''}`}>
            <line x1="0" x2={WIDTH} y1={cej} y2={cej} className="cej" />
            {teeth.map((n, i) => (
              <g key={n} transform={`translate(${colX(i) + 7} ${cej - ROOT_H}) `} className={data.teeth[n]?.missing ? 'gone' : ''}>
                <path d={rootOutline(n)} className="pg-root" /><path d={crownOutline(n)} className="pg-crown" />
              </g>
            ))}
            {[3, 6, 9].map((mm) => <line key={mm} x1="0" x2={WIDTH} y1={cej - mm * K} y2={cej - mm * K} className="mm" />)}
            {pocket.map((p, i) => <polyline key={`p${i}`} points={p} className="pd-line" />)}
            {gm.map((p, i) => <polyline key={`g${i}`} points={p} className="gm-line" />)}
          </g>
        );
      })}
    </svg>
  );
}
