import { useState, type ReactNode } from 'react';
import { askConfirm } from '../../../../public/confirm.js';
import { AskBox, Wrong } from '../../components/ask-box';
import { showOverlay } from '../../components/overlay';
import { proven } from '../../components/prove';
import { Six } from '../../components/six';
import { t } from '../../lib/i18n';
import { inWords, lookAgain, signing, type Account, type Device, type Standing } from '../../lib/signing';
import { toast } from './ctx';

type Made = { madeAt: string; here: boolean };
/** What is left after "It was not me": every key, each with the day it was made. */
export type Left = { kept?: boolean; passkeys: (Made & { id: string; name: string })[]; code: Made | null; backup: Made | null; accounts: (Account & { madeAt: string })[]; removed: { code: boolean; backup: boolean; passkeys: unknown[] }; undo?: string | null };
export type View = { at: 'home' | 'code' | 'passkeys' } | { at: 'scan'; secret: string; picture: string } | { at: 'codes'; codes: string[]; turnOn: boolean; then?: View } | { at: 'on'; others: Device[] } | { at: 'left'; left: Left };
export type PageProps = { now: Standing; go: (view: View) => void };

const why = () => t('This changes how you sign in, so we check it is really you.');
const LAST = () => ({ not_now: t('This is your only one. Set up another first.') });

/** A change of the account. It may ask "Is it you?" first. Null when the person closed that, or when it did not work: then the page said why. */
export async function change<Answer = { ok: boolean }>(name: string, data: unknown = {}, own: Record<string, string> = LAST()): Promise<Answer | null> {
  try { const answer = await proven(() => signing<Answer>(name, data), why()); if (answer) await lookAgain(); return answer; }
  catch (error) { toast(inWords(error, own), true); await lookAgain(); return null; }
}
export const sure = (title: string, more: string, ok: string, danger = true): Promise<boolean> => askConfirm(`${title}\n\n${more}`, { ok, danger });

const ask = <Answer,>(render: (done: (answer: Answer | null) => void) => ReactNode) => new Promise<Answer | null>(resolve => { const close = showOverlay(() => render(answer => { close(); resolve(answer); })); });

type WordsBox = { title: string; why: string; label: string; ok: string; value?: string; secret?: boolean; least?: number; most?: number; hint?: string; send: (typed: string) => Promise<unknown> };
/** One line to type. It stays open with what was typed until it worked. */
export const askWords = (box: WordsBox) => ask<true>(done => <Words {...box} done={done} />);
function Words({ title, why: more, label, ok, value = '', secret = false, least = 1, most = 60, hint = '', send, done }: WordsBox & { done: (answer: true | null) => void }) {
  const [typed, setTyped] = useState(value), [seen, setSeen] = useState(!secret), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), whole = typed.trim().length >= least;
  const go = async () => { setBusy(true); setBad(''); try { if (await proven(() => send(secret ? typed : typed.trim()), why())) { done(true); return; } } catch (error) { setBad(inWords(error)); } setBusy(false); };
  return (
    <AskBox feature="signing-box" title={title} why={more} bad={bad} ok={ok} busy={busy} whole={whole} onOk={() => void go()} onClose={() => done(null)}>{wrong => <>
      <label className="prove-field">{label}<span className="prove-line"><input name="words" type={seen ? 'text' : 'password'} value={typed} maxLength={most} onChange={event => { setTyped(event.target.value); setBad(''); }} readOnly={busy} autoComplete={secret ? 'new-password' : 'off'} spellCheck={false} aria-invalid={bad ? true : undefined} aria-describedby={wrong} />
        {secret ? <button type="button" className="linkish" aria-pressed={seen} onClick={() => setSeen(!seen)}>{seen ? t('Hide') : t('Show')}</button> : null}</span>{hint ? <small>{hint}</small> : null}</label>
      <Wrong id={wrong} text={bad} /></>}</AskBox>
  );
}

type CodeBox<Answer> = { title: string; why: string; ok: string; send: (code: string) => Promise<Answer>; again: () => Promise<unknown> };
/** The six digits of a mail that is on its way. */
export const askCode = <Answer,>(box: CodeBox<Answer>) => ask<Answer>(done => <Code {...box} done={done} />);
function Code<Answer>({ title, why: more, ok, send, again, done }: CodeBox<Answer> & { done: (answer: Answer | null) => void }) {
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const run = async (work: () => Promise<Answer | null>) => { setBusy(true); setBad(''); try { const answer = await work(); if (answer) { done(answer); return; } } catch (error) { setBad(inWords(error)); } setTyped(''); setBusy(false); };
  return (
    <AskBox feature="signing-box" title={title} why={more} bad={bad} ok={ok} danger busy={busy} whole={typed.length === 6} onOk={() => void run(() => send(typed))} onClose={() => done(null)}>{wrong => <>
      <div className={`prove-code${bad ? ' bad' : ''}`}><Six label={t('6-digit code')} typed={typed} onTyped={setTyped} busy={busy} bad={wrong} /></div><Wrong id={wrong} text={bad} />
      <div className="prove-links"><button type="button" className="linkish" aria-disabled={busy} onClick={() => { if (!busy) void run(() => again().then(() => null)); }}>{t('Send it again')}</button></div></>}</AskBox>
  );
}

// ---------- what more than one page does ----------
export const Marked = { google: 'Google', github: 'GitHub' } as Record<string, string>;
export async function notMe({ now, go }: PageProps) {
  const more = now.on ? t('Every other device is signed out. Then we go through your keys together. You stay in here.') : t('Every other device is signed out. Your password, Google and GitHub are disconnected. You stay in here.');
  if (!await sure(t('Was it not you?'), more, t('Sign everyone else out'))) return;
  const left = await change<Left>('notMe'); if (left) go({ at: 'left', left });
}
/** For a second step that somebody else turned on: off again with a code by mail. */
export async function undoIt({ now, go }: PageProps) {
  if (!await sure(t('Turn the second step off again?'), t('This is for a second step that somebody else turned on. We send a code to your mail. Every other device is signed out, and your password, Google and GitHub are disconnected.'), t('Send me the code'))) return;
  if (!await change('undoMail')) return;
  const left = await askCode<Left>({ title: t('Turn it off with the code from your mail'), why: t`We sent a 6-digit code to ${now.email}.`, ok: t('Turn off'), send: mail => signing<Left>('undo', { mail }), again: () => signing('undoMail') });
  if (left) { await lookAgain(); go({ at: 'left', left }); }
}
export async function turnOff() {
  if (!await sure(t('Turn the second step off?'), t('The code from your phone and your backup codes are gone then. Passkeys stay. Whoever gets into your email can sign in as you.'), t('Turn off'))) return;
  if (await change('off')) toast(t('The second step is off.'));
}
/** New backup codes: the old ones stop at once. */
export async function newCodes(go: (view: View) => void, { turnOn = false, then }: { turnOn?: boolean; then?: View } = {}) {
  const made = await change<{ codes: string[] }>('backup'); if (made) go({ at: 'codes', codes: made.codes, turnOn, then });
}
export async function setUpCode(go: (view: View) => void) { const start = await change<{ secret: string; picture: string }>('codeStart'); if (start) go({ at: 'scan', ...start }); }
