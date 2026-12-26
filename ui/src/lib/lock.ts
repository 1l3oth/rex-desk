import { api, ApiError } from './api';
import { dateText, locale, t } from './i18n';
import { placeName } from './phones';
import { HELP_MAIL } from '../../../public/help-mail.js';

// The lock of the cloud copy (src/lock-calls.js). Its calls answer in the app window only, and the recovery key is never kept anywhere here.
export const lock = <Answer = { ok: boolean }>(name: string, data: unknown = {}) => api<Answer>(`/lock/${name}`, { method: 'POST', data });

export type Machine = { id: string; name: string; what?: string; place?: string; since?: string | number; this: boolean };
/** What stands in the way before the lock, or the key when nothing does. */
export type Look = {
  ready: boolean; why: '' | 'table' | 'desk' | 'sign_in' | 'old' | 'not_connected'; key?: string; computers: Machine[]; old: { node: string; name: string }[];
  twice: { name: string; here: boolean; signIns: Machine[] }[]; stray: Machine[]; desks: { workspace: string; name: string; computers: string[] }[]; then?: '' | 'password' | 'step';
};
/** waits: saved, and it goes on by itself. */
export type Done = { ok: boolean; why?: string; retryAfter?: number; waits?: boolean; look?: Look; by?: { name?: string } | string | null };
export type Manage = { since: string; made: string; goneBy: string; busy: string; computers: { node: string; name: string; this: boolean; at: string }[] };
/** How the lock stands, as it comes with the desk. from: the name of the computer, when this page is somewhere else. */
export type LockState = { on: boolean; offered: boolean; since: string; from?: string; stopped?: Stopped };
/** Who took the last try back. id: its sign-in, empty when it was this computer or is signed out already. */
export type Stopped = { id: string; name: string; at: number; mine: boolean; ended?: boolean };
/** again: a new copy of a locked one is made. maker: its key was shown on this computer. */
export type Locking = { is: 'locking' | 'stopped' | 'other' | 'faster' | 'closed'; percent?: number; why?: string; until?: number; by?: { name?: string } | string | null; long?: boolean; again?: boolean; maker?: boolean };

// The recovery key as it stands on the paper: four signs, a dash, four signs, on two lines.
export const KEY_SIGNS = 32;
export const signs = (text: string) => text.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, KEY_SIGNS);
export const inFours = (text: string) => (signs(text).match(/.{1,4}/g) || []).reduce((out, part, at) => out + (at ? (at === 4 ? '\n' : '-') : '') + part, '');

export const nameOf = (by: Locking['by']) => (typeof by === 'string' ? by : by?.name) || t('Another computer');
const sameDay = (one: Date, two: Date) => one.toDateString() === two.toDateString();
/** "December 25, 2026", or "2027년 1월 6일". A day without a time is that day everywhere. */
export const dayOf = (at: string | number, year = true) => dateText(new Date(/^\d{4}-\d\d-\d\d$/.test(String(at)) ? `${at}T12:00` : at), { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) });
const shortDay = (at: Date) => dayOf(at.getTime(), at.getFullYear() !== new Date().getFullYear());
/** "Windows, near Phnom Penh, signed in since December 3" */
export function machineLine({ what, place, since }: Machine) {
  const near = placeName(place), at = since ? new Date(since) : null;
  const when = at && (sameDay(at, new Date()) ? t`signed in since today, ${clock(at)}` : t`signed in since ${shortDay(at)}`);
  const line = [what, near && t`near ${near}`, when].filter(Boolean).join(', '); return line.charAt(0).toLocaleUpperCase(locale()) + line.slice(1);
}
const clock = (at: Date) => at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false });
/** "today at 14:05", or "yesterday at 14:05", "tomorrow at 14:05". */
export function momentOf(at: number) {
  const day = new Date(at), time = clock(day), now = Date.now(); if (sameDay(day, new Date(now))) return t`today at ${time}`;
  return sameDay(day, new Date(now - 86400000)) ? t`yesterday at ${time}` : sameDay(day, new Date(now + 86400000)) ? t`tomorrow at ${time}` : t`${shortDay(day)} at ${time}`;
}
const MONTH = 30 * 86400000;
export const longAway = (at: string) => Date.now() - Date.parse(at) >= MONTH;
export const lastSeen = (at: string) => { const day = new Date(at); return sameDay(day, new Date()) ? t('Last seen today') : t`Last seen ${shortDay(day)}`; };
export const notSince = (at: string) => shortDay(new Date(at));

/** Why the account does not let a lock start, '' for any other answer. */
export function refusedText(why = '', retryAfter = 60) {
  if (why === 'wait') return t`There were too many tries. You can start again ${momentOf(Date.now() + retryAfter * 1000)}.`;
  return ({ too_big: () => t`Your cloud copy is too big to be locked right now. Write to ${HELP_MAIL}, we help.`, needs_plan: () => t('Cloud backup needs a plan, and your account has none now. Get one, then lock your cloud copy.'),
    not_offered: () => t('The lock is not open for your account yet.'), no_copy: () => t('There is no cloud copy to lock yet.') } as Record<string, () => string>)[why]?.() || '';
}

/** The no of a call, in words. */
export function lockNo(error: unknown): string {
  const { code, left, retryAfter = 60 } = error instanceof ApiError ? error.told : {};
  if (code === 'wrong') return `${t('That password is not right.')}${left ? ` ${left === 1 ? t('1 try left.') : t`${left} tries left.`}` : ''}`;
  if (code === 'wait') return t`Try again in ${Math.ceil(retryAfter / 60)} min`;
  if (code === 'which') return t('Rex Desk cannot tell which sign-in that computer has. Sign it out in Devices, then come back.');
  if (code === 'gone') return t('That is not there any more.');
  if (code === 'signed_out') return t('Your sign-in ended. Sign in again.');
  const refused = refusedText(code); if (refused) return refused;
  return code === 'here_only' ? (error as Error).message : code || !(error instanceof ApiError && error.quiet) ? t('The cloud does not answer. Try again in a moment.') : error.message;
}
