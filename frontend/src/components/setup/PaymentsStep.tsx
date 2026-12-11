import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { PaymentMethod } from '../../types';

export default function PaymentsStep() {
  const { t } = useLang();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [name, setName] = useState('');
  const [isTransfer, setIsTransfer] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setMethods(await api<PaymentMethod[]>('payment-methods')); } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => { load(); }, []);

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await action(); await load(); } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? t('errExists') : errorMessage(t, e));
    } finally { setBusy(false); }
  }

  return (
    <div className="form">
      {error && <p role="alert" className="alert">{error}</p>}
      <p className="muted small">{t('paymentRulesNote')}</p>
      <div className="grid">
        {methods.map((m) => {
          const save = (changes: Partial<PaymentMethod>) => run(() => api(`payment-methods/${m.id}`, { ...m, ...changes }));
          return (
            <div key={m.id} className={`tile ${m.active ? '' : 'dimmed'}`}>
              <label className="check"><input type="checkbox" checked={m.active} disabled={busy} onChange={() => save({ active: !m.active })} /><strong>{m.name}</strong></label>
              <label className="check small"><input type="checkbox" checked={m.requires_receipt} disabled={busy} onChange={() => save({ requires_receipt: !m.requires_receipt })} />{t('requiresReceipt')}</label>
              <label className="check small"><input type="checkbox" checked={m.requires_reference} disabled={busy} onChange={() => save({ requires_reference: !m.requires_reference })} />{t('requiresReference')}</label>
            </div>
          );
        })}
      </div>
      <form className="form inline" onSubmit={(e) => { e.preventDefault(); run(() => api('payment-methods', { name, requires_receipt: isTransfer, requires_reference: isTransfer }).then(() => setName(''))); }}>
        <label>{t('methodName')}<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={isTransfer} onChange={(e) => setIsTransfer(e.target.checked)} />{t('requiresReceipt')}</label>
        <button className="btn primary" disabled={busy}>{t('addPaymentMethod')}</button>
      </form>
      <TaxSettings />
    </div>
  );
}

type Tax = { enabled: boolean; rate: string; name: string; number: string };

/** Tax on invoices and quotes: off unless the clinic turns it on. Old invoices keep the rate they used. */
function TaxSettings() {
  const { t } = useLang();
  const [tax, setTax] = useState<Tax | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api<Tax>('clinic/tax').then(setTax).catch(() => {}); }, []);
  if (!tax) return null;
  return (
    <form className="tile tax-tile" onSubmit={async (e) => {
      e.preventDefault(); setMsg(''); setError('');
      try { setTax(await api<Tax>('clinic/tax', { ...tax, rate: tax.rate || '0' })); setMsg(t('saved')); } catch (err) { setError(errorMessage(t, err)); }
    }}>
      <strong>{t('taxTitle')}</strong>
      <label className="check"><input type="checkbox" checked={tax.enabled} onChange={(e) => setTax({ ...tax, enabled: e.target.checked })} />{t('taxEnable')}</label>
      {tax.enabled && <div className="row start">
        <label>{t('taxName')}<input maxLength={40} value={tax.name} placeholder={t('taxNamePh')} onChange={(e) => setTax({ ...tax, name: e.target.value })} /></label>
        <label>{t('taxRate')}<input className="num short" inputMode="decimal" value={tax.rate} onChange={(e) => setTax({ ...tax, rate: e.target.value.replace(/[^\d.]/g, '') })} /></label>
        <label>{t('taxNumber')}<input maxLength={60} value={tax.number} onChange={(e) => setTax({ ...tax, number: e.target.value })} /></label>
      </div>}
      <p className="muted small">{t('taxHint')}</p>
      {error && <p className="alert">{error}</p>}{msg && <p className="success">{msg}</p>}
      <button className="btn">{t('save')}</button>
    </form>
  );
}
