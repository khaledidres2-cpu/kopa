import { useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me } from '../../types';
import { Modal } from '../calendar/Dialogs';
import WhatsAppButton from './WhatsAppButton';

/** After a visit: a QR the patient scans on the spot, or the same link by WhatsApp. */
export default function RatingDialog({ me, appointmentId, patient, onClose }: {
  me: Me; appointmentId: number; patient: { id: number; name: string; phone?: string }; onClose: () => void;
}) {
  const { t } = useLang();
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [phone, setPhone] = useState(patient.phone ?? '');
  useEffect(() => { if (!phone) api<{ phone: string }>(`patients/${patient.id}`).then((p) => setPhone(p.phone)).catch(() => {}); }, [patient.id]);
  useEffect(() => {
    api<{ token: string }>(`appointments/${appointmentId}/rating-link`, {}).then((r) => setLink(`${window.location.origin}/rate/${r.token}`))
      .catch((e) => setError(errorMessage(t, e)));
  }, [appointmentId]);
  return (
    <Modal title={`${t('crmAskRating')} — ${patient.name}`} onClose={onClose}>
      {error && <p className="alert">{error}</p>}
      {link && (
        <div className="form rating-dialog">
          <p className="muted small">{t('crmRatingScan')}</p>
          <div className="qr big" dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 1 }) }} />
          {phone && <WhatsAppButton phone={phone} kind="rating" vars={{ name: patient.name.split(' ')[0], clinic: me.clinic, link }} patientId={patient.id} />}
        </div>
      )}
    </Modal>
  );
}
