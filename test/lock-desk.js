// The real app with a pretend account and cloud behind it, for the tests of the lock's page in Settings.
import http from 'node:http';
import { accountApp, browser } from './fake-cloud.js';
import { API, fakeDoor, fakeLock, MAIL_CODE } from './fake-door.js';
import { deskAt, fill, pretendAccount } from './fake-account.js';
import { until } from './locked-desk.js';
import { temporary } from './helpers.js';

export const LINA = 'lina@example.com', PASSPHRASE = 'correct horse battery';
// flag: is the lock offered to this account? others: more computers of the same desk.
export async function lockDesk(t, { flag = true, others = [], name = 'Home PC', after = close => t.after(close) } = {}) {
  const server = fakeDoor(), person = server.person(LINA), account = pretendAccount(), mine = account.signIn(name), who = { name, down: false, hook: null };
  const fetcher = async (url, options = {}) => {
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`, answer = data => ({ status: 200, ok: true, json: async () => data });
    if (/^GET (\/v1)?\/flags$/.test(route)) return answer({ flags: flag ? { copy_lock: true } : {}, plan: { tier: 'plus', source: 'test' } });
    const out = /^DELETE \/v1\/signing\/devices\/(.+)$/.exec(route); if (out && !who.down) { const at = account.sessions.findIndex(one => one.id === out[1]); if (at >= 0) account.sessions.splice(at, 1); }
    return server.fetcher(url, options);
  };
  const app = await accountApp(temporary('lock-page'), { cloudClientFactory: account.clientFactory(who), accountFetcher: fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() }); after(() => app.close());
  const page = browser(app), post = (route, data = {}) => page(route, { method: 'POST', data });
  await post('/api/auth/door/code', { email: LINA, otp: MAIL_CODE }); const made = await post('/api/auth/create', { passphrase: PASSPHRASE }); if (made.status !== 200) throw new Error(JSON.stringify(made));
  const { store, desk } = app, { cloud } = store, calls = account.calls(mine); fill(store); store.put('room', 'room-1', { id: 'room-1', name: 'Launch', members: [], createdAt: '2027-01-01T00:00:00.000Z' }); desk.peers.stop();
  for (const [call, does] of Object.entries(calls)) cloud.account[call] = async (...given) => { if (who.down) throw new Error('fetch failed'); return does.apply(calls, given); };
  // The others come in first and say so last: two on one real computer would take each other for the same one.
  const more = []; for (const other of others) more.push(await deskAt(t, account, other.name || other, { key: store.key, workspace: cloud.workspace, after, ...(other.name ? other : {}) }));
  cloud.account.due = () => false; const place = account.where(); cloud.account.save(cloud.account.saved, { url: place.url }); await cloud.connect({ url: place.url, authToken: place.authToken }); await until(() => cloud.ready, 'the cloud copy is open'); await cloud.flush();
  const beat = () => cloud.presence(name, []); await beat(); for (const one of more) await one.beat(); await cloud.switcher.turn();
  const lock = (call, data) => post(`/api/lock/${call}`, data), state = async () => { const answer = await page('/api/state'); if (answer.status !== 200) throw new Error(JSON.stringify(answer.body)); return answer.body; };
  const phone = (route, { data = {}, method = 'POST' } = {}) => new Promise((resolve, reject) => {
    const request = http.request(app.address + route, { method, headers: { Host: 'node-1.relay.rexdesk.dev', 'x-rex-desk': '1', 'x-rex-relay': desk.phoneRelay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-account': 'user-1', 'content-type': 'application/json' } }, answer => { let text = ''; answer.on('data', chunk => { text += chunk; }).on('end', () => resolve({ status: answer.statusCode, body: JSON.parse(text) })); });
    request.on('error', reject); request.end(method === 'GET' ? undefined : JSON.stringify(data));
  });
  const letPhoneIn = async () => { const relay = desk.phoneRelay; relay.save({ enabled: true }); relay.account = 'user-1'; await phone('/api/phone-door', { data: { action: 'again' } }); const [{ id, code }] = relay.pending(); relay.approve(id, code); };
  const tick = async () => { await beat().catch(() => {}); await cloud.switcher.going; await cloud.retry(); await cloud.switcher.turn(); await cloud.opening; await cloud.flushing; };
  return { app, server, person, account, mine, who, store, cloud, switcher: cloud.switcher, others: more, post, lock, state, phone, letPhoneIn, beat, tick, fetcher };
}
