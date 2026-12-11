import { useEffect, useState } from 'react';
import { useLang } from '../i18n';

/** When a new version is published, every open screen learns about it (checked on return to the window
 * and every 15 minutes) and offers a one-click update, so no account keeps running an old copy. */
export default function UpdateNotice({ signedIn }: { signedIn: boolean }) {
  const { t } = useLang();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const hadController = !!navigator.serviceWorker.controller;
    const onChange = () => {
      if (!hadController) return;             // first install, nothing old was running
      if (!signedIn) window.location.reload(); // nothing to lose on the sign-in screen
      else setReady(true);
    };
    const check = () => navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    navigator.serviceWorker.addEventListener('controllerchange', onChange);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(check, 15 * 60 * 1000);
    check();
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [signedIn]);
  if (!ready) return null;
  return (
    <p className="sub-banner update-banner" role="status">
      {t('updateReady')} <button className="btn small primary" onClick={() => window.location.reload()}>{t('updateNow')}</button>
    </p>
  );
}
