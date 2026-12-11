// Which status buttons each person sees. Mirrors the rules enforced by the API
// (backend/app/routers/appointments.py TRANSITIONS / DOCTOR_ALLOWED).
import type { Appointment, AppointmentStatus, Me } from '../types';

const STAFF_NEXT: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
  booked: ['waiting', 'cancelled', 'no_show'],
  waiting: ['called', 'cancelled', 'no_show'],
  called: ['with_doctor', 'waiting'],
  reception: ['completed'],
};
const DOCTOR_NEXT: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
  called: ['with_doctor'],
  with_doctor: ['reception'],
};

export function nextSteps(me: Me, a: Appointment): AppointmentStatus[] {
  if (me.role === 'doctor') return DOCTOR_NEXT[a.status] ?? [];
  return me.permissions.includes('appointments.flow') ? STAFF_NEXT[a.status] ?? [] : [];
}

export const canMove = (me: Me, a: Appointment) =>
  me.permissions.includes('appointments.book') && (a.status === 'booked' || a.status === 'waiting');
