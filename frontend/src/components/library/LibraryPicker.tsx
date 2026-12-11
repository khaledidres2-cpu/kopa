import { useEffect, useRef, useState } from 'react';
import { api, formatMoney } from '../../api';
import { useLang, pickName } from '../../i18n';
import type { LibraryItem, LibraryKind } from './libraryMeta';

/** Pick from a library: favourites and most used first, type to search. */
export default function LibraryPicker({ kind, value, onPick, placeholder }: {
  kind: LibraryKind; value: LibraryItem | null; onPick: (item: LibraryItem | null) => void; placeholder: string;
}) {
  const { t, lang } = useLang();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = setTimeout(() => api<LibraryItem[]>(`library?kind=${kind}&q=${encodeURIComponent(q)}`).then(setItems).catch(() => {}), 150);
    return () => clearTimeout(id);
  }, [kind, q]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div className="picker" ref={box}>
      <input role="combobox" aria-expanded={open} placeholder={placeholder} value={open ? q : value ? pickName(lang, value.name, value.data?.name_en) : q}
        onFocus={() => { setOpen(true); setQ(''); }} onChange={(e) => { setQ(e.target.value); setOpen(true); }} />
      {open && (
        <ul role="listbox" className="picker-list">
          {items.slice(0, 30).map((i) => (
            <li key={i.id} role="option" aria-selected={value?.id === i.id}>
              <button type="button" onClick={() => { onPick(i); setOpen(false); }}>
                {i.favorite && <span className="star on">★</span>} {pickName(lang, i.name, i.data?.name_en)}
                {i.price !== undefined && <span className="muted small num"> · {formatMoney(i.price)} {i.currency}</span>}
                {i.needs_review && <span className="muted small"> · {t('needsReview')}</span>}
              </button>
            </li>
          ))}
          {items.length === 0 && <li className="muted small">{t('noResults')}</li>}
        </ul>
      )}
    </div>
  );
}
