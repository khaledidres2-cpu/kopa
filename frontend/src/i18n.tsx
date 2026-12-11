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
  // setup wizard / settings
  navSettings: ['الإعدادات', 'Settings'],
  setupTitle: ['تأسيس العيادة', 'Clinic setup'],
  setupIntro: ['خطوات قليلة لتجهيز العيادة. يمكنك تعديل كل شيء لاحقاً من الإعدادات.', 'A few steps to get the clinic ready. Everything can be changed later in Settings.'],
  stepClinic: ['بيانات العيادة', 'Clinic details'],
  stepRooms: ['الغرف والكراسي', 'Rooms and chairs'],
  stepStaff: ['الموظفون', 'Staff'],
  stepServices: ['الخدمات والأسعار', 'Services and prices'],
  stepShares: ['نسب الأطباء', 'Doctor shares'],
  stepPayments: ['طرق الدفع', 'Payment methods'],
  next: ['التالي', 'Next'],
  back: ['السابق', 'Back'],
  saveAndNext: ['حفظ والمتابعة', 'Save and continue'],
  finishSetup: ['إنهاء التأسيس', 'Finish setup'],
  stepOf: ['الخطوة', 'Step'],
  clinicName: ['اسم العيادة', 'Clinic name'],
  address: ['العنوان', 'Address'],
  logo: ['الشعار', 'Logo'],
  logoHint: ['صورة بصيغة شائعة، بحجم أقل من نصف ميجابايت.', 'A common image format, under 0.5 MB.'],
  chooseLogo: ['اختيار صورة الشعار', 'Choose logo image'],
  errLogo: ['الصورة غير مقبولة: يجب أن تكون صورة حقيقية بحجم أقل من نصف ميجابايت.', 'Image not accepted: it must be a real image under 0.5 MB.'],
  workingHours: ['ساعات العمل', 'Working hours'],
  open: ['مفتوح', 'Open'],
  closed: ['مغلق', 'Closed'],
  from: ['من', 'From'],
  to: ['إلى', 'To'],
  day_sat: ['السبت', 'Saturday'], day_sun: ['الأحد', 'Sunday'], day_mon: ['الاثنين', 'Monday'], day_tue: ['الثلاثاء', 'Tuesday'],
  day_wed: ['الأربعاء', 'Wednesday'], day_thu: ['الخميس', 'Thursday'], day_fri: ['الجمعة', 'Friday'],
  currency: ['العملة', 'Currency'],
  baseCurrency: ['العملة الأساسية: الجنيه السوداني', 'Base currency: Sudanese pound'],
  usdEnabled: ['السماح بالتسعير بالدولار', 'Allow pricing in US dollars'],
  usdRate: ['سعر الدولار بالجنيه', 'Dollar rate in pounds'],
  usdRateHint: ['يُحفظ السعر مع كل فاتورة، فلا تتغير الفواتير القديمة عند تعديله.', 'The rate is stored with each invoice, so old invoices never change.'],
  SDG: ['جنيه', 'SDG'],
  USD: ['دولار', 'USD'],
  errHours: ['تحقق من ساعات العمل: وقت البداية يجب أن يكون قبل النهاية.', 'Check working hours: opening must be before closing.'],
  errRate: ['أدخل سعر الدولار، أو ألغِ التسعير بالدولار.', 'Enter the dollar rate, or turn off dollar pricing.'],
  // services
  serviceName: ['الخدمة', 'Service'],
  category: ['التصنيف', 'Category'],
  price: ['السعر', 'Price'],
  cost: ['تكلفة المعمل والمواد', 'Lab and materials cost'],
  addService: ['إضافة خدمة', 'Add service'],
  noServices: ['لا توجد خدمات بعد.', 'No services yet.'],
  importExcel: ['استيراد من ملف إكسل', 'Import from Excel'],
  downloadTemplate: ['تنزيل نموذج الملف', 'Download template'],
  excelHint: ['نزّل النموذج واملأه، ثم ارفعه. إذا وُجد خطأ في أي سطر لن يُحفظ شيء، وستظهر الأسطر التي تحتاج تصحيحاً. الخدمة الموجودة بنفس الاسم يُحدَّث سعرها.', 'Download the template, fill it in, then upload it. If any row has a problem nothing is saved and the rows to fix are listed. A service with the same name gets its price updated.'],
  importDone: ['تم الاستيراد: خدمات جديدة', 'Imported: new services'],
  importUpdated: ['خدمات محدّثة', 'updated services'],
  importRow: ['السطر', 'Row'],
  'problem.price': ['السعر أو التكلفة ليست رقماً صحيحاً', 'price or cost is not a valid number'],
  'problem.name': ['اسم الخدمة فارغ أو طويل جداً', 'service name is empty or too long'],
  'problem.repeated': ['الخدمة مكررة في الملف', 'service repeated in the file'],
  'problem.currency': ['العملة يجب أن تكون جنيه أو دولار', 'currency must be SDG or USD'],
  errImportFile: ['تعذر قراءة الملف. استخدم النموذج، وتأكد أن فيه عمودي الخدمة والسعر.', 'Could not read the file. Use the template and make sure it has Service and Price columns.'],
  activeLabel: ['مفعّلة', 'Active'],
  // shares
  sharesIntro: ['يضبطها المالك فقط. أي تغيير يسري على العلاجات الجديدة فقط، ويُسجَّل في السجل. يُحسب النصيب فعلياً في مرحلة المال.', 'Owner only. A change applies to new treatments only and is recorded. Shares are calculated in the finance phase.'],
  shareBasis: ['أساس الحساب', 'Calculation basis'],
  basisCollected: ['المبلغ المحصّل فعلاً', 'Amount actually collected'],
  basisInvoiced: ['قيمة الفاتورة', 'Invoice value'],
  deductCosts: ['خصم تكلفة المعمل والمواد قبل حساب النسبة', 'Deduct lab and materials cost before the share'],
  generalShare: ['النسبة العامة', 'General share'],
  percent: ['نسبة مئوية', 'Percentage'],
  fixed: ['مبلغ ثابت', 'Fixed amount'],
  value: ['القيمة', 'Value'],
  notSet: ['غير محددة', 'Not set'],
  serviceOverrides: ['نسب خاصة لخدمات معينة', 'Special shares for specific services'],
  addOverride: ['إضافة نسبة خاصة', 'Add special share'],
  remove: ['إزالة', 'Remove'],
  edit: ['تعديل', 'Edit'],
  noDoctors: ['أضف الأطباء أولاً من خطوة الموظفين.', 'Add doctors first in the Staff step.'],
  history: ['سجل التغييرات', 'Change history'],
  removedOverride: ['أُزيلت النسبة الخاصة', 'Special share removed'],
  addPaymentMethod: ['إضافة طريقة دفع', 'Add payment method'],
  methodName: ['اسم طريقة الدفع', 'Payment method name'],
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
