import { useRef, useState } from 'react';

// One real field over six boxes, so pasting a code works and a screen reader meets one field. How it looks is up to its page.
export function Six({ label, typed, onTyped, busy, bad }: { label: string; typed: string; onTyped: (code: string) => void; busy: boolean; bad?: string }) {
  const [on, setOn] = useState(false), field = useRef<HTMLInputElement>(null);
  const toEnd = () => { setOn(true); field.current?.setSelectionRange(6, 6); };
  return <>
    <input ref={field} name="code" value={typed} onChange={event => onTyped(event.target.value.replace(/\D/g, '').slice(0, 6))} onFocus={toEnd} onClick={toEnd} onBlur={() => setOn(false)} readOnly={busy} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label={label} aria-invalid={bad ? true : undefined} aria-describedby={bad} />
    {[0, 1, 2, 3, 4, 5].map(at => <span key={at} aria-hidden="true" className={on && at === Math.min(typed.length, 5) ? 'on' : undefined}>{typed[at]}</span>)}
  </>;
}
