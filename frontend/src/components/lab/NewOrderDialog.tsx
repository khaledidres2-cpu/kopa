import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Dentition, Status } from '../../lib/dental';
import { queue } from '../../lib/offline';
import type { Doctor, Me, Patient } from '../../types';
import { Modal } from '../calendar/Dialogs';
import type { ChartData } from '../chart/DentalChart';
import ToothChart, { useToothSelection } from '../chart/ToothChart';
import LibraryPicker from '../library/LibraryPicker';
import type { LibraryItem } from '../library/libraryMeta';
import ShadePicker from './ShadePicker';
import { newClientKey, WORK_ICON, WORK_TYPES, workLabel, type WorkType } from './labMeta';

/** Typical steps per work type (editable): the order can carry several stages. */
const STAGES: Partial<Record<WorkType, string[]>> = {
  crown: ['stage_coping', 'stage_final'], bridge: ['stage_coping', 'stage_bisque', 'stage_final'],
  implant: ['stage_abutment', 'stage_final'], denture_full: ['stage_bite', 'stage_wax', 'stage_final'],
  denture_partial: ['stage_frame', 'stage_wax', 'stage_final'], veneer: ['stage_final'],
};
const MATERIALS: Partial<Record<WorkType, string[]>> = {
  crown: ['زركون أحادي', 'زركون طبقي', 'إيماكس', 'خزف على معدن', 'معدن كامل'],
  bridge: ['زركون', 'خزف على معدن'], veneer: ['إيماكس', 'زركون', 'كومبوزيت'], inlay: ['إيماكس', 'كومبوزيت', 'ذهب'],
  implant: ['زركون على دعامة تيتانيوم', 'خزف على معدن'], denture_full: ['أكريليك'], denture_partial: ['هيكل معدني', 'مرن', 'أكريليك'],
  guard: ['صلب', 'لين', 'مزدوج'], ortho: ['مثبت شفاف', 'هاولي', 'سلك ثابت'],
};

/** New lab order in one window: the procedure brings its name, type and agreed cost; teeth from the patient's chart. */
export default function NewOrderDialog({ me, patientId, onClose, onCreated }: {
  me: Me; patientId?: number; onClose: () => void; onCreated: (id: number | null) => void;
}) {
  const { t } = useLang();
  const [patient, setPatient] = useState<Patient | null>(null);
  const [chart, setChart] = useState<ChartData | null>(null);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [procedure, setProcedure] = useState<LibraryItem | null>(null);
  const [lab, setLab] = useState<LibraryItem | null>(null);
  const { selection, setSelection, onTooth, onSurface } = useToothSelection();
  const [f, setF] = useState({ title: '', work_type: 'crown' as WorkType, arch: '', material: '', specs: '', doctor: me.role === 'doctor' ? String(me.id) : '',
    shade_system: 'vita_classic', shades: [] as string[], stages: (STAGES.crown ?? []).map((s) => t(s as never)), priority: 'normal', due_on: '', notes: '' });
  const [key] = useState(() => newClientKey(me.id));
  const [dup, setDup] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<Doctor[]>('doctors').then(setDoctors).catch(() => {}); }, []);
  useEffect(() => {
    if (patientId) api<{ id: number; name: string; phone: string }>(`patients/${patientId}`).then((p) => setPatient(p)).catch(() => {});
  }, [patientId]);
  useEffect(() => {
    setChart(null); setSelection(new Map());
    if (patient && !patient.outbox_ref) api<ChartData>(`patients/${patient.id}/chart`).then(setChart).catch(() => {});
  }, [patient?.id]);

  function pickProcedure(p: LibraryItem | null) {
    setProcedure(p);
    if (!p) return;
    const name = p.name.toLowerCase(); const code = String(p.data.chart_code ?? '');
    const work: WorkType = code === 'pontic' || name.includes('جسر') ? 'bridge' : code === 'implant' ? 'implant'
      : code === 'veneer' ? 'veneer' : code === 'crown' ? 'crown' : name.includes('طقم') ? (name.includes('جزئي') ? 'denture_partial' : 'denture_full') : f.work_type;
    setF({ ...f, title: p.name, work_type: work, stages: (STAGES[work] ?? []).map((s) => t(s as never)) });
  }

  async function save(confirm = false) {
    if (!patient) { setError(t('labPickPatient')); return; }
    const teeth = [...selection.keys()];
    if (!teeth.length && !f.arch) { setError(t('labTeethNeeded')); return; }
    if (!f.title.trim() && !procedure) { setError(t('labTitleNeeded')); return; }
    setBusy(true); setError('');
    const body = {
      patient_id: patient.id, client_key: key, procedure_id: procedure?.id ?? null, lab_id: lab?.id ?? null,
      doctor_id: f.doctor ? Number(f.doctor) : null, title: f.title.trim(), work_type: f.work_type, teeth, arch: f.arch,
      material: f.material, specs: f.specs, shade_system: f.shade_system, shades: f.shades, stages: f.stages.filter(Boolean),
      priority: f.priority, due_on: f.due_on || null, notes: f.notes, confirm_duplicate: confirm,
    };
    try {
      const created = await api<{ id: number }>('lab/orders', body);
      onCreated(created.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) { // no connection: kept on this device, sent once back (same key → never doubled)
        queue({ kind: 'lab_order', label: `${patient.name} · ${f.title || procedure?.name || ''}`, body });
        onCreated(null); return;
      }
      const d = (e as { detail?: { code?: string; code_label?: string } }).detail;
      if (d?.code === 'possible_duplicate') setDup(d.code_label ?? '');
      else setError(d?.code === 'teeth_needed' ? t('labTeethNeeded') : errorMessage(t, e));
    } finally { setBusy(false); }
  }

  const marks = (chart?.findings ?? []).filter((x) => !x.removed_at && !x.resolved_at)
    .map((x) => ({ key: `f${x.id}`, tooth: x.tooth, code: x.code, surfaces: x.surfaces, status: x.status as Status }));
  return (
    <Modal title={t('labNew')} onClose={onClose}>
      <div className="form lab-new">
        {!patientId && <PatientField value={patient} onPick={setPatient} />}
        {patientId && patient && <p><strong>{t('patient')}:</strong> {patient.name}</p>}
        <div className="grid2">
          <label>{t('labProcedure')}<LibraryPicker kind="procedure" value={procedure} onPick={pickProcedure} placeholder={t('labProcedureHint')} /></label>
          <label>{t('labLab')}<LibraryPicker kind="lab" value={lab} onPick={setLab} placeholder={t('labLabHint')} /></label>
          <label>{t('labWorkTitle')}<input value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label>{t('labWorkType')}
            <select value={f.work_type} onChange={(e) => { const w = e.target.value as WorkType; setF({ ...f, work_type: w, stages: (STAGES[w] ?? []).map((s) => t(s as never)) }); }}>
              {WORK_TYPES.map((w) => <option key={w} value={w}>{WORK_ICON[w]} {t(workLabel(w))}</option>)}
            </select></label>
          <label>{t('doctor')}
            <select value={f.doctor} disabled={me.role === 'doctor'} onChange={(e) => setF({ ...f, doctor: e.target.value })}>
              <option value="">—</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select></label>
          <label>{t('labMaterial')}
            <input list="lab-materials" value={f.material} maxLength={120} onChange={(e) => setF({ ...f, material: e.target.value })} />
            <datalist id="lab-materials">{(MATERIALS[f.work_type] ?? []).map((m) => <option key={m} value={m} />)}</datalist></label>
        </div>

        <fieldset>
          <legend>{t('labTeeth')}</legend>
          <div className="segmented small" role="radiogroup">
            {['', 'upper', 'lower', 'both'].map((a) => (
              <button key={a} type="button" role="radio" aria-checked={f.arch === a} onClick={() => setF({ ...f, arch: a })}>
                {a ? t(`arch_${a}` as never) : t('labPickTeeth')}</button>
            ))}
          </div>
          {!f.arch && chart && (
            <ToothChart id="labnew" dentition={chart.dentition as Dentition} marks={marks} selection={selection}
              label={t('chartTitle')} toothLabel={(n) => String(n)} onTooth={onTooth} onSurface={onSurface} />
          )}
          {!f.arch && !chart && <p className="muted small">{t('labPickPatientFirst')}</p>}
          {!f.arch && selection.size > 0 && <p className="small">{t('labTeeth')}: <span className="num">{[...selection.keys()].sort().join('، ')}</span></p>}
        </fieldset>

        <ShadePicker system={f.shade_system} shades={f.shades} onChange={(s, list) => setF({ ...f, shade_system: s, shades: list })} />

        <label>{t('labSpecs')}<textarea rows={3} maxLength={4000} value={f.specs} placeholder={t('labSpecsHint')}
          onChange={(e) => setF({ ...f, specs: e.target.value })} /></label>
        <fieldset>
          <legend>{t('labStages')}</legend>
          <div className="chips">
            {f.stages.map((s, i) => (
              <span key={i} className="chip on">{i + 1}. {s}
                <button type="button" aria-label={t('remove')} onClick={() => setF({ ...f, stages: f.stages.filter((_, k) => k !== i) })}>×</button></span>
            ))}
            <input className="chip-input" placeholder={`+ ${t('labAddStage')}`} onKeyDown={(e) => {
              const v = (e.target as HTMLInputElement).value.trim();
              if (e.key === 'Enter' && v) { e.preventDefault(); setF({ ...f, stages: [...f.stages, v].slice(0, 12) }); (e.target as HTMLInputElement).value = ''; }
            }} />
          </div>
        </fieldset>
        <div className="grid2">
          <label>{t('labDue')}<input type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} />
            <span className="muted small">{t('labDueAuto')}</span></label>
          <label className="check"><input type="checkbox" checked={f.priority === 'urgent'}
            onChange={(e) => setF({ ...f, priority: e.target.checked ? 'urgent' : 'normal' })} /> {t('labUrgent')}</label>
        </div>
        <label>{t('notes')}<textarea rows={2} maxLength={4000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <p className="muted small">{t('labDraftHint')}</p>
        {dup !== null && (
          <div className="warning" role="alert"><p>{t('labDuplicate')} <span className="num">{dup}</span></p>
            <button className="btn small" onClick={() => save(true)}>{t('saveAnyway')}</button></div>
        )}
        {error && <p role="alert" className="alert">{error}</p>}
        <div className="row">
          <button className="btn primary" disabled={busy} onClick={() => save(false)}>{t('labCreate')}</button>
          <button className="btn ghost" onClick={onClose}>{t('cancel')}</button>
        </div>
      </div>
    </Modal>
  );
}

function PatientField({ value, onPick }: { value: Patient | null; onPick: (p: Patient | null) => void }) {
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Patient[]>([]);
  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const id = setTimeout(() => api<Patient[]>('patients?limit=8&q=' + encodeURIComponent(q)).then(setResults).catch(() => setResults([])), 200);
    return () => clearTimeout(id);
  }, [q]);
  if (value) return <p><strong>{t('patient')}:</strong> {value.name} <button type="button" className="btn small ghost" onClick={() => onPick(null)}>{t('change')}</button></p>;
  return (
    <label className="picker">{t('patient')}
      <input type="search" value={q} placeholder={t('quickSearch')} onChange={(e) => setQ(e.target.value)} />
      {results.length > 0 && <ul className="picker-list">{results.map((p) => (
        <li key={p.id}><button type="button" onClick={() => { onPick(p); setQ(''); }}>{p.name} <span className="num muted">{p.phone}</span></button></li>
      ))}</ul>}
    </label>
  );
}
