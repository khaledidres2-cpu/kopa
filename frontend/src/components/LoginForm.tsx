import { useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang } from '../i18n';

export default function LoginForm({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const { t } = useLang();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('login', { email, password });
      setPassword('');
      await onSignedIn();
    } catch (e) {
      setError(errorMessage(t, e, 'login'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card login">
      <img src="/logo.jpeg" alt="Kopa" />
      <h1>{t('signIn')}</h1>
      {error && <p role="alert" className="alert">{error}</p>}
      <form onSubmit={submit} className="form">
        <label>
          {t('email')}
          <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          {t('password')}
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn primary" disabled={busy}>{t('signIn')}</button>
      </form>
    </section>
  );
}
