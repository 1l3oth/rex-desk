import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { failReason, reach } from './reach.js';

export const ACCOUNT_API = (process.env.REX_DESK_API || 'https://api.rexdesk.dev').replace(/\/$/, '');
// The website whose Study page (the courses) is shown inside the app.
export const STUDY_SITE = new URL(process.env.REX_DESK_SITE || 'https://rexdesk.app').origin;
const donePage = text => `<!doctype html><meta charset="utf-8"><title>Rex Desk</title><body style="font:18px system-ui;padding:40px;background:#16181d;color:#e6e8eb">${text}</body>`;
const BAD_PAGE = '<!doctype html><meta charset="utf-8"><body style="font:18px system-ui;padding:40px">This sign-in is not the one Rex Desk is waiting for. Start it again from Rex Desk.</body>';

const logged = new Map();
// The first two parts of the path only: a file's name can follow them. The same failure is written once in 10 minutes.
function logUnreached(method, pathname, reason) {
  const line = `${method} ${pathname.split(/[/?]/).slice(0, 3).join('/')} ${reason}`;
  if (Date.now() - (logged.get(line) || 0) < 600000) return;
  logged.set(line, Date.now()); console.error(`${new Date().toISOString()} Account service not reached: ${line}`);
}

export const unreached = reason => Object.assign(new Error('Rex Desk could not reach its account service. Check the internet connection and try again.'), { reason });

export async function callAccountApi(fetcher, base, method, pathname, { token, body, headers = {}, timeoutMs = 20000 } = {}) {
  let response;
  try {
    response = await reach(() => fetcher(`${base}${pathname}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeoutMs) }));
  } catch (error) {
    const reason = failReason(error); logUnreached(method, pathname, reason);
    throw unreached(reason);
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  // Sign-in calls answer in the sign-in library's shape, with nothing around the code.
  const told = data?.error && typeof data.error === 'object' ? data.error : data || {};
  throw Object.assign(new Error(told.message || `The Rex Desk account service answered ${response.status}.`), { status: response.status, code: told.code || '', left: told.left, retryAfter: told.retryAfter, by: told.by, why: told.why, body: data });
}

// Opens a page of ours in the browser and waits for the one-time code it hands back, to a port and with a mark only this app knows.
// swap trades that code for what was wanted.
export function throughBrowser({ page, params = {}, done, swap, base = ACCOUNT_API, timeoutMs = 270000 }) {
  const state = randomBytes(16).toString('hex'), verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  let finish, fail; const result = new Promise((resolve, reject) => { finish = resolve; fail = reject; }); result.catch(() => {});
  const server = http.createServer((request, response) => {
    const query = new URL(request.url, 'http://127.0.0.1').searchParams;
    if (query.get('state') !== state || !query.get('code')) { response.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(BAD_PAGE); return; }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(donePage(done));
    swap(query.get('code'), verifier).then(finish, fail);
  });
  const timer = setTimeout(() => fail(new Error('The Rex Desk sign-in took too long. Try again.')), timeoutMs);
  const close = () => { clearTimeout(timer); server.close(); };
  result.then(close, close);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const url = `${base}${page}?${new URLSearchParams({ port: String(server.address().port), state, challenge, ...params })}`;
      resolve({ url, result, cancel: () => { fail(new Error('The Rex Desk sign-in was cancelled.')); } });
    });
  });
}
export async function accountSignIn({ timeoutMs, base = ACCOUNT_API, fetcher = fetch, provider = '' } = {}) {
  const { url, result, cancel } = await throughBrowser({ page: '/desktop/start', params: ['google', 'github', 'passkey'].includes(provider) ? { provider } : {}, base, timeoutMs, done: 'Signed in. You can close this tab and go back to Rex Desk.',
    swap: (code, verifier) => callAccountApi(fetcher, base, 'POST', '/desktop/exchange', { body: { code, verifier } }) });
  return { url, provider, session: result, cancel };
}

// lock: this app can read and write a locked cloud copy. Without it the account gives no key for one.
export const accountDatabase = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/sync/database', { token, body: { lock: 1 } });
export const billingCheckout = (token, offer, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/billing/checkout', { token, body: { offer } });
export const billingOffer = (token, lang, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/billing/offer', { token, body: { lang } });
export const billingOfferClose = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/billing/offer/close', { token, body: {} });
export const billingPortal = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/billing/portal', { token, body: {} });
export const billingDetails = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'GET', '/v1/billing/details', { token });
export const billingPackQuote = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'GET', '/v1/billing/pack', { token });
export const billingPack = (token, { packs, at } = {}, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/billing/pack', { token, body: { packs, at } });
// The address of the courses inside the app, signed in with a one-time code that lasts 60 seconds (never the account's own token).
export async function studyAddress(token, { lang, theme } = {}, { base = ACCOUNT_API, fetcher = fetch } = {}) {
  const { code } = await callAccountApi(fetcher, base, 'POST', '/v1/study/handoff', { token });
  return `${STUDY_SITE}/study?${new URLSearchParams({ embed: '1', lang: ['en', 'km', 'ko'].includes(lang) ? lang : 'en', theme: theme === 'light' ? 'light' : 'dark', code })}`;
}
export const accountComputers = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'GET', '/v1/computers', { token });
// What this account may use. With notices, the ones the app holds, the answer also brings what is new of them (src/news.js).
export const accountFlags = (token, { base = ACCOUNT_API, fetcher = fetch, notices } = {}) =>
  callAccountApi(fetcher, base, 'GET', `${token ? '/v1' : ''}/flags${notices === undefined ? '' : `?notices=${notices}`}`, { token });
export const orbitAssertion = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/orbit/assertion', { token, body: {} });
export const accountMe = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'GET', '/v1/me', { token });
export const accountSigning = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'GET', '/v1/signing', { token });
// Is the account sign-in kept inside a desk still good? false only when the server says it ended; without an answer nobody is kept out.
export async function stillSignedIn(token, { base = ACCOUNT_API, fetcher = fetch } = {}) {
  try { await callAccountApi(fetcher, base, 'GET', token ? '/v1/me' : '/health', { token, timeoutMs: 8000 }); return Boolean(token); }
  catch (error) { return error.status !== 401; }
}
export const accountSignOut = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'DELETE', '/v1/session', { token });
export const accountRevokeAll = (token, { base = ACCOUNT_API, fetcher = fetch } = {}) => callAccountApi(fetcher, base, 'POST', '/v1/sessions/revoke-all', { token, body: {} });

export function keptToken(directory, open) { try { return JSON.parse(open(readFileSync(path.join(directory, 'rexdesk.account'), 'utf8'))).token || ''; } catch { return ''; } }

const SOON = 7 * 86400000, WAIT = 10 * 60000, PAUSE = 5000, ENDED = 'Your Rex Desk account sign-in ended. Sign in again in Settings to keep cloud backup running.';
// The account looks into both cloud copies before it answers these.
const LONG_MS = 90000;

// What a sign-in may ask of the account about the locked cloud copy, before a desk is here (a new computer) and with one.
class CopyCalls {
  place() { return this.ask('GET', '/v1/sync/place'); }
  // found: the key that came with the sign-in, and when. For some seconds after it the account gives no other one.
  get fresh() { return this.found && Date.now() - this.found.at < PAUSE ? this.found : null; }
  async key() { return this.fresh || this.ask('POST', '/v1/sync/database', { lock: 1 }); }
  // Every sign-in of the account with what our server knows of it. what: its browser or app, never a name it chose.
  async computers() {
    const { devices = [] } = await this.ask('GET', '/v1/signing');
    return devices.map(({ id, name, desk, node, key, proof, kind, what, place, since, usedAt, this: mine }) => ({ id, name, desk, node, key, proof, kind, what, place, since: Date.parse(since), at: Date.parse(usedAt), this: mine }));
  }
  async signOutDevice(id) { await this.ask('DELETE', `/v1/signing/devices/${encodeURIComponent(id)}`); }
  // The copy online and its files, for good. Our server asks "Is it you?" first when it is locked.
  async removeCopy() { await this.ask('DELETE', '/v1/sync/database'); }
}
export class DoorCalls extends CopyCalls {
  constructor(token, { fetcher = fetch, base = ACCOUNT_API } = {}, found = null) { super(); Object.assign(this, { token, fetcher, base, found }); }
  ask(method, pathname, body, options = {}) { return callAccountApi(this.fetcher, this.base, method, pathname, { token: this.token, body, ...options }); }
}

export class AccountLink extends CopyCalls {
  constructor(store, { fetcher = fetch, base = ACCOUNT_API } = {}) {
    super(); this.store = store; this.fetcher = fetcher; this.base = base; this.lastTry = 0;
    this.file = path.join(store.directory, 'rexdesk.account');
    this.avatarFile = path.join(store.directory, 'account-avatar');
    this.avatar = '';
    this.avatarGen = 0;
    // was: whose sign-in it was that ended here, and which copy it had. Never its token.
    if (existsSync(this.file)) { try { const kept = JSON.parse(store.decrypt(readFileSync(this.file, 'utf8'))); if (kept.token) this.saved = kept; else this.was = kept; } catch { this.saved = null; } }
    if (existsSync(this.avatarFile)) { try { const cached = JSON.parse(readFileSync(this.avatarFile, 'utf8')); if (cached?.id && cached.id === this.saved?.user?.id) this.avatar = cached.uri || ''; } catch { this.avatar = ''; } }
    if (this.saved?.user?.image) void this.refreshAvatar();
  }
  get signedIn() { return Boolean(this.saved?.token); }
  summary() { return this.signedIn ? { email: this.saved.user?.email || '', name: this.saved.user?.name || '', image: this.avatar || '', url: this.saved.url || '', keyExpiresAt: this.saved.keyExpiresAt || '' } : null; }
  // The copy of this desk belongs to one person. Somebody else who signs in here has nothing to do with it. A sign-in without a copy owns nothing.
  takes(user) { const kept = this.saved || this.was; return !kept?.url || kept.user?.id === user?.id; }
  keep(what) { writeFileSync(this.file, this.store.encrypt(JSON.stringify(what)), { mode: 0o600 }); }
  save(session, database) {
    const switched = (this.saved?.user?.id || '') !== (session.user?.id || ''), url = database.url || (this.takes(session.user) && this.was?.url) || database.url;
    if (session.token !== this.saved?.token) { this.ended = undefined; this.lastTry = 0; this.lastAdopt = 0; this.found = null; }
    this.saved = { token: session.token, expiresAt: session.expiresAt, user: session.user, url, keyExpiresAt: database.expiresAt }; this.was = null;
    if (switched) this.clearAvatar();
    this.keep(this.saved);
    if (this.saved.user?.image) void this.refreshAvatar();
  }
  async refreshAvatar() {
    const asked = this.saved, gen = this.avatarGen, id = asked?.user?.id || '', url = asked?.user?.image;
    if (!url || !/^https:\/\//i.test(url)) return;
    try {
      const response = await this.fetcher(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) return;
      const type = (response.headers.get('content-type') || '').split(';')[0].trim() || 'image/jpeg';
      if (!type.startsWith('image/')) return;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 512 * 1024) return;
      if (this.saved !== asked || this.avatarGen !== gen) return;
      this.avatar = `data:${type};base64,${bytes.toString('base64')}`;
      writeFileSync(this.avatarFile, JSON.stringify({ id, uri: this.avatar }), { mode: 0o600 });
    } catch {}
  }
  clearAvatar() { this.avatar = ''; this.avatarGen++; rmSync(this.avatarFile, { force: true }); }
  clear() {
    const { token, user, url } = this.saved || {}; this.saved = null; this.clearAvatar();
    if (url) this.was = { user: { id: user?.id }, url }; if (this.was) this.keep(this.was); else rmSync(this.file, { force: true });
    if (token) this.onSignedOut?.(token);
  }
  // This desk has no copy any more.
  leaveCopy() { if (this.saved) { if (this.saved.url) this.save(this.saved, {}); } else if (this.was) { this.was = null; this.clear(); } }
  async fileCall(method, pathname, body) {
    const asked = this.saved;
    let response;
    try { response = await this.fetcher(`${this.base}/v1/files${pathname}`, { method, headers: { authorization: `Bearer ${asked?.token || ''}`, ...(body ? { 'content-type': 'application/octet-stream' } : {}) }, ...(body ? { body } : {}), signal: AbortSignal.timeout(120000) }); }
    catch { throw Object.assign(new Error('Rex Desk could not reach its account service to back up files.'), { code: 'no_answer' }); }
    if (response.ok) return response;
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && this.saved === asked) this.over();
    throw Object.assign(new Error(data.error?.message || `The Rex Desk account service answered ${response.status}.`), { status: response.status, code: data.error?.code || '' });
  }
  static filePath = key => `/${key.split('/').map(encodeURIComponent).join('/')}`;
  async putFile(key, bytes) { await this.fileCall('PUT', AccountLink.filePath(key), bytes); }
  async getFile(key) { try { return Buffer.from(await (await this.fileCall('GET', AccountLink.filePath(key))).arrayBuffer()); } catch (error) { if (error.status === 404) return null; throw error; } }
  // Any answer counts, also an error.
  async answers() { try { await callAccountApi(this.fetcher, this.base, 'GET', '/health', { timeoutMs: 8000 }); return true; } catch (error) { return Boolean(error.status); } }
  async deleteFile(key) { await this.fileCall('DELETE', AccountLink.filePath(key)); }
  // sums: each file also with the MD5 of its bytes there.
  async listFiles({ sums = false } = {}) {
    const files = []; let cursor = '';
    do { const page = await (await this.fileCall('GET', [sums ? '?sums=1' : '', cursor ? `${sums ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : ''].join(''))).json(); files.push(...page.files); cursor = page.cursor || ''; } while (cursor);
    return files;
  }
  // files: { from, to, sum }, at most 20. For each: moved, gone (nothing there), other (not the one with that sum, so it stays).
  async moveFiles(files) { return (await this.ask('POST', '/v1/files/move', { files }, { timeoutMs: 120000 })).files; }
  over() { const had = this.signedIn; this.ended = ENDED; this.clear(); if (had) this.onOver?.(); }
  async ask(method, pathname, body, options = {}) {
    const asked = this.saved; if (!asked?.token) throw Object.assign(new Error('Sign in with your Rex Desk account first.'), { status: 401, code: 'signed_out' });
    try { return await callAccountApi(this.fetcher, this.base, method, pathname, { token: asked.token, body, ...options }); }
    catch (error) { if (error.status === 401 && this.saved === asked) this.over(); throw error; }
  }
  // The locked cloud copy (src/cloud-switch.js). An error carries the account's own word in code: by says which computer is faster, why what is missing, ways how to show who it is.
  async lockStart({ id, print, recovery, computers, again }) {
    try { return await this.ask('POST', '/v1/sync/lock', { id, print, recovery, computers, again }, { timeoutMs: LONG_MS }); }
    catch (error) { if (error.code === 'confirm_needed') { error.ways = error.by; delete error.by; } throw error; }
  }
  lockUndo(id) { return this.ask('DELETE', '/v1/sync/lock', { id }, { timeoutMs: LONG_MS }); }
  lockDone({ id, word }) { return this.ask('POST', '/v1/sync/locked', { id, word }, { timeoutMs: LONG_MS }); }
  async keepRecovery({ n, lock, word, only = false }) { await this.ask('PUT', '/v1/sync/recovery', { n, lock, word, only }); }
  async tellHandKey({ desk, node, key, proof }) { await this.ask('PUT', '/v1/signing/hand-key', { desk, node, key, proof }); }
  async signOut() {
    const token = this.saved?.token; this.clear();
    if (token) await accountSignOut(token, this).catch(() => {});
  }
  // worked: the cloud took the key since it was fetched. Refused after that, it was ended, so the next one is fetched after seconds. A key that never worked waits the long time.
  due(connection, { failing = false, now = Date.now() } = {}) {
    if (!this.signedIn || !connection || connection.url !== this.saved.url || now - this.lastTry < (failing && this.worked ? PAUSE : WAIT)) return false;
    return failing || !this.saved.keyExpiresAt || new Date(this.saved.keyExpiresAt).getTime() - now < SOON;
  }
  // How long until the account may be asked for a key again.
  get rest() { return Math.max(0, this.lastTry + WAIT - Date.now()); }
  async adoptDatabase(connection, now = Date.now()) {
    if (!this.signedIn || this.saved.url || !connection?.url || now - (this.lastAdopt || 0) < WAIT) return false;
    this.lastAdopt = now;
    const asked = this.saved;
    try {
      const database = this.fresh || await accountDatabase(asked.token, this); if (this.saved !== asked || database.url !== connection.url) return false;
      this.saved = { ...this.saved, url: database.url, keyExpiresAt: database.expiresAt }; this.keep(this.saved); this.found = { at: Date.now(), ...database };
      return true;
    } catch { return false; }
  }
  async freshKey(now = Date.now()) {
    this.lastTry = now; this.worked = false;
    const asked = this.saved;
    try {
      const database = this.fresh || await accountDatabase(asked.token, this); if (this.saved !== asked) return null;
      // The copy is somewhere else now: who follows it there needs this key.
      if (database.url !== asked.url) { this.found = { at: Date.now(), ...database }; return null; }
      this.found = null; asked.keyExpiresAt = database.expiresAt; this.keep(asked);
      return database.authToken;
    } catch (error) {
      if (error.status === 401 && this.saved === asked) this.over();
      // Many computers ask at once when their keys were ended: a short pause then, not the long one.
      if (error.status === 429) this.lastTry = now - WAIT + Math.min(WAIT, Math.max(5, Number(error.retryAfter) || 10) * 1000);
      return null;
    }
  }
}
