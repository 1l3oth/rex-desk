// The real app on a new computer, in front of a desk whose cloud copy Home PC has locked, with a pretend account and cloud behind both.
import os from 'node:os';
import { accountApp, browser } from './fake-cloud.js';
import { API, fakeDoor, fakeLock, MAIL_CODE } from './fake-door.js';
import { askFirst } from './fake-signing.js';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { until } from './locked-desk.js';
import { temporary } from './helpers.js';
import { JoinAnswer } from '../src/cloud-join.js';

export const LINA = 'lina@example.com', OWN = 'correct horse battery';
export async function newComputer(t, { locked = true, name = 'Laptop', after = close => t.after(close), directory = temporary('new-computer') } = {}) {
  // Both are this one real computer, and one that comes back takes its old name again. So Home PC writes another machine's name.
  const real = os.hostname; os.hostname = () => 'home-pc';
  const account = pretendAccount(), home = await deskAt(t, account, 'Home PC', { after }); fill(home.store); home.store.put('room', 'room-1', { id: 'room-1', name: 'Launch', members: [], createdAt: '2027-01-01T00:00:00.000Z' }); await home.cloud.flush(); let key = '';
  if (locked) { const made = await lockIt(home); await made.done; await home.tick(); key = made.key; } else await home.tick();
  os.hostname = real;
  const server = fakeDoor(), person = server.person(LINA); person.sync = true;
  let mine = account.signIn(name), calls = account.calls(mine), keyAt = -Infinity; const who = { name, down: false, hook: null, paced: false, early: 0 }, said = [], strangers = new Map();
  const devices = () => account.sessions.map(({ id, name: called, hand, since }) => ({ id, name: called, kind: 'computer', what: 'Rex Desk on Windows', place: 'Phnom Penh', since: new Date(since).toISOString(), usedAt: new Date(account.now).toISOString(), this: id === mine.id, desk: '', node: '', key: '', proof: '', ...hand }));
  const fetcher = async (url, options = {}) => {
    if (who.down) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`, fresh = () => server.sessions.get((options.headers?.authorization || '').replace(/^Bearer /, '')), body = typeof options.body === 'string' ? JSON.parse(options.body) : {}, reply = (status, data) => ({ status, ok: status < 300, json: async () => data }), answer = data => reply(200, data); said.push(route);
    const theirs = strangers.get(fresh()?.email); if (theirs && /\/v1\/(sync|signing|files)/.test(route)) return theirs(route, answer);
    if (/\/v1\/(sync|signing|files)/.test(route) && !(fresh() && account.sessions.includes(mine))) return reply(401, { error: { code: 'signed_out', message: 'signed out' } });
    const no = (status, code, more = {}) => reply(status, { error: { code, message: `server says ${code}`, ...more } });
    const lock = async work => { mine.fresh = Boolean(fresh()?.fresh); try { return answer(await work() || { ok: true }); } catch (error) { return no(error.status || 409, error.code, { ...error, ...(error.ways ? { by: ['email'] } : {}) }); } };
    if (route === 'DELETE /v1/sync/database') { const first = account.row.locked ? askFirst(person, fresh(), no) : null; if (first) return first; account.remove(); await account.points.removed?.(); return answer({ deleted: true }); }
    if (route === 'POST /v1/sync/lock') return lock(() => calls.lockStart(body)); if (route === 'POST /v1/sync/locked') return lock(() => calls.lockDone(body)); if (route === 'DELETE /v1/sync/lock') return lock(() => calls.lockUndo(body.id));
    if (route === 'POST /v1/sync/database' && who.paced && Date.now() - keyAt < 5000) { who.early++; return no(429, 'slow_down', { retryAfter: 5 }); }
    if (route === 'POST /v1/sync/database') keyAt = Date.now();
    if (route === 'POST /v1/sync/database') return answer({ ...await calls.key(), expiresAt: new Date(Date.now() + 14 * 86400000).toISOString(), database: 'x', created: false });
    if (route === 'GET /v1/sync/place') return answer(await calls.place());
    const file = /^(GET|PUT|DELETE) \/v1\/files(?:\/([^?]+))?(\?.*)?$/.exec(route), name = file?.[2]?.split('/').map(decodeURIComponent).join('/');
    if (route === 'POST /v1/files/move') return lock(async () => ({ files: await calls.moveFiles(body.files) }));
    if (file && !name) return answer({ files: await calls.listFiles({ sums: Boolean(file[3]?.includes('sums')) }), cursor: null });
    if (file?.[1] === 'GET') { const bytes = await calls.getFile(name); return bytes ? { status: 200, ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) } : no(404, 'not_found'); }
    if (file) return lock(async () => { if (file[1] === 'PUT') await calls.putFile(name, options.body); else await calls.deleteFile(name); });
    if (route === 'GET /v1/signing') return answer({ on: false, devices: devices(), confirmed: Boolean(fresh()?.fresh) });
    if (route === 'PUT /v1/signing/hand-key') { await calls.tellHandKey(body); return answer({ ok: true }); }
    if (route === 'PUT /v1/sync/recovery') { await calls.keepRecovery(body); return answer({ ok: true }); }
    if (/^GET (\/v1)?\/flags\?/.test(route)) return answer({ flags: { copy_lock: true }, plan: { tier: 'plus', source: 'test' } });
    const got = await server.fetcher(url, options);
    // Signed in once more after its sign-in was ended: that is another one.
    if (/^POST \/(api\/auth\/sign-in\/|desktop\/exchange)/.test(route) && got.ok && !account.sessions.includes(mine)) { mine = account.signIn(name); calls = account.calls(mine); }
    return got;
  };
  const start = () => accountApp(directory, { cloudClientFactory: account.clientFactory(who), accountFetcher: fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() });
  const bench = { account, home, key, server, person, who, said, directory, strangers, app: await start(), async restart() { await bench.app.close(); bench.app = await start(); bench.page = browser(bench.app); return bench.app; } };
  Object.defineProperty(bench, 'mine', { get: () => mine });
  // Like the real account it gives one key of the copy in five seconds from now on, and who.early counts who asked too soon. rested: they are over.
  bench.paced = () => { who.paced = true; }; bench.rested = () => { keyAt = -Infinity; };
  // Another computer ends the sign-in of this one, and the keys of the copy end with it.
  bench.signedOut = () => { account.signOut(mine.id); for (const [token, one] of server.sessions) if (one.email === LINA) server.sessions.delete(token); };
  after(() => bench.app.close()); bench.page = browser(bench.app);
  const post = (route, data = {}) => bench.page(`/api/auth/${route}`, { method: 'POST', data }), join = async (call, data) => (await post(`join/${call}`, data)).body, signIn = async () => (await post('door/code', { email: LINA, otp: MAIL_CODE })).body;
  Object.assign(home.cloud.account, { computers: async () => devices().map(one => ({ ...one, since: Date.parse(one.since), at: Date.parse(one.usedAt), this: one.id === home.session.id })), signOutDevice: async id => { const at = account.sessions.findIndex(one => one.id === id); if (at >= 0) account.sessions.splice(at, 1); } });
  const host = new JoinAnswer(home.cloud, { now: () => account.now });
  // Up to the number on both, then the yes on Home PC.
  const met = async () => { await join('look'); await host.look(); const shown = await join('look'); await host.look(); return { shown, asks: host.question }; };
  const yes = async () => { const { shown, asks } = await met(); await host.answer({ id: asks.id, yes: true, number: asks.number }); return { shown, asks }; };
  const auth = async () => (await bench.page('/api/auth')).body, arrived = () => until(async () => (await auth()).current, 'the desk has arrived');
  return Object.assign(bench, { post, join, signIn, host, met, yes, auth, arrived });
}
