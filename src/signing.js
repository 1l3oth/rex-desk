import QRCode from 'qrcode';
import { ACCOUNT_API, callAccountApi, throughBrowser } from './rexdesk-account.js';

const no = (code, message, status) => Object.assign(new Error(message), { code, status });
// A no of the account server with the numbers the page needs. Never 401: that would sign the window out of the desk.
export function saidNo(error) {
  const { message, reason, left, retryAfter, by } = error, status = error.status === 401 ? 409 : error.status || 400;
  return { status: reason ? 503 : status, body: { error: message, code: reason ? 'unreached' : error.code || (status === 429 ? 'wait' : error.status ? 'failed' : ''), left, retryAfter, by, reason } };
}

const one = id => { if (!/^[\w-]{1,128}$/.test(String(id ?? ''))) throw no('bad_request', 'That is not there any more.', 400); return `/${id}`; };
const digits = text => String(text ?? '').replace(/\D/g, '');
// The calls that go to the account server as they are.
const PLAIN = {
  look: () => ['GET', ''],
  codeCheck: ({ code }) => ['POST', '/code', { code: digits(code) }],
  codeRemove: () => ['DELETE', '/code'],
  passkeyAdd: () => ['POST', '/passkeys/start'],
  passkeyName: ({ id, name }) => ['PATCH', `/passkeys${one(id)}`, { name: String(name ?? '') }],
  passkeyRemove: ({ id }) => ['DELETE', `/passkeys${one(id)}`],
  backup: () => ['POST', '/backup'],
  on: ({ saved }) => ['POST', '/on', { saved: saved === true }],
  off: () => ['POST', '/off'],
  undoMail: () => ['POST', '/undo/mail'],
  undo: ({ mail }) => ['POST', '/undo', { mail: digits(mail) }],
  signOut: ({ id }) => ['DELETE', `/devices${one(id)}`],
  othersOut: () => ['DELETE', '/devices'],
  untrust: ({ id }) => ['DELETE', `/trusted${one(id)}`],
  accountRemove: ({ id }) => ['DELETE', `/accounts${one(id)}`],
  accountAdd: ({ provider }) => ['POST', '/accounts', { provider: String(provider ?? '') }],
  password: ({ password }) => ['POST', '/password', { password: String(password ?? '') }],
  lostPhone: () => ['POST', '/waits/start'],
  stopWait: () => ['POST', '/waits/stop'],
  answer: ({ id, yes, number }) => ['POST', `/asks${one(id)}`, { yes: yes === true, number: String(number ?? '') }],
  notMe: () => ['POST', '/not-me'],
};
const AGAIN_MS = 15000;

// The account's own settings for signing in, for the page in the app window. The key of the sign-in stays in here.
export class Signing {
  constructor({ accountOf, base = ACCOUNT_API, fetcher = fetch, waitMs = 20000, onWaiting = () => {}, offered = () => true }) { Object.assign(this, { accountOf, base, fetcher, waitMs, onWaiting, offered, asked: null, door: null, own: new Set(), on: false, lookedAt: 0 }); }
  account() { const account = this.accountOf(); if (!account?.token) throw no('signed_out', 'Sign in with your Rex Desk account first.', 401); return account; }
  async call(method, pathname, body, { token } = this.account()) { return callAccountApi(this.fetcher, this.base, method, `/v1/signing${pathname}`, { token, body }); }
  async run(name, input) {
    if (!PLAIN[name]) return this[name](input);
    const { token } = this.account(), [method, pathname, data] = PLAIN[name](input), answer = await this.call(method, pathname, data, { token });
    if (name === 'look') { this.on = answer.on; this.keep(token, answer); return { ...answer, waits: answer.waits.map(wait => ({ ...wait, mine: this.own.has(wait.id) })), email: this.accountOf()?.user?.email || '' }; }
    if (name === 'answer') this.keep(token, { ...this.door, asks: this.door?.asks.filter(ask => ask.id !== input.id) });
    if (name === 'stopWait') this.keep(token, { asks: this.door?.asks });
    if (name === 'notMe') this.keep(token, {});
    return answer;
  }

  // Who asks to come in, and who said the phone is lost. In memory only, for the window on this computer: agents never see it.
  keep(token, { asks = [], waits = [] }) {
    const before = JSON.stringify(this.door); this.door = { token, asks, waits: waits.filter(wait => !wait.this) };
    this.untilOver(); if (JSON.stringify(this.door) !== before) this.onWaiting();
  }
  // A question that ran out leaves the page by itself.
  untilOver() {
    clearTimeout(this.over); const left = this.door.asks.map(ask => Date.parse(ask.until) - Date.now()).filter(ms => ms > 0); if (!left.length) return;
    this.over = setTimeout(() => { this.onWaiting(); this.untilOver(); }, Math.min(...left) + 50); this.over.unref?.();
  }
  waiting(now = Date.now()) {
    if (!this.door || this.door.token !== this.accountOf()?.token) return null;
    const open = item => Date.parse(item.until) > now; return { asks: this.door.asks.filter(open), waits: this.door.waits.filter(wait => !this.own.has(wait.id)) };
  }
  // "That is me" said to the 3 days: not asked again until the app starts anew.
  mine({ id }) { this.own.add(String(id)); this.onWaiting(); return { ok: true }; }
  // A window that comes to the front asks for it. Without the second step nobody can be waiting.
  async news() { if ((this.on || this.offered()) && this.accountOf()?.token && Date.now() - this.lookedAt >= AGAIN_MS) { this.lookedAt = Date.now(); await this.run('look', {}); } return { ok: true }; }
  lookNow() { return this.run('look', {}).then(() => {}, () => {}); }
  // The counts that come along when the app reads the account anyway.
  heard({ on = false, asks = 0, waits = 0 } = {}) { this.on = on; if (asks || waits) return this.lookNow(); if (this.door) this.keep(this.door.token, {}); return Promise.resolve(); }

  // The picture holds the key; "No camera?" shows it as text.
  async codeStart() { const { secret, uri } = await this.call('POST', '/code/start'); return { secret, picture: `data:image/svg+xml;base64,${Buffer.from(await QRCode.toString(uri, { type: 'svg', margin: 2 })).toString('base64')}` }; }

  // "Is it you?": answers yes for ten minutes after someone showed who they are, else it says the ways they have.
  async who() {
    const { confirmed, on, code, backupLeft, passkeys = [] } = await this.call('GET', '');
    if (confirmed) return { ok: true };
    throw Object.assign(no('confirm_needed', 'Show once more that it is you.', 403), { by: [passkeys.length && 'passkey', on && code && 'code', on && backupLeft && 'backup', !on && 'email'].filter(Boolean) });
  }
  async confirm({ code, backup, mail }) { return this.call('POST', '/confirm', { code, backup, mail }); }
  async confirmMail() { const account = this.account(); await this.call('POST', '/confirm/mail', {}, account); return { email: account.user?.email || '' }; }
  // With a passkey, in the browser.
  async confirmBrowser() {
    const account = this.account(); await this.confirmStop();
    this.asked = await throughBrowser({ page: '/desktop/confirm', base: this.base, done: 'You can close this tab and go back to Rex Desk.', swap: (handed, verifier) => this.call('POST', '/confirm', { handed, verifier }, account) });
    return { url: this.asked.url };
  }
  // The page asks again and again, since a Mac webview cuts one long request at about a minute.
  async confirmWait() {
    const { asked } = this; if (!asked) throw no('not_now', 'Start the Rex Desk sign-in first.', 409);
    let timer; const waiting = new Promise(resolve => { timer = setTimeout(resolve, this.waitMs, { waiting: true }); });
    return Promise.race([asked.result, waiting]).finally(() => clearTimeout(timer));
  }
  async confirmStop() { this.asked?.cancel(); this.asked = null; return { ok: true }; }
}
// What a phone may do from afar: read.
export const READING = new Set(['look']);
export const SIGNING_CALLS = new Set([...Object.keys(PLAIN), 'news', 'mine', 'codeStart', 'who', 'confirm', 'confirmMail', 'confirmBrowser', 'confirmWait', 'confirmStop']);
