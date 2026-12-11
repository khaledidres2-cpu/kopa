import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import type { Me } from '../../types';

type Line = { drug: string; dose: string };
type Match = { drug: string; allergen: string; severity: string };
type Rx = {
  id: number; doctor_id: number; doctor_name: string; items: Line[]; notes: string; allergy_override: Match[];
  created_at: string; voided_at: string | null; void_reason: string;
};
type Draft = { lines: Line[]; notes: string };

const EMPTY: Draft = { lines: [{ drug: '', dose: '' }], notes: '' };

/** The doctor writes every medicine and dose; the system only warns about recorded allergies and prints. */
export default function PrescriptionsTab({ me, patient }: { me: Me; patient: { id: number; name: string } }) {
  const { t, lang } = useLang();
  const canWrite = me.role === 'doctor' && me.permissions.includes('clinical.edit');
  const draftKey = `rx.${patient.id}`;
  const [list, setList] = useState<Rx[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [warning, setWarning] = useState<Match[] | null>(null);
  const [printing, setPrinting] = useState<Rx | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { dateStyle: 'medium', timeStyle: 'short', timeZone: me.timezone });

  const load = useCallback(async () => {
    try { setList(await api<Rx[]>(`patients/${patient.id}/prescriptions`)); }
    catch (e) { setError(errorMessage(t, e)); }
  }, [patient.id, t]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { // an unfinished prescription survives a closed tab
    const saved = canWrite ? loadDraft<Draft>(me.id, draftKey) : null;
    if (saved) setDraft(saved.value);
  }, [canWrite, me.id, draftKey]);

  function update(next: Draft) { setDraft(next); setWarning(null); saveDraft(me.id, draftKey, next); }
  function cancel() { setDraft(null); setWarning(null); clearDraft(me.id, draftKey); }
  function setLine(i: number, part: Partial<Line>) {
    if (draft) update({ ...draft, lines: draft.lines.map((l, k) => (k === i ? { ...l, ...part } : l)) });
  }

  async function save(confirmAllergy: boolean) {
    if (!draft) return;
    const items = draft.lines.filter((l) => l.drug.trim());
    if (!items.length) { setError(t('rxNeedDrug')); return; }
    setBusy(true); setError('');
    try {
      const rx = await api<Rx>(`patients/${patient.id}/prescriptions`, { items, notes: draft.notes, confirm_allergy: confirmAllergy });
      cancel(); await load(); print(rx);
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; matches?: Match[] } | null) : null;
      if (d?.code === 'allergy_warning') setWarning(d.matches ?? []);
      else setError(errorMessage(t, e));
    } finally { setBusy(false); }
  }

  async function voidRx(rx: Rx) {
    const reason = window.prompt(t('rxVoidReason'))?.trim();
    if (!reason) return;
    try { await api(`prescriptions/${rx.id}/void`, { reason }); await load(); }
    catch (e) { setError(errorMessage(t, e)); }
  }

  function print(rx: Rx) {
    setPrinting(rx);
    api(`prescriptions/${rx.id}/printed`, {}).catch(() => undefined);
    setTimeout(() => window.print(), 80);
  }

  return (
    <div className="rx-tab">
      <div className="row">
        <h2>{t('tabRx')}</h2>
        {canWrite && !draft && <button className="btn" onClick={() => update(EMPTY)}>{t('rxNew')}</button>}
      </div>
      {!canWrite && <p className="muted small">{t('rxDoctorOnly')}</p>}

      {draft && (
        <div className="card rx-form">
          <p className="muted small">{t('rxDoctorWrites')}</p>
          {draft.lines.map((l, i) => (
            <div className="rx-line" key={i}>
              <span className="num rx-n">{i + 1}</span>
              <input aria-label={t('rxDrug')} placeholder={t('rxDrug')} value={l.drug} maxLength={200}
                onChange={(e) => setLine(i, { drug: e.target.value })} />
              <input aria-label={t('rxDose')} placeholder={t('rxDosePlaceholder')} value={l.dose} maxLength={300}
                onChange={(e) => setLine(i, { dose: e.target.value })} />
              {draft.lines.length > 1 && <button className="btn ghost" aria-label={t('remove')}
                onClick={() => update({ ...draft, lines: draft.lines.filter((_, k) => k !== i) })}>×</button>}
            </div>
          ))}
          {draft.lines.length < 20 && <button className="btn ghost" onClick={() => update({ ...draft, lines: [...draft.lines, { drug: '', dose: '' }] })}>+ {t('rxAddLine')}</button>}
          <label>{t('notes')}<textarea value={draft.notes} maxLength={2000} rows={2} onChange={(e) => update({ ...draft, notes: e.target.value })} /></label>
          {warning && (
            <div role="alert" className="alert rx-warning">
              <strong>⚠ {t('rxAllergyTitle')}</strong>
              <ul>{warning.map((m, i) => <li key={i}>{m.drug} ← {t('rxAllergicTo')} <strong>{m.allergen}</strong> ({t(`sev_${m.severity}` as never)})</li>)}</ul>
              <div className="row"><button className="btn danger" disabled={busy} onClick={() => save(true)}>{t('rxWriteAnyway')}</button>
                <button className="btn ghost" onClick={() => setWarning(null)}>{t('rxReview')}</button></div>
            </div>
          )}
          {!warning && <div className="row"><button className="btn" disabled={busy} onClick={() => save(false)}>{t('rxSavePrint')}</button>
            <button className="btn ghost" onClick={cancel}>{t('cancel')}</button></div>}
        </div>
      )}

      {error && <p role="alert" className="alert">{error}</p>}
      {list && list.length === 0 && !draft && <p className="muted">{t('rxNone')}</p>}
      {list?.map((rx) => (
        <div key={rx.id} className={`card rx-card${rx.voided_at ? ' voided' : ''}`}>
          <div className="row">
            <div><strong className="num">{fmt.format(new Date(rx.created_at))}</strong> · {rx.doctor_name}</div>
            <div className="row">
              {!rx.voided_at && <button className="btn ghost" onClick={() => print(rx)}>{t('print')}</button>}
              {!rx.voided_at && rx.doctor_id === me.id && <button className="btn ghost" onClick={() => voidRx(rx)}>{t('rxVoid')}</button>}
            </div>
          </div>
          <ol>{rx.items.map((l, i) => <li key={i}><strong>{l.drug}</strong>{l.dose && <> — {l.dose}</>}</li>)}</ol>
          {rx.notes && <p className="small">{rx.notes}</p>}
          {rx.allergy_override.length > 0 && <p className="small rx-override">⚠ {t('rxOverridden')}: {rx.allergy_override.map((m) => m.allergen).join('، ')}</p>}
          {rx.voided_at && <p className="small alert">{t('rxVoided')}: {rx.void_reason}</p>}
        </div>
      ))}
      {printing && <RxPrint rx={printing} me={me} patient={patient} when={fmt.format(new Date(printing.created_at))} />}
    </div>
  );
}

/** Hidden on screen; it is what prints. */
function RxPrint({ rx, me, patient, when }: { rx: Rx; me: Me; patient: { name: string }; when: string }) {
  const { t } = useLang();
  return (
    <div className="print-scope print-only-block rx-print">
      <div className="print-header print-only">
        {me.has_logo && <img src="/api/clinic/logo" alt="" />}
        <div><strong>{me.clinic}</strong><div>{t('rxPrintTitle')}</div><div className="num">{when}</div></div>
      </div>
      <p><strong>{t('patient')}:</strong> {patient.name}</p>
      <p className="rx-symbol">℞</p>
      <ol>{rx.items.map((l, i) => <li key={i}><strong>{l.drug}</strong>{l.dose && <div>{l.dose}</div>}</li>)}</ol>
      {rx.notes && <p>{rx.notes}</p>}
      <div className="rx-sign"><span>{t('doctor')}: {rx.doctor_name}</span><span>{t('rxSignature')}: ____________</span></div>
    </div>
  );
}
