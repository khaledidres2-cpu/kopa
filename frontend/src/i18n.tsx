// Arabic / English text. Add every new label here in both languages.
import { createContext, useContext } from 'react';
import { ApiError } from './api';

export type Lang = 'ar' | 'en';

const text = {
  appName: ['Kopa', 'Kopa'],
  previewBanner: ['نسخة تطوير — بيانات تجريبية فقط، ليست للاستخدام الطبي الفعلي', 'Development build — demo data only, not for clinical use'],
  switchLang: ['English', 'العربية'],
  theme: ['الوضع الداكن', 'Dark mode'],
  signIn: ['تسجيل الدخول', 'Sign in'],
  signOut: ['خروج', 'Sign out'],
  email: ['البريد الإلكتروني', 'Email'],
  password: ['كلمة المرور', 'Password'],
  rooms: ['الغرف والكراسي', 'Rooms and chairs'],
  newRoomName: ['اسم الغرفة الجديدة', 'New room name'],
  addRoom: ['إضافة غرفة', 'Add room'],
  patients: ['المرضى', 'Patients'],
  searchPatients: ['ابحث بالاسم أو رقم الهاتف', 'Search by name or phone'],
  name: ['الاسم', 'Name'],
  phone: ['الهاتف', 'Phone'],
  addPatient: ['إضافة مريض', 'Add patient'],
  possibleDuplicate: ['يوجد مريض مشابه مسجل مسبقاً:', 'A similar patient already exists:'],
  saveAnyway: ['هذا شخص مختلف — احفظ', 'Different person — save'],
  cancel: ['إلغاء', 'Cancel'],
  noPatients: ['لا يوجد مرضى', 'No patients'],
  appointments: ['المواعيد', 'Appointments'],
  patient: ['المريض', 'Patient'],
  room: ['الغرفة', 'Room'],
  doctor: ['الطبيب', 'Doctor'],
  start: ['البداية', 'Start'],
  end: ['النهاية', 'End'],
  clinicTime: ['بتوقيت العيادة', 'clinic time'],
  book: ['حجز', 'Book'],
  errEndBeforeStart: ['وقت النهاية يجب أن يكون بعد وقت البداية. تحقق من التاريخ والساعة.', 'End time must be after the start time. Check the date and hour.'],
  durationHint: ['تُضبط النهاية تلقائياً بعد نصف ساعة من البداية، ويمكنك تغييرها.', 'End is set 30 minutes after start automatically; you can change it.'],
  refresh: ['تحديث', 'Refresh'],
  noAppointments: ['لا توجد مواعيد', 'No appointments'],
  // statuses
  booked: ['محجوز', 'Booked'],
  waiting: ['في الانتظار', 'Waiting'],
  called: ['تم النداء', 'Called'],
  with_doctor: ['مع الطبيب', 'With doctor'],
  reception: ['في الاستقبال', 'At reception'],
  completed: ['مكتمل', 'Completed'],
  cancelled: ['ملغي', 'Cancelled'],
  no_show: ['لم يحضر', 'No show'],
  // roles
  owner: ['المالك', 'Owner'],
  assistant: ['المساعد', 'Assistant'],
  accountant: ['المحاسب', 'Accountant'],
  role_doctor: ['الطبيب', 'Doctor'],
  role_reception: ['الاستقبال', 'Reception'],
  // errors
  errOffline: ['لا يوجد اتصال بالخادم. تحقق من الإنترنت.', 'Cannot reach the server. Check the connection.'],
  errLogin: ['البريد أو كلمة المرور غير صحيحة.', 'Wrong email or password.'],
  errTooMany: ['محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجدداً.', 'Too many attempts. Wait 15 minutes and try again.'],
  errForbidden: ['ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.'],
  errConflict: ['يوجد تعارض: الوقت أو الغرفة أو الطبيب محجوز، أو الخطوة غير مسموحة الآن.', 'Conflict: time, room or doctor is taken, or this step is not allowed now.'],
  errExists: ['موجود مسبقاً.', 'Already exists.'],
  errInvalid: ['تحقق من البيانات المدخلة.', 'Please check the entered data.'],
  errGeneric: ['تعذر إتمام العملية.', 'The operation failed.'],
} as const;

export type TextKey = keyof typeof text;
export type Translate = (key: TextKey) => string;

export function makeTranslate(lang: Lang): Translate {
  return (key) => text[key][lang === 'ar' ? 0 : 1];
}

export function roleLabel(t: Translate, role: string): string {
  const keys: Record<string, TextKey> = {
    owner: 'owner', doctor: 'role_doctor', reception: 'role_reception', assistant: 'assistant', accountant: 'accountant',
  };
  return keys[role] ? t(keys[role]) : role;
}

/** Turn any API error into a friendly message in the current language. */
export function errorMessage(t: Translate, error: unknown, context: 'login' | 'general' = 'general'): string {
  if (!(error instanceof ApiError)) return t('errGeneric');
  switch (error.status) {
    case 0: return t('errOffline');
    case 401: return context === 'login' ? t('errLogin') : t('errGeneric');
    case 429: return t('errTooMany');
    case 403: return t('errForbidden');
    case 409: return t('errConflict');
    case 422: return t('errInvalid');
    default: return t('errGeneric');
  }
}

export const LangContext = createContext<{ lang: Lang; t: Translate }>({ lang: 'ar', t: makeTranslate('ar') });
export const useLang = () => useContext(LangContext);
