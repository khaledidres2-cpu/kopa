import { initialsOf } from '../shell/Sidebar';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me, Patient } from '../../types';

type Props = { me: Me; reloadKey: number; onOpen: (id: number) => void; onNew: () => void; onBook: (p: Patient) => void };

export default function PatientsPage({ me, reloadKey, onOpen, onNew, onBook }: Props) {
  const { t } = useLang();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        setPatients(await api<Patient[]>('patients?limit=100&q=' + encodeURIComponent(search)));
        setFlags(await api<number[]>('patients/allergy-flags'));
      } catch (e) { setError(errorMessage(t, e)); }
    }, 250);
    return () => clearTimeout(timer);
  }, [search, reloadKey]);

  return (
    <section className="card">
      <div className="row">
        <h1>{t('patients')}</h1>
        {me.permissions.includes('patients.create') && <button className="btn primary" onClick={onNew}>+ {t('newPatient')}</button>}
      </div>
      <input className="search" type="search" placeholder={t('searchPatients')} value={search} onChange={(e) => setSearch(e.target.value)} />
      {error && <p role="alert" className="alert">{error}</p>}
      {patients.length === 0 ? <p className="muted">{t('noPatients')}</p> : (
        <div className="table-wrap">
          <table className="table clickable-rows">
            <thead><tr><th>{t('name')}</th><th>{t('phone')}</th><th></th><th></th></tr></thead>
            <tbody>
              {patients.map((p) => (
                <tr key={p.id} className="click" onClick={() => onOpen(p.id)}>
                  <td><span className="pl-who"><span className="avatar" aria-hidden>{initialsOf(p.name)}</span><span><strong>{p.name}</strong>
                    <small className="muted num">{t('pfFileNo')} {String(p.id).padStart(5, '0')}</small></span></span></td>
                  <td className="num">{p.phone || '—'}</td>
                  <td>{flags.includes(p.id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}</td>
                  <td className="actions" onClick={(e) => e.stopPropagation()}>
                    <button className="btn small" onClick={() => onOpen(p.id)}>{t('openFile')}</button>
                    {me.permissions.includes('appointments.book') && <button className="btn small ghost" onClick={() => onBook(p)}>{t('bookForPatient')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
