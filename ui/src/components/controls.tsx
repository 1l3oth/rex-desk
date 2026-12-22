import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { locale, t } from '../lib/i18n';
import '../styles/controls.css';

const line = (d: ReactNode, size = 16, width = 2) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export const ICONS = {
  plus: line(<path d="M12 5v14M5 12h14" />, 18),
  find: line(<><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>),
  filter: line(<path d="M4 7h16M7 12h10M10 17h4" />),
  dots: line(<path d="M5 12h.01M12 12h.01M19 12h.01" />, 20, 3),
  back: line(<path d="m15 5-7 7 7 7" />, 20),
  next: line(<path d="m9 6 6 6-6 6" />, 14),
  more: line(<path d="m9 6 6 6-6 6" />, 20),
  tick: line(<path d="m5 12 5 5 9-10" />),
  cross: line(<path d="M6 6l12 12M18 6 6 18" />, 14),
  pane: line(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M15 5v14" /></>, 18, 1.8),
  step: line(<path d="M5 12h13M13 7l5 5-5 5" />),
  link: line(<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" />),
};

const media = (query: string) => {
  const match = typeof matchMedia === 'function' ? matchMedia(query) : null;
  const watch = (tell: () => void) => { match?.addEventListener('change', tell); return () => match?.removeEventListener('change', tell); };
  return () => useSyncExternalStore(watch, () => Boolean(match?.matches));
};
export const usePhone = media('(max-width: 760px)');
export const useNarrow = media('(max-width: 1060px)');

export function Segments<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className="ctl-seg" role="tablist" aria-label={label}>
      {items.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={value === id} className={value === id ? 'on' : ''} onClick={() => onChange(id)}>{name}</button>)}
    </div>
  );
}

export function SearchField({ label, value, onChange, id }: { label: string; value: string; onChange: (value: string) => void; id?: string }) {
  const box = useRef<HTMLInputElement>(null);
  return (
    <span className="ctl-field ctl-find"><label>{ICONS.find}<input ref={box} id={id} type="search" autoComplete="off" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} /></label>
      {value ? <button type="button" className="ctl icon" aria-label={t('Clear the search')} title={t('Clear')} onClick={() => { onChange(''); box.current?.focus(); }}>{ICONS.cross}</button> : null}</span>
  );
}

// Popovers are drawn outside the app frame, which the text size zooms, so they take the same zoom as their button.
const zoomOf = (from: HTMLElement) => from.offsetWidth ? from.getBoundingClientRect().width / from.offsetWidth : 1;

function useAway(open: boolean, inside: RefObject<HTMLElement | null>[], close: () => void) {
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!inside.some(ref => ref.current?.contains(event.target as Node))) close(); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

export type MenuChoice = { value: string; label: string };
export type MenuRow =
  | { kind: 'line' }
  | { kind: 'pick'; id: string; label: string; value: string; items: MenuChoice[]; onPick: (value: string) => void }
  | { kind: 'switch'; label: string; on: boolean; onChange: (on: boolean) => void }
  | { kind: 'run'; label: string; danger?: boolean; run: () => void }
  | { kind: 'note'; label: string; action?: ReactNode };

function Rows({ rows, sub, show, close }: { rows: MenuRow[]; sub: string; show: (id: string) => void; close: () => void }) {
  return <>{rows.map((row, index) => {
    if (row.kind === 'line') return <hr key={index} />;
    if (row.kind === 'note') return <div key={index} className="ctl-row note"><span>{row.label}</span>{row.action}</div>;
    if (row.kind === 'switch') return <button key={index} type="button" role="menuitemcheckbox" aria-checked={row.on} className="ctl-row" onClick={() => row.onChange(!row.on)}><span>{row.label}</span>{row.on ? ICONS.tick : null}</button>;
    if (row.kind === 'run') return <button key={index} type="button" role="menuitem" className={`ctl-row${row.danger ? ' danger' : ''}`} onClick={() => { close(); row.run(); }}><span>{row.label}</span></button>;
    return <button key={index} type="button" role="menuitem" data-pick={row.id} aria-label={row.label} aria-haspopup="menu" aria-expanded={sub === row.id} className="ctl-row" onClick={() => show(row.id)}><span>{row.label}</span><em>{row.items.find(item => item.value === row.value)?.label || ''}</em>{ICONS.next}</button>;
  })}</>;
}

/** One quiet button and its menu. On a computer it floats and a row opens a side menu; on a phone it is a sheet and a row opens the next page. */
export function MenuButton({ label, title = label, className = '', button, rows, top = null, short = false }: { label: string; title?: string; className?: string; button: ReactNode; rows: MenuRow[]; top?: ReactNode; short?: boolean }) {
  const [open, setOpen] = useState(false), [sub, setSub] = useState('');
  const phone = usePhone();
  const from = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); setSub(''); };
  const back = () => { const id = sub; setSub(''); requestAnimationFrame(() => pop.current?.querySelector<HTMLElement>(`[data-pick="${id}"]`)?.focus()); };
  useAway(open, [from, pop], close);
  useLayoutEffect(() => {
    const box = pop.current, at = from.current; if (!open || phone || !box || !at) return;
    const place = () => {
      const rect = at.getBoundingClientRect(), zoom = zoomOf(at);
      Object.assign(box.style, { zoom: String(zoom), top: `${(rect.bottom + 6) / zoom}px`, right: `${Math.max(12, document.documentElement.clientWidth - rect.right) / zoom}px` });
    };
    place(); addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, [open, phone]);
  useLayoutEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>(sub ? '.ctl-choices [aria-checked=true], .ctl-choices .ctl-row' : '.ctl-row:not(.note)')?.focus({ preventScroll: true });
  }, [open, sub]);
  const keys = (event: React.KeyboardEvent) => {
    if (!open) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (sub) back(); else { close(); from.current?.focus(); } return; }
    if (sub && !phone && event.key === 'ArrowRight') { event.preventDefault(); back(); return; }
    if (!sub && event.key === 'ArrowLeft') { const id = (event.target as HTMLElement).dataset.pick; if (id) { event.preventDefault(); setSub(id); } return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const list = [...((event.target as HTMLElement).closest('.ctl-menu, .ctl-sheet')?.querySelectorAll<HTMLElement>('button.ctl-row') || [])], index = list.indexOf(event.target as HTMLElement);
    event.preventDefault(); list[(index + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
  };
  const picked = rows.find((row): row is Extract<MenuRow, { kind: 'pick' }> => row.kind === 'pick' && row.id === sub);
  const choices = picked ? picked.items.map(item => <button key={item.value} type="button" role="menuitemradio" aria-checked={item.value === picked.value} className="ctl-row" onClick={() => { picked.onPick(item.value); back(); }}><span>{item.label}</span>{item.value === picked.value ? ICONS.tick : null}</button>) : null;
  const show = (id: string) => setSub(id === sub ? '' : id);
  const groups = rows.reduce<MenuRow[][]>((out, row) => { if (row.kind === 'line') out.push([]); else out[out.length - 1].push(row); return out; }, [[]]);
  const body = phone
    ? <><div className="ctl-scrim" /><div ref={pop} className="ctl-sheet" role="dialog" aria-modal="true" aria-label={picked ? picked.label : title} onKeyDown={keys}>
      <header><span>{picked ? <button type="button" className="ctl icon" aria-label={t('Back')} onClick={back}>{ICONS.back}</button> : null}</span><span>{picked ? picked.label : title}</span><button type="button" className="ctl text" onClick={close}>{t('Done')}</button></header>
      {picked ? <div className="ctl-group ctl-choices">{choices}</div> : <>{top}{groups.map((group, index) => <div key={index} className="ctl-group"><Rows rows={group} sub={sub} show={show} close={close} /></div>)}</>}
    </div></>
    : <div ref={pop} className="ctl-pops" onKeyDown={keys}>
      <div className={`ctl-menu${short ? ' short' : ''}`} role="menu" aria-label={title}><Rows rows={rows} sub={sub} show={show} close={close} /></div>
      {picked ? <div className="ctl-menu sub ctl-choices" role="menu" aria-label={picked.label}>{choices}</div> : null}
    </div>;
  return <>
    <button ref={from} type="button" className={`ctl ${className}`} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => { if (open) close(); else setOpen(true); }} onKeyDown={keys}>{button}</button>
    {open ? createPortal(body, document.body) : null}
  </>;
}

const pad = (value: number) => String(value).padStart(2, '0');
const key = (day: Date) => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
const plus = (day: Date, days: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
const read = (value: string) => { const [year, month, day] = value.split('-').map(Number); return year && month && day ? new Date(year, month - 1, day) : null; };

/** A day: a button that opens a month. Arrows move by day and week, Page Up and Page Down by month, Enter picks, Escape closes. */
export function DayField({ id, label, value, onChange, empty }: { id?: string; label: string; value: string; onChange: (value: string) => void; empty: string }) {
  const [open, setOpen] = useState(false), [at, setAt] = useState(() => read(value) || new Date());
  const button = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null), moved = useRef(false);
  const day = read(value), today = key(new Date()), focused = key(at);
  const show = () => { setAt(read(value) || new Date()); moved.current = true; setOpen(!open); };
  const close = () => { setOpen(false); button.current?.focus(); };
  const pick = (next: string) => { close(); if (next !== value) onChange(next); };
  useAway(open, [button, pop], () => setOpen(false));
  useLayoutEffect(() => {
    const box = pop.current, from = button.current; if (!open || !box || !from) return;
    const rect = from.getBoundingClientRect(), below = innerHeight - rect.bottom > box.offsetHeight + 12;
    box.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${below ? rect.bottom + 6 : Math.max(8, rect.top - box.offsetHeight - 6)}px`;
  }, [open]);
  useLayoutEffect(() => { if (open && moved.current) { moved.current = false; pop.current?.querySelector<HTMLElement>('[tabindex="0"][data-day]')?.focus({ preventScroll: true }); } }, [open, focused]);
  const month = (by: number) => new Date(at.getFullYear(), at.getMonth() + by, Math.min(at.getDate(), new Date(at.getFullYear(), at.getMonth() + by + 1, 0).getDate()));
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!(event.target as HTMLElement).dataset.day) return;
    const next = { ArrowLeft: () => plus(at, -1), ArrowRight: () => plus(at, 1), ArrowUp: () => plus(at, -7), ArrowDown: () => plus(at, 7), PageUp: () => month(-1), PageDown: () => month(1) }[event.key];
    if (next) { event.preventDefault(); moved.current = true; setAt(next()); }
  };
  const first = new Date(at.getFullYear(), at.getMonth(), 1), start = plus(first, -((first.getDay() + 6) % 7)), days = Array.from({ length: 42 }, (_, index) => plus(start, index));
  return <>
    <button ref={button} id={id} type="button" className={`ctl-field${day ? '' : ' none'}`} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={show}>{day ? day.toLocaleDateString(locale(), { month: 'short', day: 'numeric', ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) : empty}</button>
    {open ? createPortal(
      <div ref={pop} className="ctl-month" role="dialog" aria-label={label} onKeyDown={keys}>
        <div className="ctl-month-head"><b aria-live="polite">{at.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</b>
          <button type="button" className="ctl icon" aria-label={t('Month before')} onClick={() => setAt(month(-1))}>{ICONS.back}</button><button type="button" className="ctl icon" aria-label={t('Next month')} onClick={() => setAt(month(1))}>{ICONS.more}</button></div>
        <div className="ctl-days">{days.slice(0, 7).map(item => <span key={item.getDay()} aria-hidden="true">{item.toLocaleDateString(locale(), { weekday: 'narrow' })}</span>)}
          {days.map(item => { const id = key(item); return <button key={id} type="button" data-day={id} tabIndex={id === focused ? 0 : -1} aria-current={id === today ? 'date' : undefined} aria-pressed={id === value} className={item.getMonth() === at.getMonth() ? '' : 'out'} aria-label={item.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })} onClick={() => pick(id)}>{item.getDate()}</button>; })}</div>
        <div className="ctl-month-foot"><button type="button" className="ctl text" onClick={() => pick(today)}>{t('Today')}</button>{value ? <button type="button" className="ctl text" onClick={() => pick('')}>{t('Clear')}</button> : null}</div>
      </div>, document.body) : null}
  </>;
}
