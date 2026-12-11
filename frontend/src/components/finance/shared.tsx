// Finance building blocks shared by the patient account, the finance page and the public quote page.
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../i18n';

export type Line = { id?: number; description: string; tooth: number | null; qty: number; orig_currency?: string; currency?: string;
  orig_price: string; unit_price: string; amount: string; doctor_id?: number | null; phase?: number };
export type Invoice = { id: number; number: number | null; code: string | null; patient_id: number; patient_name?: string;
  doctor_id: number | null; status: 'draft' | 'issued' | 'void'; usd_rate: string | null; subtotal: string; discount: string;
  discount_reason: string; tax_rate?: string; tax_amount?: string; total: string; paid?: string; remaining?: string; note: string; created_at: string;
  issued_at: string | null; voided_at: string | null; void_reason: string; lines?: Line[];
  payments?: Payment[]; staff?: Record<string, string>; patient_phone?: string };
export type Payment = { id: number; number: number; code: string; kind: 'payment' | 'refund'; patient_id: number; patient_name?: string;
  invoice_id: number | null; installment_id: number | null; method_id: number; method: string; currency: string; amount: string;
  usd_rate: string | null; amount_sdg: string; reference: string; has_receipt: boolean;
  status: 'pending' | 'confirmed' | 'rejected' | 'void'; note: string; created_at: string; by?: string; reject_reason: string; void_reason: string };
export type ScheduleRow = { seq: number; due_date: string | null; amount: string };
export type Quote = { id: number; number: number; code: string; patient_id: number; plan_id: number | null; title: string; lines: Line[];
  subtotal: string; discount: string; tax_rate?: string; tax_amount?: string; total: string; valid_until: string | null; down_payment: string; installments: number;
  interval_days: number; schedule: ScheduleRow[]; status: 'draft' | 'sent' | 'signed' | 'declined' | 'void'; link_active: boolean;
  signer_name: string; signed_at: string | null; signed_via: string; decline_reason: string; void_reason: string;
  signature?: string; patient_name?: string; token?: string; created_at?: string };
export type InstallmentRow = { id: number; quote_id: number; patient_id: number; patient_name?: string; seq: number; due_date: string;
  amount: string; paid: string; state: 'due' | 'overdue' | 'paid' | 'cancelled' };
export type Balance = { invoiced: string; paid: string; pending: string; due: string };

/** 125000.5 → "125,000.50" with Latin digits in both languages (numbers line up and copy cleanly). */
export function useMoney() {
  const { t } = useLang();
  const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return (v: string | number | null | undefined, currency = 'SDG') => `${nf.format(Number(v ?? 0))} ${t(currency as 'SDG')}`;
}

/** Same arithmetic as the server (schedule() in routers/finance.py), for the live calculator. */
export function schedulePreview(total: number, down: number, count: number, every: number, first?: string): ScheduleRow[] {
  const out: ScheduleRow[] = [];
  const cents = (x: number) => Math.round(x * 100) / 100;
  if (down > 0) out.push({ seq: 0, due_date: null, amount: cents(down).toFixed(2) });
  if (count > 0) {
    const rest = cents(total - down);
    const each = cents(rest / count);
    const start = first ? new Date(first + 'T12:00:00') : new Date(Date.now() + every * 86400000);
    for (let i = 0; i < count; i++) {
      const d = new Date(start.getTime() + every * i * 86400000);
      out.push({ seq: i + 1, due_date: d.toISOString().slice(0, 10), amount: (i < count - 1 ? each : cents(rest - each * (count - 1))).toFixed(2) });
    }
  }
  return out;
}

/** Draw-with-finger signature box. Calls onChange with a PNG data URL (or '' when cleared). */
export function SignaturePad({ onChange }: { onChange: (png: string) => void }) {
  const { t } = useLang();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  useEffect(() => {
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio; c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1f3a';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  return (
    <div className="sign-pad">
      <canvas ref={canvas} aria-label={t('signHere')}
        onPointerDown={(e) => { canvas.current!.setPointerCapture(e.pointerId); drawing.current = true; const c = canvas.current!.getContext('2d')!; const [x, y] = pos(e); c.beginPath(); c.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const c = canvas.current!.getContext('2d')!; const [x, y] = pos(e); c.lineTo(x, y); c.stroke(); }}
        onPointerUp={() => { drawing.current = false; onChange(canvas.current!.toDataURL('image/png')); }} />
      <button type="button" className="btn ghost small" onClick={() => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); onChange(''); }}>{t('clearSignature')}</button>
    </div>
  );
}

/** Lines + totals table used on screen, in print and on the public quote page. */
export function LinesTable({ lines, subtotal, discount, total, taxRate, taxAmount }: { lines: Line[]; subtotal: string; discount: string; total: string; taxRate?: string; taxAmount?: string }) {
  const { t } = useLang();
  const money = useMoney();
  return (
    <table className="fin-lines">
      <thead><tr><th>{t('finItem')}</th><th>{t('finTooth')}</th><th className="num">{t('finQty')}</th><th className="num">{t('finPrice')}</th><th className="num">{t('finAmount')}</th></tr></thead>
      <tbody>{lines.map((l, i) => (
        <tr key={i}><td>{l.description}{(l.orig_currency ?? l.currency) === 'USD' && <span className="muted small"> ({l.orig_price} {t('USD')})</span>}</td>
          <td className="num">{l.tooth ?? ''}</td><td className="num">{l.qty}</td><td className="num">{money(l.unit_price)}</td><td className="num">{money(l.amount)}</td></tr>
      ))}</tbody>
      <tfoot>
        {Number(discount) > 0 && <><tr><td colSpan={4}>{t('finSubtotal')}</td><td className="num">{money(subtotal)}</td></tr>
          <tr><td colSpan={4}>{t('finDiscount')}</td><td className="num">− {money(discount)}</td></tr></>}
        {Number(taxAmount) > 0 && <tr><td colSpan={4}>{t('taxLine')} (<span className="num">{Number(taxRate)}%</span>)</td><td className="num">{money(taxAmount)}</td></tr>}
        <tr className="total"><td colSpan={4}>{t('finTotal')}</td><td className="num">{money(total)}</td></tr>
      </tfoot>
    </table>
  );
}

export function ScheduleTable({ rows }: { rows: ScheduleRow[] }) {
  const { t } = useLang();
  const money = useMoney();
  if (!rows.length) return null;
  return (
    <table className="fin-lines schedule">
      <thead><tr><th>{t('finInstallment')}</th><th>{t('finDue')}</th><th className="num">{t('finAmount')}</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.seq}><td>{r.seq === 0 ? t('finDownPayment') : `${t('finInstallment')} ${r.seq}`}</td>
          <td className="num">{r.due_date ?? t('finOnSigning')}</td><td className="num">{money(r.amount)}</td></tr>
      ))}</tbody>
    </table>
  );
}

export function useStatusLabel() {
  const { t } = useLang();
  return (kind: 'inv' | 'pay' | 'quote' | 'inst', status: string) => t(`fin_${kind}_${status}` as never);
}

/** A stored instant shown as the clinic's calendar day (YYYY-MM-DD). */
export function localDay(iso: string | null | undefined, tz: string): string {
  return iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: tz }) : '';
}
