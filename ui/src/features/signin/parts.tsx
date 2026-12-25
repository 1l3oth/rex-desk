import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n';

// What the sign-in screens are made of: buttons, links, fields, the six boxes of a code, and rows to choose from.
const LINES = {
  key: 'M12.200 8a4.200 4.200 0 1 1-8.400 0 4.200 4.200 0 0 1 8.400 0zM11 11l8.500 8.500M16 16l2.400-2.400M18.600 18.600l1.700-1.700',
  list: 'M5 6h14M5 12h14M5 18h9',
  computer: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4',
  clock: 'M20.500 12a8.500 8.500 0 1 1-17 0 8.500 8.500 0 0 1 17 0zM12 7.500V12l3 2',
  next: 'M9 6l6 6-6 6',
};
export const Line = ({ name, size = 18 }: { name: keyof typeof LINES; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={LINES[name]} /></svg>;
const github = <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.200 19.500c.500.100.700-.200.700-.500v-1.700c-2.800.600-3.400-1.300-3.400-1.300-.400-1.200-1.100-1.500-1.100-1.500-.900-.600.100-.600.100-.600 1 .100 1.500 1 1.500 1 .900 1.500 2.300 1.100 2.900.800.100-.600.300-1.100.600-1.300-2.200-.300-4.600-1.100-4.600-5a3.900 3.900 0 0 1 1-2.700c-.100-.300-.400-1.300.100-2.700 0 0 .800-.300 2.800 1a9.600 9.600 0 0 1 5 0c1.900-1.300 2.800-1 2.800-1 .500 1.400.200 2.400.100 2.700a3.900 3.900 0 0 1 1 2.700c0 3.900-2.400 4.700-4.600 5 .400.300.700.900.700 1.900V21c0 .300.200.600.700.500A10 10 0 0 0 12 2z" /></svg>;
export const BRANDS = { google: { name: 'Google', mark: <span className="signin-chip"><img src="/google.svg" alt="" width="17" height="17" /></span> }, github: { name: 'GitHub', mark: github } };
export const brandOf = (way = '') => way === 'google' || way === 'github' ? BRANDS[way] : null;

export const Act = ({ children }: { children: ReactNode }) => <div className="signin-act">{children}</div>;
export const Links = ({ children }: { children: ReactNode }) => <div className="signin-links">{children}</div>;
export const Small = ({ children }: { children: ReactNode }) => <p className="signin-small">{children}</p>;
export const Link = ({ id, onClick, children, disabled }: { id: string; onClick: () => void; children: ReactNode; disabled?: boolean }) => <button type="button" className="signin-link" data-do={id} onClick={onClick} disabled={disabled}>{children}</button>;
// With onClick it acts by itself, without it sends the form it stands in.
export const Button = ({ id, onClick, children, main = true, mark, disabled, provider }: { id?: string; onClick?: () => void; children: ReactNode; main?: boolean; mark?: ReactNode; disabled?: boolean; provider?: string }) =>
  <button type={onClick ? 'button' : 'submit'} className={`btn signin-btn${main ? ' primary' : ''}`} data-do={id} data-provider={provider} onClick={onClick} disabled={disabled}>{mark}{children}</button>;

export function Field({ label, name, type = 'text', value, complete, bad = '', focus = false, minLength }: { label: string; name: string; type?: string; value?: string; complete: string; bad?: string; focus?: boolean; minLength?: number }) {
  const id = useId();
  return (
    <div className={`signin-field${bad ? ' bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} type={type} defaultValue={value} autoComplete={complete} minLength={minLength} required autoFocus={focus} spellCheck={false} aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${id}-bad` : undefined} />
      {bad ? <em id={`${id}-bad`} role="alert">{bad}</em> : null}
    </div>
  );
}
export const NewPassword = ({ focus }: { focus: boolean }) => <><Field label={t('Password')} name="passphrase" type="password" complete="new-password" minLength={8} focus={focus} /><Field label={t('Type it again')} name="repeat" type="password" complete="new-password" minLength={8} /></>;
export const Bad = ({ text }: { text: string }) => text ? <p className="signin-bad" role="alert">{text}</p> : null;
export const Check = ({ name, children, checked, onChange }: { name: string; children: ReactNode; checked?: boolean; onChange?: (on: boolean) => void }) =>
  <label className="signin-check"><input type="checkbox" name={name} {...(onChange ? { checked, onChange: event => onChange(event.target.checked) } : { defaultChecked: checked })} /><span>{children}</span></label>;
export const Stay = () => <Check name="staySignedIn" checked>{t('Stay signed in on this computer')}</Check>;

// One real field over six boxes, so pasting a code works and a screen reader meets one field.
export function Code({ label, bad = '', busy, onDone }: { label: string; bad?: string; busy: boolean; onDone: (code: string) => void }) {
  const [typed, setTyped] = useState(''), [on, setOn] = useState(false), field = useRef<HTMLInputElement>(null), id = useId();
  // Empty again once an answer came, so the next try starts at the first box.
  useEffect(() => { if (!busy) setTyped(''); }, [busy]);
  const toEnd = () => { setOn(true); field.current?.setSelectionRange(6, 6); };
  const change = (value: string) => { const code = value.replace(/\D/g, '').slice(0, 6); setTyped(code); if (code.length === 6 && code !== typed) onDone(code); };
  return (
    <div>
      <div className={`signin-code${bad ? ' bad' : ''}`}>
        <input ref={field} name="code" value={typed} onChange={event => change(event.target.value)} onFocus={toEnd} onClick={toEnd} onBlur={() => setOn(false)} readOnly={busy} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label={label} aria-invalid={bad ? true : undefined} aria-describedby={bad ? id : undefined} />
        {[0, 1, 2, 3, 4, 5].map(at => <span key={at} aria-hidden="true" className={on && at === Math.min(typed.length, 5) ? 'on' : undefined}>{typed[at]}</span>)}
      </div>
      {bad ? <p className="signin-bad" id={id} role="alert">{bad}</p> : null}
    </div>
  );
}

export type RowItem = { id: string; line: keyof typeof LINES; title: string; text: string; onClick: () => void };
export const Rows = ({ rows, disabled }: { rows: RowItem[]; disabled?: boolean }) => <div className="signin-rows">{rows.map(row =>
  <button type="button" key={row.id} className="signin-row" data-do={row.id} onClick={row.onClick} disabled={disabled}><Line name={row.line} size={20} /><span><b>{row.title}</b><small>{row.text}</small></span><Line name="next" size={16} /></button>)}</div>;
