// Working without internet.
//
// 1. A small copy of TODAY's data (session, rooms, doctors, today's visits, allergy flags) is kept on this
//    device for the signed-in person only, so the day's list stays visible when the connection drops.
//    It is wiped on sign-out or when another person signs in on the same device.
// 2. A new patient or booking made while offline goes into an "outbox" on this device and is sent when the
//    connection returns. Anything the server questions (possible duplicate, time overlap) waits for a person.

import { useSyncExternalStore } from 'react';

const CACHE_KEY = 'kopa.cache';
const DAY_MS = 24 * 60 * 60 * 1000;

type CacheEntry = { at: number; data: unknown };
type CacheStore = { owner: number | null; entries: Record<string, CacheEntry> };

function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: work without a copy */ }
}
function remove(key: string) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

/** Only today's essentials are copied; nothing else (no patient files, no search results). */
export function isCacheable(path: string): boolean {
  if (/^(me|rooms|doctors|assistants|patients\/allergy-flags|appointments\/stale)$/.test(path)) return true;
  const m = /^appointments\?date_from=(\d{4}-\d{2}-\d{2})&date_to=(\d{4}-\d{2}-\d{2})$/.exec(path);
  return !!m && Date.parse(m[2]) - Date.parse(m[1]) === DAY_MS; // a single day only
}

export function saveCopy(path: string, data: unknown) {
  const store = read<CacheStore>(CACHE_KEY, { owner: null, entries: {} });
  if (path === 'me') {
    const id = (data as { id?: number }).id ?? null;
    if (store.owner !== id) { store.owner = id; store.entries = {}; } // another person on this device
  }
  if (store.owner === null) return;
  const now = Date.now();
  for (const [key, entry] of Object.entries(store.entries)) if (now - entry.at > DAY_MS) delete store.entries[key];
  store.entries[path] = { at: now, data };
  write(CACHE_KEY, store);
}

export function readCopy(path: string): CacheEntry | null {
  const store = read<CacheStore>(CACHE_KEY, { owner: null, entries: {} });
  const entry = store.entries[path];
  return entry && Date.now() - entry.at <= DAY_MS ? entry : null;
}

export function clearCopy() { remove(CACHE_KEY); }

// ---- connection state (shown as a bar at the top) ----

type Connection = { offline: boolean; dataFrom: number | null };
let connection: Connection = { offline: false, dataFrom: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function markOnline() {
  if (!connection.offline) return;
  connection = { offline: false, dataFrom: null };
  emit();
}
export function markOffline(copyTime?: number) {
  const dataFrom = copyTime === undefined ? connection.dataFrom
    : Math.min(connection.dataFrom ?? copyTime, copyTime);
  if (connection.offline && dataFrom === connection.dataFrom) return;
  connection = { offline: true, dataFrom };
  emit();
}
export function useConnection(): Connection {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => connection);
}

// ---- outbox ----

export type OutboxItem = {
  id: string;
  kind: 'patient' | 'appointment' | 'lab_order' | 'note';
  label: string; // shown in the list, e.g. patient name / time
  body: Record<string, unknown>;
  patientRef?: string; // appointment for a patient that is itself still in the outbox
  createdAt: number;
  state: 'pending' | 'decide' | 'failed';
  detail?: unknown; // server answer when it needs a decision or failed
};

let outboxOwner: number | null = null;
let outbox: OutboxItem[] = [];
const outboxKey = (owner: number) => `kopa.outbox.${owner}`;

export function setOutboxOwner(owner: number | null) {
  outboxOwner = owner;
  outbox = owner === null ? [] : read<OutboxItem[]>(outboxKey(owner), []);
  emit();
}
function saveOutbox() {
  if (outboxOwner !== null) write(outboxKey(outboxOwner), outbox);
  outbox = [...outbox];
  emit();
}
export function useOutbox(): OutboxItem[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => outbox);
}
export function outboxCount() { return outbox.length; }
export function clearOutbox() {
  if (outboxOwner !== null) remove(outboxKey(outboxOwner));
  outbox = [];
  emit();
}

export function queue(item: Omit<OutboxItem, 'id' | 'createdAt' | 'state'>): OutboxItem {
  const full: OutboxItem = { ...item, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: Date.now(), state: 'pending' };
  outbox.push(full);
  saveOutbox();
  return full;
}
export function dropItem(id: string) {
  // A patient removed from the outbox takes its waiting bookings with it.
  outbox = outbox.filter((i) => i.id !== id && i.patientRef !== id);
  saveOutbox();
}
/** Send again after a person decided (e.g. "not a duplicate" or "book despite the overlap"). */
export function retryWith(id: string, extra: Record<string, unknown>) {
  outbox = outbox.map((i) => (i.id === id ? { ...i, body: { ...i.body, ...extra }, state: 'pending', detail: undefined } : i));
  saveOutbox();
}
/** The queued new patient is really an existing one: book with that patient and drop the new record. */
export function matchExistingPatient(id: string, patientId: number) {
  outbox = outbox
    .filter((i) => i.id !== id)
    .map((i) => (i.patientRef === id ? { ...i, patientRef: undefined, body: { ...i.body, patient_id: patientId } } : i));
  saveOutbox();
}

type Sender = (path: string, body: object) => Promise<{ id?: number }>;
type SendError = { status: number; detail: unknown };
let flushing = false;

/** Send what is waiting, oldest first. Stops at the first connection failure. */
export async function flushOutbox(send: Sender): Promise<void> {
  if (flushing || outbox.length === 0) return;
  flushing = true;
  try {
    for (const item of [...outbox]) {
      const current = outbox.find((i) => i.id === item.id);
      if (!current || current.state !== 'pending' || current.patientRef) continue;
      try {
        const path = current.kind === 'patient' ? 'patients' : current.kind === 'lab_order' ? 'lab/orders'
          : current.kind === 'note' ? `patients/${current.body.patient_id}/notes` : 'appointments';
        const result = await send(path, current.body);
        outbox = outbox
          .filter((i) => i.id !== current.id)
          .map((i) => (i.patientRef === current.id && result.id
            ? { ...i, patientRef: undefined, body: { ...i.body, patient_id: result.id } } : i));
        saveOutbox();
      } catch (e) {
        const err = e as SendError;
        if (err.status === 0) break; // still offline: try later
        outbox = outbox.map((i) => (i.id === current.id ? { ...i, state: err.status === 409 ? 'decide' : 'failed', detail: err.detail } : i));
        saveOutbox();
      }
    }
  } finally {
    flushing = false;
  }
}
