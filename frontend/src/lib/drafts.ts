// Auto-saved drafts on this device, per signed-in person (KOPA Smart Engine: Auto Save + Draft Recovery).
// Wiped on sign-out with everything else the person left on the device.
const PREFIX = 'kopa.draft.';

export function saveDraft(userId: number, key: string, value: unknown) {
  try { localStorage.setItem(`${PREFIX}${userId}.${key}`, JSON.stringify({ at: Date.now(), value })); } catch { /* full/blocked */ }
}
export function loadDraft<T>(userId: number, key: string): { at: number; value: T } | null {
  try { const raw = localStorage.getItem(`${PREFIX}${userId}.${key}`); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function clearDraft(userId: number, key: string) {
  try { localStorage.removeItem(`${PREFIX}${userId}.${key}`); } catch { /* ignore */ }
}
export function clearAllDrafts(userId: number) {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(`${PREFIX}${userId}.`)).forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
