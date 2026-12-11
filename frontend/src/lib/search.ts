// Local search helpers (no server request per keystroke). Mirrors the server's normalisation.
const VARIANTS: Record<string, string> = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ة': 'ه', 'ى': 'ي', 'ؤ': 'و', 'ئ': 'ي' };
const TASHKEEL = /[ً-ٰٟـ]/g; // diacritics + tatweel
const DIGITS = /[٠-٩۰-۹]/g;
const AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';

export function normalize(text: string): string {
  return text.replace(TASHKEEL, '').replace(/[أإآٱةىؤئ]/g, (c) => VARIANTS[c] ?? c)
    .replace(DIGITS, (d) => String(AR.includes(d) ? AR.indexOf(d) : FA.indexOf(d)))
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Every word of the query must appear somewhere in the text (any order). */
export function matches(haystack: string, query: string): boolean {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = normalize(haystack);
  return words.every((w) => hay.includes(w));
}

/** Split text into parts, marking the parts that match query words (diacritics-insensitive). */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const words = normalize(query).split(' ').filter((w) => w.length > 0);
  if (!words.length || !text) return [{ text, hit: false }];
  // map each normalised character back to the original index
  const map: number[] = [];
  let norm = '';
  for (let i = 0; i < text.length; i++) {
    const n = normalize(text[i]);
    if (text[i] === ' ') { norm += ' '; map.push(i); continue; }
    for (const ch of n) { norm += ch; map.push(i); }
  }
  const hit = new Array(text.length).fill(false);
  for (const w of words) {
    let from = 0;
    for (let at = norm.indexOf(w, from); at >= 0; at = norm.indexOf(w, from)) {
      for (let k = at; k < at + w.length; k++) hit[map[k]] = true;
      from = at + w.length;
    }
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hit[i]) last.text += text[i]; else parts.push({ text: text[i], hit: hit[i] });
  }
  return parts;
}

/** 0..1 similarity of two names (for "this may already exist" warnings). */
export function similarity(a: string, b: string): number {
  const x = normalize(a), y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.85;
  const grams = (s: string) => { const g = new Set<string>(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
  const gx = grams(x), gy = grams(y);
  let common = 0;
  gx.forEach((g) => { if (gy.has(g)) common++; });
  return (2 * common) / (gx.size + gy.size || 1);
}
