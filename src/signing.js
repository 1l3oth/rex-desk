import { ACCOUNT_API, callAccountApi, throughBrowser } from './rexdesk-account.js';

const no = (code, message, status) => Object.assign(new Error(message), { code, status });
// A no of the account server with the numbers the page needs. Never 401: that would sign the window out of the desk.
export function saidNo(error) {
  const { message, reason, left, retryAfter, by } = error, status = error.status === 401 ? 409 : error.status || 400;
  return { status: reason ? 503 : status, body: { error: message, code: reason ? 'unreached' : error.code || (status === 429 ? 'wait' : error.status ? 'failed' : ''), left, retryAfter, by, reason } };
}

// The account's own settings for signing in, for the page in the app window. The key of the sign-in stays in here.
export class Signing {
  constructor({ accountOf, base = ACCOUNT_API, fetcher = fetch, waitMs = 20000 }) { this.accountOf = accountOf; this.base = base; this.fetcher = fetcher; this.waitMs = waitMs; this.asked = null; }
  account() { const account = this.accountOf(); if (!account?.token) throw no('signed_out', 'Sign in with your Rex Desk account first.', 401); return account; }
  async call(method, pathname, body, { token } = this.account()) { return callAccountApi(this.fetcher, this.base, method, pathname, { token, body }); }

  // "Is it you?": answers yes for ten minutes after someone showed who they are, else it says the ways they have.
  async who() {
    const { confirmed, on, code, backupLeft, passkeys = [] } = await this.call('GET', '/v1/signing');
    if (confirmed) return { ok: true };
    throw Object.assign(no('confirm_needed', 'Show once more that it is you.', 403), { by: [passkeys.length && 'passkey', on && code && 'code', on && backupLeft && 'backup', !on && 'email'].filter(Boolean) });
  }
  async confirm({ code, backup, mail }) { return this.call('POST', '/v1/signing/confirm', { code, backup, mail }); }
  async confirmMail() { const account = this.account(); await this.call('POST', '/v1/signing/confirm/mail', {}, account); return { email: account.user?.email || '' }; }
  // With a passkey, in the browser.
  async confirmBrowser() {
    const account = this.account(); await this.confirmStop();
    this.asked = await throughBrowser({ page: '/desktop/confirm', base: this.base, done: 'You can close this tab and go back to Rex Desk.', swap: (handed, verifier) => this.call('POST', '/v1/signing/confirm', { handed, verifier }, account) });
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
export const SIGNING_CALLS = new Set(['who', 'confirm', 'confirmMail', 'confirmBrowser', 'confirmWait', 'confirmStop']);
