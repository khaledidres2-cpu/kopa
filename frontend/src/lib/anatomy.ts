// Original anatomical tooth outlines for the chart (drawn for Kopa; no third-party artwork).
// Coordinates: a 40-wide box in "upper" orientation — roots up (y 0..ROOT_H), crown below (ROOT_H..ROOT_H+CROWN_H).
// Lower teeth are mirrored by the chart. These are illustrations, not the patient's own anatomy or X-ray.
//
// The same per-tooth description (arch, quadrant, type, roots, surfaces) is the data a future 3D view needs:
// toothModel() is the single source both the 2D chart and any later 3D renderer can use.
import { CROWN_H, isPrimary, isUpper, kindOf, ROOT_H, SURFACES, type Surface, type ToothKind } from './dental';

export type Root = { neck: [number, number]; tip: [number, number] };
export type ToothModel = {
  fdi: number; arch: 'upper' | 'lower'; quadrant: number; side: 'right' | 'left'; dentition: 'permanent' | 'primary';
  kind: ToothKind; position: number; surfaces: Surface[]; roots: Root[];
};

const R = ROOT_H, C = CROWN_H;

function rootsOf(tooth: number): Root[] {
  const n = tooth % 10, upper = isUpper(tooth), primary = isPrimary(tooth), kind = kindOf(tooth);
  const lift = primary ? 12 : 0; // primary roots are shorter
  if (primary && kind === 'molar') {
    return upper
      ? [{ neck: [7, 16], tip: [4, 16] }, { neck: [15, 25], tip: [20, 13] }, { neck: [24, 33], tip: [36, 16] }]
      : [{ neck: [7, 18], tip: [4, 14] }, { neck: [22, 33], tip: [36, 14] }];
  }
  if (kind === 'molar') {
    const third = n === 8 ? 4 : 0;
    return upper
      ? [{ neck: [5, 15], tip: [8, 11 + third] }, { neck: [14, 26], tip: [20, 4 + third] }, { neck: [25, 35], tip: [32, 11 + third] }]
      : [{ neck: [6, 18], tip: [9, 8 + third] }, { neck: [22, 34], tip: [30, 10 + third] }];
  }
  if (kind === 'premolar') {
    if (upper && n === 4) return [{ neck: [11, 20], tip: [14, 8] }, { neck: [20, 29], tip: [26, 9] }];
    return [{ neck: [12, 28], tip: [20, upper ? 6 : 5] }];
  }
  if (kind === 'canine') return [{ neck: [11, 29], tip: [20, lift] }];
  // incisors: upper central widest, lower incisors narrowest
  if (upper) return n === 1 ? [{ neck: [11, 29], tip: [20, 7 + lift] }] : [{ neck: [13, 27], tip: [20, 9 + lift] }];
  return [{ neck: [14, 26], tip: [20, 9 + lift] }];
}

/** Root outline: one tapered lobe per root, so each root can be drawn and clicked as part of one shape. */
export function rootOutline(tooth: number): string {
  return rootsOf(tooth).map(({ neck: [a, b], tip: [tx, ty] }) => {
    const mid = R - (R - ty) * 0.5;
    return `M${a},${R} C${a - 0.5},${mid} ${tx - 3},${ty + 7} ${tx},${ty} C${tx + 3},${ty + 7} ${b + 0.5},${mid} ${b},${R} Z`;
  }).join(' ');
}

/** The pulp canals (drawn for root-canal treatment and posts). */
export function canals(tooth: number): string[] {
  return rootsOf(tooth).map(({ neck: [a, b], tip: [tx, ty] }) => {
    const nx = (a + b) / 2;
    return `M${nx},${R + 6} Q${(nx + tx) / 2},${(R + ty) / 2} ${tx},${ty + 3}`;
  });
}

export const apexPoints = (tooth: number): [number, number][] => rootsOf(tooth).map((r) => r.tip);

export function crownOutline(tooth: number): string {
  const kind = kindOf(tooth), upper = isUpper(tooth), primary = isPrimary(tooth), n = tooth % 10;
  if (kind === 'incisor') {
    const [l, r] = upper ? (n === 1 ? [7, 33] : [9, 31]) : [11, 29];
    const [nl, nr] = upper ? (n === 1 ? [10, 30] : [12, 28]) : [13, 27];
    return `M${nl},${R} C${l},${R + 9} ${l - 1},${R + 20} ${l + 1},${R + C - 2} Q20,${R + C + 1} ${r - 1},${R + C - 2} C${r + 1},${R + 20} ${r},${R + 9} ${nr},${R} Z`;
  }
  if (kind === 'canine') {
    return `M10,${R} C7,${R + 9} 7,${R + 17} 11,${R + 22} L20,${R + C} L29,${R + 22} C33,${R + 17} 33,${R + 9} 30,${R} Z`;
  }
  if (kind === 'premolar') {
    return upper ? cuspedCrown(10, 30, 4, 36, 2) : cuspedCrown(11, 29, 5, 35, 2);
  }
  // molars (primary molars: bulbous with a narrow neck)
  return primary ? cuspedCrown(8, 32, 2, 38, 3) : cuspedCrown(5, 35, 1, 39, upper ? 3 : 3);
}

/** Crown with rounded cusps: neck from nl..nr, widest at lx..rx, `cusps` rounded bumps along the biting edge. */
function cuspedCrown(nl: number, nr: number, lx: number, rx: number, cusps: number): string {
  const edge = R + C - 4;
  let d = `M${nl},${R} C${lx - 1},${R + 7} ${lx - 1},${R + 17} ${lx + 1},${edge}`;
  const step = (rx - lx - 2) / cusps;
  for (let i = 0; i < cusps; i++) {
    const a = lx + 1 + i * step, b = a + step;
    d += ` C${a + step * 0.15},${R + C + 2} ${b - step * 0.15},${R + C + 2} ${b},${i === cusps - 1 ? edge : edge - 1.5}`;
  }
  return `${d} C${rx + 1},${R + 17} ${rx + 1},${R + 7} ${nr},${R} Z`;
}

/** Soft details inside the crown (cusp ridges / incisal line) for depth. */
export function crownDetail(tooth: number): string {
  const kind = kindOf(tooth);
  if (kind === 'incisor') return `M14,${R + C - 7} Q20,${R + C - 5} 26,${R + C - 7}`;
  if (kind === 'canine') return `M15,${R + 16} L20,${R + C - 6} L25,${R + 16}`;
  if (kind === 'premolar') return `M14,${R + C - 6} Q20,${R + C - 12} 26,${R + C - 6}`;
  return `M9,${R + C - 7} Q15,${R + C - 12} 21,${R + C - 7} Q27,${R + C - 12} 33,${R + C - 7}`;
}

/** Where each surface sits on the side-view crown, for drawing caries/fillings on the real area. */
export function crownSurfaceRect(tooth: number, surface: Surface, mesialRight: boolean): { x: number; y: number; w: number; h: number } | null {
  if (surface === 'O') return { x: 0, y: R + C - 9, w: 40, h: 10 };
  if (surface === 'M' || surface === 'D') {
    const right = (surface === 'M') === mesialRight;
    return { x: right ? 26 : 0, y: R + 3, w: 14, h: C - 4 };
  }
  return null; // buccal/lingual face the viewer: shown in the five-surface square
}

export function toothModel(tooth: number): ToothModel {
  const q = Math.floor(tooth / 10);
  return {
    fdi: tooth, arch: isUpper(tooth) ? 'upper' : 'lower', quadrant: q, side: [1, 4, 5, 8].includes(q) ? 'right' : 'left',
    dentition: isPrimary(tooth) ? 'primary' : 'permanent', kind: kindOf(tooth), position: tooth % 10,
    surfaces: [...SURFACES], roots: rootsOf(tooth),
  };
}
