import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me } from '../../types';
import { Modal } from '../calendar/Dialogs';
import LibraryPicker from '../library/LibraryPicker';
import type { LibraryItem } from '../library/libraryMeta';

export type Consent = {
  id: number; title: string; body: string; body_hash: string; status: 'pending' | 'signed' | 'refused' | 'voided';
  doctor_name: string; signer_name: string; signer_role: string; guardian_relation: string; signature: string | boolean;
  signed_at: string | null; witness_name: string; refusal_reason: string; created_at: string; created_by_name: string;
  voided_at: string | null; voided_by_name: string; void_reason: string; care_task_id: number | null;
};

export default function ConsentsTab({ me, patient }: { me: Me; patient: { id: number; name: string } }) {
  const { t } = useLang();
  const [list, setList] = useState<Consent[] | null>(null);
  const [tpl, setTpl] = useState<LibraryItem | null>(null);
  const [procedure, setProcedure] = useState('');
  const [signing, setSigning] = useState<Consent | null>(null);
  const [printing, setPrinting] = useState<Consent | null>(null);
  const [error, setError] = useState('');
  const canVoid = me.role === 'owner' || (me.role === 'doctor' && me.permissions.includes('clinical.edit' as never));
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

  const load = useCallback(async () => {
    try { setList(await api<Consent[]>(`patients/${patient.id}/consents`)); } catch (e) { setError(errorMessage(t, e)); }
  }, [patient.id, t]);
  useEffect(() => { load(); }, [load]);

  async function prepare() {
    if (!tpl) return;
    try {
      const c = await api<Consent>(`patients/${patient.id}/consents`, { template_id: tpl.id, procedure });
      setTpl(null); setProcedure(''); await load(); setSigning(c);
    } catch (e) { setError(errorMessage(t, e)); }
  }
  async function act(c: Consent, path: 'refuse' | 'void') {
    const reason = window.prompt(t(path === 'void' ? 'consentVoidPrompt' : 'consentRefusePrompt'))?.trim();
    if (!reason) return;
    try { await api(`consents/${c.id}/${path}`, { reason }); await load(); } catch (e) { setError(errorMessage(t, e)); }
  }
  function print(c: Consent) { setPrinting(c); setTimeout(() => window.print(), 80); }

  return (
    <div className="consents-tab">
      <div className="row"><h2>{t('consentsTitle')}</h2></div>
      <div className="consent-new row start">
        <LibraryPicker kind="consent" value={tpl} onPick={setTpl} placeholder={t('consentPick')} />
        <input placeholder={t('consentProcedure')} value={procedure} maxLength={200} onChange={(e) => setProcedure(e.target.value)} />
        <button className="btn primary" disabled={!tpl} onClick={prepare}>{t('consentPrepare')}</button>
      </div>
      <p className="muted small">{t('consentLegal')}</p>
      {error && <p role="alert" className="alert">{error}</p>}
      {list && list.length === 0 && <p className="muted">{t('consentNone')}</p>}
      <ul className="consent-list">
        {list?.map((c) => (
          <li key={c.id} className={`card consent st-${c.status}`}>
            <div className="row">
              <div><strong>{c.title}</strong> <span className={`pill-status st-${c.status === 'signed' ? 'final' : c.status}`}>{t(`consent_${c.status}` as never)}</span>
                <div className="muted small">{c.signed_at ? <>{t('consentSignedBy')} {c.signer_name}{c.signer_role === 'guardian' && ` (${c.guardian_relation})`} · <span className="num">{fmt.format(new Date(c.signed_at))}</span> · {t('consentWitness')} {c.witness_name}</>
                  : <>{t('consentPreparedBy')} {c.created_by_name} · <span className="num">{fmt.format(new Date(c.created_at))}</span></>}</div>
                {c.status === 'refused' && <div className="small">{t('consentRefused')}: {c.refusal_reason}</div>}
                {c.status === 'voided' && <div className="alert small">{t('voided')}: {c.void_reason} · {c.voided_by_name}</div>}
              </div>
              <div className="row start">
                {c.status === 'pending' && <button className="btn primary small" onClick={() => setSigning(c)}>✍ {t('consentSign')}</button>}
                {c.status === 'pending' && <button className="btn ghost small" onClick={() => act(c, 'refuse')}>{t('consentRefuse')}</button>}
                {c.status === 'signed' && canVoid && <button className="btn ghost small" onClick={() => act(c, 'void')}>{t('consentWithdraw')}</button>}
                <button className="btn ghost small" onClick={() => print(c)}>⎙ {t('print')}</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {signing && <SignDialog me={me} consent={signing} patientName={patient.name} onClose={() => setSigning(null)}
        onSigned={async () => { setSigning(null); await load(); }} />}
      {printing && <ConsentPrint me={me} c={printing} patientName={patient.name} />}
    </div>
  );
}

/** Read, then sign with a finger, stylus or mouse. The text shown is the text signed (checked by its fingerprint). */
export function SignDialog({ me, consent, patientName, onClose, onSigned }: {
  me: Me; consent: Consent; patientName: string; onClose: () => void; onSigned: () => void;
}) {
  const { t } = useLang();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false);
  const [name, setName] = useState(patientName);
  const [role, setRole] = useState<'patient' | 'guardian'>('patient');
  const [relation, setRelation] = useState('');
  const [read, setRead] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio; c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1f3a';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const down = (e: React.PointerEvent) => {
    canvas.current!.setPointerCapture(e.pointerId); drawing.current = true;
    const ctx = canvas.current!.getContext('2d')!; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = canvas.current!.getContext('2d')!; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); setInked(true);
  };
  const clear = () => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setInked(false); };

  async function sign() {
    if (!read || !inked || name.trim().length < 2 || (role === 'guardian' && !relation.trim())) { setError(t('consentIncomplete')); return; }
    setBusy(true); setError('');
    try {
      await api(`consents/${consent.id}/sign`, { signer_name: name, signer_role: role, guardian_relation: relation,
        signature: canvas.current!.toDataURL('image/png'), body_hash: consent.body_hash });
      onSigned();
    } catch (e) {
      const code = (e as { detail?: { code?: string } }).detail?.code;
      setError(code === 'text_changed' ? t('consentTextChanged') : code === 'guardian_not_allowed' ? t('consentNoGuardian') : errorMessage(t, e));
    } finally { setBusy(false); }
  }
  return (
    <Modal title={`✍ ${consent.title}`} onClose={onClose}>
      <div className="form sign-dialog">
        <div className="consent-text pre">{consent.body}</div>
        <p className="muted small">{t('consentDoctor')}: {consent.doctor_name || '—'} · {me.clinic}</p>
        <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> {t('consentRead')}</label>
        <div className="grid2">
          <label>{t('consentSignerName')}<input value={name} maxLength={150} onChange={(e) => setName(e.target.value)} /></label>
          <div className="segmented small" role="radiogroup" aria-label={t('consentSigner')}>
            {(['patient', 'guardian'] as const).map((r) => <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)}>{t(`consentRole_${r}`)}</button>)}
          </div>
          {role === 'guardian' && <label>{t('consentRelation')}<input value={relation} maxLength={60} placeholder={t('consentRelationHint')} onChange={(e) => setRelation(e.target.value)} /></label>}
        </div>
        <div className="sign-pad-wrap">
          <canvas ref={canvas} className="sign-pad" aria-label={t('consentPad')} onPointerDown={down} onPointerMove={move}
            onPointerUp={() => { drawing.current = false; }} onPointerLeave={() => { drawing.current = false; }} />
          {!inked && <span className="sign-hint">{t('consentPad')}</span>}
        </div>
        <div className="row start"><button type="button" className="btn ghost small" onClick={clear}>{t('consentClear')}</button></div>
        <p className="muted small">{t('consentLegal')}</p>
        {error && <p role="alert" className="alert">{error}</p>}
        <div className="row"><button className="btn primary" disabled={busy} onClick={sign}>{t('consentConfirm')}</button>
          <button className="btn ghost" onClick={onClose}>{t('cancel')}</button></div>
      </div>
    </Modal>
  );
}

function ConsentPrint({ me, c, patientName }: { me: Me; c: Consent; patientName: string }) {
  const { t } = useLang();
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <div className="print-scope print-only-block lab-doc">
      <div className="print-header doc-head">
        {me.has_logo && <img src="/api/clinic/logo" alt="" />}
        <div className="grow"><strong>{me.clinic}</strong><div className="doc-title">{c.title}</div><div>{t('patient')}: {patientName}</div></div>
      </div>
      <p className="pre consent-print-body">{c.body}</p>
      {c.status === 'signed' && typeof c.signature === 'string' && (
        <div className="consent-sig">
          <img src={c.signature} alt={t('consentPad')} />
          <div>{c.signer_name}{c.signer_role === 'guardian' && ` (${t('consentRole_guardian')}: ${c.guardian_relation})`} · <span className="num">{fmt.format(new Date(c.signed_at!))}</span></div>
          <div className="small">{t('consentWitness')}: {c.witness_name}</div>
        </div>
      )}
      {c.status !== 'signed' && <p>{t(`consent_${c.status}` as never)}{c.refusal_reason && ` — ${c.refusal_reason}`}{c.void_reason && ` — ${c.void_reason}`}</p>}
      <p className="muted small">{t('consentHash')}: <span className="num" dir="ltr">{c.body_hash}</span></p>
      <p className="muted small">{t('consentLegal')}</p>
    </div>
  );
}
