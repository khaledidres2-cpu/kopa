// Ready WhatsApp messages: Kopa fills the clinic's template and opens wa.me; a person presses send in their own
// WhatsApp. Nothing is sent automatically (no paid WhatsApp Business API during the trial).
import { api } from '../api';

export type Templates = { templates: Record<string, string>; country_code: string };
let cache: Promise<Templates> | null = null;
export const loadTemplates = (fresh = false) => {
  if (!cache || fresh) cache = api<Templates>('messages/templates').catch((e) => { cache = null; throw e; });
  return cache;
};

const ARABIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';
/** Same rule as the server (routers/crm.py wa_number). */
export function waNumber(phone: string, country: string): string {
  let d = (phone || '').replace(/[٠-٩۰-۹]/g, (c) => String(ARABIC.indexOf(c) >= 0 ? ARABIC.indexOf(c) : PERSIAN.indexOf(c))).replace(/\D/g, '');
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith(country)) return d;
  if (d.startsWith('0')) return country + d.slice(1);
  return d.length <= 9 ? country + d : d;
}

export function fill(template: string, vars: Record<string, string | number | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== '' ? String(vars[k]) : m));
}

export function waUrl(phone: string, country: string, text: string): string {
  return `https://wa.me/${waNumber(phone, country)}?text=${encodeURIComponent(text)}`;
}
