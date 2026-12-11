import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type WheelEvent } from 'react';
import { apexPoints, canals, crownDetail, crownOutline, crownSurfaceRect, rootOutline } from '../../lib/anatomy';
import {
  CHART_WIDTH, CODES, CROWN_H, DIAGRAM, isPrimary, isUpper, onViewerLeft, ROOT_H, rowsFor, SLOT, slotX, STATUS_COLOR,
  TOOTH_W, zonePolygons, zoneSurface, type Dentition, type Status, type Surface,
} from '../../lib/dental';

export type Mark = { key: string; tooth: number; code: string; status: Status; surfaces: string; pending?: boolean };
export type Selection = Map<number, { surfaces: Set<Surface>; root: boolean }>;
type Zone = 'top' | 'bottom' | 'left' | 'right' | 'center';
export type Jaw = 'both' | 'upper' | 'lower';

type Props = {
  dentition: Dentition;
  marks: Mark[];
  selection?: Selection;
  onTooth?: (tooth: number, part: 'tooth' | 'root', e: MouseEvent | KeyboardEvent) => void;
  onSurface?: (tooth: number, surface: Surface, e: MouseEvent) => void;
  label: string;
  toothLabel: (tooth: number) => string;
  describe?: (tooth: number) => string;   // extra line in the hover tooltip
  id: string;
  jaw?: Jaw;
  changed?: Set<number>;                  // teeth that changed (comparison)
};

const PROFILE_H = ROOT_H + CROWN_H;
const ROW_H = 16 + PROFILE_H + 6 + DIAGRAM + 8;
const ZONES = zonePolygons();
// Status is never shown by colour alone: planned is dashed/striped, existing is dotted, diagnosed solid, completed solid + tick.
const DASH: Record<Status, string | undefined> = { planned: '5 3', existing: undefined, diagnosed: undefined, completed: undefined };
// (existing work is grey and lighter — its fills are dotted; strokes stay solid so canals and outlines read clearly)

/** Shared SVG definitions: enamel/dentine shading and one fill pattern per status. */
export function ChartDefs({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-enamel`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#e9e4d6" /><stop offset=".35" stopColor="#ffffff" /><stop offset=".7" stopColor="#fbf9f3" /><stop offset="1" stopColor="#e2dccb" />
      </linearGradient>
      <linearGradient id={`${id}-dentine`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#e6d7b4" /><stop offset=".45" stopColor="#f6edd8" /><stop offset="1" stopColor="#dccaa1" />
      </linearGradient>
      <radialGradient id={`${id}-shine`} cx=".35" cy=".3" r=".6">
        <stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
      </radialGradient>
      {(Object.keys(STATUS_COLOR) as Status[]).map((s) => (
        <pattern key={s} id={`${id}-st-${s}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          {s === 'planned' ? <><rect width="5" height="5" fill="#fff" /><rect width="2.6" height="5" fill={STATUS_COLOR[s]} /></>
            : s === 'existing' ? <><rect width="5" height="5" fill={STATUS_COLOR[s]} opacity=".55" /><circle cx="2.5" cy="2.5" r=".9" fill="#fff" /></>
              : <rect width="5" height="5" fill={STATUS_COLOR[s]} />}
        </pattern>
      ))}
    </defs>
  );
}

/** Anatomical dental chart (FDI). Pure drawing: state lives in the parent. Hover shows number, name and what is recorded. */
export default function ToothChart({ dentition, marks, selection, onTooth, onSurface, label, toothLabel, describe, id, jaw = 'both', changed }: Props) {
  const allRows = rowsFor(dentition);
  const half = allRows.length / 2;
  const rows = allRows.map((row, i) => ({ row, upper: i < half })).filter((r) => jaw === 'both' || (jaw === 'upper') === r.upper);
  const byTooth = new Map<number, Mark[]>();
  for (const m of marks) byTooth.set(m.tooth, [...(byTooth.get(m.tooth) ?? []), m]);
  const upperCount = rows.filter((r) => r.upper).length;
  const height = rows.length * ROW_H + (jaw === 'both' ? 20 : 6);
  const [tip, setTip] = useState<{ tooth: number; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const track = (tooth: number) => (e: MouseEvent) => {
    const b = box.current?.getBoundingClientRect();
    if (b) setTip({ tooth, x: e.clientX - b.left, y: e.clientY - b.top });
  };

  return (
    <div className="tooth-chart-box" ref={box} onMouseLeave={() => setTip(null)}>
      <svg className="tooth-chart" viewBox={`-6 -4 ${CHART_WIDTH + 12} ${height}`} role="group" aria-label={label}>
        <ChartDefs id={id} />
        <line x1={8 * SLOT + 9} x2={8 * SLOT + 9} y1={0} y2={height - 8} className="midline" />
        {jaw === 'both' && <line x1={0} x2={CHART_WIDTH} y1={upperCount * ROW_H + 3} y2={upperCount * ROW_H + 3} className="midline" />}
        {rows.map(({ row, upper }, r) => {
          const y = r * ROW_H + (jaw === 'both' && !upper ? 14 : 0);
          return row.map((tooth) => (
            <g key={tooth} transform={`translate(${slotX(tooth) + (SLOT - TOOTH_W * (isPrimary(tooth) ? 0.8 : 1)) / 2} ${y})`}
              onMouseEnter={track(tooth)} onMouseMove={track(tooth)}>
              <ToothSvg tooth={tooth} marks={byTooth.get(tooth) ?? []} sel={selection?.get(tooth)} onTooth={onTooth} onSurface={onSurface}
                label={toothLabel(tooth)} id={id} changed={changed?.has(tooth)} />
            </g>
          ));
        })}
      </svg>
      {tip && (
        <div className="tooth-tip" role="tooltip" style={{ left: Math.max(4, Math.min(tip.x + 14, (box.current?.clientWidth ?? 400) - 240)), top: tip.y + 16 }}>
          <strong>{toothLabel(tip.tooth)}</strong>
          {describe && describe(tip.tooth) && <div>{describe(tip.tooth)}</div>}
        </div>
      )}
    </div>
  );
}

/** One tooth: side-view profile (roots + crown) and the five-surface square, each part clickable on its own. */
export function ToothSvg({ tooth, marks, sel, onTooth, onSurface, label, id, changed, scale: forced }: {
  tooth: number; marks: Mark[]; sel?: { surfaces: Set<Surface>; root: boolean };
  onTooth?: Props['onTooth']; onSurface?: Props['onSurface']; label: string; id: string; changed?: boolean; scale?: number;
}) {
  const scale = forced ?? (isPrimary(tooth) ? 0.8 : 1);
  const upper = isUpper(tooth);
  const has = (code: string) => marks.filter((m) => m.code === code);
  const first = (code: string) => has(code)[0];
  const implant = first('implant');
  const pontic = first('pontic');
  const missing = first('missing') && !implant && !pontic;
  const interactive = !!onTooth;
  const cls = (m: Mark) => `mark layer-${m.status}${m.pending ? ' pending' : ''}`;
  const stroke = (m: Mark, w = 2.6) => ({ stroke: STATUS_COLOR[m.status], strokeWidth: m.status === 'existing' ? w * 0.8 : w, strokeDasharray: DASH[m.status] });
  const fillFor = (m: Mark) => `url(#${id}-st-${m.status})`;
  const clip = `${id}-crown-${tooth}`;
  const mesialRight = onViewerLeft(tooth);
  const surfaceMarks = marks.filter((m) => CODES[m.code] === 'surface');
  const order = ['filling', 'veneer', 'sealant', 'caries'];

  const profile = (
    <g className={missing ? 'ghost' : undefined}>
      <clipPath id={clip}><path d={crownOutline(tooth)} /></clipPath>
      {!implant && !pontic && (
        <path d={rootOutline(tooth)} className={`root ${sel?.root ? 'selected' : ''}`} fill={`url(#${id}-dentine)`}
          onClick={interactive ? (e) => { e.stopPropagation(); onTooth!(tooth, 'root', e); } : undefined} />
      )}
      {implant && (
        <g className={cls(implant)} {...stroke(implant, 1.4)}>
          <path d={`M14,${ROOT_H} L15,8 Q20,2 25,8 L26,${ROOT_H} Z`} fill="#d0d5dd" />
          {Array.from({ length: 7 }, (_, i) => <line key={i} x1={13} x2={27} y1={10 + i * 5} y2={13 + i * 5} />)}
        </g>
      )}
      <path d={crownOutline(tooth)} className="crown" fill={pontic ? fillFor(pontic) : `url(#${id}-enamel)`} fillOpacity={pontic ? 0.45 : 1}
        onClick={interactive ? (e) => { e.stopPropagation(); onTooth!(tooth, 'tooth', e); } : undefined} />
      <path d={crownDetail(tooth)} className="crown-detail" />
      <ellipse cx={16} cy={ROOT_H + 10} rx={7} ry={5} fill={`url(#${id}-shine)`} pointerEvents="none" />
      <path d={`M6,${ROOT_H} Q20,${ROOT_H + 4} 34,${ROOT_H}`} className="cej" />
      {/* caries / fillings drawn on the real area of the crown (mesial, distal, biting surface) */}
      <g clipPath={`url(#${clip})`} pointerEvents="none">
        {order.flatMap((code) => surfaceMarks.filter((m) => m.code === code)).flatMap((m) => [...m.surfaces].map((s) => {
          const r = crownSurfaceRect(tooth, s as Surface, mesialRight);
          return r && <rect key={`${m.key}${s}`} className={cls(m)} x={r.x} y={r.y} width={r.w} height={r.h} fill={fillFor(m)} opacity={m.code === 'sealant' ? 0.6 : 0.92} />;
        }))}
      </g>
      {pontic && <line className={cls(pontic)} x1={-3} x2={43} y1={ROOT_H + 4} y2={ROOT_H + 4} {...stroke(pontic, 3)} />}
      {[...has('root_canal'), ...has('post_core')].map((m) => (
        <g key={m.key} className={cls(m)} {...stroke(m, m.code === 'post_core' ? 4.5 : 2.4)} fill="none" strokeLinecap="round">
          {m.code === 'post_core' ? <line x1={20} x2={20} y1={ROOT_H + 8} y2={ROOT_H - 18} /> : canals(tooth).map((d, i) => <path key={i} d={d} />)}
        </g>
      ))}
      {has('periapical').map((m) => (
        <g key={m.key} className={cls(m)} {...stroke(m, 1.8)} fill={`${STATUS_COLOR[m.status]}22`}>
          {apexPoints(tooth).map(([ax, ay], i) => <circle key={i} cx={ax} cy={Math.max(ay - 1, 3)} r={4.8} />)}
        </g>
      ))}
      {has('crown').map((m) => <path key={m.key} d={crownOutline(tooth)} className={cls(m)} fill="none" {...stroke(m, 3.2)} />)}
      {has('veneer').map((m) => <path key={m.key} d={`M9,${ROOT_H + 4} Q20,${ROOT_H + 8} 31,${ROOT_H + 4}`} className={cls(m)} fill="none" {...stroke(m, 3)} />)}
      {has('fracture').map((m) => <polyline key={m.key} className={cls(m)} points={`7,${ROOT_H + 8} 15,${ROOT_H + 15} 22,${ROOT_H + 7} 31,${ROOT_H + 17}`} fill="none" {...stroke(m, 2.4)} />)}
      {has('impacted').map((m) => <rect key={m.key} className={cls(m)} x={-2} y={-2} width={44} height={PROFILE_H + 4} rx={8} fill="none" {...stroke(m, 2)} strokeDasharray="5 3" />)}
      {[...has('extraction'), ...(missing ? [first('missing')!] : [])].map((m) => (
        <g key={m.key} className={`${cls(m)} cross`} {...stroke(m, 3)} strokeLinecap="round">
          <line x1={3} y1={4} x2={37} y2={PROFILE_H - 2} /><line x1={37} y1={4} x2={3} y2={PROFILE_H - 2} />
        </g>
      ))}
    </g>
  );

  const profileY = upper ? 16 : DIAGRAM + 8;
  const diagramY = upper ? 16 + PROFILE_H + 6 : 2;
  const numberY = upper ? 11 : DIAGRAM + 8 + PROFILE_H + 14;
  const watch = first('watch');
  const done = marks.some((m) => m.status === 'completed' && m.code !== 'missing');

  return (
    <g transform={`scale(${scale})`}
      className={`tooth ${sel ? 'is-selected' : ''} ${interactive ? 'interactive' : ''} ${changed ? 'changed' : ''}`}
      role={interactive ? 'button' : 'img'} tabIndex={interactive ? 0 : undefined} aria-label={label}
      aria-pressed={interactive ? !!sel : undefined}
      onKeyDown={interactive ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTooth!(tooth, 'tooth', e); } } : undefined}>
      <rect className="slot" x={-3} y={-2} width={TOOTH_W + 6} height={ROW_H - 6} rx={7}
        onClick={interactive ? (e) => onTooth!(tooth, 'tooth', e) : undefined} />
      <text x={TOOTH_W / 2} y={numberY} className="tooth-number" textAnchor="middle"
        onClick={interactive ? (e) => onTooth!(tooth, 'tooth', e) : undefined}>{tooth}</text>
      {done && <text x={TOOTH_W + 1} y={numberY} className="done-tick" textAnchor="end" aria-hidden="true">✓</text>}
      <g transform={upper ? `translate(0 ${profileY})` : `translate(0 ${profileY + PROFILE_H}) scale(1 -1)`}>{profile}</g>
      {watch && (
        <g className={cls(watch)} transform={`translate(${TOOTH_W - 4} ${upper ? profileY + ROOT_H + 2 : profileY + CROWN_H - 6})`}>
          <circle r={6} fill={STATUS_COLOR[watch.status]} /><text y={4} textAnchor="middle" className="watch-mark">!</text>
        </g>
      )}
      <g transform={`translate(${(TOOTH_W - DIAGRAM) / 2} ${diagramY})`} className={missing ? 'ghost' : undefined}>
        {(Object.keys(ZONES) as Zone[]).map((zone) => {
          const surface = zoneSurface(tooth, zone);
          const onIt = surfaceMarks.filter((m) => m.surfaces.includes(surface));
          const shown = order.flatMap((code) => onIt.filter((m) => m.code === code));
          const top = shown[shown.length - 1];
          return (
            <polygon key={zone} points={ZONES[zone]}
              className={`zone ${sel?.surfaces.has(surface) ? 'selected' : ''} ${top?.pending ? 'pending' : ''}`}
              style={top ? { fill: fillFor(top) } : undefined}
              onClick={onSurface ? (e) => { e.stopPropagation(); onSurface(tooth, surface, e); } : undefined} />
          );
        })}
      </g>
    </g>
  );
}

/** Zoom (buttons, Ctrl+wheel, pinch) and pan (drag when zoomed) around any chart. Clicks still reach the teeth. */
export function ChartViewport({ children, zoom, setZoom }: { children: ReactNode; zoom: number; setZoom: (z: number) => void }) {
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const clamp = (z: number) => Math.min(4, Math.max(1, Math.round(z * 100) / 100));
  const effective = zoom === 1 ? { x: 0, y: 0 } : pan;

  const onDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
    } else if (zoom > 1) drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false };
  };
  const onMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setZoom(clamp(zoom * (d / pinch.current)));
      pinch.current = d;
      return;
    }
    const g = drag.current;
    if (!g) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.moved && Math.hypot(dx, dy) < 6) return; // a small move is still a click
    g.moved = true;
    setPan({ x: g.px + dx, y: g.py + dy });
  };
  const onUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (drag.current?.moved) { // the click that ends a drag must not select a tooth
      const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
    }
    drag.current = null;
  };
  const onWheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(clamp(zoom * (e.deltaY < 0 ? 1.15 : 0.87))); } };

  return (
    <div className={`chart-viewport ${zoom > 1 ? 'zoomed' : ''}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
      onPointerCancel={onUp} onWheel={onWheel}>
      <div className="chart-zoom" style={{ transform: `translate(${effective.x}px, ${effective.y}px) scale(${zoom})` }}>{children}</div>
    </div>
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
