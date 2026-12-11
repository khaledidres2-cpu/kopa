import { useEffect, useState } from 'react';
import { api, ApiError, readFileAsDataUrl } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { Clinic, Hours } from '../../types';

const DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];

type Props = { saveLabel: string; onSaved: () => void };

export default function ClinicStep({ saveLabel, onSaved }: Props) {
  const { t } = useLang();
  const [clinic, setClinic] = useState<Clinic | null>(null);
  const [logoVersion, setLogoVersion] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<Clinic>('clinic').then(setClinic).catch((e) => setError(errorMessage(t, e))); }, []);
  if (!clinic) return error ? <p role="alert" className="alert">{error}</p> : null;

  const setHours = (day: string, value: [string, string] | null) =>
    setClinic({ ...clinic, working_hours: { ...clinic.working_hours, [day]: value } as Hours });

  async function uploadLogo(file: File | undefined) {
    if (!file) return;
    setError('');
    try {
      await api('clinic/logo', { data_url: await readFileAsDataUrl(file) });
      setClinic({ ...clinic!, has_logo: true });
      setLogoVersion((v) => v + 1);
    } catch (e) {
      setError(e instanceof ApiError && (e.status === 413 || e.status === 422) ? t('errLogo') : errorMessage(t, e));
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const hours = clinic!.working_hours;
    if (DAYS.some((d) => hours[d] && hours[d]![0] >= hours[d]![1])) { setError(t('errHours')); return; }
    if (clinic!.usd_enabled && !clinic!.usd_rate) { setError(t('errRate')); return; }
    setBusy(true); setError('');
    try {
      setClinic(await api<Clinic>('clinic', {
        name: clinic!.name, address: clinic!.address, phone: clinic!.phone, working_hours: hours,
        usd_enabled: clinic!.usd_enabled, usd_rate: clinic!.usd_enabled ? clinic!.usd_rate : null,
        default_visit_minutes: clinic!.default_visit_minutes,
      }));
      onSaved();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={save}>
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="form inline">
        <label>{t('clinicName')}
          <input required minLength={2} maxLength={150} value={clinic.name} onChange={(e) => setClinic({ ...clinic, name: e.target.value })} />
        </label>
        <label>{t('phone')}
          <input type="tel" maxLength={60} value={clinic.phone} onChange={(e) => setClinic({ ...clinic, phone: e.target.value })} />
        </label>
        <label className="wide">{t('address')}
          <input maxLength={300} value={clinic.address} onChange={(e) => setClinic({ ...clinic, address: e.target.value })} />
        </label>
      </div>

      <fieldset>
        <legend>{t('logo')}</legend>
        <div className="row start">
          {clinic.has_logo && <img className="logo-preview" src={`/api/clinic/logo?v=${logoVersion}`} alt={t('logo')} />}
          <label className="btn">
            {t('chooseLogo')}
            <input className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => uploadLogo(e.target.files?.[0])} />
          </label>
          <span className="muted small">{t('logoHint')}</span>
        </div>
      </fieldset>

      <fieldset>
        <legend>{t('workingHours')}</legend>
        <div className="hours">
          {DAYS.map((day) => {
            const span = clinic.working_hours[day];
            return (
              <div key={day} className="hours-row">
                <strong>{t(`day_${day}` as TextKey)}</strong>
                <label className="check">
                  <input type="checkbox" checked={!!span} onChange={(e) => setHours(day, e.target.checked ? ['09:00', '17:00'] : null)} />
                  {span ? t('isOpen') : t('closed')}
                </label>
                {span && (
                  <>
                    <label className="inline-label">{t('from')}<input type="time" value={span[0]} onChange={(e) => setHours(day, [e.target.value, span[1]])} /></label>
                    <label className="inline-label">{t('to')}<input type="time" value={span[1]} onChange={(e) => setHours(day, [span[0], e.target.value])} /></label>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </fieldset>

      <label className="narrow-field">{t('defaultVisitMinutes')}
        <input className="num" type="number" min={5} max={240} step={5} required value={clinic.default_visit_minutes}
          onChange={(e) => setClinic({ ...clinic, default_visit_minutes: Number(e.target.value) })} />
        <span className="muted small">{t('defaultVisitHint')}</span>
      </label>

      <fieldset>
        <legend>{t('currency')}</legend>
        <p className="muted">{t('baseCurrency')}</p>
        <label className="check">
          <input type="checkbox" checked={clinic.usd_enabled} onChange={(e) => setClinic({ ...clinic, usd_enabled: e.target.checked })} />
          {t('usdEnabled')}
        </label>
        {clinic.usd_enabled && (
          <label className="narrow-field">{t('usdRate')}
            <input className="num" inputMode="decimal" required value={clinic.usd_rate ?? ''}
              onChange={(e) => setClinic({ ...clinic, usd_rate: e.target.value.replace(/[^\d.]/g, '') || null })} />
            <span className="muted small">{t('usdRateHint')}</span>
          </label>
        )}
      </fieldset>

      <div className="row"><button className="btn primary" disabled={busy}>{saveLabel}</button></div>
    </form>
  );
}
