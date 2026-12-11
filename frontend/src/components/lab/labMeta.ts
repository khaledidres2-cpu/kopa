// Shared lab-center definitions. Status moves mirror backend/app/routers/lab.py (MOVES, CLINICAL).
import type { TextKey } from '../../i18n';

export type LabStatus = 'draft' | 'ready' | 'at_lab' | 'in_production' | 'received' | 'try_in' | 'needs_adjustment'
  | 'remake' | 'fitted' | 'cancelled';
export type WorkType = 'crown' | 'bridge' | 'implant' | 'veneer' | 'inlay' | 'post_core' | 'denture_full'
  | 'denture_partial' | 'guard' | 'ortho' | 'other';
export type Stage = { name: string; done_at: string | null; done_by: number | null };

export type LabOrder = {
  id: number; code: string; number: number; patient_id: number; patient_name: string; doctor_id: number | null;
  doctor_name: string; lab_id: number | null; lab_name: string; title: string; work_type: WorkType; teeth: number[];
  arch: '' | 'upper' | 'lower' | 'both'; material: string; shade_system: string; shades: string[]; status: LabStatus;
  priority: 'normal' | 'urgent'; attempt: number; sent_on: string | null; due_on: string | null;
  received_on: string | null; fitted_on: string | null; plan_id: number | null; fit_appointment_id: number | null;
  fit_at: string | null; created_at: string; updated_at: string; stages: Stage[]; late: boolean;
  fit_soon_not_received: boolean; days_late: number;
};
export type LabEvent = {
  id: number; kind: 'created' | 'status' | 'qc' | 'cost' | 'stage' | 'note' | 'edit'; from: string; to: string;
  attempt: number; note: string; data: Record<string, unknown>; user_name: string; at: string;
};
export type LabDetail = LabOrder & {
  specs: string; notes: string; procedure_id: number | null; appointment_id: number | null; approved_by_name: string;
  approved_at: string | null; created_by_name: string;
  lab: { name: string; phone?: string; contact?: string; address?: string; turnaround_days?: number } | null;
  items: { id: number; name: string; tooth: number | null; status: string }[];
  attachments: { id: number; filename: string; content_type: string; category: string; note: string; uploaded_at: string }[];
  events: LabEvent[];
  costs?: { currency: string; agreed: string; actual: string | null; extra: string };
};
export type LabAlerts = Record<'late' | 'fit_soon_not_received' | 'received_no_fit' | 'drafts' | 'urgent', LabOrder[]>;

/** Board columns, left to right in the work's life. */
export const BOARD: LabStatus[] = ['draft', 'ready', 'at_lab', 'in_production', 'received', 'try_in', 'needs_adjustment',
  'remake', 'fitted', 'cancelled'];
export const OPEN: LabStatus[] = BOARD.filter((s) => s !== 'fitted' && s !== 'cancelled');
/** The main path, for the progress bar. */
export const PATH: LabStatus[] = ['draft', 'ready', 'at_lab', 'received', 'try_in', 'fitted'];

export const MOVES: Partial<Record<LabStatus, LabStatus[]>> = {
  draft: ['ready', 'cancelled'],
  ready: ['at_lab', 'draft', 'cancelled'],
  at_lab: ['in_production', 'received', 'ready', 'cancelled'],
  in_production: ['received', 'at_lab', 'cancelled'],
  received: ['try_in', 'fitted', 'needs_adjustment', 'remake'],
  try_in: ['fitted', 'needs_adjustment', 'remake', 'received'],
  needs_adjustment: ['at_lab', 'cancelled'],
  remake: ['at_lab', 'cancelled'],
};
export const CLINICAL: LabStatus[] = ['ready', 'fitted', 'needs_adjustment', 'remake'];
/** Moves that need a few words or checks first (a small form opens). */
export const NEEDS_FORM: LabStatus[] = ['at_lab', 'received', 'fitted', 'needs_adjustment', 'remake', 'cancelled'];
/** "Back" moves shown quietly, not as main buttons. */
export const UNDO: Partial<Record<LabStatus, LabStatus>> = { ready: 'draft', at_lab: 'ready', in_production: 'at_lab', try_in: 'received' };

export const STATUS_COLOR: Record<LabStatus, string> = {
  draft: '#98a2b3', ready: '#2e90fa', at_lab: '#7a5af8', in_production: '#9e77ed', received: '#0e9384',
  try_in: '#b28b3c', needs_adjustment: '#f79009', remake: '#d92d20', fitted: '#05533d', cancelled: '#667085',
};
/** A symbol per status so the state never depends on colour alone. */
export const STATUS_ICON: Record<LabStatus, string> = {
  draft: '✎', ready: '✓', at_lab: '➜', in_production: '⚙', received: '⬇', try_in: '◐', needs_adjustment: '↺',
  remake: '⟲', fitted: '★', cancelled: '✕',
};
export const WORK_TYPES: WorkType[] = ['crown', 'bridge', 'implant', 'veneer', 'inlay', 'post_core', 'denture_full',
  'denture_partial', 'guard', 'ortho', 'other'];
export const WORK_ICON: Record<WorkType, string> = {
  crown: '♛', bridge: '⌒', implant: '⊥', veneer: '▭', inlay: '◇', post_core: '│', denture_full: '◠',
  denture_partial: '◡', guard: '⛨', ortho: '⌇', other: '•',
};
export const QC_CHECKS = ['material', 'shade', 'integrity', 'specs', 'clinical'] as const;

/** Shade guides with approximate swatch colours (a visual help only; the physical guide decides). */
export const SHADES: Record<string, { code: string; color: string }[]> = {
  vita_classic: [
    ['B1', '#f4ecdc'], ['A1', '#f1e3c9'], ['B2', '#efdfbf'], ['D2', '#e6d6bc'], ['A2', '#eed8b2'], ['C1', '#e4d8c0'],
    ['C2', '#dccaa8'], ['D4', '#d9c29c'], ['A3', '#e8cc9d'], ['D3', '#d8c39f'], ['B3', '#e4c894'], ['A3.5', '#e1c08c'],
    ['B4', '#dcbd84'], ['C3', '#d1bc93'], ['A4', '#d6b07c'], ['C4', '#c3a77c'],
  ].map(([code, color]) => ({ code, color })),
  vita_3d: [
    ['0M1', '#f8f3ea'], ['0M2', '#f5eedf'], ['0M3', '#f2e9d6'], ['1M1', '#f1e6d1'], ['1M2', '#efe0c3'],
    ['2L1.5', '#ece0c6'], ['2L2.5', '#e9d7b3'], ['2M1', '#ebdfc5'], ['2M2', '#e8d8b6'], ['2M3', '#e5d0a4'],
    ['2R1.5', '#eadbbc'], ['2R2.5', '#e6d2aa'], ['3L1.5', '#e2d3b4'], ['3L2.5', '#dfca9f'], ['3M1', '#e3d5b8'],
    ['3M2', '#e0cda6'], ['3M3', '#dcc492'], ['3R1.5', '#e0d0ae'], ['3R2.5', '#dcc699'], ['4L1.5', '#d8c7a5'],
    ['4L2.5', '#d4bd90'], ['4M1', '#d9caab'], ['4M2', '#d6c29a'], ['4M3', '#d2b885'], ['4R1.5', '#d6c4a0'],
    ['4R2.5', '#d2ba8b'], ['5M1', '#cfbf9e'], ['5M2', '#cbb58b'], ['5M3', '#c6ab77'],
  ].map(([code, color]) => ({ code, color })),
};

export const statusLabel = (s: string) => `lab_${s}` as TextKey;
export const workLabel = (w: string) => `work_${w}` as TextKey;

export function teethText(o: { teeth: number[]; arch: string }, t: (k: TextKey) => string): string {
  if (o.teeth.length) return o.teeth.join('، ');
  return o.arch ? t(`arch_${o.arch}` as TextKey) : '—';
}

/** Share of the main path done (0–100), for the progress bar. */
export function progress(status: LabStatus): number {
  if (status === 'fitted') return 100;
  if (status === 'cancelled') return 0;
  const map: Partial<Record<LabStatus, LabStatus>> = { in_production: 'at_lab', needs_adjustment: 'try_in', remake: 'at_lab' };
  const i = PATH.indexOf(map[status] ?? status);
  return Math.round((Math.max(i, 0) / (PATH.length - 1)) * 100);
}

export function newClientKey(userId: number): string {
  return `${userId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
