import { useEffect, useRef, useState } from 'react';
import { ApiError, quietError } from '../lib/api';
import { t } from '../lib/i18n';
import { inWords, signing } from '../lib/signing';
import { AskBox, Wrong } from './ask-box';
import { showOverlay } from './overlay';
import { Six } from './six';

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
  const go = () => run(async still => {
    if (way !== 'passkey') await signing('confirm', { [FIELD[way]]: typed.trim() });
    else { const opened = await signing<{ url: string }>('confirmBrowser'); if (!still()) return; setUrl(opened.url); window.open(opened.url, '_blank', 'noopener'); await fromBrowser(still); }
    if (still()) done(true);
  });
  // A code that went out already still works.
  useEffect(() => { if (way === 'email' && !email) void mail(); }, [way]);
  const how = { passkey: url ? t('Go on in your browser.') : t('Your browser asks for your face, finger or PIN.'), code: t('Type the 6 digits from your authenticator app.'), backup: t('Type one of your backup codes. Each one works once.'), email: email ? t`We sent a 6-digit code to ${email}.` : busy ? t('We are sending a 6-digit code to your email.') : '' }[way];
  return (
    <AskBox feature="prove" title={t('Is it you?')} why={`${why} ${how}`} bad={bad} busy={busy} whole={whole} at={way} onOk={() => void go()} onClose={close}>{wrong => <>
      {way === 'backup' ? <label className="prove-field">{t('Backup code')}<input name="backup" type="text" value={typed} onChange={event => setTyped(event.target.value)} readOnly={busy} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus aria-invalid={bad ? true : undefined} aria-describedby={wrong} /></label>
        : way === 'passkey' ? null : <div className={`prove-code${bad ? ' bad' : ''}`}><Six key={way} label={t('6-digit code')} typed={typed} onTyped={setTyped} busy={busy} bad={wrong} /></div>}
      <Wrong id={wrong} text={bad} />
      <div className="prove-links">
        {way === 'email' ? <button type="button" className="linkish" aria-disabled={busy} onClick={() => { if (!busy) void mail(); }}>{t('Send it again')}</button> : null}
        {url ? <button type="button" className="linkish" onClick={() => window.open(url, '_blank', 'noopener')}>{t('Window did not open? Try again')}</button> : null}
        {by.filter(other => other !== way).map(other => <button key={other} type="button" className="linkish" data-way={other} onClick={() => take(other)}>{OTHER()[other]}</button>)}
      </div></>}</AskBox>
  );
}

// Waits for the yes from the browser. A line that drops for a moment does not end it.
async function fromBrowser(still: () => boolean) {
  for (let misses = 0; still();) {
    try { if (!(await signing<{ waiting?: boolean }>('confirmWait')).waiting) return; misses = 0; }
    catch (error) { if (!quietError(error) || ++misses > 6) throw error; await new Promise(resolve => setTimeout(resolve, 1000)); }
  }
}
