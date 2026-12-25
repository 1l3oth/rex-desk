import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ApiError } from '../../lib/api';
import { t } from '../../lib/i18n';
import { lock, lockNo, type Done } from '../../lib/lock';
import { showOverlay } from '../../components/overlay';
import '../../styles/lock.css';

type Shell = { title: string; more?: ReactNode; children?: ReactNode; foot: ReactNode; onClose: () => void; onSubmit?: () => void };
// The app's own confirm box with something to fill in.
function Box({ title, more, children, foot, onClose, onSubmit }: Shell) {
  const id = useId(), box = useRef<HTMLFormElement>(null);
  useEffect(() => { const before = document.activeElement as HTMLElement | null; (box.current?.querySelector<HTMLElement>('input, textarea, [data-first]'))?.focus(); return () => before?.focus?.(); }, []);
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('input, textarea, button') || [])], edge = event.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0])?.focus(); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); onSubmit?.(); };
  return (
    <div className="dialog-back confirm-back" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={keys}>
      <form ref={box} data-feature="lock-box" className="dialog confirm lk-check" role="alertdialog" aria-modal="true" aria-labelledby={id} aria-describedby={more ? `${id}-more` : undefined} onSubmit={submit} noValidate>
        <p id={id} className="confirm-text">{title}</p>
        {more ? <p id={`${id}-more`} className="confirm-more">{more}</p> : null}
        {children}
        <div className="confirm-foot">{foot}</div>
      </form>
    </div>
  );
}
const opened = <Answer,>(draw: (done: (answer: Answer) => void) => ReactNode) => new Promise<Answer>(resolve => { const close = showOverlay(() => draw(answer => { close(); resolve(answer); })); });
const Said = ({ text }: { text: string }) => (text ? <p className="lk-said no" role="alert">{text}</p> : null);

/** A yes or no with its own words on both buttons. safe: the blue button is the one that changes nothing. */
export const question = ({ title, more, no, yes, safe = false }: { title: string; more: string; no: string; yes: string; safe?: boolean }) => opened<boolean>(done => {
  const stay = <button key="no" type="button" data-first className={`btn${safe ? ' primary' : ''}`} onClick={() => done(false)}>{no}</button>, go = <button key="yes" type="button" className={`btn${safe ? '' : ' danger'}`} onClick={() => done(true)}>{yes}</button>;
  return <Box title={title} more={more} onClose={() => done(false)} foot={safe ? [go, stay] : [stay, go]} />;
});

function Password({ done }: { done: (yes: boolean) => void }) {
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const go = async () => {
    if (busy || !typed) return; setBusy(true); setBad('');
    try { await lock('password', { passphrase: typed }); done(true); } catch (error) { setBad(lockNo(error)); setTyped(''); setBusy(false); }
  };
  return (
    <Box title={t('Type your password')} more={t('The one you open Rex Desk with on this computer. So nobody who just sits down here can do this.')} onClose={() => done(false)} onSubmit={() => void go()}
      foot={<><button type="button" className="btn" onClick={() => done(false)}>{t('Not now')}</button><button type="submit" className="btn primary" disabled={busy || !typed}>{t('Continue')}</button></>}>
      <label className="lk-field">{t('Password')}<input type="password" value={typed} onChange={event => setTyped(event.target.value)} readOnly={busy} autoComplete="current-password" aria-invalid={bad ? true : undefined} /></label>
      <Said text={bad} />
    </Box>
  );
}
/** Makes a call that needs the password of this computer: the box opens when it is asked for, and the same call goes once more. Null when the person closed it. */
export async function withPassword<Answer>(call: () => Promise<Answer>): Promise<Answer | null> {
  try { return await call(); }
  catch (error) { if (!(error instanceof ApiError) || error.told.code !== 'password_needed') throw error; return await opened<boolean>(done => <Password done={done} />) ? call() : null; }
}

// One real field over four boxes, like the six digits of a code.
function Four({ typed, onTyped, busy }: { typed: string; onTyped: (text: string) => void; busy: boolean }) {
  const [on, setOn] = useState(false), field = useRef<HTMLInputElement>(null), toEnd = () => { setOn(true); field.current?.setSelectionRange(4, 4); };
  return (
    <div className="lk-four">
      <input ref={field} value={typed} onChange={event => onTyped(event.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 4))} onFocus={toEnd} onClick={toEnd} onBlur={() => setOn(false)} readOnly={busy} type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-label={t('Last 4 letters and numbers')} />
      {[0, 1, 2, 3].map(at => <span key={at} aria-hidden="true" className={on && at === Math.min(typed.length, 3) ? 'on' : undefined}>{typed[at]}</span>)}
    </div>
  );
}
type Typing = { title: string; more: string; stay: string; yes: string; press: (typed: string) => Promise<Done | null> };
function LastFour({ title, more, stay, yes, press, done }: Typing & { done: (answer: Done | null) => void }) {
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const go = async () => {
    if (busy || typed.length < 4) return; setBusy(true); setBad('');
    try {
      const answer = await press(typed); if (!answer) { setBusy(false); return; }
      if (answer.why !== 'typed') { done(answer); return; }
      setBad(t('These are not the last 4 of your key. Look at your paper or file again.')); setTyped('');
    } catch (error) { setBad(lockNo(error)); }
    setBusy(false);
  };
  return (
    <Box title={title} more={more} onClose={() => done(null)} onSubmit={() => void go()}
      foot={<><button type="button" className="btn" onClick={() => done({ ok: false, why: 'left' })}>{t('Not now')}</button><button type="submit" className="btn primary" disabled={busy || typed.length < 4}>{yes}</button></>}>
      <Four typed={typed} onTyped={setTyped} busy={busy} />
      <Said text={bad} />
      <button type="button" className="lk-again" onClick={() => done(null)}>{t('Show the key again')}</button>
      <p className="lk-stay">{stay}</p>
    </Box>
  );
}
/** Asks for the last 4 signs of the key and then does it. Null: the key is looked at again, why "left": the person wants none of it now. */
export const lastFour = (words: Typing) => opened<Done | null>(done => <LastFour {...words} done={done} />);

// Four signs, a dash, four signs, on two lines, as it stands on the paper.
const LONG = 32, signs = (text: string) => text.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, LONG);
const inFours = (text: string) => (signs(text).match(/.{1,4}/g) || []).reduce((out, part, at) => out + (at ? (at === 4 ? '\n' : '-') : '') + part, '');
function MyKey({ done }: { done: (nothing: null) => void }) {
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [works, setWorks] = useState(false), [bad, setBad] = useState(''), last = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (works) last.current?.focus(); }, [works]);
  const go = async () => {
    if (works) { done(null); return; } if (busy || signs(typed).length < LONG) return; setBusy(true); setBad('');
    try {
      const { ok, why } = await lock<Done>('check', { key: typed });
      if (ok) setWorks(true); else setBad(why === 'typed' ? t('This key has a typing mistake. Check it again.') : t('This key does not open your desk. A newer one may have replaced it.'));
    } catch (error) { setBad(lockNo(error)); }
    setBusy(false);
  };
  return (
    <Box title={t('Check your key')} more={t('Type the whole key from your paper or file. This only tells you whether it works, nothing changes.')} onClose={() => done(null)} onSubmit={() => void go()}
      foot={works ? <button ref={last} type="submit" className="btn primary">{t('Done')}</button> : <><button type="button" className="btn" onClick={() => done(null)}>{t('Close')}</button><button type="submit" className="btn primary" disabled={busy || signs(typed).length < LONG}>{t('Check')}</button></>}>
      <textarea className={`lk-type${bad ? ' no' : ''}`} rows={2} value={typed} readOnly={busy || works} spellCheck={false} autoComplete="off" autoCapitalize="characters" aria-label={t('Recovery key')} aria-invalid={bad ? true : undefined}
        onChange={event => { const { value, selectionStart } = event.target; setBad(''); setTyped(selectionStart === value.length ? inFours(value) : value); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void go(); } }} />
      {works ? <p className="lk-said" role="status"><svg className="lk-ic lk-good" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>{t('It works. Put it back where you keep it.')}</p> : <Said text={bad} />}
    </Box>
  );
}
export const checkMyKey = () => opened<null>(done => <MyKey done={done} />);
