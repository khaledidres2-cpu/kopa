import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, apiUpload, downloadFile, formatMoney } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me, Room } from '../../types';
import { QuickBooking } from '../calendar/Dialogs';
import LibraryPicker from '../library/LibraryPicker';
import type { LibraryItem } from '../library/libraryMeta';
import { LabDoc, OrderQR, type DocKind } from './LabDocs';
import ShadePicker from './ShadePicker';
import {
  CLINICAL, MOVES, PATH, STATUS_COLOR, STATUS_ICON, statusLabel, teethText, UNDO, WORK_ICON, workLabel,
  type LabDetail, type LabOrder, type LabStatus,
} from './labMeta';

/** Side panel: everything about one order, its next steps, files, costs and full history. */
export default function OrderDrawer({ me, rooms, id, tick, isDoctor, onClose, onChanged, onMove, onOpenPatient }: {
  me: Me; rooms: Room[]; id: number; tick: number; isDoctor: boolean; onClose: () => void; onChanged: () => void;
  onMove: (o: LabOrder, to: LabStatus) => void; onOpenPatient?: (id: number) => void;
}) {
  const { t } = useLang();
  const can = (p: string) => me.role === 'owner' || me.permissions.includes(p as never);
  const [o, setO] = useState<LabDetail | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState(false);
  const [printing, setPrinting] = useState<DocKind | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try { setO(await api<LabDetail>(`lab/orders/${id}`)); } catch (e) { setError(errorMessage(t, e)); }
  }, [id, t]);
  useEffect(() => { load(); }, [load, tick]);
  useEffect(() => { // the drawer follows moves made from the board
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function call(path: string, body: object) {
    setError('');
    try { setO(await api<LabDetail>(path, body)); onChanged(); return true; } catch (e) { setError(errorMessage(t, e)); return false; }
  }
  /** The edit endpoint takes the whole set of editable fields: start from what is saved. */
  const editBody = (d: LabDetail, patch: Record<string, unknown>) => ({
    doctor_id: d.doctor_id, lab_id: d.lab_id, procedure_id: d.procedure_id, plan_id: d.plan_id, appointment_id: d.appointment_id,
    fit_appointment_id: d.fit_appointment_id, title: d.title, work_type: d.work_type, teeth: d.teeth, arch: d.arch,
    material: d.material, specs: d.specs, shade_system: d.shade_system, shades: d.shades, stages: d.stages.map((s) => s.name),
    priority: d.priority, due_on: d.due_on, notes: d.notes, ...patch,
  });

  function print(kind: DocKind) { setPrinting(kind); setTimeout(() => window.print(), 80); }

  if (!o) return <aside className="lab-drawer" role="dialog" aria-label="…">{error && <p className="alert">{error}</p>}</aside>;
  const moves = (MOVES[o.status] ?? []).filter((s) => (!CLINICAL.includes(s) || isDoctor) && can('lab.manage'));
  const main = moves.filter((s) => s !== 'cancelled' && UNDO[o.status] !== s);
  const step = PATH.indexOf(o.status === 'in_production' ? 'at_lab' : o.status === 'needs_adjustment' ? 'try_in' : o.status === 'remake' ? 'at_lab' : o.status);
  const tz = me.timezone;
  const when = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'short', timeStyle: 'short', hour12: false }).format(new Date(d));
  const editable = ['draft', 'ready', 'needs_adjustment', 'remake'].includes(o.status);
  const closed = o.status === 'fitted' || o.status === 'cancelled';

  return (
    <>
      <div className="drawer-backdrop no-print" onClick={onClose} />
      <aside className="lab-drawer no-print" role="dialog" aria-modal="true" aria-label={o.code}>
        <header className="drawer-head">
          <div>
            <div className="row start"><span className="num code">{o.code}</span>
              <span className="lab-status pill" style={{ background: STATUS_COLOR[o.status] }}>{STATUS_ICON[o.status]} {t(statusLabel(o.status))}</span>
              {o.priority === 'urgent' && <span className="badge urgent">! {t('labUrgent')}</span>}
              {o.late && <span className="badge late">⚠ {t('labLate')} +{o.days_late}</span>}
              {o.attempt > 1 && <span className="badge">⟲ {t('labAttempt')} {o.attempt}</span>}</div>
            <h2>{WORK_ICON[o.work_type]} {o.title}</h2>
            <p className="muted">{onOpenPatient ? <button className="link" onClick={() => onOpenPatient(o.patient_id)}>{o.patient_name}</button> : o.patient_name}
              {' · '}{t('labTeeth')} <span className="num">{teethText(o, t)}</span></p>
          </div>
          <div className="drawer-tools"><OrderQR code={o.code} size={56} />
            <button className="btn ghost" onClick={onClose} aria-label={t('close')}>×</button></div>
        </header>

        <ol className="lab-stepper" aria-label={t('labProgress')}>
          {PATH.map((s, i) => (
            <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}><span>{i < step ? '✓' : STATUS_ICON[s]}</span>{t(statusLabel(s))}</li>
          ))}
        </ol>
        {o.status === 'cancelled' && <p className="alert small">{t('lab_cancelled')}</p>}

        {error && <p role="alert" className="alert">{error}</p>}
        {!closed && (main.length > 0 || moves.length > 0) && (
          <div className="drawer-actions">
            {main.map((s) => <button key={s} className={`btn ${s === 'remake' ? 'danger' : s === 'needs_adjustment' ? '' : 'primary'}`}
              onClick={() => onMove(o, s)}>{STATUS_ICON[s]} {t(`labGo_${s}` as never)}</button>)}
            {UNDO[o.status] && moves.includes(UNDO[o.status]!) && <button className="btn ghost small" onClick={() => onMove(o, UNDO[o.status]!)}>↶ {t('labUndo')}</button>}
            {moves.includes('cancelled') && <button className="btn ghost small" onClick={() => onMove(o, 'cancelled')}>{t('labGo_cancelled')}</button>}
          </div>
        )}
        {!isDoctor && o.status === 'draft' && <p className="muted small">{t('labWaitsDoctor')}</p>}
        {!o.lab_id && !closed && <p className="warning small">{t('labNeedLab')}</p>}

        <section className="drawer-sec">
          <div className="row"><h3>{t('labDetails')}</h3>
            {can('lab.manage') && !closed && <button className="btn small ghost" onClick={() => setEditing(!editing)}>{editing ? t('close') : t('edit')}</button>}</div>
          {editing ? <EditForm o={o} editable={editable} onSave={async (patch) => { if (await call(`lab/orders/${o.id}`, editBody(o, patch))) setEditing(false); }} />
            : (
              <dl className="facts">
                <dt>{t('labWorkType')}</dt><dd>{t(workLabel(o.work_type))}</dd>
                <dt>{t('labLab')}</dt><dd>{o.lab ? <>{o.lab.name}{o.lab.phone && <> · <a href={`tel:${o.lab.phone}`} className="num">{o.lab.phone}</a></>}</> : '—'}</dd>
                <dt>{t('doctor')}</dt><dd>{o.doctor_name || '—'}</dd>
                <dt>{t('labMaterial')}</dt><dd>{o.material || '—'}</dd>
                <dt>{t('labShade')}</dt><dd className="num">{o.shades.length ? `${o.shades.join(' / ')} · ${t(`shade_${o.shade_system}` as never)}` : '—'}</dd>
                <dt>{t('labSentOn')}</dt><dd className="num">{o.sent_on ?? '—'}</dd>
                <dt>{t('labDue')}</dt><dd className="num">{o.due_on ?? '—'}</dd>
                <dt>{t('labReceivedOn')}</dt><dd className="num">{o.received_on ?? '—'}</dd>
                {o.fitted_on && <><dt>{t('lab_fitted')}</dt><dd className="num">{o.fitted_on}</dd></>}
                <dt>{t('labApproved')}</dt><dd>{o.approved_by_name ? `${o.approved_by_name} · ${when(o.approved_at!)}` : '—'}</dd>
                {o.specs && <><dt>{t('labSpecs')}</dt><dd className="pre">{o.specs}</dd></>}
                {o.notes && <><dt>{t('notes')}</dt><dd className="pre">{o.notes}</dd></>}
              </dl>
            )}
        </section>

        {o.stages.length > 0 && (
          <section className="drawer-sec">
            <h3>{t('labStages')}</h3>
            <ul className="stages">{o.stages.map((s, i) => (
              <li key={i}><label className="check"><input type="checkbox" checked={!!s.done_at} disabled={!can('lab.manage') || closed}
                onChange={(e) => call(`lab/orders/${o.id}/stages`, { index: i, done: e.target.checked })} />
                {s.name}{s.done_at && <span className="muted small num"> · {when(s.done_at)}</span>}</label></li>
            ))}</ul>
          </section>
        )}

        <section className="drawer-sec">
          <h3>{t('labFit')}</h3>
          {o.fit_at ? <p>◐ <span className="num">{when(o.fit_at)}</span></p> : <p className="muted small">{t('labNoFit')}</p>}
          {!closed && can('appointments.book') && (
            <button className="btn small" onClick={() => setBooking(true)}>{o.fit_at ? t('labRebook') : t('labBookFit')}</button>
          )}
          {!o.fit_at && (o.status === 'received' || o.status === 'try_in') && <p className="warning small">{t('labSuggestFit')}</p>}
        </section>

        {o.items.length > 0 && (
          <section className="drawer-sec">
            <h3>{t('labPlanItems')}</h3>
            <ul className="plain">{o.items.map((i) => <li key={i.id}>{i.status === 'completed' ? '✓' : '○'} {i.name} <span className="num">{i.tooth ?? ''}</span></li>)}</ul>
          </section>
        )}

        <Files o={o} canUpload={can('attachments.upload') && !closed} onUploaded={load} />

        {o.costs && <Costs o={o} canEdit={can('lab.costs')} onSave={(body) => call(`lab/orders/${o.id}/costs`, body)} />}

        <section className="drawer-sec">
          <h3>{t('labPrint')}</h3>
          <div className="row start">
            {(['work_order', 'delivery', 'remake', 'status'] as DocKind[]).filter((k) => k !== 'remake' || o.events.some((e) => e.to === 'remake' || e.to === 'needs_adjustment'))
              .map((k) => <button key={k} className="btn small" onClick={() => print(k)}>⎙ {t(`doc_${k}` as never)}</button>)}
          </div>
        </section>

        <section className="drawer-sec">
          <h3>{t('labTimeline')}</h3>
          {can('lab.manage') && !closed && (
            <form className="row start" onSubmit={async (e) => { e.preventDefault(); if (note.trim() && await call(`lab/orders/${o.id}/notes`, { note })) setNote(''); }}>
              <input value={note} maxLength={1000} placeholder={t('labAddNote')} onChange={(e) => setNote(e.target.value)} />
              <button className="btn small">{t('add')}</button>
            </form>
          )}
          <ol className="timeline">
            {[...o.events].reverse().map((e) => <TimelineRow key={e.id} e={e} when={when} />)}
          </ol>
        </section>
      </aside>
      {booking && (
        <QuickBooking me={me} rooms={rooms} patient={{ id: o.patient_id, name: o.patient_name, phone: '' }} doctorId={o.doctor_id}
          date={suggestDate(o)} onClose={() => setBooking(false)}
          onBooked={async (created) => { setBooking(false); if (created) await call(`lab/orders/${o.id}`, editBody(o, { fit_appointment_id: created.id })); }} />
      )}
      {printing && <LabDoc me={me} o={o} kind={printing} />}
    </>
  );
}

/** Try-in suggestion: the day after the work is (or is expected to be) back. The person still picks and books. */
function suggestDate(o: LabDetail): string | undefined {
  const base = o.received_on ?? o.due_on;
  if (!base) return undefined;
  const d = new Date(base + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function TimelineRow({ e, when }: { e: LabDetail['events'][number]; when: (d: string) => string }) {
  const { t } = useLang();
  const d = e.data as Record<string, unknown>;
  let text = '';
  if (e.kind === 'created') text = d.source === 'plan' ? t('labEvCreatedPlan') : t('labEvCreated');
  else if (e.kind === 'status') text = `${t(statusLabel(e.from))} → ${t(statusLabel(e.to))}`;
  else if (e.kind === 'qc') text = `${t('labEvQc')}: ${Object.entries((d.checks ?? {}) as Record<string, string>).map(([k, v]) => `${t(`qc_${k}` as never)} ${v === 'ok' ? '✓' : v === 'fail' ? '✕' : '—'}`).join(' · ')}`;
  else if (e.kind === 'cost') text = t('labEvCost');
  else if (e.kind === 'stage') text = `${t('labEvStage')}: ${e.note} ${d.done ? '✓' : '○'}`;
  else if (e.kind === 'edit') text = `${t('labEvEdit')}: ${Object.keys((d.changes ?? {}) as object).map((k) => t(`labField_${k}` as never)).join('، ')}`;
  else text = t('labEvNote');
  const extra = [d.reason, d.responsible ? t(`resp_${d.responsible}` as never) : '', d.cost ? `${t('labRemakeCost')} ${d.cost}` : '',
    d.due_on && e.to === 'at_lab' ? `${t('labDue')} ${d.due_on}` : ''].filter(Boolean).join(' · ');
  return (
    <li className={`ev ev-${e.kind}`}>
      <span className="dot" style={{ background: e.to ? STATUS_COLOR[e.to as LabStatus] : undefined }} />
      <div><strong>{text}</strong>{e.attempt > 1 && <span className="badge">⟲ {e.attempt}</span>}
        {extra && <div className="small">{extra}</div>}
        {e.note && e.kind !== 'stage' && <div className="small pre">{e.note}</div>}
        <div className="muted small"><span className="num">{when(e.at)}</span> · {e.user_name || t('labSystem')}</div></div>
    </li>
  );
}

function EditForm({ o, editable, onSave }: { o: LabDetail; editable: boolean; onSave: (patch: Record<string, unknown>) => void }) {
  const { t } = useLang();
  const [lab, setLab] = useState<LibraryItem | null>(o.lab_id ? ({ id: o.lab_id, name: o.lab_name, kind: 'lab', data: {} } as unknown as LibraryItem) : null);
  const [f, setF] = useState({ due_on: o.due_on ?? '', priority: o.priority, material: o.material, specs: o.specs, notes: o.notes,
    shade_system: o.shade_system, shades: o.shades });
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); onSave({ ...f, due_on: f.due_on || null, lab_id: lab?.id ?? null }); }}>
      {editable && <label>{t('labLab')}<LibraryPicker kind="lab" value={lab} onPick={setLab} placeholder={t('labLabHint')} /></label>}
      <div className="grid2">
        <label>{t('labDue')}<input type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.priority === 'urgent'} onChange={(e) => setF({ ...f, priority: e.target.checked ? 'urgent' : 'normal' })} /> {t('labUrgent')}</label>
      </div>
      {editable && <>
        <label>{t('labMaterial')}<input value={f.material} maxLength={120} onChange={(e) => setF({ ...f, material: e.target.value })} /></label>
        <ShadePicker system={f.shade_system} shades={f.shades} onChange={(s, list) => setF({ ...f, shade_system: s, shades: list })} />
        <label>{t('labSpecs')}<textarea rows={3} value={f.specs} maxLength={4000} onChange={(e) => setF({ ...f, specs: e.target.value })} /></label>
      </>}
      {!editable && <p className="muted small">{t('labLockedWhileAway')}</p>}
      <label>{t('notes')}<textarea rows={2} value={f.notes} maxLength={4000} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      {o.status === 'ready' && editable && <p className="warning small">{t('labEditResetsApproval')}</p>}
      <button className="btn primary">{t('save')}</button>
    </form>
  );
}

function Files({ o, canUpload, onUploaded }: { o: LabDetail; canUpload: boolean; onUploaded: () => void }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError('');
    const form = new FormData();
    form.append('file', file); form.append('category', /\.(stl|ply|obj)$/i.test(file.name) ? 'other' : file.type.startsWith('image/') ? 'photo' : 'report');
    form.append('lab_order_id', String(o.id)); form.append('teeth', o.teeth.join(','));
    try { await apiUpload(`patients/${o.patient_id}/attachments`, form); onUploaded(); } catch (e) { setError(errorMessage(t, e)); }
    finally { setBusy(false); }
  }
  return (
    <section className="drawer-sec">
      <h3>{t('labFiles')}</h3>
      {o.attachments.length === 0 && <p className="muted small">{t('labNoFiles')}</p>}
      <ul className="plain">{o.attachments.map((a) => (
        <li key={a.id}><button className="link" onClick={() => downloadFile(`patients/${o.patient_id}/attachments/${a.id}`, a.filename)}>
          {a.content_type.startsWith('model/') ? '⬢' : a.content_type.startsWith('image/') ? '▣' : '▤'} {a.filename}</button></li>
      ))}</ul>
      {canUpload && <label className="btn small">{busy ? '…' : `+ ${t('labAddFile')}`}
        <input className="visually-hidden" type="file" accept="image/*,.pdf,.stl,.ply,.obj" disabled={busy}
          onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>}
      <p className="muted small">{t('labFilesHint')}</p>
      {error && <p className="alert small">{error}</p>}
    </section>
  );
}

function Costs({ o, canEdit, onSave }: { o: LabDetail; canEdit: boolean; onSave: (body: object) => Promise<boolean> }) {
  const { t } = useLang();
  const c = o.costs!;
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ agreed: c.agreed, actual: c.actual ?? '', extra: c.extra, currency: c.currency, note: '' });
  const remakes = o.events.filter((e) => e.to === 'remake' && e.data.cost);
  const num = (v: string, k: keyof typeof f) => <input className="num" inputMode="decimal" value={v}
    onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, '') })} />;
  return (
    <section className="drawer-sec">
      <div className="row"><h3>{t('labCosts')}</h3>{canEdit && <button className="btn small ghost" onClick={() => setEdit(!edit)}>{edit ? t('close') : t('edit')}</button>}</div>
      {edit ? (
        <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await onSave({ agreed: f.agreed || null, actual: f.actual || null, extra: f.extra || null, currency: f.currency, note: f.note })) setEdit(false); }}>
          <div className="grid2">
            <label>{t('labCostAgreed')}{num(f.agreed, 'agreed')}</label>
            <label>{t('labCostActual')}{num(f.actual, 'actual')}</label>
            <label>{t('labCostExtra')}{num(f.extra, 'extra')}</label>
            <label>{t('currency')}<select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option value="SDG">{t('SDG')}</option><option value="USD">{t('USD')}</option></select></label>
          </div>
          <label>{t('notes')}<input value={f.note} maxLength={300} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          <button className="btn primary">{t('save')}</button>
        </form>
      ) : (
        <dl className="facts">
          <dt>{t('labCostAgreed')}</dt><dd className="num">{formatMoney(c.agreed)} {c.currency}</dd>
          <dt>{t('labCostActual')}</dt><dd className="num">{c.actual ? `${formatMoney(c.actual)} ${c.currency}` : '—'}</dd>
          <dt>{t('labCostExtra')}</dt><dd className="num">{Number(c.extra) ? `${formatMoney(c.extra)} ${c.currency}` : '—'}</dd>
          {remakes.map((e) => <Fragment key={e.id}><dt>{t('labRemakeCost')} ⟲{e.attempt - 1}</dt>
            <dd className="num">{formatMoney(String(e.data.cost))} {c.currency} · {t(`resp_${e.data.responsible}` as never)}</dd></Fragment>)}
        </dl>
      )}
      <p className="muted small">{t('labCostsNote')}</p>
    </section>
  );
}
