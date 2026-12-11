// Small client for the Kopa API. Cookies carry the session; nothing is stored in localStorage.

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
  let response: Response;
  try {
    response = await fetch('/api/' + path, options);
  } catch {
    throw new ApiError(0, 'offline'); // no connection at all
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.detail ?? null);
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
