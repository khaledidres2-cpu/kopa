import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { PaymentMethod } from '../../types';

export default function PaymentsStep() {
  const { t } = useLang();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [name, setName] = useState('');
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
      <div className="grid">
        {methods.map((m) => (
          <label key={m.id} className={`tile check ${m.active ? '' : 'dimmed'}`}>
            <input type="checkbox" checked={m.active} disabled={busy}
              onChange={() => run(() => api(`payment-methods/${m.id}`, { name: m.name, active: !m.active }))} />
            {m.name}
          </label>
        ))}
      </div>
      <form className="form inline" onSubmit={(e) => { e.preventDefault(); run(() => api('payment-methods', { name }).then(() => setName(''))); }}>
        <label>{t('methodName')}<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button className="btn primary" disabled={busy}>{t('addPaymentMethod')}</button>
      </form>
    </div>
  );
}
