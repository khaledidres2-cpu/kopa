import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import {
  apexes, CHART_WIDTH, CODES, crownPath, CROWN_H, DIAGRAM, isPrimary, isUpper, kindOf, ROOT_H, rootCount, rootPath,
  rowsFor, SLOT, slotX, STATUS_COLOR, TOOTH_W, zonePolygons, zoneSurface,
  type Dentition, type Status, type Surface,
} from '../../lib/dental';

export type Mark = { key: string; tooth: number; code: string; status: Status; surfaces: string; pending?: boolean };
export type Selection = Map<number, { surfaces: Set<Surface>; root: boolean }>;
type Zone = 'top' | 'bottom' | 'left' | 'right' | 'center';

type Props = {
  dentition: Dentition;
  marks: Mark[];
  selection?: Selection;
  onTooth?: (tooth: number, part: 'tooth' | 'root', e: MouseEvent | KeyboardEvent) => void;
  onSurface?: (tooth: number, surface: Surface, e: MouseEvent) => void;
  label: string;          // accessible name of the whole chart
  toothLabel: (tooth: number) => string;
  id: string;             // unique per chart on the page (patterns)
};

const PROFILE_H = ROOT_H + CROWN_H;
const ROW_H = 16 + PROFILE_H + 6 + DIAGRAM + 8;
const ZONES = zonePolygons();

/** Anatomical dental chart (FDI). Upper teeth: roots up; lower teeth mirrored. Pure drawing: state lives in the parent. */
export default function ToothChart({ dentition, marks, selection, onTooth, onSurface, label, toothLabel, id }: Props) {
  const rows = rowsFor(dentition);
  const byTooth = new Map<number, Mark[]>();
  for (const m of marks) byTooth.set(m.tooth, [...(byTooth.get(m.tooth) ?? []), m]);
  const half = rows.length / 2;
  const height = rows.length * ROW_H + 20;

  return (
    <svg className="tooth-chart" viewBox={`-6 -4 ${CHART_WIDTH + 12} ${height}`} role="group" aria-label={label}>
      <defs>
        {(Object.keys(STATUS_COLOR) as Status[]).map((s) => (
          <pattern key={s} id={`${id}-hatch-${s}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" fill="#fff" /><line x1="0" y1="0" x2="0" y2="4" stroke={STATUS_COLOR[s]} strokeWidth="2.2" />
          </pattern>
        ))}
      </defs>
      <line x1={8 * SLOT + 9} x2={8 * SLOT + 9} y1={0} y2={height - 8} className="midline" />
      <line x1={0} x2={CHART_WIDTH} y1={half * ROW_H + 3} y2={half * ROW_H + 3} className="midline" />
      {rows.map((row, r) => {
        const y = r * ROW_H + (r >= half ? 14 : 0);
        return row.map((tooth) => (
          <Tooth key={tooth} tooth={tooth} y={y} marks={byTooth.get(tooth) ?? []} sel={selection?.get(tooth)}
            onTooth={onTooth} onSurface={onSurface} label={toothLabel(tooth)} id={id} />
        ));
      })}
    </svg>
  );
}

function Tooth({ tooth, y, marks, sel, onTooth, onSurface, label, id }: {
  tooth: number; y: number; marks: Mark[]; sel?: { surfaces: Set<Surface>; root: boolean };
  onTooth?: Props['onTooth']; onSurface?: Props['onSurface']; label: string; id: string;
}) {
  const scale = isPrimary(tooth) ? 0.8 : 1;
  const x = slotX(tooth) + (SLOT - TOOTH_W * scale) / 2;
  const upper = isUpper(tooth);
  const kind = kindOf(tooth);
  const roots = rootCount(tooth);
  const has = (code: string) => marks.filter((m) => m.code === code);
  const first = (code: string) => has(code)[0];
  const implant = first('implant');
  const pontic = first('pontic');
  const missing = first('missing') && !implant && !pontic;
  const interactive = !!onTooth;
  const markClass = (m: Mark) => (m.pending ? 'mark pending' : 'mark');

  // Profile (roots + crown) in upper orientation; lower teeth are flipped so the crown faces the bite line.
  const profile = (
    <g className={missing ? 'ghost' : undefined}>
      {!implant && !pontic && (
        <path d={rootPath(roots, kind)} className={`root ${sel?.root ? 'selected' : ''}`}
          onClick={interactive ? (e) => { e.stopPropagation(); onTooth!(tooth, 'root', e); } : undefined} />
      )}
      {implant && (
        <g className={markClass(implant)} stroke={STATUS_COLOR[implant.status]}>
          <rect x={14} y={6} width={12} height={ROOT_H - 6} rx={2} fill="#fff" />
          {Array.from({ length: 6 }, (_, i) => <line key={i} x1={12} x2={28} y1={10 + i * 6} y2={13 + i * 6} />)}
        </g>
      )}
      <path d={crownPath(kind)} className="crown" fill={pontic ? `${STATUS_COLOR[pontic.status]}33` : undefined}
        onClick={interactive ? (e) => { e.stopPropagation(); onTooth!(tooth, 'tooth', e); } : undefined} />
      {pontic && <line className={markClass(pontic)} x1={-3} x2={43} y1={ROOT_H + 4} y2={ROOT_H + 4} stroke={STATUS_COLOR[pontic.status]} strokeWidth={3} />}
      {has('root_canal').map((m) => (
        <g key={m.key} className={markClass(m)} stroke={STATUS_COLOR[m.status]} strokeWidth={2.6}>
          {apexes(roots, kind).map(([ax, ay], i) => <line key={i} x1={20} y1={ROOT_H - 1} x2={ax} y2={ay + 3} />)}
        </g>
      ))}
      {has('post_core').map((m) => <line key={m.key} className={markClass(m)} x1={20} x2={20} y1={ROOT_H + 6} y2={ROOT_H - 20} stroke={STATUS_COLOR[m.status]} strokeWidth={5} strokeLinecap="round" />)}
      {has('periapical').map((m) => (
        <g key={m.key} className={markClass(m)} stroke={STATUS_COLOR[m.status]} fill="none" strokeWidth={2}>
          {apexes(roots, kind).map(([ax, ay], i) => <circle key={i} cx={ax} cy={Math.max(ay - 1, 3)} r={4.5} />)}
        </g>
      ))}
      {has('crown').map((m) => <path key={m.key} d={crownPath(kind)} className={markClass(m)} fill="none" stroke={STATUS_COLOR[m.status]} strokeWidth={3.2} />)}
      {has('fracture').map((m) => <polyline key={m.key} className={markClass(m)} points={`7,${ROOT_H + 8} 15,${ROOT_H + 15} 22,${ROOT_H + 7} 31,${ROOT_H + 17}`} fill="none" stroke={STATUS_COLOR[m.status]} strokeWidth={2.4} />)}
      {has('impacted').map((m) => <rect key={m.key} className={markClass(m)} x={-2} y={-2} width={44} height={PROFILE_H + 4} rx={8} fill="none" stroke={STATUS_COLOR[m.status]} strokeWidth={2} strokeDasharray="5 3" />)}
      {[...has('extraction'), ...(missing ? [first('missing')!] : [])].map((m) => (
        <g key={m.key} className={`${markClass(m)} cross`} stroke={STATUS_COLOR[m.status]} strokeWidth={3} strokeLinecap="round">
          <line x1={3} y1={4} x2={37} y2={PROFILE_H - 2} /><line x1={37} y1={4} x2={3} y2={PROFILE_H - 2} />
        </g>
      ))}
    </g>
  );

  const profileY = upper ? 16 : DIAGRAM + 8;
  const diagramY = upper ? 16 + PROFILE_H + 6 : 2;
  const numberY = upper ? 11 : DIAGRAM + 8 + PROFILE_H + 14;
  const watch = first('watch');

  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}
      className={`tooth ${sel ? 'is-selected' : ''} ${interactive ? 'interactive' : ''}`}
      role={interactive ? 'button' : undefined} tabIndex={interactive ? 0 : undefined} aria-label={label}
      aria-pressed={interactive ? !!sel : undefined}
      onKeyDown={interactive ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTooth!(tooth, 'tooth', e); } } : undefined}>
      <title>{label}</title>
      <rect className="slot" x={-3} y={-2} width={TOOTH_W + 6} height={ROW_H - 6} rx={6}
        onClick={interactive ? (e) => onTooth!(tooth, 'tooth', e) : undefined} />
      <text x={TOOTH_W / 2} y={numberY} className="tooth-number" textAnchor="middle"
        onClick={interactive ? (e) => onTooth!(tooth, 'tooth', e) : undefined}>{tooth}</text>
      <g transform={upper ? `translate(0 ${profileY})` : `translate(0 ${profileY + PROFILE_H}) scale(1 -1)`}>{profile}</g>
      {watch && (
        <g className={markClass(watch)} transform={`translate(${TOOTH_W - 4} ${upper ? profileY + ROOT_H + 2 : profileY + CROWN_H - 6})`}>
          <circle r={6} fill={STATUS_COLOR[watch.status]} /><text y={4} textAnchor="middle" className="watch-mark">!</text>
        </g>
      )}
      <g transform={`translate(${(TOOTH_W - DIAGRAM) / 2} ${diagramY})`} className={missing ? 'ghost' : undefined}>
        {(Object.keys(ZONES) as Zone[]).map((zone) => {
          const surface = zoneSurface(tooth, zone);
          const onIt = marks.filter((m) => CODES[m.code] === 'surface' && m.surfaces.includes(surface));
          // filling / veneer under, sealant hatched, caries on top
          const order = ['filling', 'veneer', 'sealant', 'caries'];
          const shown = order.flatMap((code) => onIt.filter((m) => m.code === code));
          const top = shown[shown.length - 1];
          const fill = !top ? undefined : top.code === 'sealant' ? `url(#${id}-hatch-${top.status})` : STATUS_COLOR[top.status];
          return (
            <polygon key={zone} points={ZONES[zone]}
              className={`zone ${sel?.surfaces.has(surface) ? 'selected' : ''} ${top?.pending ? 'pending' : ''}`}
              style={fill ? { fill } : undefined}
              onClick={onSurface ? (e) => { e.stopPropagation(); onSurface(tooth, surface, e); } : undefined}>
              <title>{`${tooth} ${surface}`}</title>
            </polygon>
          );
        })}
      </g>
    </g>
  );
}

/** Selecting teeth, surfaces and roots (Ctrl/Shift adds to the selection). Shared by the chart and the plans. */
export function useToothSelection(onFocus?: (tooth: number) => void) {
  const [selection, setSelection] = useState<Selection>(new Map());
  const onTooth = (tooth: number, part: 'tooth' | 'root', e: MouseEvent | KeyboardEvent) => {
    const multi = e.ctrlKey || e.metaKey || e.shiftKey;
    setSelection((prev) => {
      const next = new Map(multi ? prev : []);
      if (multi && next.has(tooth)) next.delete(tooth);
      else next.set(tooth, { surfaces: new Set(), root: part === 'root' });
      return next;
    });
    onFocus?.(tooth);
  };
  const onSurface = (tooth: number, surface: Surface, e: MouseEvent) => {
    const multi = e.ctrlKey || e.metaKey || e.shiftKey;
    setSelection((prev) => {
      const keep = multi || (prev.size === 1 && prev.has(tooth));
      const next = new Map(keep ? prev : []);
      const current = next.get(tooth) ?? { surfaces: new Set<Surface>(), root: false };
      const surfaces = new Set(current.surfaces);
      if (surfaces.has(surface)) surfaces.delete(surface); else surfaces.add(surface);
      next.set(tooth, { ...current, surfaces });
      return next;
    });
    onFocus?.(tooth);
  };
  return { selection, setSelection, onTooth, onSurface };
}
