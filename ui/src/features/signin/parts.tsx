import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n';
import { inFours, KEY_SIGNS } from '../../lib/lock';
import { useRoom } from './room';

// What the sign-in screens are made of: buttons, links, fields, the six boxes of a code, and rows to choose from.
const LINES = {
  key: 'M12.200 8a4.200 4.200 0 1 1-8.400 0 4.200 4.200 0 0 1 8.400 0zM11 11l8.500 8.500M16 16l2.400-2.400M18.600 18.600l1.700-1.700',
  mail: 'M5 5.500h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM4 7.500l8 5.500 8-5.500',
  list: 'M5 6h14M5 12h14M5 18h9',
  computer: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4',
  face: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 10v1M15 10v1M12 9.500V13h-1M9 15.600c1.800 1.400 4.200 1.400 6 0',
  phone: 'M9.500 3h5A2.500 2.500 0 0 1 17 5.500v13a2.500 2.500 0 0 1-2.500 2.500h-5A2.500 2.500 0 0 1 7 18.500v-13A2.500 2.500 0 0 1 9.500 3zM11 18h2',
  warn: 'M12 4 2.500 20h19zM12 10v4M12 17v.01',
  clock: 'M20.500 12a8.500 8.500 0 1 1-17 0 8.500 8.500 0 0 1 17 0zM12 7.500V12l3 2',
  globe: 'M20.500 12a8.500 8.500 0 1 1-17 0 8.500 8.500 0 0 1 17 0zM3.500 12h17M12 3.500c2.600 2.500 3.800 5.300 3.800 8.500s-1.200 6-3.800 8.500c-2.600-2.500-3.800-5.300-3.800-8.500s1.200-6 3.800-8.500z',
};
export const Line = ({ name, size = 18 }: { name: keyof typeof LINES; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={LINES[name]} /></svg>;
const github = <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.200 19.500c.500.100.700-.200.700-.500v-1.700c-2.800.600-3.400-1.300-3.400-1.300-.400-1.200-1.100-1.500-1.100-1.500-.900-.600.100-.600.100-.600 1 .100 1.500 1 1.500 1 .900 1.500 2.300 1.100 2.900.800.100-.600.300-1.100.600-1.300-2.200-.300-4.600-1.100-4.600-5a3.900 3.900 0 0 1 1-2.700c-.100-.300-.400-1.300.100-2.700 0 0 .800-.300 2.800 1a9.600 9.600 0 0 1 5 0c1.900-1.300 2.800-1 2.800-1 .500 1.400.200 2.400.100 2.700a3.900 3.900 0 0 1 1 2.700c0 3.900-2.400 4.700-4.600 5 .400.300.700.900.700 1.900V21c0 .300.200.600.700.500A10 10 0 0 0 12 2z" /></svg>;
export const BRANDS = { google: { name: 'Google', mark: <img src="/google.svg" alt="" width="18" height="18" /> }, github: { name: 'GitHub', mark: github } };
export const brandOf = (way = '') => way === 'google' || way === 'github' ? BRANDS[way] : null;

export const Act = ({ children }: { children: ReactNode }) => <div className="signin-act">{children}</div>;
export const Links = ({ children }: { children: ReactNode }) => <div className="signin-links">{children}</div>;
export const Warn = ({ children }: { children: ReactNode }) => <p className="signin-warn"><Line name="warn" size={20} /><span>{children}</span></p>;
export const Small = ({ children }: { children: ReactNode }) => <p className="signin-small">{children}</p>;
// bad: what it does cannot be taken back.
export const Link = ({ id, onClick, children, disabled, bad = false }: { id: string; onClick: () => void; children: ReactNode; disabled?: boolean; bad?: boolean }) => <button type="button" className={`signin-link${bad ? ' bad' : ''}`} data-do={id} onClick={onClick} disabled={disabled}>{children}</button>;
// With onClick it acts by itself, without it sends the form it stands in.
export const Button = ({ id, onClick, children, main = true, mark, disabled, provider }: { id?: string; onClick?: () => void; children: ReactNode; main?: boolean; mark?: ReactNode; disabled?: boolean; provider?: string }) =>
  <button type={onClick ? 'button' : 'submit'} className={`btn signin-btn${main ? ' primary' : ''}`} data-do={id} data-provider={provider} onClick={onClick} disabled={disabled}>{mark}{children}</button>;

// canShow: a password that is typed only once can be looked at.
export function Field({ label, name, type = 'text', value, complete, bad = '', focus = false, minLength, maxLength, canShow = false, onTyped }: { label: string; name: string; type?: string; value?: string; complete: string; bad?: string; focus?: boolean; minLength?: number; maxLength?: number; canShow?: boolean; onTyped?: (typed: string) => void }) {
  const id = useId(), [shown, setShown] = useState(false);
  return (
    <div className={`signin-field${bad ? ' bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <span className={canShow ? 'signin-shows' : undefined}><input id={id} name={name} type={shown ? 'text' : type} defaultValue={value} onChange={onTyped && (event => onTyped(event.target.value))} autoComplete={complete} minLength={minLength} maxLength={maxLength} required autoFocus={focus} spellCheck={false} aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${id}-bad` : undefined} />
        {canShow ? <button type="button" className="signin-link" aria-pressed={shown} aria-controls={id} onClick={() => setShown(!shown)}>{shown ? t('Hide') : t('Show')}</button> : null}</span>
      {bad ? <em id={`${id}-bad`} role="alert">{bad}</em> : null}
    </div>
  );
}
// The recovery key, in fours on two lines as it stands on the paper. Enter sends it.
const SHAPE = inFours('X'.repeat(KEY_SIGNS));
export function KeyField({ bad = '', busy }: { bad?: string; busy: boolean }) {
  const [typed, setTyped] = useState(''), id = useId(), field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (bad) field.current?.focus(); }, [bad]);
  return (
    <div className={`signin-field${bad ? ' bad' : ''}`}>
      <label htmlFor={id}>{t('Recovery key')}</label>
      <textarea ref={field} id={id} name="key" rows={2} placeholder={SHAPE} value={typed} readOnly={busy} required autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${id}-bad` : undefined}
        onChange={event => { const { value, selectionStart } = event.target; setTyped(selectionStart === value.length ? inFours(value) : value); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      {bad ? <em id={`${id}-bad`} role="alert">{bad}</em> : null}
    </div>
  );
}
export const Live = ({ children }: { children: ReactNode }) => <div className="signin-live" role="status"><i aria-hidden="true" />{children}</div>;
export const NewPassword = ({ focus }: { focus: boolean }) => <><Field label={t('Password')} name="passphrase" type="password" complete="new-password" minLength={8} focus={focus} /><Field label={t('Type it again')} name="repeat" type="password" complete="new-password" minLength={8} /></>;
export const Bad = ({ text }: { text: string }) => text ? <p className="signin-bad" role="alert">{text}</p> : null;
export const Check = ({ name, children, checked, onChange }: { name: string; children: ReactNode; checked?: boolean; onChange?: (on: boolean) => void }) =>
  <label className="signin-check"><input type="checkbox" name={name} {...(onChange ? { checked, onChange: event => onChange(event.target.checked) } : { defaultChecked: checked })} /><span>{children}</span></label>;
export const Stay = () => <Check name="staySignedIn" checked>{t('Stay signed in on this computer')}</Check>;

// After a link that stays on the same screen the cursor goes back into its field.
export const toField = () => document.querySelector<HTMLInputElement>('#signin .signin-box input:not([type=hidden],[type=checkbox])')?.focus({ preventScroll: true });

// One real field over six boxes, so pasting a code works and a screen reader meets one field.
// stays: the answer never came, so what was typed is still there for the next try.
export function Code({ label, bad = '', busy, stays = false, onDone }: { label: string; bad?: string; busy: boolean; stays?: boolean; onDone: (code: string) => void }) {
  const [typed, setTyped] = useState(''), [on, setOn] = useState(false), [slow, setSlow] = useState(false), room = useRoom(), field = useRef<HTMLInputElement>(null), id = useId();
  // Empty again once an answer came, so the next try starts at the first box. Before the paint: a digit typed right after it has to stay.
  const kept = useRef(stays); kept.current = stays;
  useLayoutEffect(() => { if (busy) return () => { if (!kept.current) setTyped(''); }; }, [busy]);
  useEffect(() => { if (!busy) return; const timer = setTimeout(() => setSlow(true), 2000); return () => { clearTimeout(timer); setSlow(false); }; }, [busy]);
  useEffect(() => { room.typed(typed.length); }, [room, typed]);
  const toEnd = () => { setOn(true); field.current?.setSelectionRange(6, 6); };
  const change = (value: string) => { const code = value.replace(/\D/g, '').slice(0, 6); setTyped(code); if (code.length === 6 && code !== typed) onDone(code); };
  return (
    <div data-form>
      <div className={`signin-code${bad ? ' bad' : ''}`}>
        <input ref={field} name="code" value={typed} onChange={event => change(event.target.value)} onFocus={toEnd} onClick={toEnd} onBlur={() => setOn(false)} readOnly={busy} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label={label} aria-invalid={bad ? true : undefined} aria-describedby={bad ? id : undefined} />
        {[0, 1, 2, 3, 4, 5].map(at => <span key={at} aria-hidden="true" className={on && at === Math.min(typed.length, 5) ? 'on' : undefined}>{typed[at]}</span>)}
      </div>
      {bad ? <p className="signin-bad" id={id} role="alert">{bad}</p> : null}
      <p className="signin-small" role="status">{slow ? t('Checking') : ''}</p>
    </div>
  );
}

// lead: the one to try first.
export type RowItem = { id: string; lead?: boolean; line: keyof typeof LINES; title: string; text: string; onClick: () => void };
export const Rows = ({ rows, disabled }: { rows: RowItem[]; disabled?: boolean }) => <div className="signin-rows">{rows.map(row =>
  <button type="button" key={row.id} className={`signin-row${row.lead ? ' lead' : ''}`} data-do={row.id} onClick={row.onClick} disabled={disabled}><Line name={row.line} size={26} /><span><b>{row.title}</b><small>{row.text}</small></span></button>)}</div>;
