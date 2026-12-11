import { useEffect, useState } from 'react';
import { api, ApiError, formatMoney } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { AdminClinic, AdminClinicDetail, Subscription } from '../../types';
import { Modal } from '../calendar/Dialogs';

/** Kopa's own panel at /admin: clinics, owners, subscriptions. Separate sign-in; no patient data. */
export default function AdminApp() {
  const { t } = useLang();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [view, setView] = useState<'clinics' | 'audit' | 'password'>('clinics');
  const [openId, setOpenId] = useState<number | null>(null);

  useEffect(() => { api('admin/me').then(() => setSignedIn(true)).catch(() => setSignedIn(false)); }, []);

  if (signedIn === null) return null;
  if (!signedIn) return <main className="page"><AdminLogin onDone={() => setSignedIn(true)} /></main>;
  return (
    <div className="shell">
      <nav className="sidebar" aria-label={t('adminTitle')}>
        <div className="who"><strong>{t('adminTitle')}</strong></div>
        {(['clinics', 'audit', 'password'] as const).map((v) => (
          <button key={v} className={`nav-item ${view === v ? 'current' : ''}`} aria-current={view === v ? 'page' : undefined}
            onClick={() => { setView(v); setOpenId(null); }}>
            {t(v === 'clinics' ? 'adminClinics' : v === 'audit' ? 'adminAudit' : 'adminPassword')}
          </button>
        ))}
        <button className="nav-item" onClick={async () => { await api('admin/logout', {}).catch(() => {}); setSignedIn(false); }}>{t('signOut')}</button>
      </nav>
      <main className="page">
        {view === 'clinics' && (openId === null
          ? <ClinicList onOpen={setOpenId} />
          : <ClinicDetail id={openId} onBack={() => setOpenId(null)} />)}
        {view === 'audit' && <AuditList />}
        {view === 'password' && <AdminPassword />}
      </main>
    </div>
  );
}

function AdminLogin({ onDone }: { onDone: () => void }) {
  const { t } = useLang();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section className="card login">
      <img src="/logo.jpeg" alt="Kopa" />
      <h1>{t('adminSignIn')}</h1>
      {error && <p role="alert" className="alert">{error}</p>}
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        try { await api('admin/login', { email, password }); onDone(); }
        catch (err) { setError(errorMessage(t, err, 'login')); }
        finally { setBusy(false); setPassword(''); }
      }}>
        <label>{t('email')}<input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>{t('password')}<input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="btn primary" disabled={busy}>{t('signIn')}</button>
      </form>
    </section>
  );
}

function StatusTag({ sub }: { sub: Subscription }) {
  const { t } = useLang();
  return <span className={`status-tag sub-${sub.status}`}>{t(`stStatus_${sub.status}` as TextKey)}</span>;
}

function useDate() {
  const { lang } = useLang();
  return (iso: string | null) => iso ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB',
    { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso.length === 10 ? iso + 'T12:00:00' : iso)) : '—';
}

const storage = (bytes: number) => bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function ClinicList({ onOpen }: { onOpen: (id: number) => void }) {
  const { t } = useLang();
  const fmt = useDate();
  const [clinics, setClinics] = useState<AdminClinic[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const load = () => api<AdminClinic[]>('admin/clinics').then(setClinics).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, []);
  return (
    <section>
      <div className="row"><h1>{t('adminClinics')}</h1><button className="btn primary" onClick={() => setCreating(true)}>+ {t('newClinic')}</button></div>
      <p className="muted small">{t('adminNoPatientData')}</p>
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr>
            <th>{t('clinicName')}</th><th>{t('colStatus')}</th><th>{t('colEnds')}</th><th>{t('colStaff')}</th>
            <th>{t('colPatients')}</th><th>{t('colVisits30')}</th><th>{t('colStorage')}</th><th>{t('colLastActivity')}</th>
          </tr></thead>
          <tbody>{clinics.map((c) => (
            <tr key={c.id}>
              <td><button className="link" onClick={() => onOpen(c.id)}><strong>{c.name}</strong></button>
                {c.plan_name && <div className="muted small">{c.plan_name}</div>}</td>
              <td><StatusTag sub={c.subscription} /></td>
              <td className="num">{c.subscription.ends_on ? fmt(c.subscription.ends_on) : t('noEndDate')}
                {c.subscription.days_left !== null && c.subscription.days_left >= 0 &&
                  <div className="muted small">{t('daysLeft').replace('{n}', String(c.subscription.days_left))}</div>}</td>
              <td className="num">{c.staff}</td><td className="num">{c.patients}</td><td className="num">{c.visits_30d}</td>
              <td className="num">{storage(c.storage_bytes)}</td><td className="num">{fmt(c.last_activity)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {creating && <NewClinicDialog onClose={() => setCreating(false)} onCreated={() => load()} />}
    </section>
  );
}

const CURRENCIES = ['USD', 'SDG', 'AED', 'SAR', 'EGP'];

function OneTimePassword({ email, password }: { email: string; password: string }) {
  const { t } = useLang();
  const [copied, setCopied] = useState(false);
  return (
    <div className="warning">
      <p>{t('oneTimePassword')}</p>
      <p><span className="num">{email}</span></p>
      <p className="row start"><code className="secret num">{password}</code>
        <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true))}>
          {copied ? t('copied') : t('copy')}</button></p>
    </div>
  );
}

function NewClinicDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useLang();
  const [form, setForm] = useState({ name: '', owner_name: '', owner_email: '', trial_days: '30', plan_name: '',
    monthly_price: '', price_currency: 'USD', timezone: 'Africa/Khartoum' });
  const [result, setResult] = useState<{ owner_email: string; temporary_password: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  if (result) {
    return (
      <Modal title={t('newClinic')} onClose={onClose}>
        <OneTimePassword email={result.owner_email} password={result.temporary_password} />
        <button className="btn primary" onClick={onClose}>{t('done')}</button>
      </Modal>
    );
  }
  return (
    <Modal title={t('newClinic')} onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        try {
          setResult(await api('admin/clinics', { ...form, trial_days: Number(form.trial_days),
            monthly_price: form.monthly_price === '' ? null : form.monthly_price }));
          onCreated();
        } catch (err) { setError(errorMessage(t, err)); } finally { setBusy(false); }
      }}>
        {error && <p role="alert" className="alert">{error}</p>}
        <div className="form inline">
          <label>{t('clinicName')} *<input required minLength={2} maxLength={150} value={form.name} onChange={set('name')} /></label>
          <label>{t('timezoneLabel')}
            <select value={form.timezone} onChange={set('timezone')}>
              {['Africa/Khartoum', 'Asia/Dubai', 'Asia/Riyadh', 'Africa/Cairo'].map((z) => <option key={z} value={z}>{z}</option>)}
            </select></label>
          <label>{t('ownerName')} *<input required minLength={2} maxLength={150} value={form.owner_name} onChange={set('owner_name')} /></label>
          <label>{t('ownerEmail')} *<input type="email" required value={form.owner_email} onChange={set('owner_email')} /></label>
          <label>{t('trialDays')}<input type="number" min={0} max={365} value={form.trial_days} onChange={set('trial_days')} /></label>
          <label>{t('planName')}<input maxLength={80} value={form.plan_name} onChange={set('plan_name')} /></label>
          <label>{t('monthlyPrice')}<input type="number" min={0} step="0.01" value={form.monthly_price} onChange={set('monthly_price')} /></label>
          <label>{t('currency')}<select value={form.price_currency} onChange={set('price_currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        <div className="row start">
          <button className="btn primary" disabled={busy}>{t('createClinic')}</button>
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

function ClinicDetail({ id, onBack }: { id: number; onBack: () => void }) {
  const { t } = useLang();
  const fmt = useDate();
  const [c, setC] = useState<AdminClinicDetail | null>(null);
  const [form, setForm] = useState({ name: '', plan_name: '', trial_ends_on: '', paid_until: '', monthly_price: '', price_currency: 'USD', admin_notes: '' });
  const today = new Date().toISOString().slice(0, 10);
  const [pay, setPay] = useState({ amount: '', currency: 'USD', paid_on: today, covers_until: '', method: '', reference: '', note: '' });
  const [reason, setReason] = useState('');
  const [temp, setTemp] = useState<{ owner_email: string; temporary_password: string } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const show = (d: AdminClinicDetail) => {
    setC(d);
    setForm({ name: d.name, plan_name: d.plan_name, trial_ends_on: d.trial_ends_on ?? '', paid_until: d.paid_until ?? '',
      monthly_price: d.monthly_price ?? '', price_currency: d.price_currency, admin_notes: d.admin_notes });
    setPay((p) => ({ ...p, currency: d.price_currency, amount: p.amount || (d.monthly_price ?? '') }));
  };
  useEffect(() => { api<AdminClinicDetail>(`admin/clinics/${id}`).then(show).catch((e) => setError(errorMessage(t, e))); }, [id]);
  async function run(path: string, body: object, done?: string) {
    setBusy(true); setError(''); setMessage('');
    try { show(await api<AdminClinicDetail>(path, body)); if (done) setMessage(done); }
    catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }
  if (!c) return error ? <p role="alert" className="alert">{error}</p> : null;
  const setF = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const setP = (k: keyof typeof pay) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setPay({ ...pay, [k]: e.target.value });

  return (
    <section className="stack">
      <div className="row start"><button className="btn ghost small" onClick={onBack}>← {t('backToList')}</button></div>
      <div className="row"><h1>{c.name}</h1><StatusTag sub={c.subscription} /></div>
      <p className="muted small num">{t('colStaff')}: {c.staff} · {t('colPatients')}: {c.patients} · {t('colVisits30')}: {c.visits_30d} · {t('colStorage')}: {storage(c.storage_bytes)}</p>
      {message && <p role="status" className="ok">{message}</p>}
      {error && <p role="alert" className="alert">{error}</p>}

      <form className="card form" onSubmit={(e) => { e.preventDefault(); run(`admin/clinics/${id}`, {
        ...form, trial_ends_on: form.trial_ends_on || null, paid_until: form.paid_until || null,
        monthly_price: form.monthly_price === '' ? null : form.monthly_price }, t('saved')); }}>
        <h2>{t('subscriptionSection')}</h2>
        <p className="muted small">{t('datesOnlyWarn')}</p>
        <div className="form inline">
          <label>{t('clinicName')}<input required minLength={2} value={form.name} onChange={setF('name')} /></label>
          <label>{t('planName')}<input maxLength={80} value={form.plan_name} onChange={setF('plan_name')} /></label>
          <label>{t('trialEndsOn')}<input type="date" value={form.trial_ends_on} onChange={setF('trial_ends_on')} /></label>
          <label>{t('paidUntil')}<input type="date" value={form.paid_until} onChange={setF('paid_until')} /></label>
          <label>{t('monthlyPrice')}<input type="number" min={0} step="0.01" value={form.monthly_price} onChange={setF('monthly_price')} /></label>
          <label>{t('currency')}<select value={form.price_currency} onChange={setF('price_currency')}>{CURRENCIES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="wide">{t('adminNotes')}<textarea rows={2} maxLength={4000} value={form.admin_notes} onChange={setF('admin_notes')} /></label>
        </div>
        <div><button className="btn primary" disabled={busy}>{t('save')}</button></div>
      </form>

      <form className="card form" onSubmit={(e) => { e.preventDefault(); run(`admin/clinics/${id}/payments`, pay, t('saved')); }}>
        <h2>{t('recordPayment')}</h2>
        <p className="muted small">{t('paymentExtends')}</p>
        <div className="form inline">
          <label>{t('amount')} *<input type="number" required min={0.01} step="0.01" value={pay.amount} onChange={setP('amount')} /></label>
          <label>{t('currency')}<select value={pay.currency} onChange={setP('currency')}>{CURRENCIES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>{t('paidOn')} *<input type="date" required value={pay.paid_on} onChange={setP('paid_on')} /></label>
          <label>{t('coversUntil')} *<input type="date" required value={pay.covers_until} onChange={setP('covers_until')} /></label>
          <label>{t('method')}<input maxLength={80} value={pay.method} onChange={setP('method')} /></label>
          <label>{t('reference')}<input maxLength={120} value={pay.reference} onChange={setP('reference')} /></label>
        </div>
        <div><button className="btn primary" disabled={busy}>{t('recordPayment')}</button></div>
        {c.payments.length > 0 && (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{t('paidOn')}</th><th>{t('amount')}</th><th>{t('coversUntil')}</th><th>{t('method')}</th><th>{t('reference')}</th></tr></thead>
            <tbody>{c.payments.map((p) => (
              <tr key={p.id}><td className="num">{fmt(p.paid_on)}</td><td className="num">{formatMoney(p.amount)} {p.currency}</td>
                <td className="num">{fmt(p.covers_until)}</td><td>{p.method}</td><td className="num">{p.reference}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </form>

      <div className="card stack">
        <h2>{t('owners')}</h2>
        {temp && <OneTimePassword email={temp.owner_email} password={temp.temporary_password} />}
        {c.owners.map((o) => (
          <div key={o.id} className="row start">
            <strong>{o.full_name}</strong><span className="num muted">{o.email}</span>
            <button className="btn small" disabled={busy} onClick={async () => {
              setBusy(true); setError('');
              try { setTemp(await api(`admin/clinics/${id}/owner-password`, { user_id: o.id })); }
              catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
            }}>{t('resetOwnerPassword')}</button>
          </div>
        ))}
      </div>

      <div className="card stack">
        <p className="muted small">{t('suspendWarn')}</p>
        {c.active ? (
          <form className="row start rule-form" onSubmit={(e) => { e.preventDefault(); run(`admin/clinics/${id}/suspend`, { reason }); }}>
            <input placeholder={t('suspendReason')} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            <button className="btn danger" disabled={busy}>{t('suspendClinic')}</button>
          </form>
        ) : (
          <div className="row start">
            {c.suspended_reason && <span className="muted">{t('suspendReason')}: {c.suspended_reason}</span>}
            <button className="btn primary" disabled={busy} onClick={() => run(`admin/clinics/${id}/activate`, {})}>{t('activateClinic')}</button>
          </div>
        )}
      </div>
    </section>
  );
}

function AuditList() {
  const { t } = useLang();
  const fmt = useDate();
  const [rows, setRows] = useState<{ id: number; at: string; admin: string | null; clinic: string | null; action: string; details: string }[]>([]);
  useEffect(() => { api<typeof rows>('admin/audit').then(setRows).catch(() => {}); }, []);
  return (
    <section>
      <h1>{t('adminAudit')}</h1>
      <div className="table-wrap"><table className="table">
        <tbody>{rows.map((r) => (
          <tr key={r.id}><td className="num">{fmt(r.at)} {new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td>
            <td className="num">{r.admin}</td><td>{r.clinic}</td><td><code>{r.action}</code></td><td className="small muted">{r.details}</td></tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

function AdminPassword() {
  const { t } = useLang();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  return (
    <section className="card form narrow">
      <h1>{t('adminPassword')}</h1>
      {message && <p role="status" className="ok">{message}</p>}
      {error && <p role="alert" className="alert">{error}</p>}
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); setError(''); setMessage('');
        try { await api('admin/password', { current_password: current, new_password: next }); setMessage(t('saved')); setCurrent(''); setNext(''); }
        catch (err) { setError(err instanceof ApiError && err.status === 422 ? t('newPasswordMin12') : errorMessage(t, err)); }
      }}>
        <label>{t('currentPassword')}<input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
        <label>{t('newPasswordMin12')}<input type="password" required minLength={12} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
        <button className="btn primary">{t('save')}</button>
      </form>
    </section>
  );
}
