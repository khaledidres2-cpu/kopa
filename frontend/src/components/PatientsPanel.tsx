import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { errorMessage, useLang } from '../i18n';
import type { Patient } from '../types';

type Props = { canAdd: boolean; onChanged: () => void; onOpen: (id: number) => void };
type DuplicateWarning = { matches: Patient[] };

export default function PatientsPanel({ canAdd, onChanged, onOpen }: Props) {
  const { t } = useLang();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [duplicate, setDuplicate] = useState<DuplicateWarning | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load(query = search) {
    try {
      setPatients(await api<Patient[]>('patients?q=' + encodeURIComponent(query)));
      setFlags(await api<number[]>('patients/allergy-flags'));
    } catch (e) {
      setError(errorMessage(t, e));
    }
  }

  // Search as the user types (short pause so we don't query on every key).
  useEffect(() => {
    const timer = setTimeout(() => load(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  async function save(confirmNotDuplicate: boolean) {
    setBusy(true);
    setError('');
    try {
      await api('patients', { name, phone, confirm_not_duplicate: confirmNotDuplicate });
      setName('');
      setPhone('');
      setDuplicate(null);
      await load();
      onChanged();
    } catch (e) {
      const detail = e instanceof ApiError ? (e.detail as { code?: string; matches?: Patient[] }) : null;
      if (detail?.code === 'possible_duplicate') setDuplicate({ matches: detail.matches ?? [] });
      else setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{t('patients')}</h2>
      {error && <p role="alert" className="alert">{error}</p>}

      {canAdd && (
        <form onSubmit={(e) => { e.preventDefault(); save(false); }} className="form inline">
          <label>
            {t('name')}
            <input required maxLength={180} value={name} onChange={(e) => { setName(e.target.value); setDuplicate(null); }} />
          </label>
          <label>
            {t('phone')}
            <input type="tel" maxLength={40} value={phone} onChange={(e) => { setPhone(e.target.value); setDuplicate(null); }} />
          </label>
          <button className="btn primary" disabled={busy}>{t('addPatient')}</button>
        </form>
      )}

      {duplicate && (
        <div className="warning" role="alert">
          <p>{t('possibleDuplicate')}</p>
          <ul>{duplicate.matches.map((p) => <li key={p.id}>{p.name} · <span className="num">{p.phone}</span></li>)}</ul>
          <button className="btn" disabled={busy} onClick={() => save(true)}>{t('saveAnyway')}</button>
          <button className="btn ghost" onClick={() => setDuplicate(null)}>{t('cancel')}</button>
        </div>
      )}

      <input className="search" type="search" placeholder={t('searchPatients')} value={search} onChange={(e) => setSearch(e.target.value)} />
      {patients.length === 0 ? <p className="muted">{t('noPatients')}</p> : (
        <div className="grid">
          {patients.map((p) => (
            <button key={p.id} className="tile clickable" onClick={() => onOpen(p.id)}>
              <strong>{p.name}</strong>
              <span className="num muted">{p.phone}</span>
              {flags.includes(p.id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
