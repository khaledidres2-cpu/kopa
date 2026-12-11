import { useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { Me, Room } from '../../types';
import RoomsPanel from '../RoomsPanel';
import UsersPage from '../UsersPage';
import ClinicStep from './ClinicStep';
import ServicesStep from './ServicesStep';
import SharesStep from './SharesStep';
import PaymentsStep from './PaymentsStep';
import DisplayStep from './DisplayStep';

const WIZARD_STEPS: TextKey[] = ['stepClinic', 'stepRooms', 'stepStaff', 'stepServices', 'stepShares', 'stepPayments'];
// Settings also holds options that are not needed to open the clinic.
const SETTINGS_STEPS: TextKey[] = [...WIZARD_STEPS, 'stepDisplay'];

type Props = {
  me: Me;
  rooms: Room[];
  mode: 'wizard' | 'settings';
  onRoomsChanged: () => Promise<void>;
  onFinished: () => Promise<void>;
};

/** The same six sections serve as a first-time wizard and, afterwards, as the Settings page. */
export default function SetupPage({ me, rooms, mode, onRoomsChanged, onFinished }: Props) {
  const { t } = useLang();
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wizard = mode === 'wizard';
  const STEPS = wizard ? WIZARD_STEPS : SETTINGS_STEPS;
  const last = step === STEPS.length - 1;

  async function finish() {
    setBusy(true); setError('');
    try { await api('clinic/setup-complete', {}); await onFinished(); } catch (e) { setError(errorMessage(t, e)); } finally { setBusy(false); }
  }

  const content = [
    <ClinicStep key="clinic" saveLabel={wizard ? t('saveAndNext') : t('save')} onSaved={() => wizard && setStep(1)} />,
    <RoomsPanel key="rooms" rooms={rooms} canAdd onChanged={onRoomsChanged} />,
    <UsersPage key="staff" myEmail={me.email} />,
    <ServicesStep key="services" />,
    <SharesStep key="shares" />,
    <PaymentsStep key="payments" />,
    <DisplayStep key="display" />,
  ][step];

  return (
    <section className="card">
      <h1>{wizard ? t('setupTitle') : t('navSettings')}</h1>
      {wizard && <p className="muted">{t('setupIntro')}</p>}

      <ol className={wizard ? 'steps' : 'tabs'} role={wizard ? undefined : 'tablist'}>
        {STEPS.map((key, i) => (
          <li key={key}>
            <button type="button" role={wizard ? undefined : 'tab'} aria-selected={i === step}
              className={`${i === step ? 'current' : ''} ${wizard && i < step ? 'done' : ''}`} onClick={() => setStep(i)}>
              {wizard && <span className="step-number num">{i + 1}</span>}
              {t(key)}
            </button>
          </li>
        ))}
      </ol>

      {wizard && <h2>{t('stepOf')} {step + 1} / {STEPS.length} — {t(STEPS[step])}</h2>}
      <div className="step-body">{content}</div>

      {error && <p role="alert" className="alert">{error}</p>}
      {wizard && (
        <div className="row wizard-nav">
          <button className="btn ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>{t('back')}</button>
          {last ? (
            <button className="btn primary" disabled={busy} onClick={finish}>{t('finishSetup')}</button>
          ) : (
            step > 0 && <button className="btn primary" onClick={() => setStep(step + 1)}>{t('next')}</button>
          )}
        </div>
      )}
    </section>
  );
}
