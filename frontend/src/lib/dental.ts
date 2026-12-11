// Dental chart vocabulary and drawing geometry (FDI numbering). Mirrors backend/app/dental.py.

export type Surface = 'M' | 'D' | 'B' | 'L' | 'O';
export type Dentition = 'permanent' | 'primary' | 'mixed';
export type Status = 'existing' | 'diagnosed' | 'planned' | 'completed';
export type Scope = 'surface' | 'tooth' | 'root';

export const SURFACES: Surface[] = ['M', 'D', 'B', 'L', 'O'];
export const CODES: Record<string, Scope> = {
  caries: 'surface', filling: 'surface', sealant: 'surface', veneer: 'surface',
  fracture: 'tooth', crown: 'tooth', extraction: 'tooth', missing: 'tooth', implant: 'tooth',
  pontic: 'tooth', impacted: 'tooth', watch: 'tooth',
  root_canal: 'root', periapical: 'root', post_core: 'root',
};
export const PROBLEMS = new Set(['caries', 'fracture', 'periapical', 'impacted', 'watch']);
export const CODE_ORDER = ['caries', 'fracture', 'periapical', 'impacted', 'watch', 'filling', 'sealant', 'crown', 'veneer',
  'root_canal', 'post_core', 'extraction', 'implant', 'pontic', 'missing'];

export function allowedStatuses(code: string): Status[] {
  if (code === 'missing') return ['existing'];
  if (PROBLEMS.has(code)) return ['diagnosed', 'existing'];
  return ['planned', 'completed', 'existing'];
}

export const STATUS_COLOR: Record<Status, string> = {
  diagnosed: '#d92d20', planned: '#1570ef', completed: '#079455', existing: '#667085',
};

export const normalizeSurfaces = (value: Iterable<string>) => {
  const set = new Set(value);
  return SURFACES.filter((s) => set.has(s)).join('');
};

// ---- teeth -------------------------------------------------------------------

const range = (q: number, n: number) => Array.from({ length: n }, (_, i) => q * 10 + i + 1);
export const UPPER_PERMANENT = [...range(1, 8).reverse(), ...range(2, 8)];
export const LOWER_PERMANENT = [...range(4, 8).reverse(), ...range(3, 8)];
export const UPPER_PRIMARY = [...range(5, 5).reverse(), ...range(6, 5)];
export const LOWER_PRIMARY = [...range(8, 5).reverse(), ...range(7, 5)];

export const isPrimary = (tooth: number) => Math.floor(tooth / 10) >= 5;
export const isUpper = (tooth: number) => [1, 2, 5, 6].includes(Math.floor(tooth / 10));
/** Quadrants drawn on the viewer's left (patient's right): their mesial side faces right. */
export const onViewerLeft = (tooth: number) => [1, 4, 5, 8].includes(Math.floor(tooth / 10));

export function rowsFor(dentition: Dentition): number[][] {
  if (dentition === 'primary') return [UPPER_PRIMARY, LOWER_PRIMARY];
  if (dentition === 'mixed') return [UPPER_PERMANENT, UPPER_PRIMARY, LOWER_PRIMARY, LOWER_PERMANENT];
  return [UPPER_PERMANENT, LOWER_PERMANENT];
}

export type ToothKind = 'incisor' | 'canine' | 'premolar' | 'molar';
export function kindOf(tooth: number): ToothKind {
  const n = tooth % 10;
  if (n <= 2) return 'incisor';
  if (n === 3) return 'canine';
  if (isPrimary(tooth)) return 'molar';
  return n <= 5 ? 'premolar' : 'molar';
}

export function rootCount(tooth: number): 1 | 2 | 3 {
  const kind = kindOf(tooth);
  if (kind === 'molar') return isUpper(tooth) ? 3 : 2;
  if (tooth === 14 || tooth === 24) return 2; // upper first premolars usually have two roots
  return 1;
}

/** Tooth name key parts for i18n: position + type. */
export function toothNameParts(tooth: number): { side: string; type: string } {
  const q = Math.floor(tooth / 10);
  const n = tooth % 10;
  const side = { 1: 'upperRight', 2: 'upperLeft', 3: 'lowerLeft', 4: 'lowerRight', 5: 'upperRight', 6: 'upperLeft', 7: 'lowerLeft', 8: 'lowerRight' }[q]!;
  const type = isPrimary(tooth)
    ? ['', 'tCentral', 'tLateral', 'tCanine', 'tFirstMolar', 'tSecondMolar'][n]
    : ['', 'tCentral', 'tLateral', 'tCanine', 'tFirstPremolar', 'tSecondPremolar', 'tFirstMolar', 'tSecondMolar', 'tThirdMolar'][n];
  return { side, type };
}

// ---- drawing (upper orientation: roots up, crown down; lower teeth are mirrored) ----
export const SLOT = 46;     // horizontal space per tooth
export const MID_GAP = 18;  // gap at the midline
export const ROOT_H = 46;
export const CROWN_H = 30;
export const TOOTH_W = 40;
export const DIAGRAM = 28;  // size of the five-surface diagram

export function slotX(tooth: number): number {
  const n = tooth % 10;
  return onViewerLeft(tooth) ? (8 - n) * SLOT : 8 * SLOT + MID_GAP + (n - 1) * SLOT;
}
export const CHART_WIDTH = 16 * SLOT + MID_GAP;

export function crownPath(kind: ToothKind): string {
  const R = ROOT_H, C = CROWN_H;
  switch (kind) {
    case 'incisor': return `M9,${R} L31,${R} Q35,${R + 17} 31,${R + C} L9,${R + C} Q5,${R + 17} 9,${R} Z`;
    case 'canine': return `M9,${R} L31,${R} Q36,${R + 15} 20,${R + C} Q4,${R + 15} 9,${R} Z`;
    case 'premolar': return `M8,${R} L32,${R} Q37,${R + 15} 31,${R + C - 4} Q26,${R + C + 1} 20,${R + C - 4} Q14,${R + C + 1} 9,${R + C - 4} Q3,${R + 15} 8,${R} Z`;
    default: return `M4,${R} L36,${R} Q40,${R + 13} 37,${R + C - 4} Q32,${R + C + 1} 27,${R + C - 4} Q22,${R + C + 1} 18,${R + C - 4} Q13,${R + C + 1} 8,${R + C - 4} Q0,${R + 13} 4,${R} Z`;
  }
}

export function rootPath(roots: 1 | 2 | 3, kind: ToothKind): string {
  const R = ROOT_H;
  if (roots === 3) return `M6,${R} Q3,${R * .5} 9,10 Q14,${R * .5} 15,${R - 14} Q17,${R * .35} 20,3 Q23,${R * .35} 25,${R - 14} Q26,${R * .5} 31,10 Q37,${R * .5} 34,${R} Z`;
  if (roots === 2) return `M7,${R} Q5,${R * .45} 12,6 Q17,${R * .45} 20,${R - 12} Q23,${R * .45} 28,6 Q35,${R * .45} 33,${R} Z`;
  const top = kind === 'canine' ? 0 : kind === 'incisor' ? 8 : 5;
  return `M10,${R} Q11,${R * .4} 20,${top} Q29,${R * .4} 30,${R} Z`;
}

export function apexes(roots: 1 | 2 | 3, kind: ToothKind): [number, number][] {
  if (roots === 3) return [[9, 12], [20, 5], [31, 12]];
  if (roots === 2) return [[12, 8], [28, 8]];
  return [[20, kind === 'canine' ? 3 : kind === 'incisor' ? 10 : 7]];
}

/** The five surface zones as polygons in a DIAGRAM×DIAGRAM box: top, bottom, left, right, centre. */
export function zonePolygons(): Record<'top' | 'bottom' | 'left' | 'right' | 'center', string> {
  const s = DIAGRAM, a = 9;
  return {
    top: `0,0 ${s},0 ${s - a},${a} ${a},${a}`,
    bottom: `${a},${s - a} ${s - a},${s - a} ${s},${s} 0,${s}`,
    left: `0,0 ${a},${a} ${a},${s - a} 0,${s}`,
    right: `${s},0 ${s},${s} ${s - a},${s - a} ${s - a},${a}`,
    center: `${a},${a} ${s - a},${a} ${s - a},${s - a} ${a},${s - a}`,
  };
}

/** Which surface each zone means for this tooth (buccal faces the chart's outer edge, mesial the midline). */
export function zoneSurface(tooth: number, zone: 'top' | 'bottom' | 'left' | 'right' | 'center'): Surface {
  if (zone === 'center') return 'O';
  if (zone === 'top') return isUpper(tooth) ? 'B' : 'L';
  if (zone === 'bottom') return isUpper(tooth) ? 'L' : 'B';
  const mesialRight = onViewerLeft(tooth);
  return (zone === 'right') === mesialRight ? 'M' : 'D';
}
