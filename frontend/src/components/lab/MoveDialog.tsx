import { useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me } from '../../types';
import { Modal } from '../calendar/Dialogs';
import { QC_CHECKS, STATUS_ICON, statusLabel, type LabOrder, type LabStatus } from './labMeta';

type Check = 'ok' | 'fail' | 'na';
const REASONS = ['reason_shade', 'reason_fit', 'reason_margin', 'reason_contact', 'reason_occlusion', 'reason_broken',
  'reason_material', 'reason_specs'] as const;

/** The few details a move needs: dates when sending, a quality check when receiving or trying in,
 *  a reason (and who pays) for an adjustment or a remake. */
export default function MoveDialog({ me, order, to, onClose, onDone }: {
  me: Me; order: LabOrder; to: LabStatus; onClose: () => void; onDone: () => void;
}) {
  const { t } = useLang();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone }).format(new Date());
  const withQc = to === 'received' || to === 'fitted' || to === 'needs_adjustment' || to === 'remake';
  const [checks, setChecks] = useState<Record<string, Check>>(
    Object.fromEntries(QC_CHECKS.filter((c) => c !== 'clinical' || to !== 'received').map((c) => [c, to === 'needs_adjustment' || to === 'remake' ? 'na' : 'ok'])));
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [sentOn, setSentOn] = useState(today);
  const [dueOn, setDueOn] = useState(order.status === 'needs_adjustment' || order.status === 'remake' || !order.due_on ? '' : order.due_on);
  const [responsible, setResponsible] = useState('');
  const [cost, setCost] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const needsReason = to === 'needs_adjustment' || to === 'remake' || to === 'cancelled';

  async function submit() {
    if (needsReason && !reason.trim() && !note.trim()) { setError(t('labReasonNeeded')); return; }
    if (to === 'remake' && !responsible) { setError(t('labResponsibleNeeded')); return; }
    setBusy(true); setError('');
    const result = to === 'remake' ? 'remake' : to === 'needs_adjustment' ? 'adjust'
      : Object.values(checks).includes('fail') ? 'adjust' : 'accept';
    try {
      await api(`lab/orders/${order.id}/move`, {
        to, note: note.trim(),
        ...(to === 'at_lab' ? { sent_on: sentOn || null, due_on: dueOn || null } : {}),
        ...(withQc ? { qc: { checks, result, reason: reason.trim(), note: '' } } : {}),
        ...(to === 'remake' ? { responsible, remake_cost: cost || null } : {}),
        ...(to === 'needs_adjustment' || to === 'cancelled' ? { note: [reason, note].filter(Boolean).join(' — ') } : {}),
      });
      onDone();
    } catch (e) {
      const code = (e as { detail?: { code?: string } }).detail?.code;
      setError(code === 'lab_needed' ? t('labNeedLab') : code === 'doctor_only' ? t('labDoctorOnly') : errorMessage(t, e));
    } finally { setBusy(false); }
  }

  return (
    <Modal title={`${STATUS_ICON[to]} ${t(statusLabel(to))} — ${order.code}`} onClose={onClose}>
      <div className="form lab-move">
        <p className="muted small">{order.patient_name} · {order.title}</p>
        {to === 'at_lab' && (
          <div className="row start">
            <label>{t('labSentOn')}<input type="date" value={sentOn} onChange={(e) => setSentOn(e.target.value)} /></label>
            <label>{t('labDue')}<input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
              <span className="muted small">{t('labDueAuto')}</span></label>
          </div>
        )}
        {withQc && (
          <fieldset className="qc">
            <legend>{to === 'received' ? t('labQcReceive') : t('labQcTry')}</legend>
            {Object.keys(checks).map((c) => (
              <div key={c} className="qc-row">
                <span>{t(`qc_${c}` as never)}</span>
                <div className="segmented small" role="radiogroup" aria-label={t(`qc_${c}` as never)}>
                  {(['ok', 'fail', 'na'] as Check[]).map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={checks[c] === v} className={`qc-${v}`}
                      onClick={() => setChecks({ ...checks, [c]: v })}>{v === 'ok' ? '✓' : v === 'fail' ? '✕' : '—'} {t(`qcv_${v}` as never)}</button>
                  ))}
                </div>
              </div>
            ))}
            {to === 'received' && Object.values(checks).includes('fail') && <p className="warning small">{t('labQcFailReceive')}</p>}
          </fieldset>
        )}
        {needsReason && to !== 'cancelled' && (
          <div className="chips" role="group" aria-label={t('labReason')}>
            {REASONS.map((r) => (
              <button key={r} type="button" className={`chip${reason === t(r) ? ' on' : ''}`} onClick={() => setReason(t(r))}>{t(r)}</button>
            ))}
          </div>
        )}
        {needsReason && <label>{t('labReason')}<input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>}
        {to === 'remake' && (
          <div className="row start">
            <label>{t('labResponsible')}
              <select value={responsible} onChange={(e) => setResponsible(e.target.value)}>
                <option value="">—</option>
                {['lab', 'clinic', 'patient'].map((r) => <option key={r} value={r}>{t(`resp_${r}` as never)}</option>)}
              </select></label>
            <label>{t('labRemakeCost')}<input className="num" inputMode="decimal" value={cost}
              onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ''))} /></label>
          </div>
        )}
        {to === 'fitted' && <p className="muted small">{t('labFitHint')}</p>}
        <label>{t('notes')}<textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p role="alert" className="alert">{error}</p>}
        <div className="row">
          <button className={`btn ${to === 'cancelled' || to === 'remake' ? 'danger' : 'primary'}`} disabled={busy} onClick={submit}>
            {t(`labGo_${to}` as never)}</button>
          <button className="btn ghost" onClick={onClose}>{t('cancel')}</button>
        </div>
      </div>
    </Modal>
  );
}
