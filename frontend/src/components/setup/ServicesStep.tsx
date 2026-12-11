import { useEffect, useState } from 'react';
import { api, ApiError, downloadFile, formatMoney, readFileAsDataUrl } from '../../api';
import { errorMessage, pickName, useLang, type TextKey } from '../../i18n';
import type { Clinic, Currency, Service } from '../../types';

type Draft = { name: string; name_en: string; category: string; category_en: string; price: string; currency: Currency; cost: string };
const EMPTY: Draft = { name: '', name_en: '', category: '', category_en: '', price: '', currency: 'SDG', cost: '' };
type RowError = { row: number; problem: string };

export default function ServicesStep() {
  const { t, lang } = useLang();
  const [services, setServices] = useState<Service[]>([]);
  const [usdEnabled, setUsdEnabled] = useState(true);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<number | null>(null);
  const [edit, setEdit] = useState<Draft>(EMPTY);
  const [rowErrors, setRowErrors] = useState<RowError[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setServices(await api<Service[]>('services')); } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => {
    load();
    api<Clinic>('clinic').then((c) => setUsdEnabled(c.usd_enabled)).catch(() => {});
  }, []);

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError(''); setMessage(''); setRowErrors([]);
    try { await action(); await load(); } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? t('errExists') : errorMessage(t, e));
    } finally { setBusy(false); }
  }

  const body = (d: Draft, active = true) => ({ ...d, price: d.price || '0', cost: d.cost || '0', active });

  async function importFile(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError(''); setMessage(''); setRowErrors([]);
    try {
      const result = await api<{ created: number; updated: number }>('services/import', { file_base64: await readFileAsDataUrl(file) });
      setMessage(`${t('importDone')}: ${result.created} · ${t('importUpdated')}: ${result.updated}`);
      await load();
    } catch (e) {
      const detail = e instanceof ApiError ? (e.detail as { code?: string; errors?: RowError[] }) : null;
      if (detail?.code === 'row_errors') setRowErrors(detail.errors ?? []);
      else setError(e instanceof ApiError && (e.status === 422 || e.status === 413) ? t('errImportFile') : errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  const currencySelect = (value: Currency, onChange: (c: Currency) => void) => (
    <select value={value} onChange={(e) => onChange(e.target.value as Currency)}>
      <option value="SDG">{t('SDG')}</option>
      {(usdEnabled || value === 'USD') && <option value="USD">{t('USD')}</option>}
    </select>
  );
  const money = (value: string, onChange: (v: string) => void, required = false) => (
    <input className="num" inputMode="decimal" required={required} value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} />
  );

  return (
    <div className="form">
      {error && <p role="alert" className="alert">{error}</p>}
      {message && <p className="success">{message}</p>}

      <form className="form inline" onSubmit={(e) => { e.preventDefault(); run(() => api('services', body(draft)).then(() => setDraft({ ...EMPTY, currency: draft.currency, category: draft.category, category_en: draft.category_en }))); }}>
        <label>{t('serviceName')}<input required maxLength={150} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label>{t('serviceNameEn')}<input maxLength={150} dir="ltr" value={draft.name_en} onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} /></label>
        <label>{t('category')}<input maxLength={80} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} /></label>
        <label>{t('categoryEn')}<input maxLength={80} dir="ltr" value={draft.category_en} onChange={(e) => setDraft({ ...draft, category_en: e.target.value })} /></label>
        <label>{t('price')}{money(draft.price, (v) => setDraft({ ...draft, price: v }), true)}</label>
        <label>{t('currency')}{currencySelect(draft.currency, (c) => setDraft({ ...draft, currency: c }))}</label>
        <label>{t('cost')}{money(draft.cost, (v) => setDraft({ ...draft, cost: v }))}</label>
        <button className="btn primary" disabled={busy}>{t('addService')}</button>
      </form>

      <fieldset>
        <legend>{t('importExcel')}</legend>
        <p className="muted small">{t('excelHint')}</p>
        <div className="row start">
          <button type="button" className="btn" disabled={busy} onClick={() => downloadFile('services/template', 'kopa-services.xlsx').catch((e) => setError(errorMessage(t, e)))}>
            {t('downloadTemplate')}
          </button>
          <label className="btn primary">
            {t('importExcel')}
            <input className="visually-hidden" type="file" accept=".xlsx" disabled={busy}
              onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        {rowErrors.length > 0 && (
          <ul className="alert list" role="alert">
            {rowErrors.map((r) => <li key={r.row}>{t('importRow')} {r.row}: {t(`problem.${r.problem}` as TextKey)}</li>)}
          </ul>
        )}
      </fieldset>

      {services.length === 0 ? <p className="muted">{t('noServices')}</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{t('serviceName')}</th><th>{t('category')}</th><th>{t('price')}</th><th>{t('cost')}</th><th>{t('activeLabel')}</th><th></th></tr></thead>
            <tbody>
              {services.map((s) => editing === s.id ? (
                <tr key={s.id}>
                  <td><input value={edit.name} aria-label={t('serviceName')} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                    <input dir="ltr" placeholder={t('serviceNameEn')} aria-label={t('serviceNameEn')} value={edit.name_en} onChange={(e) => setEdit({ ...edit, name_en: e.target.value })} /></td>
                  <td><input value={edit.category} aria-label={t('category')} onChange={(e) => setEdit({ ...edit, category: e.target.value })} />
                    <input dir="ltr" placeholder={t('categoryEn')} aria-label={t('categoryEn')} value={edit.category_en} onChange={(e) => setEdit({ ...edit, category_en: e.target.value })} /></td>
                  <td className="row">{money(edit.price, (v) => setEdit({ ...edit, price: v }))}{currencySelect(edit.currency, (c) => setEdit({ ...edit, currency: c }))}</td>
                  <td>{money(edit.cost, (v) => setEdit({ ...edit, cost: v }))}</td>
                  <td>{s.active ? '✓' : '—'}</td>
                  <td className="actions">
                    <button className="btn small primary" disabled={busy} onClick={() => run(() => api(`services/${s.id}`, body(edit, s.active)).then(() => setEditing(null)))}>{t('save')}</button>
                    <button className="btn small ghost" onClick={() => setEditing(null)}>{t('cancel')}</button>
                  </td>
                </tr>
              ) : (
                <tr key={s.id} className={s.active ? '' : 'dimmed'}>
                  <td><strong>{pickName(lang, s.name, s.name_en)}</strong></td>
                  <td>{pickName(lang, s.category, s.category_en) || '—'}</td>
                  <td className="num">{formatMoney(s.price)} {t(s.currency)}</td>
                  <td className="num">{Number(s.cost) ? `${formatMoney(s.cost)} ${t(s.currency)}` : '—'}</td>
                  <td>
                    <input type="checkbox" checked={s.active} disabled={busy} aria-label={t('activeLabel')}
                      onChange={() => run(() => api(`services/${s.id}`, body({ ...s }, !s.active)))} />
                  </td>
                  <td className="actions">
                    <button className="btn small ghost" onClick={() => { setEditing(s.id); setEdit({ name: s.name, name_en: s.name_en, category: s.category, category_en: s.category_en, price: s.price, currency: s.currency, cost: s.cost }); }}>
                      {t('edit')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
