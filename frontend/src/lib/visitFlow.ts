// Which buttons each person sees for a visit, with clear action names ("Call", "End session").
// Mirrors the API rules (backend/app/routers/appointments.py TRANSITIONS / DOCTOR_MOVES).
import type { TextKey } from '../i18n';
import type { Appointment, AppointmentStatus, Me } from '../types';

export type Step = { to: AppointmentStatus; label: TextKey; undo?: boolean; danger?: boolean };

const STAFF: Partial<Record<AppointmentStatus, Step[]>> = {
  booked: [{ to: 'waiting', label: 'act_arrived' }, { to: 'no_show', label: 'act_no_show', danger: true }, { to: 'cancelled', label: 'act_cancel', danger: true }],
  waiting: [{ to: 'called', label: 'act_call' }, { to: 'booked', label: 'undo_arrival', undo: true }, { to: 'no_show', label: 'act_no_show', danger: true }, { to: 'cancelled', label: 'act_cancel', danger: true }],
  called: [{ to: 'with_doctor', label: 'act_in_chair' }, { to: 'waiting', label: 'undo_call', undo: true }],
  reception: [{ to: 'completed', label: 'act_finish_visit' }, { to: 'with_doctor', label: 'undo_end_session', undo: true }],
  completed: [{ to: 'reception', label: 'undo_finish', undo: true }],
  no_show: [{ to: 'booked', label: 'undo_no_show', undo: true }],
};
const DOCTOR: Partial<Record<AppointmentStatus, Step[]>> = {
  called: [{ to: 'with_doctor', label: 'act_start_session' }],
  with_doctor: [{ to: 'reception', label: 'act_end_session' }],
  reception: [{ to: 'with_doctor', label: 'undo_end_session', undo: true }],
};

export function nextSteps(me: Me, a: Appointment): Step[] {
  if (me.role === 'doctor') return DOCTOR[a.status] ?? [];
  return me.permissions.includes('appointments.flow') ? STAFF[a.status] ?? [] : [];
}

export const canMove = (me: Me, a: Appointment) =>
  me.permissions.includes('appointments.book') && (a.status === 'booked' || a.status === 'waiting');
