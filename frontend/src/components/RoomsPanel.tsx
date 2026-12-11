import { useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang } from '../i18n';
import type { Room } from '../types';

type Props = { rooms: Room[]; canAdd: boolean; onChanged: () => Promise<void> };

export default function RoomsPanel({ rooms, canAdd, onChanged }: Props) {
  const { t } = useLang();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function addRoom(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('rooms', { name });
      setName('');
      await onChanged();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{t('rooms')}</h2>
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="grid">
        {rooms.map((room) => <article key={room.id} className="tile">{room.name}</article>)}
      </div>
      {canAdd && (
        <form onSubmit={addRoom} className="form inline">
          <label>
            {t('newRoomName')}
            <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn primary" disabled={busy}>{t('addRoom')}</button>
        </form>
      )}
    </section>
  );
}
