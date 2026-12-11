export type Role = 'owner' | 'doctor' | 'reception' | 'assistant' | 'accountant';

export type Permission =
  | 'patients.view' | 'patients.create' | 'appointments.view' | 'appointments.book' | 'appointments.flow' | 'audit.view';

export type Me = {
  email: string; full_name: string; role: Role; clinic: string; timezone: string; permissions: Permission[];
};
export type StaffUser = {
  id: number; email: string; full_name: string; role: Role; active: boolean; default_assistant_id: number | null;
};
export type Assistant = { id: number; full_name: string };
export type Room = { id: number; name: string };
export type Patient = { id: number; name: string; phone: string };
export type Doctor = { id: number; full_name: string; default_assistant_id: number | null };

export type AppointmentStatus =
  | 'booked' | 'waiting' | 'called' | 'with_doctor' | 'reception' | 'completed' | 'cancelled' | 'no_show';

export type Appointment = {
  id: number;
  patient_id: number;
  room_id: number;
  doctor_id: number;
  assistant_id: number | null;
  start: string; // ISO, UTC
  end: string;
  status: AppointmentStatus;
};
