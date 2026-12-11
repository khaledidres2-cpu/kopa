import { useEffect, useState } from 'react';
import { api } from '../api';
import { errorMessage, roleLabel, useLang, type TextKey } from '../i18n';

type Matrix = { catalog: string[]; roles: Record<string, string[]> };
const ROLES = ['doctor', 'reception', 'assistant', 'accountant'];

export default function PermissionsPage() {
  const { t } = useLang();
  const [data, setData] = useState<Matrix | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<Matrix>('permissions').then(setData).catch((e) => setError(errorMessage(t, e))); }, []);

  function toggle(role: string, perm: string) {
    if (!data) return;
    const current = new Set(data.roles[role]);
    if (current.has(perm)) current.delete(perm); else current.add(perm);
    setData({ ...data, roles: { ...data.roles, [role]: [...current] } });
    setMessage('');
  }

  async function save() {
    if (!data) return;
    setBusy(true); setError('');
    try {
      setData(await api<Matrix>('permissions', { roles: data.roles }));
      setMessage(t('saved'));
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{t('permissionsTitle')}</h2>
      <p className="muted">{t('permissionsHint')}</p>
      {error && <p role="alert" className="alert">{error}</p>}
      {data && (
        <>
          <div className="table-wrap">
            <table className="table matrix">
              <thead>
                <tr>
                  <th>{t('permission')}</th>
                  <th>{roleLabel(t, 'owner')}</th>
                  {ROLES.map((r) => <th key={r}>{roleLabel(t, r)}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.catalog.map((perm) => (
                  <tr key={perm}>
                    <td>{t(`perm.${perm}` as TextKey)}</td>
                    <td><input type="checkbox" checked disabled aria-label={roleLabel(t, 'owner')} /></td>
                    {ROLES.map((r) => (
                      <td key={r}>
                        <input type="checkbox" checked={data.roles[r]?.includes(perm) ?? false}
                          aria-label={`${roleLabel(t, r)}: ${t(`perm.${perm}` as TextKey)}`}
                          onChange={() => toggle(r, perm)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={save}>{t('save')}</button>
            {message && <span className="success">{message}</span>}
          </div>
        </>
      )}
    </section>
  );
}
