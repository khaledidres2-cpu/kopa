import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Small dropdown (closes on outside click / Escape / choosing). Trigger is any button content. */
export default function Menu({ trigger, label, children, className = 'ui-btn', align = 'end' }: {
  trigger: ReactNode; label: string; children: (close: () => void) => ReactNode; className?: string; align?: 'start' | 'end';
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="ui-menu-wrap" ref={box}>
      <button type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && <div className={`ui-menu ${align === 'start' ? 'start' : ''}`} role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}
