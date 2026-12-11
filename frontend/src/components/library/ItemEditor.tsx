import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, formatMoney } from '../../api';
import { errorMessage, useLang, type TextKey, pickName } from '../../i18n';
import { CODE_ORDER, PROBLEMS } from '../../lib/dental';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import { normalize, similarity } from '../../lib/search';
import type { Me, Service } from '../../types';
import type { EditorTarget } from './LibraryPage';
import { EMPTY, KindIcon, summaryLine, type Data, type LibraryItem } from './libraryMeta';
import TemplateBuilder, { type Step } from './TemplateBuilder';

type History = { at: string; user_id: number; action: string; before?: { name: string; data: Data; active: boolean }; after?: { name: string; data: Data; active: boolean }; bulk?: string };
type Link = { kind: string; count: number; names: string[] };

/** Side panel to view/add/edit one library item: grouped fields, live checks, preview, draft auto-save,
 * copy, unsaved-changes warning, who/when, history and where it is used. */
export default function ItemEditor({ me, target, all, staff, onClose, onSaved, onCopy }: {
  me: Me; target: EditorTarget; all: Map<number, LibraryItem>; staff: Record<string, string>;
  onClose: () => void; onSaved: (message: string) => void; onCopy: (item: LibraryItem) => void;
}) {
  const { lang, t } = useLang();
  const { kind, item, copyFrom } = target;
  const canEdit = me.permissions.includes('library.edit' as never);
  const canSeeHistory = canEdit || me.permissions.includes('audit.view' as never);
  const draftKey = `library.${kind}.${item?.id ?? 'new'}`;
  const initial = useMemo(() => ({
    name: item?.name ?? (copyFrom ? `${t('copyOf')} ${copyFrom.name}` : ''),
    data: { ...EMPTY[kind], ...(item?.data ?? copyFrom?.data ?? {}) } as Data,
    active: item?.active ?? true,
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [name, setName] = useState(initial.name);
  const [data, setData] = useState<Data>(initial.data);
  const [active, setActive] = useState(initial.active);
  const [restored, setRestored] = useState(false);
  const [services, setServices] = useState<Service[]>([]);
  const [history, setHistory] = useState<History[] | null>(null);
  const [links, setLinks] = useState<Link[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const dirty = name !== initial.name || JSON.stringify(data) !== JSON.stringify(initial.data) || active !== initial.active;

  useEffect(() => {
    const draft = loadDraft<{ name: string; data: Data; active: boolean }>(me.id, draftKey);
    if (canEdit && draft && (draft.value.name !== initial.name || JSON.stringify(draft.value.data) !== JSON.stringify(initial.data))) {
      setName(draft.value.name); setData(draft.value.data); setActive(draft.value.active); setRestored(true);
    }
    if (kind === 'procedure') api<Service[]>('services').then(setServices).catch(() => {});
    if (item) api<Link[]>(`library/${item.id}/links`).then(setLinks).catch(() => setLinks([]));
    if (item && canSeeHistory) api<History[]>(`library/${item.id}/history`).then(setHistory).catch(() => setHistory([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // auto-save the draft on this device while typing
    if (!canEdit) return;
    if (dirty) saveDraft(me.id, draftKey, { name, data, active }); else clearDraft(me.id, draftKey);
  }, [name, data, active]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // warn before leaving the page with unsaved changes
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const close = () => { if (!dirty || window.confirm(t('unsavedLeave'))) { onClose(); } };
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });

  const set = (key: string, value: unknown) => setData({ ...data, [key]: value });
  const str = (key: string) => String(data[key] ?? '');
  const num = (key: string) => (data[key] === null || data[key] === undefined ? '' : String(data[key]));
  const toNum = (v: string) => (v === '' ? null : Number(v));

  // live checks
  const issues: Partial<Record<string, string>> = {};
  if (!name.trim()) issues.name = t('fieldRequired');
  const range = (key: string, min: number, max: number) => { const v = data[key]; if (v !== null && v !== undefined && (Number(v) < min || Number(v) > max || !Number.isInteger(Number(v)))) issues[key] = t('rangeHint').replace('{min}', String(min)).replace('{max}', String(max)); };
  if (kind === 'procedure') { range('minutes', 1, 600); range('follow_up_days', 1, 730); }
  if (kind === 'lab') range('turnaround_days', 1, 120);
  if (['note', 'instruction', 'consent'].includes(kind) && !str('body').trim()) issues.body = t('fieldRequired');
  const steps = (data.steps as Step[] | undefined) ?? [];
  if (kind === 'template' && (steps.length === 0 || steps.some((s) => !s.procedure_id))) issues.steps = t('stepsRequired');
  const same = [...all.values()].filter((o) => o.kind === kind && o.id !== item?.id);
  const exact = same.find((o) => normalize(o.name) === normalize(name));
  if (exact) issues.name = t('errDuplicateName');
  const similar = name.trim().length > 2 && !exact ? same.filter((o) => similarity(o.name, name) >= 0.72).slice(0, 4) : [];
  const valid = Object.keys(issues).length === 0;

  async function save() {
    if (!valid) return;
    setBusy(true); setError('');
    try {
      if (item) await api(`library/${item.id}`, { name, data, active });
      else await api('library', { kind, name, data });
      clearDraft(me.id, draftKey);
      onSaved(t('saved'));
    } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  const field = (key: string, label: TextKey, input: ReactNode, wide = false) => (
    <label className={wide ? 'wide' : ''}>{t(label)}{input}{issues[key] && <span className="field-error" role="alert">{issues[key]}</span>}</label>
  );
  const text = (key: string, label: TextKey, max = 150, ltr = false) => field(key, label,
    <input maxLength={max} dir={ltr ? 'ltr' : undefined} disabled={!canEdit} value={str(key)} onChange={(e) => set(key, e.target.value)} />);
  const area = (key: string, label: TextKey, rows = 6) => field(key, label,
    <textarea rows={rows} disabled={!canEdit} value={str(key)} onChange={(e) => set(key, e.target.value)} />, true);
  const numberField = (key: string, label: TextKey, max: number) => field(key, label,
    <input type="number" min={1} max={max} disabled={!canEdit} value={num(key)} onChange={(e) => set(key, toNum(e.target.value))} />);
  const select = (key: string, label: TextKey, options: { value: string | number; label: string }[], isText = false) => field(key, label,
    <select disabled={!canEdit} value={num(key)} onChange={(e) => set(key, e.target.value === '' ? (isText ? '' : null) : (isText ? e.target.value : Number(e.target.value)))}>
      <option value="">—</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>);
  const linked = (k: string) => [...all.values()].filter((o) => o.kind === k && (o.active || o.id === data[`${k}_id`])).map((o) => ({ value: o.id, label: o.name }));
  const group = (title: TextKey, children: ReactNode) => <fieldset className="editor-group"><legend>{t(title)}</legend><div className="form inline">{children}</div></fieldset>;

  const previewItem: LibraryItem = { ...(item ?? { id: 0, kind, usage_count: 0, favorite: false, last_used_at: null, needs_review: false }),
    kind, name: name || '…', data, active,
    ...(kind === 'procedure' ? (() => { const s = services.find((x) => x.id === data.service_id); return s ? { price: s.price, currency: s.currency } : { price: undefined }; })() : {}) } as LibraryItem;
  const sample = (body: string) => body.replace('{patient}', t('samplePatient')).replace('{doctor}', t('sampleDoctor'))
    .replace('{procedure}', t('sampleProcedure')).replace('{date}', new Date().toISOString().slice(0, 10)).replace('{clinic}', me.clinic);

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={t(`lib_${kind}` as TextKey)}>
        <header className="drawer-head">
          <span className="lib-icon"><KindIcon kind={kind} /></span>
          <div className="grow">
            <h2 className="no-margin">{item ? (canEdit ? t('edit') : t('view')) : copyFrom ? t('copyAsNew') : t('addItem')} — {t(`lib_${kind}` as TextKey)}</h2>
            {item && <p className="muted small">
              {item.created_at && <>{t('createdOn')} {fmt.format(new Date(item.created_at))}{item.created_by && staff[String(item.created_by)] ? ` — ${staff[String(item.created_by)]}` : ''}</>}
              {item.updated_at && <> · {t('updatedOn')} {fmt.format(new Date(item.updated_at))}{item.updated_by && staff[String(item.updated_by)] ? ` — ${staff[String(item.updated_by)]}` : ''}</>}
              {item.usage_count > 0 && <> · {t('usedTimes').replace('{n}', String(item.usage_count))}</>}
            </p>}
          </div>
          <button className="btn small ghost" onClick={close} aria-label={t('close')}>✕</button>
        </header>

        <div className="drawer-body">
          {restored && <p className="warning">{t('draftRestored')} <button className="link" onClick={() => { setName(initial.name); setData(initial.data); setActive(initial.active); setRestored(false); clearDraft(me.id, draftKey); }}>{t('chartDiscard')}</button></p>}
          {item?.needs_review && canEdit && <p className="warning">{t('reviewHint')}</p>}
          {error && <p role="alert" className="alert">{error}</p>}

          {group('grpBasics', <>
            {field('name', 'itemName', <input required maxLength={200} disabled={!canEdit} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!issues.name} />)}
            {text('name_en', 'nameEn', 200, true)}
            {text('code', 'codeLabel', 40, true)}
            {['diagnosis', 'procedure', 'note'].includes(kind) && text('category', 'category', 80)}
          </>)}
          {similar.length > 0 && <p className="warning small">{t('similarExists')}: {similar.map((s) => s.name).join('، ')}</p>}

          {kind === 'diagnosis' && group('grpClinical', <>
            {select('chart_code', 'chartSymbol', CODE_ORDER.filter((c) => PROBLEMS.has(c)).map((c) => ({ value: c, label: t(`code_${c}` as TextKey) })), true)}
            {area('notes', 'notesLabel', 3)}
          </>)}
          {kind === 'procedure' && <>
            {group('grpPriceTime', <>
              {select('service_id', 'priceListItem', services.map((s) => ({ value: s.id, label: `${pickName(lang, s.name, s.name_en)} — ${formatMoney(s.price)} ${s.currency}` })))}
              {numberField('minutes', 'estMinutes', 600)}
            </>)}
            {group('grpClinical', select('chart_code', 'chartSymbol', CODE_ORDER.filter((c) => !PROBLEMS.has(c) && c !== 'missing').map((c) => ({ value: c, label: t(`code_${c}` as TextKey) })), true))}
            {group('grpWorkflow', <>
              {numberField('follow_up_days', 'followUpDays', 730)}
              {select('instruction_id', 'lib_instruction', linked('instruction'))}
              {select('consent_id', 'lib_consent', linked('consent'))}
              <label className="check"><input type="checkbox" disabled={!canEdit} checked={!!data.needs_lab} onChange={(e) => set('needs_lab', e.target.checked)} />{t('needsLab')}</label>
            </>)}
          </>}
          {kind === 'medication' && <>
            {group('grpDrug', <>{text('generic', 'generic', 150, true)}{text('form', 'medForm', 60)}{text('strength', 'strength', 60)}</>)}
            {group('grpRegimen', <>{text('dose', 'dose', 100)}{text('route', 'route', 60)}{text('frequency', 'frequency', 100)}{text('duration', 'medDuration', 100)}</>)}
            {group('grpSafety', <>
              {field('allergens', 'allergensLabel', <><input disabled={!canEdit} value={(data.allergens as string[]).join('، ')} onChange={(e) => set('allergens', e.target.value.split(/[,،]/).map((s) => s.trimStart()))} />
                <span className="muted small">{t('allergensHelp')}</span></>, true)}
              {area('instructions', 'instructionsLabel', 3)}
            </>)}
          </>}
          {kind === 'lab' && <>
            {group('grpContact', <>{text('phone', 'phone', 40, true)}{text('contact', 'contactPerson', 120)}{text('address', 'address', 300)}</>)}
            {group('grpWorkflow', <>{numberField('turnaround_days', 'turnaroundDays', 120)}{area('notes', 'notesLabel', 3)}</>)}
          </>}
          {kind === 'note' && group('grpContent', area('body', 'textLabel', 5))}
          {kind === 'instruction' && group('grpContent', area('body', 'textLabel', 10))}
          {kind === 'consent' && group('grpContent', <>
            {area('body', 'textLabel', 12)}
            <p className="muted small wide">{t('consentPlaceholders')}</p>
            <label className="check"><input type="checkbox" disabled={!canEdit} checked={!!data.guardian_allowed} onChange={(e) => set('guardian_allowed', e.target.checked)} />{t('guardianAllowed')}</label>
          </>)}
          {kind === 'template' && <>
            {group('grpBasics', area('description', 'descriptionLabel', 2))}
            <TemplateBuilder steps={steps} all={all} readOnly={!canEdit} onChange={(s) => set('steps', s)} />
            {issues.steps && <p className="field-error" role="alert">{issues.steps}</p>}
          </>}

          <section className="preview">
            <h4>{t('previewLabel')}</h4>
            <div className="card">
              <strong>{previewItem.name}</strong>{Boolean(data.name_en) && <span className="muted small" dir="ltr"> · {String(data.name_en)}</span>}
              <div className="muted small">{summaryLine(previewItem, t)}</div>
              {(kind === 'consent' || kind === 'instruction') && <div className="preview-body">{sample(str('body'))}</div>}
            </div>
          </section>

          {item && links && links.some((l) => l.count > 0) && (
            <section>
              <h4>{t('linksLabel')}</h4>
              <ul className="finding-list">{links.filter((l) => l.count > 0).map((l) => (
                <li key={l.kind} className="small"><strong>{t(`link_${l.kind}` as TextKey)}</strong> <span className="num">({l.count})</span>{l.names.length > 0 && `: ${l.names.join('، ')}`}</li>
              ))}</ul>
            </section>
          )}

          {item && canSeeHistory && (
            <details open={target.section === 'history'}>
              <summary>{t('historyLabel')}{history ? ` (${history.length})` : ''}</summary>
              <ul className="finding-list history">
                {(history ?? []).map((h, n) => (
                  <li key={n} className="small">
                    <span className="num">{fmt.format(new Date(h.at))}</span> — {staff[String(h.user_id)] ?? ''} — {t(`hist_${h.action.replace('library.', '')}` as TextKey)}{h.bulk ? `: ${t(`bulk_${h.bulk}` as TextKey)}` : ''}
                    {h.before && h.after && <div className="muted">{changedFields(h.before, h.after, t).join('، ')}</div>}
                  </li>
                ))}
                {history && history.length === 0 && <li className="muted small">{t('noHistory')}</li>}
              </ul>
            </details>
          )}
        </div>

        <footer className="drawer-foot">
          {canEdit ? <>
            <button className="btn primary" disabled={!valid || busy || (!dirty && !!item)} onClick={save}>{t('save')}</button>
            {item && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('activeItem')}</label>}
            <span className="grow" />
            {item && <button className="btn small ghost" onClick={() => { if (!dirty || window.confirm(t('unsavedLeave'))) onCopy(item); }}>{t('copyAsNew')}</button>}
            <span className="muted small">{dirty ? t('draftAutosaved') : ''}</span>
          </> : <p className="muted small">{t('readOnlyLibrary')}</p>}
          <button className="btn ghost" onClick={close}>{t('close')}</button>
        </footer>
      </aside>
    </div>
  );
}

function changedFields(before: { name: string; data: Data; active: boolean }, after: { name: string; data: Data; active: boolean }, t: (k: TextKey) => string): string[] {
  const out: string[] = [];
  if (before.name !== after.name) out.push(`${t('itemName')}: ${before.name} ← ${after.name}`);
  if (before.active !== after.active) out.push(after.active ? t('activateItem') : t('archiveItem'));
  const keys = new Set([...Object.keys(before.data ?? {}), ...Object.keys(after.data ?? {})]);
  for (const k of keys) {
    const a = JSON.stringify(before.data?.[k] ?? ''), b = JSON.stringify(after.data?.[k] ?? '');
    if (a === b) continue;
    const show = (v: unknown) => (typeof v === 'boolean' ? t(v ? 'yes' : 'no') : Array.isArray(v) ? v.join('، ') : String(v ?? '')).slice(0, 40) || '—';
    out.push(k === 'steps' ? t('stepsChanged') : `${t(`fld_${k}` as TextKey) ?? k}: ${show(before.data?.[k])} ← ${show(after.data?.[k])}`);
  }
  return out;
}
