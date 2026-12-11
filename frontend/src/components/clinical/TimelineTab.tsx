import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api';
import { queue } from '../../lib/offline';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { Me } from '../../types';

type Correction = { reason: string; by: number | null; by_name: string; at: string | null } | null;
type Event = {
  at: string; kind: string; action: string; by: number | null; by_name: string; text: string; tooth: number | null;
  ref: { type: string; id: number } | null; correction: Correction; status?: string; corrects?: number | null; reason?: string;
  surfaces?: string; severity?: string; ended?: string | null;
};
type Note = { id: number; body: string; tooth: number | null; status: string; author_id: number };

const KINDS = ['visit', 'note', 'chart', 'plan', 'rx', 'lab', 'perio', 'endo', 'consent', 'file', 'allergy', 'medical'];
const ICON: Record<string, string> = { visit: '◷', note: '✎', chart: '◍', plan: '☰', rx: '℞', lab: '⚗', perio: '≋', endo: '⫯',
  consent: '✍', file: '▣', allergy: '⚠', medical: '♡' };

/** Everything in the patient's record, newest first. Corrections never replace: they sit with what they correct. */
export default function TimelineTab({ me, patient }: { me: Me; patient: { id: number; name: string } }) {
  const { t, lang } = useLang();
  const canWrite = me.permissions.includes('clinical.edit' as never);
  const [events, setEvents] = useState<Event[] | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [show, setShow] = useState<Set<string>>(new Set());
  const [body, setBody] = useState('');
  const [tooth, setTooth] = useState('');
  const [fixing, setFixing] = useState<number | null>(null);
  const [error, setError] = useState('');
  const day = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { timeZone: me.timezone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: me.timezone, hour: '2-digit', minute: '2-digit', hour12: false });

  const load = useCallback(async () => {
    try {
      const [tl, ns] = await Promise.all([api<Event[]>(`patients/${patient.id}/timeline`), api<Note[]>(`patients/${patient.id}/notes`)]);
      setEvents(tl); setNotes(ns);
    } catch (e) { setError(errorMessage(t, e)); }
  }, [patient.id, t]);
  useEffect(() => { load(); }, [load]);

  async function addNote() {
    if (!body.trim()) return;
    const note = { patient_id: patient.id, body, tooth: tooth ? Number(tooth) : null, client_key: `${me.id}-${Date.now()}` };
    try {
      await api(`patients/${patient.id}/notes`, note);
      setBody(''); setTooth(''); await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) { // no connection: kept on this device, sent once back (same key → never doubled)
        queue({ kind: 'note', label: `${patient.name} · ${body.slice(0, 40)}`, body: note }); setBody(''); setTooth('');
      } else setError(errorMessage(t, e));
    }
  }

  const shown = useMemo(() => (events ?? []).filter((e) => !show.size || show.has(e.kind)), [events, show]);
  const groups = useMemo(() => {
    const out: [string, Event[]][] = [];
    for (const e of shown) {
      const d = day.format(new Date(e.at));
      if (out.length && out[out.length - 1][0] === d) out[out.length - 1][1].push(e); else out.push([d, [e]]);
    }
    return out;
  }, [shown]);
  const noteById = new Map(notes.map((n) => [n.id, n]));

  return (
    <div className="timeline-tab print-scope">
      <div className="print-only print-header"><strong>{me.clinic}</strong><div>{t('tlTitle')} — {patient.name}</div></div>
      <div className="row no-print">
        <h2>{t('tlTitle')}</h2>
        <button className="btn ghost small" onClick={() => window.print()}>⎙ {t('print')}</button>
      </div>
      {canWrite && (
        <form className="tl-new no-print" onSubmit={(e) => { e.preventDefault(); addNote(); }}>
          <textarea rows={2} maxLength={4000} placeholder={t('tlNotePlaceholder')} value={body} onChange={(e) => setBody(e.target.value)} />
          <input className="num" inputMode="numeric" placeholder={t('endoToothNo')} value={tooth} aria-label={t('endoToothNo')}
            onChange={(e) => setTooth(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          <button className="btn primary" disabled={!body.trim()}>{t('tlAddNote')}</button>
        </form>
      )}
      <div className="chips no-print" role="group" aria-label={t('tlFilter')}>
        {KINDS.map((k) => (
          <button key={k} type="button" className={`chip${show.has(k) ? ' on' : ''}`}
            onClick={() => setShow((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>
            {ICON[k]} {t(`tl_${k}` as TextKey)} <span className="muted num">{(events ?? []).filter((e) => e.kind === k).length}</span>
          </button>
        ))}
        {show.size > 0 && <button type="button" className="btn ghost small" onClick={() => setShow(new Set())}>{t('clearFilters')}</button>}
      </div>
      {error && <p role="alert" className="alert">{error}</p>}
      {events && shown.length === 0 && <p className="muted">{t('tlEmpty')}</p>}
      {groups.map(([d, list]) => (
        <section key={d} className="tl-day">
          <h3>{d}</h3>
          <ol className="tl-list">
            {list.map((e, i) => {
              const note = e.ref?.type === 'note' ? noteById.get(e.ref.id) : undefined;
              const old = e.corrects ? noteById.get(e.corrects) : undefined;
              const mine = note && note.status === 'current' && (note.author_id === me.id || me.role === 'owner') && canWrite;
              return (
                <li key={i} className={`tl-ev k-${e.kind}${e.correction ? ' corrected' : ''}${e.status === 'corrected' ? ' superseded' : ''}`}>
                  <span className="tl-icon" aria-hidden>{ICON[e.kind]}</span>
                  <div className="tl-body">
                    <div className="tl-line">
                      <strong>{describe(t, e)}</strong>
                      {e.tooth && <span className="badge num">{e.tooth}</span>}
                      <span className="muted small num">{time.format(new Date(e.at))}</span>
                      {e.by_name && <span className="muted small">· {e.by_name}</span>}
                    </div>
                    {e.kind === 'note' && <p className={`pre${e.status !== 'current' ? ' struck' : ''}`}>{e.text}</p>}
                    {e.kind === 'note' && e.action === 'correction' && (
                      <p className="tl-fix small">↺ {t('tlCorrects')}{old && <> «<span className="struck">{old.body}</span>»</>} — {t('labReason')}: {e.reason}</p>
                    )}
                    {e.status === 'corrected' && <p className="muted small">{t('tlSuperseded')}</p>}
                    {e.correction && (
                      <p className="tl-fix small">⊘ {e.kind === 'chart' ? t('tlRemoved') : t('voided')}
                        {e.correction.reason && <> — {e.correction.reason}</>}
                        {e.correction.by_name && <> · {e.correction.by_name}</>}
                        {e.correction.at && <> · <span className="num">{time.format(new Date(e.correction.at))} {new Date(e.correction.at).toLocaleDateString('en-CA', { timeZone: me.timezone })}</span></>}</p>
                    )}
                    {mine && fixing !== note!.id && (
                      <div className="row start no-print">
                        <button className="btn small ghost" onClick={() => setFixing(note!.id)}>↺ {t('tlCorrect')}</button>
                        <button className="btn small ghost" onClick={async () => {
                          const reason = window.prompt(t('voidReasonPrompt'))?.trim();
                          if (reason) { try { await api(`notes/${note!.id}/void`, { reason }); await load(); } catch (x) { setError(errorMessage(t, x)); } }
                        }}>{t('voidRecord')}</button>
                      </div>
                    )}
                    {fixing === note?.id && <FixForm note={note!} onCancel={() => setFixing(null)}
                      onDone={async () => { setFixing(null); await load(); }} onError={setError} />}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <p className="muted small">{t('tlRule')}</p>
    </div>
  );
}

function FixForm({ note, onCancel, onDone, onError }: { note: Note; onCancel: () => void; onDone: () => void; onError: (m: string) => void }) {
  const { t } = useLang();
  const [body, setBody] = useState(note.body);
  const [reason, setReason] = useState('');
  return (
    <form className="form tl-fixform" onSubmit={async (e) => {
      e.preventDefault();
      try { await api(`notes/${note.id}/correct`, { body, reason }); onDone(); } catch (x) { onError(errorMessage(t, x)); }
    }}>
      <label>{t('tlCorrectedText')}<textarea rows={2} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} /></label>
      <label>{t('tlCorrectionReason')}<input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="row start"><button className="btn primary small" disabled={reason.trim().length < 3 || body.trim() === note.body.trim()}>{t('save')}</button>
        <button type="button" className="btn ghost small" onClick={onCancel}>{t('cancel')}</button></div>
    </form>
  );
}

function describe(t: (k: TextKey) => string, e: Event): string {
  const tr = (k: string) => t(k as TextKey);
  switch (e.kind) {
    case 'visit': return `${tr('tl_visit')}: ${tr(`tlVisit_${e.action}`)}`;
    case 'chart': return `${tr(`fs_${e.action === 'existing_done' ? 'completed' : e.action}`)}: ${tr(`code_${e.text}`)}${e.surfaces ? ` (${e.surfaces})` : ''}`;
    case 'plan': return `${tr(`tlPlan_${e.action}`)}: ${e.text}`;
    case 'rx': return `${tr('tlRx')}: ${e.text}`;
    case 'lab': return `${tr(`tlLab_${e.action}`)}: ${e.text}`;
    case 'perio': return `${tr('tlPerio')} (${e.text})`;
    case 'endo': return e.action === 'opened' ? `${tr('tlEndoOpen')}${e.text ? ` — ${tr(`endoP_${e.text}`)}` : ''}` : `${tr('tlEndoClosed')}`;
    case 'consent': return `${tr(`tlConsent_${e.action}`)}: ${e.text}`;
    case 'file': return `${tr('tlFile')}: ${e.text}`;
    case 'allergy': return `${tr('tlAllergy')}: ${e.text}`;
    case 'medical': return tr('tlMedical');
    case 'note': return tr(e.action === 'correction' ? 'tlNoteCorrection' : 'tlNote');
    default: return e.kind;
  }
}
