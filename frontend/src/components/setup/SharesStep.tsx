import { useEffect, useState } from 'react';
import { api, formatMoney } from '../../api';
import { errorMessage, useLang, pickName } from '../../i18n';
import type { Clinic, CommissionRule, Currency, Service, StaffUser } from '../../types';

type Draft = { kind: 'percent' | 'fixed'; value: string; currency: Currency };
const EMPTY: Draft = { kind: 'percent', value: '', currency: 'SDG' };

export default function SharesStep() {
  const { lang, t } = useLang();
  const [clinic, setClinic] = useState<Clinic | null>(null);
  const [doctors, setDoctors] = useState<StaffUser[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [rules, setRules] = useState<CommissionRule[]>([]);
  const [history, setHistory] = useState<CommissionRule[]>([]);
  const [general, setGeneral] = useState<Record<number, Draft>>({});
  const [override, setOverride] = useState<Record<number, Draft & { service: string }>>({});
  const [showHistory, setShowHistory] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [c, users, s, r, h] = await Promise.all([
        api<Clinic>('clinic'), api<StaffUser[]>('users'), api<Service[]>('services'),
        api<CommissionRule[]>('commissions'), api<CommissionRule[]>('commissions/history'),
      ]);
      setClinic(c);
      setDoctors(users.filter((u) => u.role === 'doctor' && u.active));
      setServices(s);
      setRules(r);
      setHistory(h);
    } catch (e) {
      setError(errorMessage(t, e));
    }
  }
  useEffect(() => { load(); }, []);

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setMessage(t('saved')); await load(); } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  const describe = (r: { kind: string; value: string; currency: Currency }) =>
    r.kind === 'percent' ? `${formatMoney(r.value)}٪` : `${formatMoney(r.value)} ${t(r.currency)}`;
  const serviceName = (id: number | null) => { const s = services.find((x) => x.id === id); return s ? pickName(lang, s.name, s.name_en) : ''; };
  const doctorName = (id: number) => doctors.find((d) => d.id === id)?.full_name ?? `#${id}`;
  const dateFormat = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  const ruleFields = (d: Draft, change: (d: Draft) => void) => (
    <>
      <select value={d.kind} onChange={(e) => change({ ...d, kind: e.target.value as Draft['kind'] })}>
        <option value="percent">{t('percent')}</option>
        <option value="fixed">{t('fixed')}</option>
      </select>
      <input className="num short" required inputMode="decimal" placeholder={t('value')} value={d.value}
        onChange={(e) => change({ ...d, value: e.target.value.replace(/[^\d.]/g, '') })} />
      {d.kind === 'fixed' && (
        <select value={d.currency} onChange={(e) => change({ ...d, currency: e.target.value as Currency })}>
          <option value="SDG">{t('SDG')}</option><option value="USD">{t('USD')}</option>
        </select>
      )}
    </>
  );

  if (!clinic) return error ? <p role="alert" className="alert">{error}</p> : null;

  return (
    <div className="form">
      <p className="muted">{t('sharesIntro')}</p>
      {error && <p role="alert" className="alert">{error}</p>}
      {message && <p className="success">{message}</p>}

      <fieldset>
        <legend>{t('shareBasis')}</legend>
        {(['collected', 'invoiced'] as const).map((basis) => (
          <label key={basis} className="check">
            <input type="radio" name="basis" checked={clinic.commission_basis === basis} disabled={busy}
              onChange={() => run(() => api('clinic/commission-options', { basis, deduct_costs: clinic.commission_deduct_costs }))} />
            {basis === 'collected' ? t('basisCollected') : t('basisInvoiced')}
          </label>
        ))}
        <label className="check">
          <input type="checkbox" checked={clinic.commission_deduct_costs} disabled={busy}
            onChange={(e) => run(() => api('clinic/commission-options', { basis: clinic.commission_basis, deduct_costs: e.target.checked }))} />
          {t('deductCosts')}
        </label>
      </fieldset>

      {doctors.length === 0 && <p className="muted">{t('noDoctors')}</p>}
      {doctors.map((doc) => {
        const current = rules.find((r) => r.doctor_id === doc.id && r.service_id === null);
        const overrides = rules.filter((r) => r.doctor_id === doc.id && r.service_id !== null);
        const g = general[doc.id] ?? EMPTY;
        const o = override[doc.id] ?? { ...EMPTY, service: '' };
        return (
          <fieldset key={doc.id}>
            <legend>{doc.full_name}</legend>
            <form className="row start rule-form" onSubmit={(e) => {
              e.preventDefault();
              run(() => api('commissions', { doctor_id: doc.id, kind: g.kind, value: g.value, currency: g.currency })
                .then(() => setGeneral({ ...general, [doc.id]: EMPTY })));
            }}>
              <span>{t('generalShare')}: <strong className="num">{current ? describe(current) : t('notSet')}</strong></span>
              {ruleFields(g, (d) => setGeneral({ ...general, [doc.id]: d }))}
              <button className="btn small primary" disabled={busy}>{t('save')}</button>
            </form>

            <p className="muted small">{t('serviceOverrides')}</p>
            {overrides.map((r) => (
              <div key={r.id} className="row start">
                <span>{serviceName(r.service_id)}: <strong className="num">{describe(r)}</strong></span>
                <button className="btn small ghost" disabled={busy}
                  onClick={() => run(() => api('commissions/remove-override', { doctor_id: doc.id, service_id: r.service_id }))}>
                  {t('remove')}
                </button>
              </div>
            ))}
            {services.length > 0 && (
              <form className="row start rule-form" onSubmit={(e) => {
                e.preventDefault();
                run(() => api('commissions', { doctor_id: doc.id, service_id: Number(o.service), kind: o.kind, value: o.value, currency: o.currency })
                  .then(() => setOverride({ ...override, [doc.id]: { ...EMPTY, service: '' } })));
              }}>
                <select required value={o.service} onChange={(e) => setOverride({ ...override, [doc.id]: { ...o, service: e.target.value } })}>
                  <option value="">{t('serviceName')}…</option>
                  {services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{pickName(lang, s.name, s.name_en)}</option>)}
                </select>
                {ruleFields(o, (d) => setOverride({ ...override, [doc.id]: { ...o, ...d } }))}
                <button className="btn small" disabled={busy}>{t('addOverride')}</button>
              </form>
            )}
          </fieldset>
        );
      })}

      <button type="button" className="btn ghost" onClick={() => setShowHistory(!showHistory)}>{t('history')}</button>
      {showHistory && (
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {history.map((r) => (
                <tr key={r.id}>
                  <td className="num">{dateFormat.format(new Date(r.effective_from))}</td>
                  <td>{doctorName(r.doctor_id)}</td>
                  <td>{r.service_id ? serviceName(r.service_id) : t('generalShare')}</td>
                  <td className="num">{r.removed ? t('removedOverride') : describe(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
