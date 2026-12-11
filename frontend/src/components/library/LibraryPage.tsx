import { useEffect, useState } from 'react';
import { api, formatMoney } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import { CODE_ORDER, PROBLEMS } from '../../lib/dental';
import type { Me, Service } from '../../types';
import { Modal } from '../calendar/Dialogs';

export const LIBRARY_KINDS = ['diagnosis', 'procedure', 'medication', 'lab', 'note', 'template', 'instruction', 'consent'] as const;
export type LibraryKind = typeof LIBRARY_KINDS[number];
type Data = Record<string, unknown>;
export type LibraryItem = {
  id: number; kind: LibraryKind; name: string; data: Data; active: boolean; needs_review: boolean;
  usage_count: number; favorite: boolean; last_used_at: string | null; price?: string; currency?: string; service_name?: string;
};

const EMPTY: Record<LibraryKind, Data> = {
  diagnosis: { chart_code: '', category: '', notes: '' },
  procedure: { service_id: null, chart_code: '', category: '', minutes: null, needs_lab: false, follow_up_days: null, instruction_id: null, consent_id: null },
  medication: { generic: '', form: '', strength: '', dose: '', route: '', frequency: '', duration: '', instructions: '', allergens: [] },
  lab: { phone: '', contact: '', address: '', turnaround_days: null, notes: '' },
  note: { category: '', body: '' },
  template: { description: '', steps: [] },
  instruction: { body: '' },
  consent: { body: '', guardian_allowed: true },
};

/** The clinic's shared lists. Everyone can read; editing needs 'library.edit'. Prices live in the price list. */
export default function LibraryPage({ me, onOpenPrices }: { me: Me; onOpenPrices?: () => void }) {
  const { t } = useLang();
  const canEdit = me.permissions.includes('library.edit' as never);
  const [kind, setKind] = useState<LibraryKind>('diagnosis');
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [editing, setEditing] = useState<LibraryItem | 'new' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = () => api<LibraryItem[]>(`library?kind=${kind}&q=${encodeURIComponent(q)}&include_archived=${archived}`)
    .then(setItems).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { const id = setTimeout(load, 200); return () => clearTimeout(id); }, [kind, q, archived]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggleFavorite(item: LibraryItem) {
    setItems(items.map((i) => (i.id === item.id ? { ...i, favorite: !i.favorite } : i)));
    await api(`library/${item.id}/favorite`, { on: !item.favorite }).catch((e) => setError(errorMessage(t, e)));
  }
  async function addStarter() {
    setError(''); setMessage('');
    try {
      const { added } = await api<{ added: Record<string, number> }>('library/starter', {});
      const total = Object.values(added).reduce((a, b) => a + b, 0);
      setMessage(total ? t('starterAdded').replace('{n}', String(total)) : t('starterNothing'));
      load();
    } catch (e) { setError(errorMessage(t, e)); }
  }

  return (
    <section className="card stack">
      <div className="row"><h1>{t('navLibrary')}</h1>
        {me.role === 'owner' && <button className="btn small" onClick={addStarter} title={t('starterHelp')}>{t('starterButton')}</button>}
      </div>
      <p className="muted small">{t('libraryIntro')} {onOpenPrices ? <button className="link" onClick={onOpenPrices}>{t('pricesLiveIn')}</button> : t('pricesLiveIn')}</p>
      <div className="tabs" role="tablist">
        {LIBRARY_KINDS.map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setQ(''); setMessage(''); }}>{t(`lib_${k}` as TextKey)}</button>
        ))}
      </div>
      <div className="row start">
        <input className="grow" type="search" placeholder={t('librarySearch')} value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />{t('showArchived')}</label>
        {canEdit && <button className="btn primary" onClick={() => setEditing('new')}>+ {t('addItem')}</button>}
      </div>
      {message && <p role="status" className="ok">{message}</p>}
      {error && <p role="alert" className="alert">{error}</p>}
      <ul className="library-list">
        {items.map((item) => (
          <li key={item.id} className={item.active ? '' : 'dimmed'}>
            <button className={`star ${item.favorite ? 'on' : ''}`} aria-pressed={item.favorite} aria-label={t('favorite')} onClick={() => toggleFavorite(item)}>★</button>
            <div className="grow">
              <div className="row start">
                <strong>{item.name}</strong>
                {item.needs_review && <span className="status-tag sub-expired">{t('needsReview')}</span>}
                {!item.active && <span className="status-tag sub-suspended">{t('archived')}</span>}
              </div>
              <div className="muted small">{summary(item, t)}</div>
            </div>
            {item.usage_count > 0 && <span className="muted small num">{t('usedTimes').replace('{n}', String(item.usage_count))}</span>}
            {canEdit && <button className="btn small ghost" onClick={() => setEditing(item)}>{t('edit')}</button>}
          </li>
        ))}
        {items.length === 0 && <li className="muted">{q ? t('noResults') : t('libraryEmpty')}</li>}
      </ul>
      {editing && <ItemDialog kind={kind} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); setMessage(t('saved')); load(); }} />}
    </section>
  );
}

function summary(item: LibraryItem, t: (k: TextKey) => string): string {
  const d = item.data as Record<string, string | number | boolean | unknown[] | null>;
  const first = (s: unknown) => String(s ?? '').split('\n')[0].slice(0, 120);
  const code = d.chart_code ? t(`code_${d.chart_code}` as TextKey) : '';
  switch (item.kind) {
    case 'diagnosis': return [code, d.category].filter(Boolean).join(' · ');
    case 'procedure': return [item.price ? `${formatMoney(item.price)} ${item.currency}` : t('noPriceLinked'), code,
      d.minutes ? `${d.minutes} ${t('minutesShort')}` : '', d.needs_lab ? t('needsLab') : '',
      d.follow_up_days ? t('followUpAfter').replace('{n}', String(d.follow_up_days)) : ''].filter(Boolean).join(' · ');
    case 'medication': return [d.strength, d.dose, d.frequency, d.duration].filter(Boolean).join(' · ');
    case 'lab': return [d.phone, d.contact, d.turnaround_days ? t('daysTurnaround').replace('{n}', String(d.turnaround_days)) : ''].filter(Boolean).join(' · ');
    case 'template': return `${(d.steps as unknown[]).length} ${t('stepsCount')} · ${first(d.description)}`;
    default: return first(d.body);
  }
}

function ItemDialog({ kind, item, onClose, onSaved }: { kind: LibraryKind; item: LibraryItem | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang();
  const [name, setName] = useState(item?.name ?? '');
  const [data, setData] = useState<Data>({ ...EMPTY[kind], ...(item?.data ?? {}) });
  const [active, setActive] = useState(item?.active ?? true);
  const [services, setServices] = useState<Service[]>([]);
  const [linked, setLinked] = useState<Record<string, LibraryItem[]>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: unknown) => setData({ ...data, [key]: value });
  const str = (key: string) => String(data[key] ?? '');
  const num = (key: string) => (data[key] === null || data[key] === undefined ? '' : String(data[key]));
  const toNum = (v: string) => (v === '' ? null : Number(v));

  useEffect(() => {
    if (kind === 'procedure') {
      api<Service[]>('services').then(setServices).catch(() => {});
      Promise.all(['instruction', 'consent'].map((k) => api<LibraryItem[]>(`library?kind=${k}`)))
        .then(([instruction, consent]) => setLinked({ instruction, consent })).catch(() => {});
    }
    if (kind === 'template') api<LibraryItem[]>('library?kind=procedure').then((procedure) => setLinked({ procedure })).catch(() => {});
  }, [kind]);

  async function save() {
    setBusy(true); setError('');
    try {
      if (item) await api(`library/${item.id}`, { name, data, active });
      else await api('library', { kind, name, data });
      onSaved();
    } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  const text = (key: string, label: TextKey, max = 150) => (
    <label>{t(label)}<input maxLength={max} value={str(key)} onChange={(e) => set(key, e.target.value)} /></label>
  );
  const area = (key: string, label: TextKey, rows = 6, required = false) => (
    <label className="wide">{t(label)}<textarea rows={rows} required={required} value={str(key)} onChange={(e) => set(key, e.target.value)} /></label>
  );
  const select = (key: string, label: TextKey, options: { value: string | number; label: string }[]) => (
    <label>{t(label)}
      <select value={num(key)} onChange={(e) => set(key, e.target.value === '' ? (key === 'chart_code' ? '' : null) : (key === 'chart_code' ? e.target.value : Number(e.target.value)))}>
        <option value="">—</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const steps = (data.steps as { procedure_id: number; phase: number; per_tooth: boolean; note: string }[]) ?? [];

  return (
    <Modal title={item ? t('edit') : `${t('addItem')} — ${t(`lib_${kind}` as TextKey)}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {error && <p role="alert" className="alert">{error}</p>}
        {item?.needs_review && <p className="warning">{t('reviewHint')}</p>}
        <label>{t('itemName')} *<input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="form inline">
          {kind === 'diagnosis' && <>
            {select('chart_code', 'chartSymbol', CODE_ORDER.filter((c) => PROBLEMS.has(c)).map((c) => ({ value: c, label: t(`code_${c}` as TextKey) })))}
            {text('category', 'category', 80)}{area('notes', 'notesLabel', 3)}
          </>}
          {kind === 'procedure' && <>
            {select('service_id', 'priceListItem', services.map((s) => ({ value: s.id, label: `${s.name} — ${formatMoney(s.price)} ${s.currency}` })))}
            {select('chart_code', 'chartSymbol', CODE_ORDER.filter((c) => !PROBLEMS.has(c) && c !== 'missing').map((c) => ({ value: c, label: t(`code_${c}` as TextKey) })))}
            {text('category', 'category', 80)}
            <label>{t('estMinutes')}<input type="number" min={1} max={600} value={num('minutes')} onChange={(e) => set('minutes', toNum(e.target.value))} /></label>
            <label>{t('followUpDays')}<input type="number" min={1} max={730} value={num('follow_up_days')} onChange={(e) => set('follow_up_days', toNum(e.target.value))} /></label>
            {select('instruction_id', 'lib_instruction', (linked.instruction ?? []).map((i) => ({ value: i.id, label: i.name })))}
            {select('consent_id', 'lib_consent', (linked.consent ?? []).map((i) => ({ value: i.id, label: i.name })))}
            <label className="check"><input type="checkbox" checked={!!data.needs_lab} onChange={(e) => set('needs_lab', e.target.checked)} />{t('needsLab')}</label>
          </>}
          {kind === 'medication' && <>
            {text('generic', 'generic')}{text('form', 'medForm', 60)}{text('strength', 'strength', 60)}{text('dose', 'dose', 100)}
            {text('route', 'route', 60)}{text('frequency', 'frequency', 100)}{text('duration', 'medDuration', 100)}
            <label className="wide">{t('allergensLabel')}
              <input value={(data.allergens as string[]).join('، ')} onChange={(e) => set('allergens', e.target.value.split(/[,،]/).map((s) => s.trim()))} />
              <span className="muted small">{t('allergensHelp')}</span></label>
            {area('instructions', 'instructionsLabel', 3)}
          </>}
          {kind === 'lab' && <>
            {text('phone', 'phone', 40)}{text('contact', 'contactPerson', 120)}
            <label>{t('turnaroundDays')}<input type="number" min={1} max={120} value={num('turnaround_days')} onChange={(e) => set('turnaround_days', toNum(e.target.value))} /></label>
            {text('address', 'address', 300)}{area('notes', 'notesLabel', 3)}
          </>}
          {kind === 'note' && <>{text('category', 'category', 80)}{area('body', 'textLabel', 5, true)}</>}
          {kind === 'instruction' && area('body', 'textLabel', 10, true)}
          {kind === 'consent' && <>
            {area('body', 'textLabel', 12, true)}
            <p className="muted small wide">{t('consentPlaceholders')}</p>
            <label className="check"><input type="checkbox" checked={!!data.guardian_allowed} onChange={(e) => set('guardian_allowed', e.target.checked)} />{t('guardianAllowed')}</label>
          </>}
          {kind === 'template' && <>
            {area('description', 'descriptionLabel', 2)}
            <div className="wide stack">
              {steps.map((s, i) => (
                <div key={i} className="row start rule-form">
                  <select required value={s.procedure_id || ''} onChange={(e) => set('steps', steps.map((x, j) => (j === i ? { ...x, procedure_id: Number(e.target.value) } : x)))}>
                    <option value="">{t('lib_procedure')}…</option>
                    {(linked.procedure ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <label className="inline-label">{t('phase')}<input type="number" min={1} max={20} value={s.phase}
                    onChange={(e) => set('steps', steps.map((x, j) => (j === i ? { ...x, phase: Number(e.target.value) || 1 } : x)))} /></label>
                  <label className="check"><input type="checkbox" checked={s.per_tooth}
                    onChange={(e) => set('steps', steps.map((x, j) => (j === i ? { ...x, per_tooth: e.target.checked } : x)))} />{t('perTooth')}</label>
                  <button type="button" className="btn small ghost" onClick={() => set('steps', steps.filter((_, j) => j !== i))}>{t('chartRemove')}</button>
                </div>
              ))}
              <div><button type="button" className="btn small" onClick={() => set('steps', [...steps, { procedure_id: 0, phase: (steps.at(-1)?.phase ?? 0) + 1, per_tooth: true, note: '' }])}>+ {t('addStep')}</button></div>
            </div>
          </>}
        </div>
        {item && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('activeItem')}</label>}
        <div className="row start">
          <button className="btn primary" disabled={busy}>{t('save')}</button>
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
