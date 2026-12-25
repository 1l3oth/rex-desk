import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ApiError, quietError } from '../lib/api';
import { t } from '../lib/i18n';
import { inWords, signing } from '../lib/signing';
import { showOverlay } from './overlay';
import { Six } from './six';
import '../styles/prove.css';

type Way = 'passkey' | 'code' | 'backup' | 'email';
const FIELD = { code: 'code', email: 'mail', backup: 'backup' } as const;
const OTHER = (): Record<Way, string> => ({ passkey: t('Use a passkey'), code: t('Use the code from my phone'), backup: t('Use a backup code'), email: t('Email me a code') });

/** Makes a call of the account. When it wants to know first who asks, the box "Is it you?" opens and the same call goes once more after the yes.
 * why: one sentence on what is about to change. Null when the person closed the box: then nothing happened. */
export async function proven<Answer>(call: () => Promise<Answer>, why: string): Promise<Answer | null> {
  try { return await call(); }
  catch (error) {
    const { code, by = [] } = error instanceof ApiError ? error.told : {}; if (code !== 'confirm_needed' || !by.length) throw error;
    const yes = await new Promise<boolean>(resolve => { const close = showOverlay(() => <Prove by={by as Way[]} why={why} done={answer => { close(); resolve(answer); }} />); });
    return yes ? call() : null;
  }
}

function Prove({ by, why, done }: { by: Way[]; why: string; done: (yes: boolean) => void }) {
  const [way, setWay] = useState(by[0]), [typed, setTyped] = useState(''), [email, setEmail] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [url, setUrl] = useState('');
  const id = useId(), box = useRef<HTMLFormElement>(null);
  // The try that counts: an answer to one the person left changes nothing any more.
  const now = useRef({}), whole = way === 'passkey' || (way === 'backup' ? typed.trim().length > 3 : typed.length === 6);
  const run = async (work: (still: () => boolean) => Promise<void>) => {
    const mine = now.current = {}, still = () => now.current === mine; setBusy(true); setBad('');
    try { await work(still); } catch (error) { if (still()) { setBad(inWords(error)); setTyped(''); setUrl(''); } } finally { if (still()) setBusy(false); }
  };
  const leave = () => { now.current = {}; if (url) void signing('confirmStop').catch(() => {}); };
  const close = () => { leave(); done(false); };
  const mail = () => run(async still => { const answer = await signing<{ email: string }>('confirmMail'); if (still()) { setEmail(answer.email); setTyped(''); } });
  const take = (next: Way) => { leave(); setWay(next); setTyped(''); setBad(''); setUrl(''); setBusy(false); };
  const go = (event: FormEvent) => {
    event.preventDefault(); if (busy || !whole) return;
    void run(async still => {
      if (way !== 'passkey') await signing('confirm', { [FIELD[way]]: typed.trim() });
      else { const opened = await signing<{ url: string }>('confirmBrowser'); if (!still()) return; setUrl(opened.url); window.open(opened.url, '_blank', 'noopener'); await fromBrowser(still); }
      if (still()) done(true);
    });
  };
  useEffect(() => { const before = document.activeElement as HTMLElement | null; return () => before?.focus?.(); }, []);
  // A code that went out already still works.
  useEffect(() => { if (way === 'email' && !email) void mail(); }, [way]);
  useEffect(() => { box.current?.querySelector<HTMLElement>('input, .btn.primary')?.focus(); }, [way, busy]);
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('input, button') || [])], edge = event.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0])?.focus(); }
  };
  const how = { passkey: url ? t('Go on in your browser.') : t('Your browser asks for your face, finger or PIN.'), code: t('Type the 6 digits from your authenticator app.'), backup: t('Type one of your backup codes. Each one works once.'), email: email ? t`We sent a 6-digit code to ${email}.` : busy ? t('We are sending a 6-digit code to your email.') : '' }[way];
  const wrong = bad ? `${id}-bad` : undefined;
  return (
    <div className="dialog-back confirm-back" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={keys}>
      <form ref={box} data-feature="prove" className="dialog confirm prove" role="dialog" aria-modal="true" aria-labelledby={id} aria-describedby={`${id}-why`} onSubmit={go} noValidate>
        <p id={id} className="confirm-text">{t('Is it you?')}</p>
        <p id={`${id}-why`} className="confirm-more" role="status">{why} {how}</p>
        {way === 'backup' ? <label className="prove-field">{t('Backup code')}<input name="backup" type="text" value={typed} onChange={event => setTyped(event.target.value)} readOnly={busy} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus aria-invalid={bad ? true : undefined} aria-describedby={wrong} /></label>
          : way === 'passkey' ? null : <div className={`prove-code${bad ? ' bad' : ''}`}><Six key={way} label={t('6-digit code')} typed={typed} onTyped={setTyped} busy={busy} bad={wrong} /></div>}
        {bad ? <p id={wrong} className="prove-bad" role="alert">{bad}</p> : null}
        <div className="prove-links">
          {way === 'email' ? <button type="button" className="linkish" aria-disabled={busy} onClick={() => { if (!busy) void mail(); }}>{t('Send it again')}</button> : null}
          {url ? <button type="button" className="linkish" onClick={() => window.open(url, '_blank', 'noopener')}>{t('Window did not open? Try again')}</button> : null}
          {by.filter(other => other !== way).map(other => <button key={other} type="button" className="linkish" data-way={other} onClick={() => take(other)}>{OTHER()[other]}</button>)}
        </div>
        <div className="confirm-foot"><button type="button" className="btn" onClick={close}>{t('Not now')}</button><button type="submit" className="btn primary" aria-disabled={busy || !whole}>{t('Continue')}</button></div>
      </form>
    </div>
  );
}

// Waits for the yes from the browser. A line that drops for a moment does not end it.
async function fromBrowser(still: () => boolean) {
  for (let misses = 0; still();) {
    try { if (!(await signing<{ waiting?: boolean }>('confirmWait')).waiting) return; misses = 0; }
    catch (error) { if (!quietError(error) || ++misses > 6) throw error; await new Promise(resolve => setTimeout(resolve, 1000)); }
  }
}
