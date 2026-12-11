import { Star } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api } from '../../api';
import { useLang } from '../../i18n';
import { favourites, recentItems, toggleFavourite, type RecentItem } from '../../lib/recent';
import type { Me, Patient } from '../../types';
import { Icon } from '../workspace/Kit';

type Hit = RecentItem;
export type QuickSearchHandle = { focus: () => void };

/** One search box for the whole system: patients and lab order numbers, only what this person may see
 *  (the server checks the same permissions). Empty box = favourites + recent records on this device. */
const QuickSearch = forwardRef<QuickSearchHandle, { me: Me; onOpen: (item: RecentItem) => void }>(function QuickSearch({ me, onOpen }, ref) {
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [, redraw] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const canPatients = me.permissions.includes('patients.view' as never);
  const canLab = me.permissions.includes('lab.view' as never);
  useImperativeHandle(ref, () => ({ focus: () => { input.current?.focus(); setOpen(true); } }));

  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const timer = setTimeout(async () => {
      const text = encodeURIComponent(q.trim());
      const [patients, labs] = await Promise.all([
        canPatients ? api<Patient[]>('patients?limit=6&q=' + text).catch(() => []) : [],
        canLab && /\d/.test(q) ? api<{ id: number; code: string; title: string; patient_name: string }[]>('lab/orders?closed=true&q=' + text).catch(() => []) : [],
      ]);
      setResults([
        ...patients.map((p): Hit => ({ kind: 'patient', id: p.id, label: p.name, sub: p.phone })),
        ...labs.slice(0, 5).map((o): Hit => ({ kind: 'lab', id: o.id, label: `${o.code} · ${o.title}`, sub: o.patient_name })),
      ]);
      setActive(0);
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const favs = favourites(me.id);
  const isFav = (h: Hit) => favs.some((f) => f.kind === h.kind && f.id === h.id);
  const shown = q.trim() ? results : [...favs, ...recentItems(me.id).filter((r) => !isFav(r))];

  function choose(h: Hit) { onOpen(h); setQ(''); setOpen(false); input.current?.blur(); }

  return (
    <div className="quick-search" ref={box}>
      <input ref={input} type="search" placeholder={t('quickSearchAll')} aria-label={t('quickSearchAll')} value={q}
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(active + 1, shown.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
          if (e.key === 'Enter' && shown[active]) choose(shown[active]);
          if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
        }} />
      {open && (q.trim() || shown.length > 0) && (
        <ul className="quick-results" role="listbox">
          {!q.trim() && <li className="quick-head muted small">{t('recentRecords')}</li>}
          {shown.length === 0 ? <li className="muted">{t('noResults')}</li> : shown.map((h, i) => (
            <li key={`${h.kind}-${h.id}`} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
              onMouseDown={(e) => { e.preventDefault(); choose(h); }}>
              <Icon name={h.kind === 'lab' ? 'lab' : 'patients'} size={15} />
              <strong>{h.label}</strong> {h.sub && <span className="num muted">{h.sub}</span>}
              <button type="button" className={`fav ${isFav(h) ? 'on' : ''}`} aria-label={t('favourite')} aria-pressed={isFav(h)}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); toggleFavourite(me.id, h); redraw((n) => n + 1); }}>
                <Star size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
export default QuickSearch;
