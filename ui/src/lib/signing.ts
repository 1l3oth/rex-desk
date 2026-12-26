import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { dateText, longDay, t } from './i18n';
import { placeName } from './phones';
import { queryClient } from './query';

export type Passkey = { id: string; name: string; madeAt: string; usedAt: string | null };
export type Account = { id: string; provider: string };
export type Device = { id: string; name: string; kind: string; place: string; usedAt: string; this?: boolean };
export type SignInAsk = { id: string; number: string; name: string; place: string; at: string; until: string };
export type LostWait = { id: string; name: string; place: string; since: string; until: string; this?: boolean; mine?: boolean };
export type AtStep = { id: string; name: string; place: string; at: string; wrong: number };
// readOnly: a phone may look at it, every change is made at the computer.
export type Standing = {
  offered: { step: boolean; passkey: boolean }; on: boolean; code: boolean; backupLeft: number; passkeys: Passkey[]; trusted: { id: string; name: string; until: string }[]; accounts: Account[]; devices: Device[];
  atStep: AtStep[]; undo: string | null; asks: SignInAsk[]; waits: LostWait[]; email: string; readOnly?: boolean;
};

// The account's own settings for signing in (src/signing.js). They answer in the app window only.
export const signing = <Answer = Record<string, unknown>>(name: string, data: unknown = {}) => api<Answer>(`/signing/${name}`, { method: 'POST', data });
export const useStanding = () => useQuery({ queryKey: ['signing'], queryFn: () => signing<Standing>('look'), retry: false, refetchOnMount: 'always', refetchOnWindowFocus: 'always' });
export const lookAgain = () => queryClient.refetchQueries({ queryKey: ['signing'] });

// The account server's no, in words. own: what a code means at this very place.
export function inWords(error: unknown, own: Record<string, string> = {}): string {
  const { code, left, retryAfter = 60 } = error instanceof ApiError ? error.told : {};
  if (code && own[code]) return own[code];
  if (code === 'wrong') return `${t('That code is not right.')}${left ? ` ${left === 1 ? t('1 try left.') : t`${left} tries left.`}` : ''}`;
  if (code === 'wait') return t`Try again in ${Math.ceil(retryAfter / 60)} min`;
  if (code === 'signed_out') return t('Your sign-in ended. Sign in again.');
  if (code === 'not_found' || code === 'bad_request') return t('That is not there any more.');
  if (code === 'not_offered') return t('This is not open for your account yet.');
  return code === 'unreached' || code === 'here_only' || !code ? (error as Error).message : t('That did not work. Try again in a minute.');
}

const clock = (at: Date) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const daysAgo = (at: Date) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
export const day = (value: string) => longDay(value, new Date(value).getFullYear() !== new Date().getFullYear());
/** "today, 22:10", "Tuesday, 22:10" or "3 December, 22:10". */
export function dayTime(value: string) {
  const at = new Date(value), away = daysAgo(at);
  return `${away === 0 ? t('today') : away === 1 ? t('yesterday') : Math.abs(away) < 7 ? dateText(at, { weekday: 'long' }) : day(value)}, ${clock(at)}`;
}
export function lastUsed(value: string) {
  const away = daysAgo(new Date(value));
  return away <= 0 ? t('Last used today') : away === 1 ? t('Last used yesterday') : t`Last used ${day(value)}`;
}
export const near = (place = '') => { const name = placeName(place); return name && t`near ${name}`; };
export const isPhone = (name: string) => /iPhone|iPad|Android/.test(name);

// A passkey is made on a page in the browser. The app looks every 3 s whether it is there, while its window can be seen; the page lives 5 minutes.
export function useNewPasskey(added: () => void) {
  const [url, setUrl] = useState(''), had = useRef<string[]>([]), done = useRef(added); done.current = added;
  useEffect(() => {
    if (!url) return;
    const over = Date.now() + 5 * 60000; let off = false;
    const timer = setInterval(() => {
      if (Date.now() > over) { setUrl(''); return; }
      if (document.visibilityState !== 'visible') return;
      void signing<Standing>('look').then(now => { if (off || now.passkeys.every(key => had.current.includes(key.id))) return; setUrl(''); void lookAgain(); done.current(); }, () => {});
    }, 3000);
    return () => { off = true; clearInterval(timer); };
  }, [url]);
  const open = (to = url) => { window.open(to, '_blank', 'noopener'); };
  return { url, open, start: (to: string, keys: Passkey[]) => { had.current = keys.map(key => key.id); setUrl(to); open(to); }, stop: () => setUrl('') };
}

// Someone may be asking to come in right now, so a window that comes to the front looks.
export function lookWhenFront() {
  if (!['127.0.0.1', 'localhost'].includes(location.hostname)) return () => {};
  const look = () => { if (document.visibilityState === 'visible') void signing('news').catch(() => {}); };
  window.addEventListener('focus', look); document.addEventListener('visibilitychange', look); look();
  return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look); };
}
