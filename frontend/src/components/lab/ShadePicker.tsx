import { useLang } from '../../i18n';
import { SHADES } from './labMeta';

/** Visual shade guide: tap swatches (several allowed, e.g. cervical/body/incisal), or type for other systems. */
export default function ShadePicker({ system, shades, onChange, disabled }: {
  system: string; shades: string[]; onChange: (system: string, shades: string[]) => void; disabled?: boolean;
}) {
  const { t } = useLang();
  const guide = SHADES[system];
  const toggle = (code: string) => onChange(system, shades.includes(code) ? shades.filter((s) => s !== code) : [...shades, code].slice(0, 6));
  return (
    <fieldset className="shade-picker" disabled={disabled}>
      <legend>{t('labShade')}</legend>
      <div className="row start">
        <select aria-label={t('labShadeSystem')} value={system} onChange={(e) => onChange(e.target.value, [])}>
          <option value="vita_classic">{t('shade_vita_classic')}</option>
          <option value="vita_3d">{t('shade_vita_3d')}</option>
          <option value="other">{t('shade_other')}</option>
        </select>
        {shades.length > 0 && <span className="shade-chosen">{shades.map((s, i) => <span key={s} className="num chip on">{i + 1}. {s}</span>)}</span>}
      </div>
      {guide ? (
        <div className="shade-grid" role="group" aria-label={t('labShade')}>
          {guide.map((s) => {
            const on = shades.includes(s.code);
            return (
              <button key={s.code} type="button" aria-pressed={on} className={`shade${on ? ' on' : ''}`} onClick={() => toggle(s.code)}
                title={s.code}>
                <span className="tab" style={{ background: `linear-gradient(180deg, ${s.color}, ${s.color} 70%, #fff8)` }} />
                <span className="num">{s.code}</span>{on && <span className="order num">{shades.indexOf(s.code) + 1}</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <input aria-label={t('labShade')} placeholder={t('labShadeOther')} value={shades.join(', ')}
          onChange={(e) => onChange(system, e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 6))} />
      )}
      <p className="muted small">{t('labShadeHint')}</p>
    </fieldset>
  );
}
