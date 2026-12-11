// Calendar maths in the clinic's timezone (e.g. Khartoum), whatever the device is set to.
// Dates are plain "YYYY-MM-DD" strings so no browser timezone can shift them.

export const WEEK_DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;
const WEEKDAY_INDEX: Record<string, number> = { Sat: 0, Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6 };

/** Clinic-local date and minutes-after-midnight of a UTC instant. */
export function zoned(iso: string | Date, tz: string): { date: string; minutes: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    weekday: 'short', hourCycle: 'h23',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute),
           weekday: WEEKDAY_INDEX[parts.weekday] };
}

export const todayIn = (tz: string) => zoned(new Date(), tz).date;

function toUtcDate(d: string) { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)); }
function fromUtcDate(x: Date) { return x.toISOString().slice(0, 10); }

export const addDays = (d: string, n: number) => { const x = toUtcDate(d); x.setUTCDate(x.getUTCDate() + n); return fromUtcDate(x); };
/** Index in WEEK_DAYS (week starts Saturday). */
export const weekdayOf = (d: string) => (toUtcDate(d).getUTCDay() + 1) % 7;
export const startOfWeek = (d: string) => addDays(d, -weekdayOf(d));
export const startOfMonth = (d: string) => d.slice(0, 8) + '01';
export const addMonths = (d: string, n: number) => {
  const x = toUtcDate(startOfMonth(d)); x.setUTCMonth(x.getUTCMonth() + n); return fromUtcDate(x);
};
/** 6 weeks covering the month of d, starting on a Saturday. */
export const monthGridStart = (d: string) => startOfWeek(startOfMonth(d));

export const minutesToHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const hhmmToMinutes = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

/** A local "YYYY-MM-DDTHH:MM" value (sent to the API, read there as clinic time). */
export const localValue = (date: string, minutes: number) => `${date}T${minutesToHHMM(minutes)}`;
export const isoToLocalValue = (iso: string, tz: string) => { const z = zoned(iso, tz); return localValue(z.date, z.minutes); };

export function formatDay(d: string, lang: 'ar' | 'en', options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { ...options, timeZone: 'UTC' }).format(toUtcDate(d));
}
