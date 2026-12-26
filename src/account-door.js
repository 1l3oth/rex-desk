import os from 'node:os';
import { ACCOUNT_API, callAccountApi, unreached } from './rexdesk-account.js';

const NAMES = { INVALID_OTP: 'wrong', OTP_EXPIRED: 'old', TOO_MANY_ATTEMPTS: 'spent', INVALID_EMAIL_OR_PASSWORD: 'wrong', WAIT: 'wait', EMAIL_NOT_VERIFIED: 'unconfirmed', MAIL_FAILED: 'no_mail' };
const PLAIN = new Set(['wrong', 'wait', 'signed_out', 'not_now']);
const digits = text => String(text ?? '').replace(/\D/g, '');
// What the account server calls a browser that has no name of its own.
const BROWSER = /^(Chrome|Edge|Firefox|Safari)(,|$)/;

// Someone's very first desk: no second step yet, and no other computer runs Rex Desk with this account. A browser that is signed in is no desk.
export const firstVisit = ({ on, offered, devices = [] }) => on || devices.some(item => !item.this && item.kind === 'computer' && !BROWSER.test(item.name)) ? null : { first: true, offered: { step: offered?.step === true, passkey: offered?.passkey === true } };

// A no of the server in the few words the sign-in page knows.
export function refusal(error) {
  const code = error.reason ? 'unreached' : NAMES[error.code] || (PLAIN.has(error.code) ? error.code : error.status === 429 ? 'wait' : 'failed');
  return { status: error.reason ? 503 : error.status || 400, body: { error: error.message, code, ...(error.left === undefined ? {} : { left: error.left }), ...(code === 'wait' ? { retryAfter: Number(error.retryAfter) || 60 } : {}), ...(error.reason ? { reason: error.reason } : {}) } };
}
const no = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
// A page some network put in between answers 200 as well, and it says nothing about the sign-in.
export const strange = () => unreached('STRANGE_ANSWER');

// Signing in to the Rex Desk account from the app window. The key of a sign-in stays in here, also once the server says it is whole,
// until the desk is open or the person leaves. The page never gets it, and whole gives it out only after the server's yes.
export class AccountDoor {
  constructor({ keep, base = ACCOUNT_API, fetcher = fetch, deviceName = os.hostname() }) {
    this.keep = keep; this.base = base; this.fetcher = fetcher; this.deviceName = deviceName; this.now = null; this.turn = 0;
  }
  get half() { return Boolean(this.now || this.keep.waiting); }
  get whole() { return this.now?.whole || null; }
  async held() {
    if (this.now) return this.now;
    const turn = this.turn, kept = await this.keep.waitingSignIn(); if (turn === this.turn) this.now ||= kept;
    return this.now;
  }
  async call(method, pathname, body, { token = this.now?.token, email = this.now?.user?.email, trusted = false } = {}) {
    const trust = trusted && email ? await this.keep.trustOf(email) : '';
    return callAccountApi(this.fetcher, this.base, method, pathname, { token, body, headers: { ...(pathname.startsWith('/api/auth/') ? { origin: new URL(this.base).origin } : {}), ...(trust ? { 'x-rd-trust': trust } : {}) } });
  }
  ways() { return this.call('GET', '/signin/ways', undefined, { token: '' }); }
  async mail({ email }) {
    await this.call('POST', '/api/auth/email-otp/send-verification-otp', { email: String(email || '').trim().toLowerCase(), type: 'sign-in' }, { token: '' });
    return { sent: true };
  }
  code({ email, otp }) { return this.first('email', '/api/auth/sign-in/email-otp', email, { otp: digits(otp) }); }
  password({ email, password }) { return this.first('password', '/api/auth/sign-in/email', email, { password: String(password || '') }); }
  async first(way, pathname, given, proof) {
    const email = String(given || '').trim().toLowerCase(), turn = ++this.turn;
    const { token, user } = await this.call('POST', pathname, { email, ...proof }, { token: '', email, trusted: true });
    if (!token) throw strange();
    await this.hold({ token, user, way }, turn);
    await this.name(token);
    return this.state();
  }
  // Takes the place of an older sign-in, unless the person left in the meantime.
  async hold(now, turn) {
    if (turn === this.turn) await this.drop();
    if (turn !== this.turn) { void this.signOut(now.token); throw no('signed_out', 'This sign-in was left.'); }
    this.now = now;
  }
  // One that came back from the browser is whole already, and is kept like the others.
  async take(whole) { await this.hold({ ...whole, whole }, ++this.turn); void this.name(whole.token); }
  name(token) { return this.call('POST', '/signin/name', { name: this.deviceName, kind: 'computer' }, { token }).catch(() => {}); }
  async state() {
    const now = await this.held(); if (!now) return { state: 'out' };
    const told = await this.call('GET', '/signin/state', undefined, { trusted: true });
    if (this.now !== now) return { state: 'out' };
    if (told.state === 'in') { now.whole = { token: now.token, expiresAt: now.expiresAt || '', user: { ...now.user, ...told.user }, way: now.way }; return { state: 'in' }; }
    if (told.state === 'out') { this.now = null; await this.keep.keepWaiting(null); return { state: 'out', ended: true }; }
    if (told.state !== 'step') throw strange();
    if (this.keep.waiting && !told.wait) await this.keep.keepWaiting(null);
    return { ...told, canTrust: this.keep.canLock };
  }
  open() { if (!this.now) throw no('signed_out', 'Your sign-in ended. Sign in again.', 401); return this.now; }
  async step({ way, code, trust }) {
    const now = this.open(), backup = way === 'backup';
    const done = await this.call('POST', `/signin/step/${backup ? 'backup' : 'code'}`, { code: backup ? String(code || '').trim() : digits(code), trust: trust === true && this.keep.canLock });
    if (done.trustKey) await this.keep.trust(now.user.email, done.trustKey).catch(error => console.error(`This computer could not be remembered as trusted: ${error.message}`));
    return { ...await this.state(), ...(done.backupLeft === undefined ? {} : { backupLeft: done.backupLeft }) };
  }
  async ask() { this.open(); await this.call('POST', '/signin/step/ask', {}); return this.state(); }
  async lost() { const now = this.open(); await this.call('POST', '/signin/step/lost', {}); await this.keep.keepWaiting(now); return this.state(); }
  async stop() { await this.held(); this.open(); await this.call('POST', '/signin/step/lost/stop', {}); return this.state(); }
  // What the person wants to be called. The account keeps it, so it is the same on every device.
  async called({ name: given }) {
    await this.held(); if (!this.whole) throw no('signed_out', 'Your sign-in ended. Sign in again.', 401); const name = String(given || '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!name) throw no('failed', 'Type a name first.');
    await this.call('POST', '/api/auth/update-user', { name }); return this.state();
  }
  // The person says the second step is not theirs: the mail with the link that turns it off goes out once more.
  async disown() { this.open(); await this.call('POST', '/signin/step/not-you', {}); return { sent: true }; }
  // The desk is open and has the key now: nothing of it stays here.
  async opened() { this.turn++; this.now = null; await this.keep.keepWaiting(null); }
  // A desk was opened without it: only 3 days that are not over yet stay for later.
  async aside() { if (this.whole || !this.keep.waiting) await this.leave(); else { this.turn++; this.now = null; } }
  signOut(token) { return this.call('POST', '/api/auth/sign-out', {}, { token }).catch(() => {}); }
  async drop() { await this.held(); const token = this.now?.token; this.now = null; await this.keep.keepWaiting(null); if (token) await this.signOut(token); }
  async leave() { this.turn++; await this.drop(); return { state: 'out' }; }
}
export const DOOR_CALLS = new Set(['ways', 'mail', 'code', 'password', 'state', 'step', 'ask', 'lost', 'stop', 'disown', 'leave', 'called']);
