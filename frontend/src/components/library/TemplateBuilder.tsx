import { useState, type DragEvent } from 'react';
import { formatMoney } from '../../api';
import { useLang } from '../../i18n';
import LibraryPicker from './LibraryPicker';
import type { LibraryItem } from './libraryMeta';

export type Step = { procedure_id: number; phase: number; session: number; per_tooth: boolean; note: string };

/** Visual treatment-template builder: phases as columns, sessions inside them, step cards that can be dragged
 * between sessions or moved with buttons (keyboard and touch friendly), with live totals. */
export default function TemplateBuilder({ steps, all, readOnly, onChange }: {
  steps: Step[]; all: Map<number, LibraryItem>; readOnly: boolean; onChange: (steps: Step[]) => void;
}) {
  const { lang, t } = useLang();
  const rtl = lang === 'ar';
  const [prevArrow, nextArrow] = rtl ? ['»', '«'] : ['«', '»'];
  const [dragging, setDragging] = useState<number | null>(null);
  const [extraPhases, setExtraPhases] = useState(0);
  const [picked, setPicked] = useState<LibraryItem | null>(null);
  const [target, setTarget] = useState({ phase: 1, session: 1 });
  const norm = steps.map((s) => ({ ...s, session: s.session || 1 }));
  const phaseCount = Math.max(1, ...norm.map((s) => s.phase)) + extraPhases;
  const phases = Array.from({ length: phaseCount }, (_, i) => i + 1);
  const sessionsOf = (p: number) => Math.max(1, ...norm.filter((s) => s.phase === p).map((s) => s.session));

  const update = (next: Step[]) => onChange(next.map((s) => ({ ...s, phase: Math.min(20, Math.max(1, s.phase)), session: Math.min(50, Math.max(1, s.session)) })));
  const moveTo = (from: number, phase: number, session: number, before?: number) => {
    const list = [...norm];
    const [step] = list.splice(from, 1);
    const moved = { ...step, phase, session };
    const at = before === undefined ? list.length : (before > from ? before - 1 : before);
    list.splice(at, 0, moved);
    update(list);
  };
  const shift = (index: number, dir: -1 | 1) => { // reorder within the whole list, keeping phase/session
    const j = index + dir;
    if (j < 0 || j >= norm.length) return;
    const list = [...norm];
    [list[index], list[j]] = [list[j], list[index]];
    update(list);
  };
  const totals: Record<string, number> = {};
  let minutes = 0;
  for (const s of norm) {
    const p = all.get(s.procedure_id);
    if (p?.price !== undefined) totals[p.currency!] = (totals[p.currency!] ?? 0) + Number(p.price);
    minutes += Number(p?.data.minutes ?? 0);
  }
  const drop = (phase: number, session: number, before?: number) => (e: DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (dragging !== null) moveTo(dragging, phase, session, before);
    setDragging(null);
  };

  return (
    <div className="tpl-builder">
      <div className="row">
        <h4 className="no-margin">{t('tplBuilder')}</h4>
        <span className="muted small num">{norm.length} {t('stepsCount')} · {phases.length} {t('phasesCount')}
          {minutes > 0 && ` · ${minutes} ${t('minutesShort')}`}
          {Object.entries(totals).map(([c, v]) => ` · ${formatMoney(String(v))} ${c}`).join('')}</span>
      </div>
      {!readOnly && <p className="muted small">{t('tplHelp')}</p>}

      <div className="tpl-phases">
        {phases.map((phase) => (
          <section key={phase} className="tpl-phase">
            <h5>{t('phase')} {phase}</h5>
            {Array.from({ length: sessionsOf(phase) }, (_, k) => k + 1).map((session) => (
              <div key={session} className={`tpl-session ${dragging !== null ? 'drop-ready' : ''}`}
                onDragOver={(e) => e.preventDefault()} onDrop={drop(phase, session)}>
                <span className="tpl-session-label">{t('sessionLabel')} {session}</span>
                {norm.map((s, index) => (s.phase === phase && s.session === session) && (
                  <div key={index} className={`tpl-step ${dragging === index ? 'dragging' : ''}`} draggable={!readOnly}
                    onDragStart={(e) => { setDragging(index); e.dataTransfer.effectAllowed = 'move'; }}
                    onDragEnd={() => setDragging(null)} onDragOver={(e) => e.preventDefault()} onDrop={drop(phase, session, index)}>
                    {!readOnly && <span className="grip" aria-hidden="true">⋮⋮</span>}
                    <div className="grow">
                      <strong>{all.get(s.procedure_id)?.name ?? t('missingProcedure')}</strong>
                      <div className="muted small">
                        {all.get(s.procedure_id)?.price !== undefined && <span className="num">{formatMoney(all.get(s.procedure_id)!.price!)} {all.get(s.procedure_id)!.currency}</span>}
                        {!readOnly ? (
                          <label className="check inline"><input type="checkbox" checked={s.per_tooth} onChange={(e) => update(norm.map((x, j) => (j === index ? { ...x, per_tooth: e.target.checked } : x)))} />{t('perTooth')}</label>
                        ) : s.per_tooth ? ` · ${t('perTooth')}` : ''}
                      </div>
                      {!readOnly ? <input className="step-note" maxLength={300} placeholder={t('chartNote')} value={s.note}
                        onChange={(e) => update(norm.map((x, j) => (j === index ? { ...x, note: e.target.value } : x)))} /> : s.note && <div className="small">{s.note}</div>}
                    </div>
                    {!readOnly && (
                      <div className="step-tools">
                        <button type="button" className="btn small ghost" aria-label={t('moveUp')} onClick={() => shift(index, -1)}>↑</button>
                        <button type="button" className="btn small ghost" aria-label={t('moveDown')} onClick={() => shift(index, 1)}>↓</button>
                        <button type="button" className="btn small ghost" aria-label={t('prevPhase')} disabled={phase === 1} onClick={() => moveTo(index, phase - 1, 1)}>{prevArrow}</button>
                        <button type="button" className="btn small ghost" aria-label={t('nextPhase')} onClick={() => moveTo(index, phase + 1, 1)}>{nextArrow}</button>
                        <button type="button" className="btn small ghost" aria-label={t('remove')} onClick={() => update(norm.filter((_, j) => j !== index))}>✕</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
            {!readOnly && <button type="button" className="link small" onClick={() => setTarget({ phase, session: sessionsOf(phase) + 1 })}>+ {t('newSession')}</button>}
          </section>
        ))}
        {!readOnly && <button type="button" className="tpl-add-phase" onClick={() => { setExtraPhases(extraPhases + 1); setTarget({ phase: phaseCount + 1, session: 1 }); }}>+ {t('newPhase')}</button>}
      </div>

      {!readOnly && (
        <div className="row start tpl-add">
          <div className="grow"><LibraryPicker kind="procedure" value={picked} onPick={setPicked} placeholder={t('addStepFromLibrary')} /></div>
          <label className="inline-label">{t('phase')}<input type="number" min={1} max={20} value={target.phase} onChange={(e) => setTarget({ ...target, phase: Number(e.target.value) || 1 })} /></label>
          <label className="inline-label">{t('sessionLabel')}<input type="number" min={1} max={50} value={target.session} onChange={(e) => setTarget({ ...target, session: Number(e.target.value) || 1 })} /></label>
          <button type="button" className="btn primary" disabled={!picked} onClick={() => {
            if (!picked) return;
            update([...norm, { procedure_id: picked.id, phase: target.phase, session: target.session, per_tooth: true, note: '' }]);
            setPicked(null); setExtraPhases(0);
          }}>{t('addStep')}</button>
        </div>
      )}
    </div>
  );
}
