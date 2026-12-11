import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, formatMoney } from '../../api';
import { errorMessage, useLang, type TextKey, pickName } from '../../i18n';
import { normalizeSurfaces, STATUS_COLOR, type Dentition, type Status } from '../../lib/dental';
import type { Me, Patient, Room } from '../../types';
import { Modal, QuickBooking } from '../calendar/Dialogs';
import { SignDialog, type Consent } from '../clinical/ConsentsTab';
import type { ChartData } from '../chart/DentalChart';
import ToothChart, { useToothSelection } from '../chart/ToothChart';
import LibraryPicker from '../library/LibraryPicker';
import type { LibraryItem } from '../library/LibraryPage';

type Item = {
  id: number; procedure_id: number | null; name: string; chart_code: string; tooth: number | null; surfaces: string;
  phase: number; priority: Priority; est_minutes: number | null; price: string; currency: string; note: string;
  status: 'planned' | 'completed' | 'cancelled'; completed_at: string | null; cancel_reason: string; name_en?: string; lab_order_id?: number | null;
};
type Priority = 'urgent' | 'high' | 'normal' | 'low';
type Plan = {
  id: number; title: string; alt_group: number; status: 'proposed' | 'accepted' | 'declined' | 'completed' | 'cancelled';
  notes: string; created_at: string; accepted_at: string | null; acceptance_note: string; items: Item[];
  totals: Record<string, { total: string; done: string; remaining: string }>;
  progress: { done: number; total: number; minutes: number };
};
type Task = { id: number; item_id: number | null; kind: 'follow_up' | 'instruction' | 'consent' | 'lab_order'; ref_id: number | null;
  title: string; due_date: string | null; status: 'open' | 'done' | 'dismissed' };

const PRIORITIES: Priority[] = ['urgent', 'high', 'normal', 'low'];
const ITEM_COLOR: Record<Item['status'], string> = { planned: STATUS_COLOR.planned, completed: STATUS_COLOR.completed, cancelled: '#98a2b3' };

export default function PlansTab({ me, patient, rooms }: { me: Me; patient: Patient; rooms: Room[] }) {
  const { lang, t } = useLang();
  const canEdit = me.permissions.includes('clinical.edit' as never);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [altOf, setAltOf] = useState<number | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [printing, setPrinting] = useState<Plan | null>(null);
  const [booking, setBooking] = useState<Task | null>(null);
  const [signing, setSigning] = useState<Consent | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const fmtDate = useMemo(() => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, dateStyle: 'medium' }), [lang, me.timezone]);

  const load = useCallback(() => api<{ plans: Plan[]; tasks: Task[] }>(`patients/${patient.id}/plans`)
    .then((d) => { setPlans(d.plans); setTasks(d.tasks); }).catch((e) => setError(errorMessage(t, e))), [patient.id, t]);
  useEffect(() => { load(); }, [load]);

  async function run(path: string, body: object, done?: string) {
    setError(''); setMessage('');
    try { await api(path, body); await load(); if (done) setMessage(done); return true; }
    catch (e) { setError(errorMessage(t, e)); return false; }
  }

  async function createPlan() {
    if (!newTitle.trim()) return;
    if (await run(`patients/${patient.id}/plans`, { title: newTitle, alternative_to: altOf })) { setNewTitle(''); setAltOf(null); }
  }

  /** Consent task from an accepted plan: prepare the clinic's consent text for this procedure, then sign on screen. */
  async function signTask(task: Task) {
    try { setSigning(await api<Consent>(`patients/${patient.id}/consents`, { template_id: task.ref_id, care_task_id: task.id })); }
    catch (e) { setError(errorMessage(t, e)); }
  }

  async function printInstruction(task: Task) {
    const list = await api<LibraryItem[]>('library?kind=instruction').catch(() => []);
    const text = list.find((i) => i.id === task.ref_id);
    if (!text) { setError(t('instructionMissing')); return; }
    const w = window.open('', '_blank', 'noopener,width=720,height=900');
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
    w.document.write(`<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><meta charset="utf-8"><title>${esc(text.name)}</title>
      <body style="font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; padding: 28px; line-height: 1.8">
      <h2 style="color:#05533d;margin:0">${esc(me.clinic)}</h2><p>${esc(patient.name)}</p><h3>${esc(text.name)}</h3>
      <div style="white-space:pre-wrap">${esc(String((text.data as { body?: string }).body ?? ''))}</div>
      <script>window.onload = () => window.print()</script></body></html>`);
    w.document.close();
  }

  const open = tasks.filter((x) => x.status === 'open');
  const groups = new Map<number, Plan[]>();
  for (const p of [...plans].reverse()) groups.set(p.alt_group, [...(groups.get(p.alt_group) ?? []), p]);

  return (
    <div className="stack plans">
      {open.length > 0 && (
        <section className="card tasks">
          <h3>{t('tasksTitle')}</h3>
          <ul className="finding-list">
            {open.map((task) => (
              <li key={task.id} className="row start">
                <span className="tag">{t(`task_${task.kind}` as TextKey)}</span>
                <span className="grow">{task.title}{task.due_date && <span className="muted small num"> · {t('dueOn')} {fmtDate.format(new Date(task.due_date + 'T12:00:00'))}</span>}</span>
                {task.kind === 'follow_up' && me.permissions.includes('appointments.book' as never) &&
                  <button className="btn small primary" onClick={() => setBooking(task)}>{t('bookFollowUp')}</button>}
                {task.kind === 'instruction' && <button className="btn small" onClick={() => printInstruction(task)}>{t('print')}</button>}
                {task.kind === 'consent' && task.ref_id && <button className="btn small primary" onClick={() => signTask(task)}>✍ {t('consentSign')}</button>}
                <button className="btn small" onClick={() => run(`care-tasks/${task.id}`, { status: 'done' })}>{t('taskDone')}</button>
                <button className="btn small ghost" onClick={() => run(`care-tasks/${task.id}`, { status: 'dismissed' })}>{t('taskDismiss')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {canEdit && (
        <form className="row start" onSubmit={(e) => { e.preventDefault(); createPlan(); }}>
          <input className="grow" maxLength={200} placeholder={altOf ? t('altPlanTitle') : t('newPlanTitle')} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
          <button className="btn primary" disabled={!newTitle.trim()}>{altOf ? t('addAlternative') : `+ ${t('newPlan')}`}</button>
          {altOf && <button type="button" className="btn ghost" onClick={() => setAltOf(null)}>{t('cancel')}</button>}
        </form>
      )}
      {message && <p role="status" className="ok">{message}</p>}
      {error && <p role="alert" className="alert">{error}</p>}
      {plans.length === 0 && <p className="muted">{t('noPlans')}</p>}

      {[...groups.values()].map((group) => (
        <div key={group[0].alt_group} className={group.length > 1 ? 'alt-group' : ''}>
          {group.length > 1 && <p className="muted small">{t('alternativesNote')}</p>}
          {group.map((plan) => (
            <PlanCard key={plan.id} plan={plan} canEdit={canEdit} fmtDate={fmtDate} run={run}
              onAlternative={() => { setAltOf(plan.id); setNewTitle(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              onAdd={() => setAdding(adding === plan.id ? null : plan.id)} adding={adding === plan.id}
              patientId={patient.id} onAdded={load} onPrint={() => { setPrinting(plan); setTimeout(() => window.print(), 80); }} />
          ))}
        </div>
      ))}

      {printing && <PlanPrint plan={printing} me={me} patient={patient} fmtDate={fmtDate} />}
      {signing && <SignDialog me={me} consent={signing} patientName={patient.name} onClose={() => setSigning(null)}
        onSigned={() => { setSigning(null); load(); }} />}
      {booking && (
        <QuickBooking me={me} rooms={rooms} patient={patient} date={booking.due_date ?? undefined}
          onClose={() => setBooking(null)}
          onBooked={async () => { await run(`care-tasks/${booking.id}`, { status: 'done' }, t('followUpBooked')); setBooking(null); }} />
      )}
    </div>
  );
}

function PlanCard({ plan, canEdit, fmtDate, run, onAlternative, onAdd, adding, patientId, onAdded, onPrint }: {
  plan: Plan; canEdit: boolean; fmtDate: Intl.DateTimeFormat; run: (p: string, b: object, done?: string) => Promise<boolean>;
  onAlternative: () => void; onAdd: () => void; adding: boolean; patientId: number; onAdded: () => void; onPrint: () => void;
}) {
  const { t, lang } = useLang();
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState<number | null>(null);
  const [completing, setCompleting] = useState<{ id: number; name: string; price: string; currency: string } | null>(null);
  const [donePrice, setDonePrice] = useState('');
  const [doneNote, setDoneNote] = useState('');
  useEffect(() => { if (completing) { setDonePrice(String(Number(completing.price))); setDoneNote(''); } }, [completing]);
  const isOpen = plan.status === 'proposed' || plan.status === 'accepted';
  const phases = [...new Set(plan.items.map((i) => i.phase))].sort((a, b) => a - b);
  const pct = plan.progress.total ? Math.round((plan.progress.done / plan.progress.total) * 100) : 0;

  return (
    <article className={`card plan plan-${plan.status}`}>
      <div className="row">
        <div>
          <h3>{plan.title}</h3>
          <span className={`status-tag plan-status-${plan.status}`}>{t(`plan_${plan.status}` as TextKey)}</span>
          <span className="muted small num"> · {fmtDate.format(new Date(plan.created_at))}</span>
          {plan.accepted_at && <span className="muted small"> · {t('acceptedOn')} {fmtDate.format(new Date(plan.accepted_at))}{plan.acceptance_note && ` (${plan.acceptance_note})`}</span>}
        </div>
        <div className="row start">
          <button className="btn small ghost" onClick={onPrint}>{t('print')}</button>
          {canEdit && plan.status === 'proposed' && <button className="btn small ghost" onClick={onAlternative}>{t('addAlternative')}</button>}
        </div>
      </div>

      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t('progress')}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="small muted num">
        {t('progressText').replace('{done}', String(plan.progress.done)).replace('{total}', String(plan.progress.total))}
        {plan.progress.minutes > 0 && ` · ${t('remainingMinutes').replace('{n}', String(plan.progress.minutes))}`}
        {Object.entries(plan.totals).map(([cur, x]) => ` · ${t('planTotal')} ${formatMoney(x.total)} ${cur} (${t('planRemaining')} ${formatMoney(x.remaining)})`).join('')}
      </p>

      {phases.map((phase) => (
        <div key={phase}>
          <h4 className="phase-title">{t('phase')} {phase}</h4>
          <table className="table plan-items">
            <tbody>
              {plan.items.filter((i) => i.phase === phase).map((i) => (
                <tr key={i.id} className={`item-${i.status}`}>
                  <td><span className="status-dot" style={{ background: ITEM_COLOR[i.status] }} /></td>
                  <td className="num">{i.tooth ?? '—'}{i.surfaces && <span className="muted"> {i.surfaces}</span>}</td>
                  <td><strong>{pickName(lang, i.name, i.name_en)}</strong>{i.lab_order_id && <span className="badge" title={t('tabLab')}> ⚗ {t('tabLab')}</span>}{i.note && <div className="muted small">{i.note}</div>}
                    {i.status === 'cancelled' && <div className="muted small">{t('cancelledBecause')}: {i.cancel_reason}</div>}</td>
                  <td><span className={`prio prio-${i.priority}`}>{t(`prio_${i.priority}` as TextKey)}</span></td>
                  <td className="num">{Number(i.price) === 0 ? <span className="muted small">{t('noPrice')}</span> : `${formatMoney(i.price)} ${i.currency}`}</td>
                  <td className="num muted">{i.est_minutes ? `${i.est_minutes} ${t('minutesShort')}` : ''}</td>
                  <td>{t(`item_${i.status}` as TextKey)}{i.completed_at && <span className="muted small num"> {fmtDate.format(new Date(i.completed_at))}</span>}</td>
                  <td className="actions">
                    {canEdit && i.status === 'planned' && isOpen && (cancelling === i.id ? (
                      <form className="row start" onSubmit={async (e) => { e.preventDefault(); if (await run(`plan-items/${i.id}/cancel`, { reason })) { setCancelling(null); setReason(''); } }}>
                        <input autoFocus required minLength={3} maxLength={300} placeholder={t('cancelReason')} value={reason} onChange={(e) => setReason(e.target.value)} />
                        <button className="btn small danger">{t('confirm')}</button>
                        <button type="button" className="btn small ghost" onClick={() => setCancelling(null)}>{t('cancel')}</button>
                      </form>
                    ) : (
                      <>
                        {plan.status === 'accepted' && <button className="btn small primary" onClick={() => setCompleting({ id: i.id, name: i.name, price: i.price, currency: i.currency })}>{t('chartMarkDone')}</button>}
                        <select aria-label={t('priorityLabel')} value={i.priority} onChange={(e) => run(`plan-items/${i.id}`, { phase: i.phase, priority: e.target.value, note: i.note })}>
                          {PRIORITIES.map((p) => <option key={p} value={p}>{t(`prio_${p}` as TextKey)}</option>)}
                        </select>
                        <button className="btn small ghost" onClick={() => { setCancelling(i.id); setReason(''); }}>{t('cancelItem')}</button>
                      </>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {plan.items.length === 0 && <p className="muted small">{t('planEmpty')}</p>}

      {canEdit && isOpen && (
        <div className="row start">
          <button className="btn small" onClick={onAdd}>{adding ? t('close') : `+ ${t('addToPlan')}`}</button>
          {plan.status === 'proposed' && plan.items.length > 0 && (
            <form className="row start" onSubmit={(e) => { e.preventDefault(); run(`plans/${plan.id}/accept`, { note }, t('planAcceptedMsg')); }}>
              <input maxLength={300} placeholder={t('acceptNote')} value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="btn small primary">{t('acceptPlan')}</button>
            </form>
          )}
          <span className="grow" />
          {closing ? (
            <form className="row start" onSubmit={(e) => { e.preventDefault(); run(`plans/${plan.id}/close`, { reason }); }}>
              <input autoFocus required minLength={3} maxLength={300} placeholder={t('cancelReason')} value={reason} onChange={(e) => setReason(e.target.value)} />
              <button className="btn small danger">{t('confirm')}</button>
              <button type="button" className="btn small ghost" onClick={() => setClosing(false)}>{t('cancel')}</button>
            </form>
          ) : <button className="btn small ghost" onClick={() => { setClosing(true); setReason(''); }}>{plan.status === 'proposed' ? t('declinePlan') : t('cancelPlan')}</button>}
        </div>
      )}
      {adding && <AddItems planId={plan.id} patientId={patientId} onAdded={onAdded} />}
      {completing && (
        <Modal title={`${t('chartMarkDone')} — ${completing.name}`} onClose={() => setCompleting(null)}>
          <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            const body: { note: string; price?: string } = { note: doneNote };
            if (donePrice !== '' && Number(donePrice) !== Number(completing.price)) body.price = donePrice;
            if (await run(`plan-items/${completing.id}/complete`, body, t('itemCompletedMsg'))) setCompleting(null);
          }}>
            <label>{t('donePrice')} ({completing.currency === 'USD' ? t('USD') : t('SDG')})
              <input className="num" inputMode="decimal" value={donePrice} onChange={(e) => setDonePrice(e.target.value)} /></label>
            <p className="muted small">{t('donePriceHint')}</p>
            <label>{t('notes')}<input maxLength={500} value={doneNote} onChange={(e) => setDoneNote(e.target.value)} /></label>
            <div className="row"><button className="btn primary">{t('confirmDone')}</button></div>
          </form>
        </Modal>
      )}
    </article>
  );
}

function AddItems({ planId, patientId, onAdded }: { planId: number; patientId: number; onAdded: () => void }) {
  const { t } = useLang();
  const [chart, setChart] = useState<ChartData | null>(null);
  const { selection, setSelection, onTooth, onSurface } = useToothSelection();
  const [mode, setMode] = useState<'procedure' | 'template'>('procedure');
  const [picked, setPicked] = useState<LibraryItem | null>(null);
  const [phase, setPhase] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api<ChartData>(`patients/${patientId}/chart`).then(setChart).catch(() => {}); }, [patientId]);

  async function add() {
    if (!picked) { setError(t('pickFirst')); return; }
    setError('');
    const surfaces = Object.fromEntries([...selection].map(([tooth, s]) => [String(tooth), normalizeSurfaces(s.surfaces)]));
    try {
      await api(`plans/${planId}/items`, {
        [mode === 'procedure' ? 'procedure_id' : 'template_id']: picked.id, teeth: [...selection.keys()], surfaces,
        phase: phase ? Number(phase) : null, priority, note,
      });
      setSelection(new Map()); setPicked(null); setNote('');
      onAdded();
    } catch (e) {
      const d = (e as { detail?: { code?: string; teeth?: number[] } }).detail;
      setError(d?.code === 'surfaces_needed' ? t('chartNeedSurfaces').replace('{teeth}', (d.teeth ?? []).join('، ')) : errorMessage(t, e));
    }
  }

  const marks = (chart?.findings ?? []).filter((f) => !f.removed_at && !f.resolved_at)
    .map((f) => ({ key: `f${f.id}`, tooth: f.tooth, code: f.code, surfaces: f.surfaces, status: f.status as Status }));
  return (
    <div className="add-items stack">
      <p className="muted small">{t('addItemsHelp')}</p>
      {chart && <ToothChart id={`plan${planId}`} dentition={chart.dentition as Dentition} marks={marks} selection={selection}
        label={t('chartTitle')} toothLabel={(n) => String(n)} onTooth={onTooth} onSurface={onSurface} />}
      <div className="row start">
        <div className="segmented" role="radiogroup">
          {(['procedure', 'template'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''}
              onClick={() => { setMode(m); setPicked(null); }}>{t(m === 'procedure' ? 'lib_procedure' : 'lib_template')}</button>
          ))}
        </div>
        <div className="grow"><LibraryPicker kind={mode} value={picked} onPick={setPicked} placeholder={t('librarySearch')} /></div>
        <label className="inline-label">{t('phase')}<input type="number" min={1} max={20} style={{ width: 70 }} value={phase} onChange={(e) => setPhase(e.target.value)} /></label>
        <select aria-label={t('priorityLabel')} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
          {PRIORITIES.map((p) => <option key={p} value={p}>{t(`prio_${p}` as TextKey)}</option>)}
        </select>
      </div>
      <div className="row start">
        <input className="grow" maxLength={500} placeholder={t('chartNote')} value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn primary" onClick={add}>{t('addToPlan')}{selection.size ? ` (${selection.size})` : ''}</button>
      </div>
      {error && <p role="alert" className="alert">{error}</p>}
    </div>
  );
}

/** Hidden on screen; it is what prints (kept mounted until another plan is printed). */
function PlanPrint({ plan, me, patient, fmtDate }: { plan: Plan; me: Me; patient: Patient; fmtDate: Intl.DateTimeFormat }) {
  const { t, lang } = useLang();
  const live = plan.items.filter((i) => i.status !== 'cancelled');
  return (
    <div className="print-scope print-only-block">
      <div className="print-header print-only">
        {me.has_logo && <img src="/api/clinic/logo" alt="" />}
        <div><strong>{me.clinic}</strong><div>{t('planPrintTitle')} — {patient.name}</div><div className="num">{fmtDate.format(new Date())}</div></div>
      </div>
      <h2>{plan.title}</h2>
      <table className="table">
        <thead><tr><th>{t('phase')}</th><th>{t('tooth')}</th><th>{t('lib_procedure')}</th><th>{t('surfacesLabel')}</th><th>{t('price')}</th></tr></thead>
        <tbody>{live.map((i) => <tr key={i.id}><td className="num">{i.phase}</td><td className="num">{i.tooth ?? '—'}</td><td>{pickName(lang, i.name, i.name_en)}</td><td className="num">{i.surfaces}</td><td className="num">{Number(i.price) === 0 ? t('noPrice') : `${formatMoney(i.price)} ${i.currency}`}</td></tr>)}</tbody>
      </table>
      {Object.entries(plan.totals).map(([cur, x]) => <p key={cur}><strong>{t('planTotal')}: {formatMoney(x.total)} {cur}</strong></p>)}
      <p className="small">{t('planPrintNote')}</p>
    </div>
  );
}
