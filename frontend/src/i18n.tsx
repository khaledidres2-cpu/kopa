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
  // navigation
  navHome: ['الرئيسية', 'Home'],
  navUsers: ['الموظفون', 'Staff'],
  navPermissions: ['الصلاحيات', 'Permissions'],
  navAccount: ['حسابي', 'My account'],
  // staff
  staff: ['الموظفون', 'Staff'],
  addStaff: ['إضافة موظف', 'Add staff member'],
  fullName: ['الاسم الكامل', 'Full name'],
  role: ['الدور', 'Role'],
  tempPassword: ['كلمة مرور مؤقتة (٨ أحرف على الأقل)', 'Temporary password (at least 8 characters)'],
  active: ['نشط', 'Active'],
  inactive: ['موقوف', 'Disabled'],
  disable: ['إيقاف', 'Disable'],
  enable: ['تفعيل', 'Enable'],
  defaultAssistant: ['المساعد الافتراضي', 'Default assistant'],
  none: ['بدون', 'None'],
  resetPassword: ['تعيين كلمة مرور جديدة', 'Set new password'],
  newPassword: ['كلمة المرور الجديدة', 'New password'],
  save: ['حفظ', 'Save'],
  saved: ['تم الحفظ.', 'Saved.'],
  you: ['أنت', 'you'],
  staffHint: ['أعطِ الموظف بريده وكلمة المرور المؤقتة، واطلب منه تغييرها من "حسابي" بعد أول دخول.', 'Give the staff member their email and temporary password, and ask them to change it under "My account" after first sign-in.'],
  // permissions
  permissionsTitle: ['صلاحيات الأدوار', 'Role permissions'],
  permissionsHint: ['المالك يملك كل الصلاحيات دائماً. إدارة الموظفين والصلاحيات للمالك فقط. الطبيب والمساعد يريان مرضاهم ومواعيدهم فقط.', 'The owner always has everything. Staff and permission management is owner-only. Doctors and assistants only see their own patients and appointments.'],
  permission: ['الصلاحية', 'Permission'],
  'perm.patients.view': ['عرض المرضى والبحث', 'View and search patients'],
  'perm.patients.create': ['تسجيل مرضى جدد', 'Register new patients'],
  'perm.appointments.view': ['عرض المواعيد', 'View appointments'],
  'perm.appointments.book': ['حجز المواعيد', 'Book appointments'],
  'perm.appointments.flow': ['تسجيل الوصول والنداء والإلغاء والإكمال', 'Check-in, call, cancel and complete visits'],
  'perm.audit.view': ['عرض سجل النشاط', 'View activity log'],
  // account
  changePassword: ['تغيير كلمة المرور', 'Change password'],
  currentPassword: ['كلمة المرور الحالية', 'Current password'],
  errCurrentPassword: ['كلمة المرور الحالية غير صحيحة، أو الجديدة أقصر من ٨ أحرف.', 'Current password is wrong, or the new one is shorter than 8 characters.'],
  // booking
  assistantAuto: ['تلقائي (مساعد الطبيب)', "Automatic (doctor's assistant)"],
  noAssistant: ['بدون مساعد', 'No assistant'],
  errEmailUsed: ['هذا البريد مستخدم مسبقاً.', 'This email is already in use.'],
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
  role_owner: ['المالك', 'Owner'],
  role_assistant: ['المساعد', 'Assistant'],
  role_accountant: ['المحاسب', 'Accountant'],
  role_reception: ['الاستقبال', 'Reception'],
  // errors
  errOffline: ['لا يوجد اتصال بالخادم. تحقق من الإنترنت.', 'Cannot reach the server. Check the connection.'],
  errLogin: ['البريد أو كلمة المرور غير صحيحة.', 'Wrong email or password.'],
  errTooMany: ['محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجدداً.', 'Too many attempts. Wait 15 minutes and try again.'],
  errSiteConfig: ['تعذر الدخول: عنوان الموقع غير مضبوط في إعدادات الخادم. تواصل مع الدعم الفني.', 'Sign-in blocked: the site address is not configured on the server. Contact support.'],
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
    case 403: return context === 'login' ? t('errSiteConfig') : t('errForbidden');
    case 409: return t('errConflict');
    case 422: return t('errInvalid');
    default: return t('errGeneric');
  }
}

export const LangContext = createContext<{ lang: Lang; t: Translate }>({ lang: 'ar', t: makeTranslate('ar') });
export const useLang = () => useContext(LangContext);
