import { t } from './i18n';
import { joinDesk } from './desk-parts';
import { forgetDesk, showsLastDesk } from './last-desk';

// What came with a no besides its sentence: a short word for it, and its numbers.
export interface Told { code?: string; left?: number; retryAfter?: number; by?: string[] }
export class ApiError extends Error {
  status: number;
  // Slow, out of reach or cut off: the computer may still answer, so pages keep what they show and try again quietly.
  quiet: boolean;
  told: Told;
  constructor(message: string, status = 0, quiet = false, told: Told = {}) { super(message); this.status = status; this.quiet = quiet; this.told = told; }
}
export const quietError = (error: unknown) => error instanceof ApiError && error.quiet;

const etags = new Map<string, string>();
const bodies = new Map<string, unknown>();

// A window being closed still counts as visible at that moment, and would drop a save on its way. The browser lets such a save
// finish only when it is small, so a big one goes the normal way.
let leaving = false;
if (typeof window !== 'undefined') { addEventListener('pagehide', () => { leaving = true; }, true); addEventListener('pageshow', () => { leaving = false; }, true); }
const outlives = (body: string) => (leaving || document.visibilityState === 'hidden') && new TextEncoder().encode(body).length < 60_000;

// The computer no longer lets this phone in: nothing of the desk stays here, and its notices stop.
const leaveDesk = async () => { await forgetDesk().catch(() => {}); await import('../lib/webpush').then(module => module.signOutPhone(null)).catch(() => {}); };
// public/boot-watch.js asks every few seconds, so it is often the first to see that this device is out. Signed out on our server: that stops the notices itself.
if (typeof window !== 'undefined') addEventListener('rex-out', event => { const { out, work } = (event as CustomEvent<{ out: string; work: Promise<void>[] }>).detail; work.push(out === 'refused' ? leaveDesk() : forgetDesk().catch(() => {})); });

type Options = { method?: string; data?: unknown; timeout?: number; etag?: boolean; retried?: boolean };

// Same contract as the classic page: JSON over /api with the x-rex-desk header, plain errors, sign-in on 401.
export async function api<T = unknown>(path: string, { method = 'GET', data, timeout = 0, etag = false, retried = false }: Options = {}): Promise<T> {
  // The desk on screen is only the cut copy of the last one: saving from it would write the cut texts and empty lists back.
  if (method !== 'GET' && showsLastDesk()) throw new ApiError(t('Rex Desk is still opening. Nothing was changed. Try again in a moment.'));
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-rex-desk': '1' };
  if (etag && etags.has(path)) headers['If-None-Match'] = etags.get(path)!;
  const held = bodies.get(path) as Record<string, unknown> | undefined;
  if (etag) headers['x-desk-parts'] = '1';
  const sending = data === undefined ? '' : JSON.stringify(data);
  let response: Response;
  // The time limit is for the computer to start answering. A big answer still coming in (a whole desk over the phone relay on a
  // slow line) is never cut off part way: that threw away every read on a phone, and the page then had nothing to show.
  const stop = new AbortController(), timer = timeout ? setTimeout(() => stop.abort(), timeout) : 0;
  try {
    response = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', ...(method !== 'GET' && outlives(sending) ? { keepalive: true } : {}), ...(data === undefined ? {} : { body: sending }), ...(timeout ? { signal: stop.signal } : {}) });
  } catch (error) {
    const slow = stop.signal.aborted || (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError';
    throw new ApiError(slow ? t('Your computer answered too slowly. Trying again.') : t('Cannot reach your computer. Trying again.'), 0, true);
  } finally { clearTimeout(timer); }
  if (etag && response.status === 304) {
    // The answer this question was asked with: an older read that came in meanwhile may have put the desk before it back.
    if (held) return held as T;
    // A 304 with no answer kept here has nothing to show: ask once more for the whole answer.
    etags.delete(path); if (!retried) return api<T>(path, { method, data, timeout, etag, retried: true });
  }
  // A relay that drops mid-answer cuts the body off after a 200: that is a failed read, never an empty answer.
  const text = await response.text().catch(() => null);
  if (text === null) throw new ApiError(t('The answer from your computer was cut off. Trying again.'), 0, true);
  let body: Record<string, unknown> = {};
  if (text) {
    try { body = JSON.parse(text); }
    catch {
      if (/text\/html/i.test(response.headers.get('content-type') || '')) { if (response.redirected) location.href = response.url; throw new ApiError(t('Sign in to Rex Desk again on this device.'), 401); }
      throw new ApiError(response.ok ? t('The answer from your computer was cut off. Trying again.') : t`Request failed (${response.status})`, response.status);
    }
  }
  if (response.status === 401 && body.signIn) {
    if (!retried) {
      const auth = await fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()).catch(() => null);
      if (auth?.current) return api<T>(path, { method, data, timeout, etag, retried: true });
    }
    // An ended sign-in also stops this phone's notices first, as the classic page did (signOutPhone(null): no account call).
    if (!location.hash.startsWith('#/signin')) { await leaveDesk(); location.hash = '#/signin'; }
    throw new ApiError(t('Sign in to Rex Desk.'), 401);
  }
  // This phone was signed out on the computer: the next page is the one that asks to come in.
  if (response.status === 403 && body.approve) { await leaveDesk(); location.reload(); }
  if (!response.ok) throw new ApiError(typeof body.error === 'string' ? t(body.error) : t`Request failed (${response.status})`, response.status, false, body as Told);
  if (response.headers.has('x-desk-parts')) body = joinDesk(held || {}, body);
  if (etag) { const tag = response.headers.get('etag'); if (tag) { etags.set(path, tag); bodies.set(path, body); } }
  return body as T;
}
