import { ORBIT_URL } from './orbit.js';
import { ACCOUNT_API, orbitAssertion } from './rexdesk-account.js';

// Files reports in the Rex Desk feedback goal as the person's own Rex Desk account, with no Orbit sign-in. Every call asks
// the account server for a fresh 5 minute token and forgets it after; nothing is saved.
export class FeedbackSender {
  constructor({ accountToken, base = ORBIT_URL, accountBase = ACCOUNT_API, fetcher = fetch } = {}) {
    Object.assign(this, { accountToken, base: base.replace(/\/$/, ''), accountBase, fetcher });
  }

  async call(method, pathname, body) {
    const { token } = await orbitAssertion(this.accountToken(), { base: this.accountBase, fetcher: this.fetcher });
    let response;
    try {
      response = await this.fetcher(`${this.base}${pathname}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000) });
    } catch { throw new Error('Orbit could not be reached. Check the internet connection and try again.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error?.message || data.error || `Orbit answered ${response.status}.`), { status: response.status, orbit: true });
    return data;
  }

  async mine(query) { return ((await this.call('GET', `/api/feedback/mine?${new URLSearchParams({ q: String(query).slice(0, 200) })}`)).tasks || []).map(task => ({ id: String(task.id || ''), title: String(task.title || '').slice(0, 200) })); }
  async upload(fileName, bytes) { return String((await this.call('POST', '/api/feedback/upload', { file_name: fileName, content_base64: bytes.toString('base64') })).markdown || ''); }
  async report(fields) { return String((await this.call('POST', '/api/feedback/report', fields)).id || ''); }
}

// Unknown flags count as on elsewhere; this one must be exactly true.
export function feedbackSender({ official, flags, accountToken, ...options }) {
  return official && flags?.orbit_feedback === true && accountToken() ? new FeedbackSender({ accountToken, ...options }) : null;
}
