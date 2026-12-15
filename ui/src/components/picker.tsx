import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../lib/i18n';

export type PickItem = { value: string; label: string; hint?: string; meta?: string; disabled?: boolean };

// The classic picker (public/chat-pick.js), never a native select: a button, and a list that opens above or below it,
// with arrows, Enter, Escape and an optional search box. Same markup and classes as the classic one.
const CHEVRON = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>;

export function Picker({ label, value, items, onChange, placeholder, searchable = false, disabled = false, compact = false, id, field = true }: {
  label: string; value: string; items: PickItem[]; onChange: (value: string) => void; placeholder?: string; searchable?: boolean; disabled?: boolean; compact?: boolean; up?: boolean; id?: string; field?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [find, setFind] = useState('');
  const box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const current = items.find(item => item.value === value) || null;
  const shown = find ? items.filter(item => `${item.label} ${item.hint || ''}`.toLowerCase().includes(find.toLowerCase())) : items;
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node) && !pop.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  // Placed like the classic one: below the button, or above it when there is more room there.
  useLayoutEffect(() => {
    const list = pop.current, anchor = button.current; if (!open || !list || !anchor) return;
    const rect = anchor.getBoundingClientRect(), room = window.innerHeight - rect.bottom, above = room < 280 && rect.top > room;
    list.style.minWidth = `${Math.max(rect.width, 240)}px`; list.style.maxWidth = `${Math.min(420, window.innerWidth - 24)}px`;
    list.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - list.offsetWidth - 12))}px`;
    if (above) { list.style.bottom = `${window.innerHeight - rect.top + 6}px`; list.style.top = 'auto'; } else { list.style.top = `${rect.bottom + 6}px`; list.style.bottom = 'auto'; }
    // Never taller than the room on its side, or a short phone screen pushes it past the edge.
    list.style.maxHeight = `${Math.max(96, Math.min(360, (above ? rect.top : room) - 16))}px`;
    (list.querySelector<HTMLElement>('.pop-search') || list).focus?.();
  }, [open]);
  useEffect(() => { pop.current?.querySelector('.act')?.scrollIntoView({ block: 'nearest' }); }, [active, open]);
  const show = (on: boolean) => { setFind(''); setActive(Math.max(0, current ? items.indexOf(current) : 0)); setOpen(on); };
  const choose = (item?: PickItem) => { if (!item || item.disabled) return; setOpen(false); button.current?.focus(); if (item.value !== value) onChange(item.value); };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); event.preventDefault(); setOpen(false); button.current?.focus(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) && !(event.key === ' ' && !searchable)) return;
    event.preventDefault();
    if (!open) { show(true); return; }
    if (event.key === 'ArrowDown') setActive(index => Math.min(shown.length - 1, index + 1));
    else if (event.key === 'ArrowUp') setActive(index => Math.max(0, index - 1));
    else choose(shown[active]);
  };
  return (
    <span className={`pick2 ${compact ? 'compact' : ''}`} data-pick={id} ref={box} onKeyDown={keys}>
      {id && field ? <input type="hidden" id={id} value={value} readOnly /> : null}
      <button ref={button} type="button" className="pick2-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label || placeholder} disabled={disabled} onClick={() => show(!open)}>
        <span className={`pick2-label ${current ? '' : 'ph'}`}>{current ? current.label : placeholder ?? t('Choose…')}</span>{CHEVRON}
      </button>
      {open ? createPortal(
        <div className="pop" role="listbox" ref={pop} tabIndex={-1} onKeyDown={keys}>
          {searchable ? <input className="pop-search" placeholder={t('Search…')} autoComplete="off" aria-label={t('Search')} value={find} onChange={event => { setFind(event.target.value); setActive(0); }} /> : null}
          <div className="pop-list">
            {shown.length ? shown.map((item, index) => (
              <button type="button" role="option" key={item.value} aria-selected={item.value === value} className={`pop-item ${item.value === value ? 'on' : ''} ${index === active ? 'act' : ''}`} disabled={item.disabled} onClick={() => choose(item)} onPointerEnter={() => setActive(index)}>
                <span className="pop-text"><b>{item.label}</b>{item.hint ? <small>{item.hint}</small> : null}</span>{item.meta ? <span className="pop-meta">{item.meta}</span> : null}{item.value === value ? CHECK : null}
              </button>
            )) : <p className="pop-none">{t('Nothing matches.')}</p>}
          </div>
        </div>, document.body) : null}
    </span>
  );
}
