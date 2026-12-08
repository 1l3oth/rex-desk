import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import '../styles/picker.css';

export type PickItem = { value: string; label: string; hint?: string; disabled?: boolean };

// The app's own picker (never a native select): a button and a list, with arrows, Enter, Escape and an optional search box.
export function Picker({ label, value, items, onChange, placeholder, searchable = false, disabled = false, up = false }: {
  label: string; value: string; items: PickItem[]; onChange: (value: string) => void; placeholder?: string; searchable?: boolean; disabled?: boolean; up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [find, setFind] = useState('');
  const box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), list = useId();
  const current = items.find(item => item.value === value);
  const shown = find ? items.filter(item => `${item.label} ${item.hint || ''}`.toLowerCase().includes(find.toLowerCase())) : items;
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const show = (on: boolean) => { setFind(''); setActive(Math.max(0, items.indexOf(current!))); setOpen(on); };
  const choose = (item: PickItem) => { if (item.disabled) return; setOpen(false); button.current?.focus(); if (item.value !== value) onChange(item.value); };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); event.preventDefault(); setOpen(false); button.current?.focus(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) && !(event.key === ' ' && !searchable)) return;
    event.preventDefault();
    if (!open) { show(true); return; }
    if (event.key === 'ArrowDown') setActive(index => Math.min(shown.length - 1, index + 1));
    else if (event.key === 'ArrowUp') setActive(index => Math.max(0, index - 1));
    else if (shown[active]) choose(shown[active]);
  };
  return (
    <span className={`pick${up ? ' up' : ''}`} ref={box} onKeyDown={keys}>
      <button ref={button} type="button" className="pick-btn" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={list} disabled={disabled} onClick={() => show(!open)}>
        <span className={current ? '' : 'muted'}>{current?.label ?? placeholder ?? t('Choose…')}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open ? (
        <span className="pick-list" role="listbox" id={list} aria-label={label}>
          {searchable ? <input className="pick-find" autoFocus value={find} placeholder={t('Search')} aria-label={t('Search')} onChange={event => { setFind(event.target.value); setActive(0); }} /> : null}
          {shown.length ? shown.map((item, index) => (
            <button type="button" role="option" key={item.value} aria-selected={item.value === value} aria-disabled={item.disabled || undefined} className={index === active ? 'act' : ''} onClick={() => choose(item)} onPointerEnter={() => setActive(index)}>
              <b>{item.label}</b>{item.hint ? <small>{item.hint}</small> : null}
            </button>
          )) : <span className="pick-none muted">{t('Nothing matches')}</span>}
        </span>
      ) : null}
    </span>
  );
}
