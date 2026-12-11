import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { useLang } from '../../i18n';
import type { Patient } from '../../types';

/** Patient search in the top bar, available from every screen. */
export default function QuickSearch({ onOpen }: { onOpen: (id: number) => void }) {
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Patient[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const timer = setTimeout(() => {
      api<Patient[]>('patients?limit=8&q=' + encodeURIComponent(q)).then((r) => { setResults(r); setActive(0); }).catch(() => setResults([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  function choose(p: Patient) {
    onOpen(p.id);
    setQ(''); setOpen(false);
  }

  return (
    <div className="quick-search" ref={box}>
      <input type="search" placeholder={t('quickSearch')} aria-label={t('quickSearch')} value={q}
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(active + 1, results.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
          if (e.key === 'Enter' && results[active]) choose(results[active]);
          if (e.key === 'Escape') setOpen(false);
        }} />
      {open && q.trim() && (
        <ul className="quick-results" role="listbox">
          {results.length === 0 ? <li className="muted">{t('noResults')}</li> : results.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
              onMouseDown={(e) => { e.preventDefault(); choose(p); }}>
              <strong>{p.name}</strong> <span className="num muted">{p.phone}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
