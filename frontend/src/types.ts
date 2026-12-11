export type Role = 'owner' | 'doctor' | 'reception' | 'assistant' | 'accountant';

export type Permission =
  | 'patients.view' | 'patients.create' | 'appointments.view' | 'appointments.book' | 'appointments.flow' | 'audit.view';

export type Me = {
  email: string; full_name: string; role: Role; clinic: string; timezone: string; permissions: Permission[];
  setup_completed: boolean; has_logo: boolean;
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

export type Currency = 'SDG' | 'USD';
export type Hours = Record<string, [string, string] | null>;
export type Clinic = {
  name: string; address: string; phone: string; timezone: string; working_hours: Hours;
  base_currency: Currency; usd_enabled: boolean; usd_rate: string | null; has_logo: boolean;
  commission_basis: 'collected' | 'invoiced'; commission_deduct_costs: boolean; setup_completed: boolean;
};
export type Service = { id: number; name: string; category: string; price: string; currency: Currency; cost: string; active: boolean };
export type PaymentMethod = { id: number; name: string; active: boolean };
export type CommissionRule = {
  id: number; doctor_id: number; service_id: number | null; kind: 'percent' | 'fixed'; value: string;
  currency: Currency; removed: boolean; effective_from: string; created_by: number;
};
