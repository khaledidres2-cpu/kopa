import { useEffect, useState } from 'react';
import { ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import { type Line, LinesTable, type ScheduleRow, ScheduleTable, SignaturePad } from './shared';

type PublicQuoteData = { code: string; title: string; lines: Line[]; subtotal: string; discount: string; tax_rate?: string; tax_amount?: string; total: string; valid_until: string | null;
  schedule: ScheduleRow[]; status: string; signed_at: string | null; signer_name: string; clinic: string; clinic_phone: string;
  clinic_address: string; patient_name: string };

/** The page a patient opens from the private link: read the quote, sign with a finger. No sign-in, no medical data. */
export default function PublicQuote({ token }: { token: string }) {
  const { t } = useLang();
  const [q, setQ] = useState<PublicQuoteData | null>(null);
  const [missing, setMissing] = useState(false);
  const [name, setName] = useState('');
  const [sig, setSig] = useState('');
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`/api/public/quote/${encodeURIComponent(token)}`).then(async (r) => {
      if (!r.ok) { setMissing(true); return; }
      setQ(await r.json());
    }).catch(() => setMissing(true));
  }, [token]);
  async function sign() {
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/public/quote/${encodeURIComponent(token)}/sign`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signer_name: name, signature: sig }) });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new ApiError(r.status, data?.detail ?? null);
      setQ(data);
    } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }
  if (missing) return <main className="page public-quote"><p className="alert">{t('finLinkGone')}</p></main>;
  if (!q) return <main className="page public-quote"><p className="muted">{t('loading')}</p></main>;
  return (
    <main className="page public-quote">
      <header className="pq-head">
        <img src={`/api/public/quote/${encodeURIComponent(token)}/logo`} alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
        <div><h1>{q.clinic}</h1><p className="muted small">{q.clinic_address} {q.clinic_phone && <span className="num">· {q.clinic_phone}</span>}</p></div>
      </header>
      <h2>{t('finQuote')} <span className="num">{q.code}</span></h2>
      <p>{t('finHello').replace('{name}', q.patient_name)} {q.title && <>— {q.title}</>}</p>
      <LinesTable lines={q.lines} subtotal={q.subtotal} discount={q.discount} total={q.total} taxRate={q.tax_rate} taxAmount={q.tax_amount} />
      <ScheduleTable rows={q.schedule} />
      {q.valid_until && <p className="muted small">{t('finValidUntil')} <span className="num">{q.valid_until}</span></p>}
      {q.status === 'signed' ? (
        <p className="success">{t('finThanksSigned')} — {q.signer_name} · <span className="num">{q.signed_at?.slice(0, 10)}</span></p>
      ) : (
        <section className="fin-sign">
          <label>{t('finSignerName')}<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
          <SignaturePad onChange={setSig} />
          <label className="agree-line"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> {t('finAgreeText')}</label>
          {error && <p className="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !agree || !sig || name.trim().length < 2} onClick={sign}>{t('finAgreeSign')}</button>
          <p className="muted small">{t('finSignNote')}</p>
        </section>
      )}
    </main>
  );
}
