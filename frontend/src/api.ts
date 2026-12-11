// Small client for the Kopa API. Cookies carry the session.
// Today's essentials are copied on this device so the day stays visible without internet (see lib/offline.ts).
import { clearCopy, isCacheable, markOffline, markOnline, readCopy, saveCopy } from './lib/offline';

export class ApiError extends Error {
  constructor(public status: number, public detail: unknown) {
    super(`API error ${status}`);
  }
}

export async function api<T>(path: string, body?: object): Promise<T> {
  const options: RequestInit =
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const isRead = body === undefined;
  let response: Response | null = null;
  try {
    response = await fetch('/api/' + path, options);
  } catch {
    response = null; // no connection at all
  }
  // 502-504: the hosting proxy could not reach the API (asleep or unreachable) — same as no connection.
  if (response === null || [502, 503, 504].includes(response.status)) {
    const copy = isRead && isCacheable(path) ? readCopy(path) : null;
    markOffline(copy?.at);
    if (copy) return copy.data as T;
    throw new ApiError(0, 'offline');
  }
  markOnline();
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) clearCopy(); // signed out or session ended: drop the copy
    throw new ApiError(response.status, data?.detail ?? null);
  }
  if (isRead && isCacheable(path)) saveCopy(path, data);
  return data as T;
}

/** Download a file from the API (e.g. the Excel template) and save it in the browser. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const response = await fetch('/api/' + path).catch(() => { throw new ApiError(0, 'offline'); });
  if (!response.ok) throw new ApiError(response.status, null);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** Read a chosen file as a base64 data URL (for logo and Excel uploads). */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Money with Western digits and grouping, e.g. 15,000.00 */
export function formatMoney(value: string | number): string {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value));
}

/** Upload a file with extra form fields (multipart). */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/' + path, { method: 'POST', body: form });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.detail ?? null);
  return data as T;
}
