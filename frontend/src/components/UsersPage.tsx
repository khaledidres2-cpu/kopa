import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { errorMessage, roleLabel, useLang } from '../i18n';
import type { Role, Room, StaffUser } from '../types';

const STAFF_ROLES: Role[] = ['doctor', 'reception', 'assistant', 'accountant'];

export default function UsersPage({ myEmail }: { myEmail: string }) {
  const { t } = useLang();
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [form, setForm] = useState({ full_name: '', email: '', role: 'reception' as Role, password: '' });
  const [resetFor, setResetFor] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const assistants = users.filter((u) => u.role === 'assistant' && u.active);

  async function load() {
    try { setUsers(await api<StaffUser[]>('users')); setRooms(await api<Room[]>('rooms')); } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => { load(); }, []);

  async function run(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true); setError(''); setMessage('');
    try {
      await action();
      done?.();
      setMessage(t('saved'));
      await load();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? t('errEmailUsed') : errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  const update = (u: StaffUser, changes: object) => run(() => api(`users/${u.id}`, changes));

  return (
    <section className="card">
      <h2>{t('staff')}</h2>
      {error && <p role="alert" className="alert">{error}</p>}
      {message && <p className="success">{message}</p>}

      <form className="form inline" onSubmit={(e) => {
        e.preventDefault();
        run(() => api('users', form), () => setForm({ full_name: '', email: '', role: form.role, password: '' }));
      }}>
        <label>{t('fullName')}
          <input required minLength={2} maxLength={150} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </label>
        <label>{t('email')}
          <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label>{t('role')}
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {STAFF_ROLES.map((r) => <option key={r} value={r}>{roleLabel(t, r)}</option>)}
          </select>
        </label>
        <label>{t('tempPassword')}
          <input required minLength={8} type="text" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </label>
        <button className="btn primary" disabled={busy}>{t('addStaff')}</button>
        <p className="muted hint">{t('staffHint')}</p>
      </form>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>{t('fullName')}</th><th>{t('email')}</th><th>{t('role')}</th><th>{t('doctorRoom')}</th><th>{t('defaultAssistant')}</th><th></th></tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const isOwner = u.role === 'owner';
              return (
                <tr key={u.id} className={u.active ? '' : 'dimmed'}>
                  <td><strong>{u.full_name || '—'}</strong>{u.email === myEmail && <span className="muted"> ({t('you')})</span>}</td>
                  <td className="num">{u.email}</td>
                  <td>
                    {isOwner ? roleLabel(t, u.role) : (
                      <select value={u.role} disabled={busy} onChange={(e) => update(u, { role: e.target.value })}>
                        {STAFF_ROLES.map((r) => <option key={r} value={r}>{roleLabel(t, r)}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    {u.role === 'doctor' ? (
                      <select value={u.room_id ?? ''} disabled={busy}
                        onChange={(e) => update(u, e.target.value ? { room_id: Number(e.target.value) } : { clear_room: true })}>
                        <option value="">—</option>
                        {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    ) : '—'}
                  </td>
                  <td>
                    {u.role === 'doctor' ? (
                      <select value={u.default_assistant_id ?? ''} disabled={busy}
                        onChange={(e) => update(u, e.target.value ? { default_assistant_id: Number(e.target.value) } : { clear_default_assistant: true })}>
                        <option value="">{t('none')}</option>
                        {assistants.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
                      </select>
                    ) : '—'}
                  </td>
                  <td className="actions">
                    {!isOwner && (
                      <button className="btn small" disabled={busy} onClick={() => update(u, { active: !u.active })}>
                        {u.active ? t('disable') : t('enable')}
                      </button>
                    )}
                    <button className="btn small ghost" disabled={busy} onClick={() => { setResetFor(resetFor === u.id ? null : u.id); setResetPassword(''); }}>
                      {t('resetPassword')}
                    </button>
                    {resetFor === u.id && (
                      <form className="row" onSubmit={(e) => {
                        e.preventDefault();
                        run(() => api(`users/${u.id}/password`, { password: resetPassword }), () => setResetFor(null));
                      }}>
                        <input required minLength={8} type="text" autoComplete="new-password" placeholder={t('newPassword')}
                          value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} />
                        <button className="btn small primary" disabled={busy}>{t('save')}</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
