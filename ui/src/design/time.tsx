import './design.css';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ICONS, Pop, usePhone } from '../components/controls';
import { locale, t } from '../lib/i18n';
import { hourOf, hourText, minuteOf, minutesAround, readTime, spanOf, stepTime, timeOf, timeText } from './clock';

type ColumnProps = { label: string; list: number[]; at: number; word: (value: number) => string; pick: (value: number) => void; done: () => void };
/** One list of the picker. Up and Down go through it, Left and Right to the other one, Enter closes. */
function Column({ label, list, at, word, pick, done }: ColumnProps) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const own = box.current, on = own?.querySelector<HTMLElement>('[aria-checked=true]');
    if (own && on) own.scrollTop = on.offsetTop - (own.clientHeight - on.offsetHeight) / 2;
  }, []);
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const own = event.currentTarget, side = { ArrowLeft: own.previousElementSibling, ArrowRight: own.nextElementSibling }[event.key];
    if (side) { event.preventDefault(); side.querySelector<HTMLElement>('[aria-checked=true]')?.focus(); return; }
    if (event.key === 'Enter') { event.preventDefault(); done(); return; }
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]; if (!by) return;
    const next = (list.indexOf(at) + by + list.length) % list.length;
    event.preventDefault(); pick(list[next]); (own.children[next] as HTMLElement).focus();
  };
  const row = (value: number) => (
    <button key={value} type="button" role="radio" aria-checked={value === at} tabIndex={value === at ? 0 : -1} className="ctl-row" onClick={() => pick(value)}>{word(value)}</button>
  );
  return <div ref={box} className="ds-hours" role="radiogroup" tabIndex={-1} aria-label={label} onKeyDown={keys}>{list.map(row)}</div>;
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
type PickerProps = { from: RefObject<HTMLElement | null>; label: string; value: string; pick: (value: string) => void; close: () => void };
function Picker({ from, label, value, pick, close }: PickerProps) {
  const [minutes] = useState(() => minutesAround(value)), hour = hourOf(value), minute = minuteOf(value);
  const done = () => { close(); from.current?.querySelector('button')?.focus(); };
  return (
    <Pop from={from} title={label} close={close} className="ds-float ds-clock"><div className="b-pop ds-pop ds-clocks">
      <Column label={t('Hour')} list={HOURS} at={hour} word={one => hourText(one, locale())} pick={next => pick(timeOf(next, minute))} done={done} />
      <Column label={t('Minutes')} list={minutes} at={minute} word={one => String(one).padStart(2, '0')} pick={next => pick(timeOf(hour, next))} done={done} />
    </div></Pop>
  );
}

type Kept = { value: string; /** What the field shows. */ at: string; /** Told, and not back yet. */ sent: string[] };
/** A value that comes back while a newer one is still on its way does not turn the field back. */
function arrives(kept: Kept, value: string): Kept {
  if (kept.value === value) return kept;
  const back = kept.sent.indexOf(value), rest = back < 0 ? [] : kept.sent.slice(back + 1);
  return { value, at: rest.length ? kept.at : value, sent: rest };
}
export type TimeFieldProps = { label: string; /** Like 22:00, whatever the language shows. */ value: string; onChange: (value: string) => void; off?: boolean };
/** A time in the language of Rex Desk, never in the one of the computer. Type it (10pm, 22, 2230), step it with Up and Down, or pick it. On a phone a tap opens the picker. */
export function TimeField({ label, value, onChange, off = false }: TimeFieldProps) {
  const phone = usePhone(), box = useRef<HTMLSpanElement>(null), input = useRef<HTMLInputElement>(null), mark = useRef<'hour' | 'minute' | null>(null);
  const [kept, setKept] = useState<Kept>({ value, at: value, sent: [] }), [typed, setTyped] = useState<string | null>(null), [open, setOpen] = useState(false);
  const own = arrives(kept, value); if (own !== kept) setKept(own);
  const at = own.at, text = typed ?? timeText(at, locale());
  const keep = (next: string) => { setTyped(null); if (next === at) return; setKept({ value, at: next, sent: [...own.sent, next] }); onChange(next); };
  const settle = () => { if (typed !== null) keep(readTime(typed, at) || at); };
  // The hour or the minutes that were stepped stay marked, so the next press steps the same.
  useLayoutEffect(() => {
    const unit = mark.current; mark.current = null; if (unit) input.current?.setSelectionRange(...spanOf(text, unit));
  });
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') { mark.current = 'hour'; settle(); }
    if (event.key === 'Escape' && typed !== null) { event.stopPropagation(); setTyped(null); }
    const by = { ArrowUp: 1, ArrowDown: -1 }[event.key]; if (!by) return;
    event.preventDefault();
    if (phone) { setOpen(true); return; }
    const unit = (event.currentTarget.selectionStart || 0) > text.indexOf(':') ? 'minute' : 'hour', now = (typed !== null && readTime(typed, at)) || at;
    mark.current = unit; keep(stepTime(now, unit, by));
  };
  return (
    <span ref={box} className="ctl-field ds-time">
      <input ref={input} type="text" autoComplete="off" spellCheck={false} aria-label={label} disabled={off} readOnly={phone} value={text}
        onClick={phone ? () => setOpen(true) : undefined}
        onFocus={event => event.currentTarget.select()}
        onChange={event => { mark.current = null; setTyped(event.target.value); }} onBlur={settle} onKeyDown={keys} />
      <button type="button" className="ds-clock-at" aria-label={t`Pick a time: ${label}`} aria-haspopup="dialog" aria-expanded={open} disabled={off}
        onClick={() => setOpen(!open)}>{ICONS.clock}</button>
      {open ? <Picker from={box} label={label} value={at} pick={keep} close={() => setOpen(false)} /> : null}
    </span>
  );
}
