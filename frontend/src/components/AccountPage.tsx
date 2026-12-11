import { useState } from 'react';
import { api, ApiError } from '../api';
import { errorMessage, roleLabel, useLang } from '../i18n';
import type { Me } from '../types';

export default function AccountPage({ me }: { me: Me }) {
  const { t } = useLang();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      await api('me/password', { current_password: current, new_password: next });
      setCurrent(''); setNext('');
      setMessage(t('saved'));
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? t('errCurrentPassword') : errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h2>{t('navAccount')}</h2>
      <p>{me.full_name || me.email} · {roleLabel(t, me.role)}</p>
      <p className="muted num">{me.email}</p>
      <h2>{t('changePassword')}</h2>
      {error && <p role="alert" className="alert">{error}</p>}
      {message && <p className="success">{message}</p>}
      <form className="form" onSubmit={submit}>
        <label>{t('currentPassword')}
          <input required type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label>{t('newPassword')}
          <input required minLength={8} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <button className="btn primary" disabled={busy}>{t('save')}</button>
      </form>
    </section>
  );
}
