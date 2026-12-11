import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import { canals as canalPaths, crownOutline, rootOutline } from '../../lib/anatomy';
import { isUpper, kindOf, ROOT_H, CROWN_H, toothNameParts } from '../../lib/dental';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import type { Me } from '../../types';

type Canal = { name: string; wl: number | null; ref: string; maf: string; taper: string; obturation: string; status: string };
type Session = { date: string; work: string; irrigation: string; medicament: string; note: string; by: string };
type EndoData = {
  tooth: number; complaint: string; tests: Record<string, string | number | null>; pulpal: string; periapical: string;
  radiograph: string; canals: Canal[]; sessions: Session[]; plan: string; prognosis: string;
};
type Rec = { id: number; tooth: number; status: 'open' | 'closed' | 'voided'; doctor_name: string; data: EndoData; created_at: string;
  updated_at: string; closed_by_name: string; closed_at: string | null; voided_by_name: string; void_reason: string };

const THERMAL = ['normal', 'none', 'lingering', 'exaggerated', 'na'];
const TENDER = ['normal', 'tender', 'na'];
const YESNO = ['yes', 'no', 'na'];
const TESTS: [string, string[]][] = [['cold', THERMAL], ['heat', THERMAL], ['percussion', TENDER], ['palpation', TENDER],
  ['bite', TENDER], ['swelling', YESNO], ['sinus_tract', YESNO]];
const PULPAL = ['normal', 'reversible_pulpitis', 'symptomatic_irreversible', 'asymptomatic_irreversible', 'necrosis',
  'previously_treated', 'previously_initiated'];
const PERIAPICAL = ['normal', 'symptomatic_ap', 'asymptomatic_ap', 'acute_abscess', 'chronic_abscess', 'condensing_osteitis'];
const CANAL_STATUS = ['located', 'shaped', 'obturated', 'calcified', 'not_found'];

/** Usual canals for the tooth type (a starting point; the doctor edits to what is found). */
function typicalCanals(tooth: number): string[] {
  const n = tooth % 10, upper = isUpper(tooth), kind = kindOf(tooth);
  if (kind === 'molar') return upper ? (n === 6 ? ['MB', 'MB2', 'DB', 'P'] : ['MB', 'DB', 'P']) : ['MB', 'ML', 'D'];
  if (kind === 'premolar') return upper && n === 4 ? ['B', 'P'] : ['C'];
  return ['C'];
}

export default function EndoTab({ me, patient }: { me: Me; patient: { id: number; name: string } }) {
  const { t } = useLang();
  const canEdit = me.permissions.includes('clinical.edit' as never);
  const isDoctor = me.role === 'doctor' && canEdit;
  const [records, setRecords] = useState<Rec[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [tooth, setTooth] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async (pick?: number) => {
    try {
      const list = await api<Rec[]>(`patients/${patient.id}/endo`);
      setRecords(list); setOpenId(pick ?? list.find((r) => r.status === 'open')?.id ?? list[0]?.id ?? null);
    } catch (e) { setError(errorMessage(t, e)); }
  }, [patient.id, t]);
  useEffect(() => { load(); }, [load]);

  async function create() {
    setError('');
    try { const r = await api<Rec>(`patients/${patient.id}/endo`, { tooth: Number(tooth), client_key: `${me.id}-${Date.now()}` }); setTooth(''); await load(r.id); }
    catch (e) {
      const d = (e as { detail?: { code?: string; record_id?: number } }).detail;
      if (d?.code === 'open_exists') { setOpenId(d.record_id ?? null); setError(t('endoOpenExists')); } else setError(errorMessage(t, e));
    }
  }

  const rec = records?.find((r) => r.id === openId) ?? null;
  return (
    <div className="endo-tab">
      <div className="row">
        <h2>{t('endoTitle')}</h2>
        {canEdit && (
          <div className="row start">
            <input className="num" style={{ width: 90 }} inputMode="numeric" placeholder={t('endoToothNo')} value={tooth}
              onChange={(e) => setTooth(e.target.value.replace(/\D/g, '').slice(0, 2))} aria-label={t('endoToothNo')} />
            <button className="btn primary" disabled={tooth.length !== 2} onClick={create}>+ {t('endoNew')}</button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="alert">{error}</p>}
      {records && records.length === 0 && <p className="muted">{t('endoNone')}</p>}
      {records && records.length > 0 && (
        <div className="chips">
          {records.map((r) => (
            <button key={r.id} type="button" className={`chip${r.id === openId ? ' on' : ''}`} onClick={() => setOpenId(r.id)}>
              <span className="num">{r.tooth}</span> · {t(`endo_${r.status}` as never)}
            </button>
          ))}
        </div>
      )}
      {rec && <EndoRecord key={rec.id} me={me} patient={patient} rec={rec} canEdit={canEdit && rec.status === 'open'} isDoctor={isDoctor}
        onChanged={(r) => { setRecords((l) => l?.map((x) => (x.id === r.id ? r : x)) ?? null); }} onReload={() => load(rec.id)} />}
    </div>
  );
}

function EndoRecord({ me, patient, rec, canEdit, isDoctor, onChanged, onReload }: {
  me: Me; patient: { name: string }; rec: Rec; canEdit: boolean; isDoctor: boolean; onChanged: (r: Rec) => void; onReload: () => void;
}) {
  const { t } = useLang();
  const draftKey = `endo.${rec.id}`;
  const [d, setD] = useState<EndoData>(() => {
    const local = canEdit ? loadDraft<EndoData>(me.id, draftKey) : null;
    return local && local.at > Date.parse(rec.updated_at) ? local.value : rec.data;
  });
  const [dirty, setDirty] = useState(() => { const l = loadDraft(me.id, draftKey); return !!l && l.at > Date.parse(rec.updated_at); });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone }).format(new Date());
  const [session, setSession] = useState<Session>({ date: today, work: '', irrigation: '', medicament: '', note: '', by: me.full_name });

  function update(next: EndoData) { setD(next); setDirty(true); if (canEdit) saveDraft(me.id, draftKey, next); }
  async function save(next = d) {
    setBusy(true); setError('');
    try { const r = await api<Rec>(`endo/${rec.id}`, { data: next }); onChanged(r); setD(r.data); setDirty(false); clearDraft(me.id, draftKey); return true; }
    catch (e) { setError(errorMessage(t, e)); return false; } finally { setBusy(false); }
  }
  async function close() {
    if (dirty && !(await save())) return;
    try { await api(`endo/${rec.id}/close`, {}); onReload(); } catch (e) {
      setError((e as { detail?: { code?: string } }).detail?.code === 'diagnosis_needed' ? t('endoDiagnosisNeeded') : errorMessage(t, e));
    }
  }
  async function voidIt() {
    const reason = window.prompt(t('voidReasonPrompt'))?.trim();
    if (!reason) return;
    try { await api(`endo/${rec.id}/void`, { reason }); onReload(); } catch (e) { setError(errorMessage(t, e)); }
  }
  const setTest = (k: string, v: string | number | null) => update({ ...d, tests: { ...d.tests, [k]: v } });
  const setCanal = (i: number, patch: Partial<Canal>) => update({ ...d, canals: d.canals.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const addCanal = (name = '') => update({ ...d, canals: [...d.canals, { name, wl: null, ref: '', maf: '', taper: '', obturation: '', status: 'located' }] });
  const parts = toothNameParts(rec.tooth);

  return (
    <article className="endo-record print-scope">
      <div className="print-only print-header"><strong>{me.clinic}</strong><div>{t('endoTitle')} — {patient.name}</div></div>
      <header className="row">
        <div>
          <h3><span className="num">{rec.tooth}</span> — {t(parts.type as never)} {t(parts.side as never)}</h3>
          <p className="muted small">{t(`endo_${rec.status}` as never)}{rec.closed_by_name && ` · ${t('endoClosedBy')} ${rec.closed_by_name}`}
            {rec.status === 'voided' && ` · ${rec.void_reason} (${rec.voided_by_name})`}</p>
        </div>
        <div className="row start no-print">
          {canEdit && <span className={`save-state ${dirty ? 'unsaved' : 'saved'}`}>{t(dirty ? 'save_unsaved' : 'save_saved')}</span>}
          {canEdit && <button className="btn primary" disabled={busy || !dirty} onClick={() => save()}>{t('save')}</button>}
          {canEdit && isDoctor && <button className="btn" onClick={close}>✓ {t('endoClose')}</button>}
          {isDoctor && rec.status !== 'voided' && <button className="btn ghost small" onClick={voidIt}>{t('voidRecord')}</button>}
          <button className="btn ghost small" onClick={() => window.print()}>⎙ {t('print')}</button>
        </div>
      </header>
      {error && <p role="alert" className="alert">{error}</p>}

      <div className="endo-grid">
        <div className="endo-main">
          <label>{t('endoComplaint')}<textarea rows={2} readOnly={!canEdit} value={d.complaint} onChange={(e) => update({ ...d, complaint: e.target.value })} /></label>
          <fieldset>
            <legend>{t('endoTests')}</legend>
            <div className="endo-tests">
              {TESTS.map(([k, opts]) => (
                <label key={k}>{t(`endoT_${k}` as never)}
                  <select disabled={!canEdit} value={String(d.tests[k] ?? '')} onChange={(e) => setTest(k, e.target.value || null)}>
                    <option value="">—</option>{opts.map((o) => <option key={o} value={o}>{t(`endoV_${o}` as never)}</option>)}
                  </select></label>
              ))}
              <label>{t('endoT_ept')}<input className="num" inputMode="decimal" readOnly={!canEdit} value={d.tests.ept ?? ''}
                onChange={(e) => setTest('ept', e.target.value === '' ? null : Number(e.target.value.replace(/[^\d.]/g, '')))} /></label>
              <label>{t('endoT_mobility')}<select disabled={!canEdit} value={String(d.tests.mobility ?? '')} onChange={(e) => setTest('mobility', e.target.value === '' ? null : Number(e.target.value))}>
                <option value="">—</option>{[0, 1, 2, 3].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>{t('endoT_probing')}<input className="num" inputMode="numeric" readOnly={!canEdit} value={d.tests.probing ?? ''}
                onChange={(e) => setTest('probing', e.target.value === '' ? null : Number(e.target.value.replace(/\D/g, '')))} /></label>
              <label className="wide">{t('endoT_control')}<input readOnly={!canEdit} value={String(d.tests.control ?? '')} placeholder={t('endoControlHint')}
                onChange={(e) => setTest('control', e.target.value)} /></label>
            </div>
          </fieldset>
          <div className="grid2">
            <label>{t('endoPulpal')}<select disabled={!canEdit} value={d.pulpal} onChange={(e) => update({ ...d, pulpal: e.target.value })}>
              <option value="">—</option>{PULPAL.map((o) => <option key={o} value={o}>{t(`endoP_${o}` as never)}</option>)}</select></label>
            <label>{t('endoPeriapical')}<select disabled={!canEdit} value={d.periapical} onChange={(e) => update({ ...d, periapical: e.target.value })}>
              <option value="">—</option>{PERIAPICAL.map((o) => <option key={o} value={o}>{t(`endoA_${o}` as never)}</option>)}</select></label>
          </div>
          <p className="muted small">{t('endoDxNote')}</p>
          <label>{t('endoRadiograph')}<textarea rows={2} readOnly={!canEdit} value={d.radiograph} onChange={(e) => update({ ...d, radiograph: e.target.value })} /></label>
        </div>
        <EndoDrawing tooth={rec.tooth} canals={d.canals} />
      </div>

      <fieldset>
        <legend>{t('endoCanals')}</legend>
        {canEdit && d.canals.length === 0 && (
          <button className="btn small" onClick={() => update({ ...d, canals: typicalCanals(rec.tooth).map((name) => ({ name, wl: null, ref: '', maf: '', taper: '', obturation: '', status: 'located' })) })}>
            {t('endoTypical')}: {typicalCanals(rec.tooth).join('، ')}</button>
        )}
        {d.canals.length > 0 && (
          <div className="table-wrap"><table className="table endo-canals">
            <thead><tr><th>{t('endoCanal')}</th><th>{t('endoWl')}</th><th>{t('endoRef')}</th><th>{t('endoMaf')}</th><th>{t('endoTaper')}</th>
              <th>{t('endoObturation')}</th><th>{t('status')}</th>{canEdit && <th />}</tr></thead>
            <tbody>{d.canals.map((c, i) => (
              <tr key={i}>
                <td><input dir="ltr" readOnly={!canEdit} value={c.name} maxLength={10} onChange={(e) => setCanal(i, { name: e.target.value })} /></td>
                <td><input dir="ltr" className="num" inputMode="decimal" readOnly={!canEdit} value={c.wl ?? ''}
                  onChange={(e) => setCanal(i, { wl: e.target.value === '' ? null : Number(e.target.value.replace(/[^\d.]/g, '')) })} /></td>
                <td><input dir="ltr" readOnly={!canEdit} value={c.ref} maxLength={30} onChange={(e) => setCanal(i, { ref: e.target.value })} /></td>
                <td><input dir="ltr" readOnly={!canEdit} value={c.maf} maxLength={12} onChange={(e) => setCanal(i, { maf: e.target.value })} /></td>
                <td><input dir="ltr" readOnly={!canEdit} value={c.taper} maxLength={8} onChange={(e) => setCanal(i, { taper: e.target.value })} /></td>
                <td><input readOnly={!canEdit} value={c.obturation} maxLength={60} onChange={(e) => setCanal(i, { obturation: e.target.value })} /></td>
                <td><select disabled={!canEdit} value={c.status} onChange={(e) => setCanal(i, { status: e.target.value })}>
                  {CANAL_STATUS.map((s) => <option key={s} value={s}>{t(`endoC_${s}` as never)}</option>)}</select></td>
                {canEdit && <td><button className="btn ghost small" aria-label={t('remove')} onClick={() => update({ ...d, canals: d.canals.filter((_, k) => k !== i) })}>×</button></td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {canEdit && d.canals.length < 8 && <button className="btn ghost small" onClick={() => addCanal()}>+ {t('endoAddCanal')}</button>}
        <p className="muted small">{t('endoWlNote')}</p>
      </fieldset>

      <fieldset>
        <legend>{t('endoSessions')}</legend>
        {d.sessions.length === 0 && <p className="muted small">—</p>}
        <ol className="timeline">{d.sessions.map((s, i) => (
          <li key={i} className="ev"><span className="dot" /><div><strong className="num">{s.date}</strong> · {s.work}
            {(s.irrigation || s.medicament) && <div className="small">{s.irrigation && `${t('endoIrrigation')}: ${s.irrigation}`}{s.irrigation && s.medicament && ' · '}{s.medicament && `${t('endoMedicament')}: ${s.medicament}`}</div>}
            {s.note && <div className="small pre">{s.note}</div>}<div className="muted small">{s.by}</div></div></li>
        ))}</ol>
        {canEdit && (
          <div className="endo-session no-print">
            <input type="date" value={session.date} onChange={(e) => setSession({ ...session, date: e.target.value })} />
            <input placeholder={t('endoWork')} value={session.work} maxLength={300} onChange={(e) => setSession({ ...session, work: e.target.value })} />
            <input placeholder={t('endoIrrigation')} value={session.irrigation} maxLength={120} onChange={(e) => setSession({ ...session, irrigation: e.target.value })} />
            <input placeholder={t('endoMedicament')} value={session.medicament} maxLength={120} onChange={(e) => setSession({ ...session, medicament: e.target.value })} />
            <input placeholder={t('notes')} value={session.note} maxLength={1000} onChange={(e) => setSession({ ...session, note: e.target.value })} />
            <button className="btn small" disabled={!session.work.trim()} onClick={async () => {
              const next = { ...d, sessions: [...d.sessions, session] }; update(next);
              if (await save(next)) setSession({ ...session, work: '', irrigation: '', medicament: '', note: '' });
            }}>+ {t('endoAddSession')}</button>
          </div>
        )}
      </fieldset>

      <div className="grid2">
        <label>{t('endoPlan')}<textarea rows={2} readOnly={!canEdit} value={d.plan} onChange={(e) => update({ ...d, plan: e.target.value })} /></label>
        <label>{t('endoPrognosis')}<select disabled={!canEdit} value={d.prognosis} onChange={(e) => update({ ...d, prognosis: e.target.value })}>
          <option value="">—</option>{['good', 'fair', 'poor', 'hopeless'].map((p) => <option key={p} value={p}>{t(`endoG_${p}` as never)}</option>)}</select></label>
      </div>
    </article>
  );
}

/** Which drawn root a canal belongs to, from its usual name (M… mesial, D… distal, P/L palatal or lingual, B buccal). */
function rootFor(name: string, roots: number, fallback: number): number {
  if (roots <= 1) return 0;
  const n = name.toUpperCase();
  if (n.startsWith('M') || n.startsWith('B')) return 0;
  if (n.startsWith('D')) return roots - 1;
  if (n.startsWith('P') || n.startsWith('L')) return roots === 3 ? 1 : roots - 1;
  return Math.min(fallback, roots - 1);
}

/** The tooth enlarged with its canals; each canal labelled with its working length. An illustration, not the X-ray. */
function EndoDrawing({ tooth, canals }: { tooth: number; canals: Canal[] }) {
  const { t } = useLang();
  const paths = canalPaths(tooth);
  const upper = isUpper(tooth);
  const H = ROOT_H + CROWN_H + 4;
  return (
    <figure className="endo-drawing">
      <svg viewBox={`-14 -6 68 ${H + 12}`} role="img" aria-label={t('endoDrawing')}>
        <g transform={upper ? undefined : `translate(0 ${H}) scale(1 -1)`}>
          <path d={rootOutline(tooth)} className="ed-root" />
          <path d={crownOutline(tooth)} className="ed-crown" />
          {(canals.length ? canals : paths.map(() => null)).map((c, i) => {
            const root = c ? rootFor(c.name, paths.length, i) : i;
            const same = c ? canals.slice(0, i).filter((x) => rootFor(x.name, paths.length, 0) === root).length : 0;
            const cls = !c ? 'ed-canal' : c.status === 'obturated' ? 'ed-canal filled' : c.status === 'calcified' || c.status === 'not_found' ? 'ed-canal missing' : 'ed-canal open';
            return <path key={i} d={paths[root]} className={cls} transform={same ? `translate(${same % 2 ? 2.4 : -2.4} 0)` : undefined} />;
          })}
        </g>
      </svg>
      <figcaption>
        {canals.length === 0 ? <span className="muted small">{t('endoNoCanals')}</span> : (
          <ul className="plain small">{canals.map((c, i) => (
            <li key={i}><strong dir="ltr">{c.name}</strong> · {c.wl !== null ? <span className="num">{c.wl} {t('mmUnit')}</span> : '—'}{c.ref && <span dir="ltr"> ({c.ref})</span>}
              {' · '}{t(`endoC_${c.status}` as never)}</li>
          ))}</ul>
        )}
        <p className="muted small">{t('endoIllustration')}</p>
      </figcaption>
    </figure>
  );
}
