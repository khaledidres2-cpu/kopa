import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import { useLang } from '../../i18n';
import { fill, loadTemplates, waUrl } from '../../lib/whatsapp';
import { Modal } from '../calendar/Dialogs';

type Props = {
  phone: string; kind: 'reminder' | 'recall' | 'balance' | 'rating' | 'lead' | 'booking' | 'general';
  vars: Record<string, string | number | undefined>; patientId?: number; leadId?: number; label?: string; small?: boolean;
  onSent?: () => void;
};

/** Shows the ready message (editable), then opens WhatsApp with it and records that the person was contacted. */
export default function WhatsAppButton({ phone, kind, vars, patientId, leadId, label, small, onSent }: Props) {
  const { t } = useLang();
  const [text, setText] = useState<string | null>(null);
  const [country, setCountry] = useState('249');
  const [error, setError] = useState('');
  if (!phone) return null;
  async function open() {
    setError('');
    try {
      const tpl = await loadTemplates();
      setCountry(tpl.country_code);
      setText(fill(tpl.templates[kind] ?? '', vars));
    } catch { setError(t('errOffline')); }
  }
  function send() {
    window.open(waUrl(phone, country, text ?? ''), '_blank', 'noopener');
    api('contacts', { patient_id: patientId ?? null, lead_id: leadId ?? null, purpose: kind === 'lead' ? 'lead' : kind, channel: 'whatsapp' }).catch(() => {});
    setText(null); onSent?.();
  }
  return (
    <>
      <button type="button" className={`btn wa ${small ? 'small' : ''}`} onClick={open} title={t('waSend')}>
        <MessageCircle size={small ? 14 : 16} /> {label ?? t('waSend')}
      </button>
      {error && <span className="alert small">{error}</span>}
      {text !== null && (
        <Modal title={t('waSend')} onClose={() => setText(null)}>
          <div className="form">
            <p className="muted small">{t('waTo')}: <span className="num" dir="ltr">{phone}</span></p>
            <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
            <p className="muted small">{t('waHint')}</p>
            <div className="row"><button className="btn wa" onClick={send}><MessageCircle size={16} /> {t('waOpen')}</button></div>
          </div>
        </Modal>
      )}
    </>
  );
}
