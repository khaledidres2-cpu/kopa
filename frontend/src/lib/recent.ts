// Recent records and favourites, kept per person on this device (names only — no medical data). Wiped on sign-out.
const readSetting = (k: string, fallback: string) => { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } };
const saveSetting = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export type RecentItem = { kind: 'patient' | 'lab'; id: number; label: string; sub?: string };
const key = (userId: number, what: 'recent' | 'fav') => `kopa.${what}.${userId}`;

function read(userId: number, what: 'recent' | 'fav'): RecentItem[] {
  try { return JSON.parse(readSetting(key(userId, what), '[]')) as RecentItem[]; } catch { return []; }
}
export const recentItems = (userId: number) => read(userId, 'recent');
export const favourites = (userId: number) => read(userId, 'fav');

export function remember(userId: number, item: RecentItem) {
  const rest = read(userId, 'recent').filter((x) => !(x.kind === item.kind && x.id === item.id));
  saveSetting(key(userId, 'recent'), JSON.stringify([item, ...rest].slice(0, 8)));
}
export function toggleFavourite(userId: number, item: RecentItem): boolean {
  const list = read(userId, 'fav');
  const has = list.some((x) => x.kind === item.kind && x.id === item.id);
  saveSetting(key(userId, 'fav'), JSON.stringify(has ? list.filter((x) => !(x.kind === item.kind && x.id === item.id)) : [item, ...list].slice(0, 12)));
  return !has;
}
export function clearRecent(userId: number) {
  try { localStorage.removeItem(key(userId, 'recent')); localStorage.removeItem(key(userId, 'fav')); } catch { /* storage blocked */ }
}
