export type Role = 'owner' | 'doctor' | 'reception' | 'assistant' | 'accountant';

export type Permission =
  | 'patients.view' | 'patients.create' | 'patients.edit' | 'patients.medical' | 'patients.medical.edit'
  | 'attachments.upload' | 'clinical.edit' | 'library.edit' | 'appointments.view' | 'appointments.book' | 'appointments.flow' | 'audit.view'
  | 'lab.view' | 'lab.manage' | 'lab.costs' | 'reports.view'
  | 'finance.view' | 'finance.bill' | 'finance.verify' | 'finance.reports' | 'finance.expenses';

export type Me = {
  email: string; full_name: string; role: Role; clinic: string; timezone: string; permissions: Permission[];
  setup_completed: boolean; has_logo: boolean; id: number; room_id: number | null;
  subscription: Subscription | null; // owner only
};
export type Subscription = { status: 'trial' | 'active' | 'expired' | 'suspended'; ends_on: string | null; days_left: number | null; warn: boolean };
export type AdminClinic = {
  id: number; name: string; timezone: string; active: boolean; created_at: string; setup_completed: boolean;
  plan_name: string; trial_ends_on: string | null; paid_until: string | null; monthly_price: string | null;
  price_currency: string; admin_notes: string; suspended_reason: string; subscription: Subscription;
  staff: number; patients: number; visits_30d: number; storage_bytes: number; last_activity: string | null;
};
export type AdminClinicDetail = AdminClinic & {
  owners: { id: number; email: string; full_name: string; active: boolean }[];
  payments: { id: number; amount: string; currency: string; paid_on: string; covers_until: string; method: string; reference: string; note: string }[];
};
export type StaffUser = {
  id: number; email: string; full_name: string; role: Role; active: boolean; default_assistant_id: number | null;
  room_id: number | null;
};
export type Assistant = { id: number; full_name: string };
export type Room = { id: number; name: string };
// outbox_ref: a new patient saved on this device while offline, not yet on the server.
export type Patient = { id: number; name: string; phone: string; outbox_ref?: string };
export type Doctor = { id: number; full_name: string; default_assistant_id: number | null; room_id: number | null };

export type AppointmentStatus =
  | 'booked' | 'waiting' | 'called' | 'with_doctor' | 'reception' | 'completed' | 'cancelled' | 'no_show';

export type Appointment = {
  id: number;
  patient_id: number;
  room_id: number;
  doctor_id: number;
  assistant_id: number | null;
  patient_name?: string;
  queue_number?: number | null;
  queue_order?: number | null;
  called_at?: string | null;
  status_changed_at?: string | null;
  session_started_at?: string | null;
  session_ended_at?: string | null;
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
  default_visit_minutes: number;
};
export type Service = { id: number; name: string; name_en: string; category: string; category_en: string; price: string; currency: Currency; cost: string; active: boolean };
export type PaymentMethod = { id: number; name: string; active: boolean; requires_receipt: boolean; requires_reference: boolean };
export type CommissionRule = {
  id: number; doctor_id: number; service_id: number | null; kind: 'percent' | 'fixed'; value: string;
  currency: Currency; removed: boolean; effective_from: string; created_by: number;
};

export type Severity = 'mild' | 'moderate' | 'severe';
export type Allergy = { id: number; allergen: string; reaction: string; severity: Severity; created_at: string };
export type Medical = { conditions: string[]; medications: string; notes: string; updated_at: string | null; updated_by: number | null; updated_by_name?: string };
export type PatientFile = {
  id: number; name: string; phone: string; gender: '' | 'male' | 'female'; birth_date: string | null; address: string;
  email: string; emergency_name: string; emergency_phone: string; referral_source: string; notes: string;
  created_at: string; can_see_medical: boolean; medical?: Medical; allergies?: Allergy[];
};
export type Attachment = {
  id: number; filename: string; content_type: string; size: number; category: 'xray' | 'photo' | 'report' | 'other';
  note: string; uploaded_by: number; uploaded_at: string;
};
export type Conflict = { id: number; start: string; patient_name: string; same: ('patient' | 'doctor' | 'room' | 'assistant')[] };
