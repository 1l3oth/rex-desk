import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createApp } from '../src/server.js';
import { DayCounts, Pulse, pulseOf, tellsCounts } from '../src/pulse.js';
import { installedServer } from '../src/disk.js';
import { Store } from '../src/store.js';
import { temporary } from './helpers.js';
import { until } from './locked-desk.js';

const API = 'https://accounts.test', SECRET = 'Zebra7Umbrella', EVERY = 20;
const rest = (ms = EVERY * 12) => new Promise(resolve => { setTimeout(resolve, ms); });
const signIn = app => app.store.cloud.account.save({ token: 'token-1', expiresAt: '2027-12-01T00:00:00.000Z', user: { id: 'u1', name: SECRET, email: `${SECRET}@example.com` } }, { url: `libsql://${SECRET}.example`, expiresAt: '2027-12-01T00:00:00.000Z' });

// The real app with a pretend account service. who.answer is what the service says to the counts, who.flags the features it names.
async function desk(t, { dir = temporary('pulse'), every = EVERY, answer = () => ({ ok: true }), flags = { usage_counts: true }, slow = null } = {}) {
  const who = { dir, answer, flags, told: [], asked: 0, slow };
  const accountFetcher = async (url, options = {}) => {
    const reply = (status, data) => ({ status, ok: status < 400, json: async () => data });
    if (!String(url).endsWith('/v1/pulse')) { if (String(url).includes('/flags?')) { who.asked += 1; await who.slow; } return reply(200, { flags: who.flags, plan: null }); }
    who.told.push({ url: String(url), method: options.method, headers: options.headers, text: options.body, body: JSON.parse(options.body) });
    const said = await who.answer(); return said.status ? reply(said.status, said.data ?? {}) : reply(200, said);
  };
  who.app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, accountFetcher, accountApi: API, flagsEveryMs: EVERY, runnerFactory: () => ({ run: async () => ({}) }), ...(every ? { pulseEveryMs: every } : {}) });
  let open = true; who.close = async () => { if (open) { open = false; await who.app.close(); } }; t.after(who.close);
  who.api = async (route, method = 'GET', data) => (await fetch(who.app.address + route, { method, headers: { 'x-rex-desk': '1', 'content-type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) })).json();
  who.share = async on => who.api('/api/config', 'PUT', { ...(await who.api('/api/state')).config, shareUsage: on });
  return who;
}
// The secret word is in everything a person can name, write or keep.
function fillWithSecrets(store) {
  const at = new Date().toISOString();
  store.put('specialist', 'a1', { id: 'a1', name: SECRET, purpose: SECRET, rules: SECRET, projectSlug: SECRET, model: SECRET });
  store.put('specialist', 'a2', { id: 'a2', name: `${SECRET} 2`, provider: 'codex' });
  store.put('specialist', 'a3', { id: 'a3', name: `${SECRET} 3`, provider: SECRET });
  store.put('specialist', 'c1', { id: 'c1', name: `${SECRET} clone`, shadowOf: 'a1' });
  store.put('room', 'r1', { id: 'r1', name: SECRET, members: ['a1'], createdAt: at }); store.put('roommsg', 'm1', { id: 'm1', roomId: 'r1', text: SECRET, at });
  store.put('run', 'run-1', { id: 'run-1', specialistId: 'a1', title: SECRET, prompt: SECRET, state: 'finished', createdAt: at });
  store.put('artifact', 'f1', { id: 'f1', runId: 'run-1', name: `${SECRET}.png`, path: `D:\\${SECRET}\\${SECRET}.png` });
  store.put('agentnote', 'n1', { id: 'n1', text: SECRET }); store.put('memnote', 'n2', { id: 'n2', name: SECRET, body: SECRET });
  store.put('task', 'local:t1', { id: 'local:t1', local: true, title: SECRET, description: SECRET, tags: [SECRET], status: 'todo', createdAt: at });
  store.put('task', 'local:t2', { id: 'local:t2', local: true, title: SECRET, status: 'done', createdAt: '2026-01-02T00:00:00.000Z', doneAt: at });
  store.put('task', 'local:t3', { id: 'local:t3', local: true, title: SECRET, status: 'done', createdAt: at, doneAt: at, node: SECRET });
  store.put('task', 'flow:t4', { id: 'flow:t4', title: SECRET, status: 'done', createdAt: at, doneAt: at });
  store.event('run-1', 'human-message', { text: SECRET }, true); store.event('run-1', 'human-message', { text: SECRET }, true);
  store.event('run-1', 'turn-start', { provider: SECRET }); store.event('run-1', 'message', { message: SECRET }, true);
  store.event('run-1', 'error', { message: SECRET }, true); store.event('run-1', 'account-limit', { text: SECRET, title: SECRET }, true);
}

test('usage counts: numbers and fixed words only, never a word of what is in the desk', async t => {
  const who = await desk(t), { store } = who.app;
  store.saveConfig({ ...store.publicConfig(), name: SECRET });
  signIn(who.app); await until(() => who.told.length, 'the first counts');
  fillWithSecrets(store);
  await until(() => who.told.at(-1).body.day.turns, 'the counts of the full desk'); await rest();
  const last = who.told.at(-1), { computer, since, health, ...told } = last.body;
  assert.deepEqual(told, { v: 1, app: '', system: { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform], agents: { total: 3, clones: 1, working: 0, by: { claude: 1, codex: 1, other: 1 } },
    day: { date: new Date().toISOString().slice(0, 10), turns: 1, messages: 2, tasksMade: 1, tasksDone: 1, errors: 1, limits: 1 } });
  assert.match(computer, /^[0-9a-f]{32}$/); assert.ok(!store.nodeId.replaceAll('-', '').includes(computer.slice(0, 8)), 'the id the cloud copy uses is not told');
  assert.ok(Number.isInteger(since) && Date.now() - since < 600000);
  assert.deepEqual(Object.keys(health), ['startMs', 'cloud', 'relay']); assert.ok(Number.isInteger(health.startMs));
  assert.deepEqual([health.cloud, health.relay], ['off', 'off']);
  assert.deepEqual([last.url, last.method, last.headers], [`${API}/v1/pulse`, 'POST', { authorization: 'Bearer token-1', 'content-type': 'application/json' }]);
  for (const call of who.told) assert.ok(!JSON.stringify(call).toLowerCase().includes(SECRET.toLowerCase()), 'the secret word stays here');
});

test('usage counts: switched off, nothing is sent; switched on, the counts go again', async t => {
  const who = await desk(t);
  assert.notEqual((await who.api('/api/state')).config.shareUsage, false, 'on by default');
  signIn(who.app); await until(() => who.told.length > 1, 'counts while it is on');
  await who.share(false); await rest(EVERY * 3); const before = who.told.length;
  await rest(); assert.equal(who.told.length, before, 'off: no call at all');
  const { shareUsage, ...older } = (await who.api('/api/state')).config; assert.equal(shareUsage, false);
  await who.api('/api/config', 'PUT', { ...older, name: 'Dara' }); await rest();
  assert.equal(who.told.length, before, 'a page that does not know the switch leaves it off');
  await who.close();
  const again = await desk(t, { dir: who.dir }); await rest(); assert.deepEqual(again.told, [], 'still off after a restart, from the first moment');
  await again.share(true); await until(() => again.told.length, 'counts after it is on again');
});

test('usage counts: nothing is sent before the service says it wants them, and nothing more once it does not', async t => {
  const who = await desk(t, { flags: {} }), heard = async () => { const from = who.asked; await until(() => who.asked > from + 2, 'what the service offers'); await rest(); }; signIn(who.app);
  for (const flags of [{}, { voice: true }, { usage_counts: false }]) { who.flags = flags; await heard(); assert.deepEqual(who.told, [], JSON.stringify(flags)); }
  who.flags = { usage_counts: true }; await until(() => who.told.length > 1, 'counts once it wants them');
  who.flags = {}; await heard(); const before = who.told.length; await rest(); assert.equal(who.told.length, before);
  await who.close(); const again = await desk(t, { dir: who.dir, flags: {} }); await rest(); assert.deepEqual(again.told, [], 'after a restart too');
});

test('usage counts: what the service said before the app was closed does not count, only what it says now', async t => {
  const who = await desk(t); signIn(who.app); await until(() => who.told.length > 1, 'counts while it wants them'); await who.close();
  let say; const later = await desk(t, { dir: who.dir, flags: { usage_counts: false }, slow: new Promise(resolve => { say = resolve; }) }); await until(() => later.asked, 'the first question'); await rest();
  assert.equal((await later.api('/api/state')).flags.usage_counts, true, 'the file still says yes'); assert.deepEqual(later.told, [], 'before the answer');
  say(); await until(() => later.asked > 2, 'the answer'); await rest(); assert.deepEqual(later.told, [], 'and it is a no');
  later.flags = { usage_counts: true }; await until(() => later.told.length, 'counts once it says yes');
});

test('usage counts: without an account nothing is sent, and signing in tells them at once', async t => {
  const who = await desk(t, { answer: () => ({ ok: true, every: 300 }) });
  await rest(); assert.deepEqual(who.told, []);
  signIn(who.app); await until(() => who.told.length, 'the first counts'); await rest();
  assert.equal(who.told.length, 1, 'the service says when it wants the next ones');
  who.app.store.cloud.account.clear(); await rest(); assert.equal(who.told.length, 1, 'signed out');
});

test('usage counts: a service that does not know the call is not asked again before the next start', async t => {
  const who = await desk(t, { answer: () => ({ status: 404 }) }); signIn(who.app);
  await until(() => who.told.length, 'the first try'); await rest(); assert.equal(who.told.length, 1);
  await who.close(); const again = await desk(t, { dir: who.dir }); await until(() => again.told.length, 'a try after the next start');
});

test('usage counts: a service that is away, broken or strange changes nothing for the person', async t => {
  const who = await desk(t), seen = async () => { const { notices, config } = await who.api('/api/state'); return { unread: notices.unread, recent: notices.recent, config, events: who.app.store.db.prepare('SELECT COUNT(*) AS n FROM events').get().n }; };
  const before = await seen(); signIn(who.app);
  for (const answer of [() => ({ status: 500 }), () => ({ status: 503 }), () => ({ status: 401 }), () => ({ status: 400 }), () => { throw new TypeError('fetch failed'); }, () => ({ ok: true, every: 'soon' }), () => ({ ok: true, every: 0 }), () => ({ ok: true, every: -5 }), () => ({ ok: true, every: 30 }), () => ({ ok: true, every: 1e9 })]) {
    who.answer = answer; const from = who.told.length; await until(() => who.told.length > from + 1, 'it goes on');
  }
  assert.deepEqual(await seen(), before);
});

test('usage counts: a slow service gets one call at a time and holds nothing up', async t => {
  let let_go; const who = await desk(t, { answer: () => new Promise(resolve => { let_go = () => resolve({ ok: true }); }) }); signIn(who.app);
  await until(() => who.told.length, 'the first counts'); await rest(); assert.equal(who.told.length, 1);
  assert.ok((await who.api('/api/state')).config); let_go(); await until(() => who.told.length > 1, 'the next ones');
  const began = Date.now(); await who.close(); assert.ok(Date.now() - began < 5000, 'closing does not wait for it');
});

test('usage counts: only the installed app tells them, never a copy in a folder or a test', async t => {
  const env = { REX_DESK_VERSION: '0.1.0', REX_DESK_EXE: path.join(path.resolve('/apps/Rex Desk'), 'rex-desk.exe') }, inside = path.resolve('/apps/Rex Desk/app');
  assert.equal(tellsCounts({ installed: installedServer(inside, undefined, env) }, {}), true);
  assert.equal(tellsCounts({ installed: installedServer(inside, undefined, env) }, { NODE_TEST_CONTEXT: 'child' }), false);
  assert.equal(tellsCounts({ installed: installedServer(path.resolve('/work/rex-desk'), undefined, env) }, {}), false, 'a copy started from an agent\'s shell');
  assert.equal(tellsCounts({ installed: installedServer(inside, '/some/test/folder', env) }, {}), false);
  assert.equal(tellsCounts({ installed: true, asked: 20, pretend: false }, {}), false);
  const who = await desk(t, { every: 0 }); signIn(who.app); await who.close();
  const again = await desk(t, { dir: who.dir, every: 0 }); await rest(); assert.deepEqual(again.told, [], 'signed in from the start');
});

test('usage counts: the day is counted once, over a restart too, and only what happened on this computer', () => {
  const dir = temporary('pulse-day'), file = path.join(dir, 'pulse.json'); let store = new Store(dir); const say = (kind = 'turn-start') => store.event('run-1', kind, {});
  const change = (uid, at) => store.db.prepare('UPDATE events SET uid=COALESCE(?, uid), created_at=COALESCE(?, created_at) WHERE sequence=(SELECT MAX(sequence) FROM events)').run(uid, at);
  say(); let counts = new DayCounts(store); assert.equal(counts.read().turns, 0, 'what was there before the first start is not today\'s');
  say(); say(); say(); change('other-computer.7.ab', null); say(); change(null, '2026-01-02T23:59:59.000Z');
  assert.equal(counts.read().turns, 2); assert.equal(counts.read().turns, 2, 'asked twice, counted once');
  say(); store.close(); store = new Store(dir); counts = new DayCounts(store); assert.equal(counts.read().turns, 3, 'also what came after the last look before a restart');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), date: '2026-01-02' })); say(); counts = new DayCounts(store); assert.equal(counts.read().turns, 1, 'a new day starts at none');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), turns: SECRET })); assert.equal(new DayCounts(store).read().turns, 0, 'a number or nothing');
  writeFileSync(file, JSON.stringify({ date: new Date().toISOString().slice(0, 10), upTo: 9999999, turns: 50 })); assert.equal(new DayCounts(store).read().turns, 0, 'the file of another desk');
  writeFileSync(file, 'broken'); counts = new DayCounts(store); say('error'); assert.equal(counts.read().errors, 1); assert.ok(!existsSync(`${file}.tmp`));
  store.close();
});

test('usage counts: cloud copy and phone link are told as ok, off or error, and the next call comes a little sooner or later', () => {
  const store = { nodeId: 'n', list: () => [], cloud: null }, counts = { read: () => ({}) }, of = (cloud, phoneRelay) => { const { health } = pulseOf({ store: { ...store, cloud }, desk: { live: new Map([['a', {}], ['b', {}]]), phoneRelay } }, counts, '0.1.0'); return [health.cloud, health.relay]; };
  assert.deepEqual(of({ enabled: false, state: 'error' }, undefined), ['off', 'off']);
  for (const state of ['connected', 'syncing', 'connecting']) assert.equal(of({ enabled: true, state })[0], 'ok');
  for (const state of ['offline', 'error', 'full']) assert.equal(of({ enabled: true, state })[0], 'error');
  const relay = (state, wanted = true) => of(null, { state, wanted: () => wanted })[1];
  assert.deepEqual([relay('online'), relay('connecting'), relay('offline'), relay('signed-out'), relay('online', false)], ['ok', 'ok', 'error', 'error', 'off']);
  const told = version => pulseOf({ store, desk: { live: new Map([['a', {}]]) } }, counts, version); assert.deepEqual([told('0.1.0').app, told('0.1.0-beta.2').app, told(SECRET).app, told('0.1.0').agents.working], ['0.1.0', '0.1.0-beta.2', '', 1]);
  const pulse = new Pulse({ sessionOf: () => null, tokenOf: () => '' }), times = Array.from({ length: 200 }, () => { pulse.wait(300000); return pulse.dueAt - Date.now(); });
  assert.ok(Math.min(...times) >= 269000 && Math.max(...times) <= 330000 && Math.max(...times) - Math.min(...times) > 10000);
});
