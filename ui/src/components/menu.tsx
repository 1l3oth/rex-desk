import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';

// One "..." button that holds the less used actions, like the Claude and Codex apps: the screen stays quiet.
export type MenuItem = { label: string; hint?: string; on?: boolean; danger?: boolean; run: () => void } | 'line';

export function MoreMenu({ items, label = t('More'), align = 'right', icon }: { items: MenuItem[]; label?: string; align?: 'left' | 'right'; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); box.current?.querySelector<HTMLButtonElement>('.more-btn')?.focus(); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const list = [...(box.current?.querySelectorAll<HTMLButtonElement>('.more-pop button') || [])];
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      list[(at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', keys);
    box.current?.querySelector<HTMLButtonElement>('.more-pop button')?.focus();
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', keys); };
  }, [open]);
  return (
    <div className="more" ref={box}>
      <button type="button" className={`more-btn${open ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        {icon || <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>}
      </button>
      {open ? (
        <div className={`more-pop ${align}`} role="menu">
          {items.map((item, index) => item === 'line' ? <hr key={index} /> : (
            <button key={index} type="button" role="menuitemcheckbox" aria-checked={item.on === undefined ? undefined : item.on} className={item.danger ? 'danger' : ''} onClick={() => { setOpen(false); item.run(); }}>
              <span className="more-text"><span>{item.label}</span>{item.hint ? <small>{item.hint}</small> : null}</span>
              {item.on ? <svg className="more-check" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
