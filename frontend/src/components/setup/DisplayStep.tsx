import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';

type Settings = { active: boolean; show_first_name: boolean; token?: string };

/** Settings → Waiting screen: privacy option and the secret TV link (shown once, revocable). */
export default function DisplayStep() {
  const { t } = useLang();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<Settings>('clinic/display').then(setSettings).catch((e) => setError(errorMessage(t, e))); }, []);

  async function run(path: string, body: object = {}) {
    setBusy(true); setError(''); setCopied(false);
    try {
      const result = await api<Settings>(path, body);
      setSettings(result);
      if (result.token) setLink(`${window.location.origin}/display/${result.token}`);
      else if (!result.active) setLink('');
    } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  if (!settings) return error ? <p role="alert" className="alert">{error}</p> : null;
  return (
    <div className="form">
      <p className="muted">{t('displayIntro')}</p>
      {error && <p role="alert" className="alert">{error}</p>}
      <label className="check">
        <input type="checkbox" checked={settings.show_first_name} disabled={busy}
          onChange={(e) => { setSettings({ ...settings, show_first_name: e.target.checked }); run('clinic/display', { show_first_name: e.target.checked }); }} />
        {t('showFirstName')}
      </label>
      <fieldset>
        <legend>{t('stepDisplay')}</legend>
        {link ? (
          <>
            <p className="success">{t('linkShownOnce')}</p>
            <div className="row start rule-form">
              <input className="num link-box" readOnly value={link} onFocus={(e) => e.target.select()} />
              <button className="btn small" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true))}>{copied ? t('copied') : t('copy')}</button>
              <a className="btn small primary" href={link} target="_blank" rel="noopener">{t('openScreen')}</a>
            </div>
          </>
        ) : <p className="muted">{settings.active ? t('linkActive') : t('linkNone')}</p>}
        <div className="row start">
          <button className="btn primary" disabled={busy} onClick={() => run('clinic/display/link')}>{settings.active ? t('newLink') : t('createLink')}</button>
          {settings.active && <button className="btn ghost" disabled={busy} onClick={() => run('clinic/display/revoke')}>{t('revokeLink')}</button>}
        </div>
      </fieldset>
    </div>
  );
}
