import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { errorMessage, useLang } from '../i18n';
import { dropItem, flushOutbox, matchExistingPatient, retryWith, useConnection, useOutbox, type OutboxItem } from '../lib/offline';
import type { Me, Patient } from '../types';

const send = (path: string, body: object) => api<{ id?: number }>(path, body);

/** Top bar: "no connection" notice + the list of things saved on this device waiting to be sent. */
export default function OfflineBar({ me, onSent }: { me: Me; onSent: () => void }) {
  const { lang, t } = useLang();
  const { offline, dataFrom } = useConnection();
  const items = useOutbox();
  const [open, setOpen] = useState(false);
  const waiting = items.filter((i) => i.state === 'pending').length;
  const needsYou = items.length - waiting;

  async function sendNow() {
    const before = items.length;
    await flushOutbox(send);
    onSent();
    if (before) setOpen(true);
  }

  // Send when the connection comes back; while offline, check the connection every 20 seconds.
  useEffect(() => {
    if (!offline && waiting > 0) { flushOutbox(send).then(onSent); }
  }, [offline, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!offline && waiting === 0) return;
    const timer = setInterval(() => { api('me').catch(() => {}); }, 20_000);
    const back = () => { api('me').catch(() => {}); };
    window.addEventListener('online', back);
    return () => { clearInterval(timer); window.removeEventListener('online', back); };
  }, [offline, waiting]);

  if (!offline && items.length === 0) return null;
  const time = dataFrom ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB',
    { timeZone: me.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(dataFrom)) : null;

  return (
    <div className={`offline-bar ${offline ? 'is-offline' : ''}`} role="status">
      <div className="row">
        <p>
          {offline && <strong>{t('offlineTitle')} </strong>}
          {offline && (time ? t('offlineCopy').replace('{time}', time) : t('offlineNoCopy'))}
          {offline && ' '}{offline && t('offlineSaving')}
        </p>
        {items.length > 0 && (
          <button className={`btn small ${needsYou ? 'warn' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            {needsYou ? t('outboxNeedsYou').replace('{n}', String(needsYou)) : t('outboxWaiting').replace('{n}', String(items.length))}
          </button>
        )}
      </div>
      {open && items.length > 0 && (
        <div className="outbox">
          <p className="muted small">{t('outboxTitle')}</p>
          <ul>{items.map((item) => <OutboxRow key={item.id} item={item} items={items} />)}</ul>
          {!offline && waiting > 0 && <button className="btn small primary" onClick={sendNow}>{t('outboxSendNow')}</button>}
        </div>
      )}
    </div>
  );
}

function OutboxRow({ item, items }: { item: OutboxItem; items: OutboxItem[] }) {
  const { t } = useLang();
  const detail = item.detail as { code?: string; matches?: Patient[] } | undefined;
  const waitsForPatient = item.patientRef && items.some((i) => i.id === item.patientRef);
  return (
    <li>
      <div className="row start">
        <span className="tag">{t(item.kind === 'patient' ? 'outboxPatient' : item.kind === 'lab_order' ? 'outboxLab' : item.kind === 'note' ? 'outboxNote' : 'outboxAppointment')}</span>
        <strong>{item.label}</strong>
        <span className="muted small">
          {item.state === 'pending' && (waitsForPatient ? t('outboxAfterPatient') : t('outboxPending'))}
          {item.state === 'failed' && errorMessage(t, new ApiError(422, item.detail))}
        </span>
        <button className="btn small ghost" onClick={() => dropItem(item.id)}>{t('delete')}</button>
      </div>
      {item.state === 'decide' && detail?.code === 'possible_duplicate' && item.kind === 'lab_order' && (
        <div className="warning">
          <p>{t('labDuplicate')}</p>
          <button className="btn small" onClick={() => retryWith(item.id, { confirm_duplicate: true })}>{t('saveAnyway')}</button>
        </div>
      )}
      {item.state === 'decide' && detail?.code === 'possible_duplicate' && item.kind !== 'lab_order' && (
        <div className="warning">
          <p>{t('possibleDuplicate')}</p>
          <ul className="pick-list">{(detail.matches ?? []).map((p) => (
            <li key={p.id}><button type="button" onClick={() => matchExistingPatient(item.id, p.id)}>
              {t('outboxSamePatient')}: {p.name} · <span className="num">{p.phone}</span></button></li>
          ))}</ul>
          <button className="btn small" onClick={() => retryWith(item.id, { confirm_not_duplicate: true })}>{t('saveAnyway')}</button>
        </div>
      )}
      {item.state === 'decide' && detail?.code === 'time_taken' && (
        <div className="warning">
          <p>{t('overlapTitle')}</p>
          <button className="btn small" onClick={() => retryWith(item.id, { allow_overlap: true })}>{t('bookAnyway')}</button>
        </div>
      )}
      {item.state === 'decide' && detail?.code !== 'possible_duplicate' && detail?.code !== 'time_taken' && (
        <p className="alert small">{errorMessage(t, new ApiError(409, item.detail))}</p>
      )}
    </li>
  );
}
