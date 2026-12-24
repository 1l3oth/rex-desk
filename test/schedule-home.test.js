// Schedules on two computers: the one the agent works on has the real copy, the other one shows it. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createApp } from '../src/server.js';
import { TursoSync } from '../src/turso.js';
import { Schedules, takeCopy } from '../src/schedules.js';
import { Schedules as Schedules218 } from './fixtures/schedules-0.0.218.js';
import { makeRule } from '../public/schedule-rule.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';

const at = (day, time) => { const [hour, minute] = time.split(':').map(Number); return new Date(2030, 0, day, hour, minute); };
const iso = (day, time) => at(day, time).toISOString();

function computer(folder, hub) {
  const store = new Store(folder); store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3600000 });
  const desk = new Desk(store, { root: temporary('home-root'), memoryDirectory: temporary('home-memory'), runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) }), sent = [];
  desk.specialistTurn = async (agentId, { prompt }) => { sent.push(prompt); for (const item of store.list('delivery').filter(entry => entry.state === 'waiting' && prompt.includes(entry.text))) desk.setDelivery(item.id, { state: 'taken' }); return { id: '' }; };
  const now = desk.schedules, take = store.cloud.takeSchedules, side = { store, desk, sent, get: id => store.get('schedmsg', id), lines: () => store.events('chat', { visible: true }).filter(event => event.kind === 'schedule-late').map(event => event.message) };
  // 0.0.218 takes the cloud's row as it is, and its page changes the copy it has.
  side.old = () => { desk.schedules = new Schedules218(store, desk); side.is218 = true; store.cloud.takeSchedules = rows => { for (const row of rows) store.keepCopy('schedmsg', row.id, JSON.parse(row.value)); return []; }; return side; };
  side.updated = () => { desk.schedules = now; side.is218 = false; store.cloud.takeSchedules = take; };
  const isToggle = input => Object.keys(input).every(key => key === 'on' || key === 'by');
  side.route = async (method, url, input) => { const id = url.split('/')[3], own = desk.schedules; // what the routes do with a request of another computer
    if (method === 'GET') return own.list(id); if (method === 'POST') return own.createHere(id, input); if (method === 'DELETE') return own.remove(id); return isToggle(input) ? own.toggle(id, input.on, input.by) : own.update(id, input); };
  side.page = { create: input => side.is218 ? desk.schedules.createHere('mai', input) : desk.schedules.createFrom('mai', input), remove: id => side.is218 ? desk.schedules.remove(id) : desk.schedules.removeFrom(id),
    change: (id, input) => !side.is218 ? desk.schedules.changeFrom(id, input) : isToggle(input) ? desk.schedules.toggle(id, input.on) : desk.schedules.update(id, input) };
  side.start = async () => { await store.cloud.flush(); const pulled = await store.cloud.pullLatest(); assert.equal(pulled.pulled, true, pulled.reason); await store.cloud.flush(); };
  return side;
}
// Two computers, one cloud. Both have the schedule; the agent works on b. old: which of them run 0.0.218.
async function pair(t, { input = {}, old = '', linked = false, paused = false } = {}) {
  t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: at(1, '08:00').getTime() });
  const hub = fakeTurso(), folders = [temporary('home-a'), temporary('home-b')], join = async (side, first) => {
    if (first) await side.store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' }); else await side.store.cloud.open();
    t.after(async () => { side.desk.closed = true; await side.store.cloud.close(); side.store.close(); }); return side;
  };
  const a = computer(folders[0], hub); await join(a, true); if (old.includes('a')) a.old();
  a.store.put('specialist', 'mai', { id: 'mai', name: 'Mai', kind: 'specialist', runId: 'chat', node: 'b' }); a.store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'mai', state: 'finished' });
  const { id } = a.desk.schedules.create('mai', { text: 'Ping', repeat: 'daily', time: '19:29', workHours: false, ...input }); if (paused) a.desk.schedules.toggle(id, false); await a.store.cloud.flush();
  for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  const b = computer(folders[1], hub); await join(b); if (old.includes('b')) b.old(); await b.start();
  for (const side of [a, b]) { side.store.remote = true; side.store.put('specialist', 'mai', { ...a.store.get('specialist', 'mai'), node: b.store.nodeId }); side.store.remote = false; side.store.cloud.record('specialist', 'mai', side.store.get('specialist', 'mai')); await side.store.cloud.flush(); }
  const two = { hub, a, b, id, link: on => { a.desk.peers.direct = node => on && node === b.store.nodeId; a.desk.peers.live.set(b.store.nodeId, b.is218 ? {} : { schedIds: b.desk.peers.liveNow().schedIds }); } }; two.link(linked);
  a.desk.peers.forward = (node, method, url, input) => b.route(method, url, input && JSON.parse(JSON.stringify(input)));
  two.starts = async order => { for (const name of [...order, ...order]) await two[name].start(); };
  // The clock goes on, and both computers look what is due.
  two.look = async (day, time) => { t.mock.timers.setTime(at(day, time).getTime()); for (const side of [a, b]) { await side.desk.schedules.tick(at(day, time)); await side.store.cloud.flush(); } };
  two.clock = (day, time) => t.mock.timers.setTime(at(day, time).getTime());
  assert.deepEqual(a.get(id), b.get(id)); return two;
}
const daily = (time, text) => ({ text, repeat: 'custom', rule: { freq: 'days', every: 1, times: [time] }, workHours: false });
const KINDS = [['', 'both updated'], ['a', '0.0.218 on the other computer'], ['b', "0.0.218 on the agent's computer"]], ORDERS = ['ab', 'ba'];

for (const [old, who] of KINDS.filter(([old]) => old !== 'a')) {
  test(`${who}, linked: a pause, an edit${old ? '' : ', a new one'} and a removal on the other computer count at once and stay`, async t => {
    for (const order of ORDERS) {
      const two = await pair(t, { old, linked: true }), { a, b, id, look, starts } = two;
      await look(1, '19:29'); assert.equal(b.sent.length, 1); assert.equal((await a.page.change(id, { on: false })).on, false); assert.equal(b.get(id).on, false); assert.equal(a.get(id).on, false);
      await look(2, '19:29'); await starts(order); await look(3, '19:29'); assert.equal(b.sent.length, 1, 'the pause is not undone'); assert.equal(a.get(id).on, false); assert.equal(b.get(id).on, false);
      const answer = await a.page.change(id, daily('20:00', 'New words')); assert.equal(answer.nextAt, iso(3, '20:00')); assert.equal(a.get(id).nextAt, iso(3, '20:00')); await starts(order); await look(3, '20:00'); assert.match(b.sent[1], /New words/);
      const made = await a.page.create(daily('21:00', 'Second')); assert.ok(a.get(made.id)); if (old === 'b') { assert.ok(!b.get(made.id)); await a.store.cloud.flush(); await b.start(); } assert.ok(b.get(made.id)); await a.page.remove(id); assert.ok(!a.get(id) && !b.get(id)); await b.store.cloud.flush();
      await starts(order); await look(4, '22:00'); assert.equal(b.sent.length, 3); assert.match(b.sent[2], /Second/); assert.equal(a.sent.length, 0); assert.ok(!a.get(id) && !b.get(id)); assert.deepEqual([...a.lines(), ...b.lines()], []);
    }
  });
}

test('linked: what the agent\'s computer refuses is said, and nothing changes here; without an answer to the first question the copy here changes', async t => {
  const two = await pair(t, { linked: true, input: { repeat: 'once', date: '2030-01-01' } }), { a, b, id } = two; two.clock(1, '20:00');
  b.store.keepCopy('schedmsg', id, { ...b.get(id), pending: { runId: 'chat', delivery: 'd', due: iso(1, '19:29') } }); await assert.rejects(a.page.change(id, daily('21:00', 'New')), /being sent right now/); assert.equal(a.get(id).text, 'Ping');
  a.desk.peers.forward = async () => { throw new Error('fetch failed'); }; assert.equal((await a.page.change(id, daily('21:00', 'New'))).text, 'New'); assert.equal(b.get(id).text, 'Ping');
});

test('an edit made while the agent\'s computer was not linked goes along with the next change that reaches it', async t => {
  for (const old of ['', 'b']) for (const on of [false, true]) {
    const two = await pair(t, { old }), { a, b, id } = two; await a.page.change(id, daily('20:00', 'New words')); assert.equal(b.get(id).text, 'Ping'); assert.ok(a.store.isPrivate('schedwait', { id }));
    two.link(true); await a.page.change(id, { on }); for (const side of [a, b]) { assert.equal(side.get(id).text, 'New words'); assert.equal(side.get(id).on, on); } assert.equal(a.store.get('schedwait', id), undefined);
    b.desk.schedules.update(id, daily('21:00', 'Later words')); await a.page.change(id, { on: true }); assert.equal(b.get(id).text, 'Later words', 'once'); assert.equal(a.get(id).text, 'Later words');
  }
});

for (const [old, who] of KINDS) for (const order of ORDERS) {
  const name = `${who}, not linked, ${order === 'ab' ? 'the other computer' : "the agent's computer"} starts first`;
  test(`${name}: an edit made on the other computer arrives with the next start`, async t => {
    const { a, b, id, look, starts } = await pair(t, { old }); await a.page.change(id, daily('20:00', 'New words')); await a.store.cloud.flush();
    await starts(order); for (const side of [a, b]) { assert.equal(side.get(id).text, 'New words'); assert.equal(side.get(id).nextAt, iso(1, '20:00')); }
    await look(1, '19:29'); await look(1, '20:00'); await starts(order); await look(1, '20:01'); assert.equal(b.sent.length, 1); assert.equal(a.sent.length, 0); assert.deepEqual(b.lines(), []);
  });
  test(`${name}: a pause made on the other computer arrives with the next start, with one line`, async t => {
    const { a, b, id, look, starts } = await pair(t, { old }); await a.page.change(id, { on: false }); await a.store.cloud.flush(); await starts(order); await look(1, '19:29'); await starts(order);
    assert.equal(b.sent.length, 0); assert.equal(b.get(id).on, false); assert.equal(b.lines().length, old === 'b' ? 0 : 1); if (old !== 'b') assert.match(b.lines()[0], /Ping.*is off now, because it was off on your other computer/); assert.deepEqual(a.lines(), []);
  });
  test(`${name}: a time that was sent does not come again when an older copy went up after it`, async t => {
    for (const input of [{}, { repeat: 'once', date: '2030-01-01' }]) {
      const { a, b, id, look, starts, clock } = await pair(t, { old, input }); clock(1, '19:00'); await a.page.change(id, input.repeat ? { text: 'New words', ...input, time: '19:29', workHours: false } : daily('19:29', 'New words')); await b.desk.schedules.tick(at(1, '19:29')); clock(1, '19:30'); assert.equal(b.sent.length, 1);
      await b.store.cloud.flush(); a.store.put('schedmsg', id, a.get(id)); await a.store.cloud.flush(); await starts(order); await look(1, '19:31');
      if (old === 'b') continue; // 0.0.218 itself sends it twice then
      assert.equal(b.sent.length, 1); assert.equal(a.sent.length, 0); assert.deepEqual(b.lines(), []); if (!input.repeat) { assert.equal(b.get(id).nextAt, iso(2, '19:29')); assert.equal(b.get(id).sent, 1); await look(2, '19:29'); assert.match(b.sent[1], /New words/); } else assert.equal(b.get(id).on, false);
    }
  });
  test(`${name}: one removed on either computer stays removed`, async t => {
    for (const by of ['a', 'b']) { const two = await pair(t, { old }), { a, b, id, starts } = two; await two[by].page.remove(id); await two[by].store.cloud.flush(); await starts(order); assert.ok(!a.get(id) && !b.get(id), by); assert.deepEqual([...a.lines(), ...b.lines()], []); }
  });
}

test('one removed on an updated computer stays removed, also when the other one wrote on it since', async t => {
  for (const by of ['a', 'b']) for (const order of ORDERS) { const two = await pair(t), { hub, a, b, id, starts } = two, other = by === 'a' ? b : a; await two[by].page.remove(id); await two[by].store.cloud.flush(); other.store.put('schedmsg', id, { ...other.get(id), held: 'busy' }); await other.store.cloud.flush();
    await starts(order); assert.ok(!a.get(id) && !b.get(id), `${by} ${order}`); assert.equal(hub.remote.prepare("SELECT COUNT(*) AS n FROM rex_records WHERE kind='schedmsg'").get().n, 0); }
});

// The same as two computers with 0.0.218: the agent's computer that goes on sending writes its own copy over the pause. The last case keeps this written down.
test('not linked: a pause made on the other computer is undone by the next send, as with 0.0.218 on both', async t => {
  for (const old of ['ab', '']) { const { a, b, id, look, starts } = await pair(t, { old }); await a.page.change(id, { on: false }); await a.store.cloud.flush(); await look(1, '19:29'); await starts('ab'); assert.equal(b.sent.length, 1); assert.equal(b.get(id).on, true, old || 'both updated'); assert.equal(a.get(id).on, true); }
});

for (const old of ['a', 'b']) for (const paused of [false, true]) test(`put back on 0.0.218 (${old === 'a' ? 'the other computer' : "the agent's computer"}) to how it was before: the last change counts, ${paused ? 'off' : 'on'}`, async t => {
  for (const order of ORDERS) {
    const two = await pair(t, { old, paused }), { id, starts } = two, late = two[old], up = two[old === 'a' ? 'b' : 'a'], first = !paused;
    await up.page.change(id, daily('19:29', 'Base')); if (paused) await up.page.change(id, { on: false }); await up.start(); await late.start();
    for (const on of [!first, first]) { await late.page.change(id, { on }); await late.store.cloud.flush(); await up.start(); assert.equal(up.get(id).on, on); await late.start(); assert.equal(late.get(id).on, on); }
    await starts(order); assert.equal(up.get(id).on, first); assert.equal(late.get(id).on, first);
  }
});

test('a message that is with the agent when the computer starts again stays followed, and a later time set meanwhile still counts', async t => {
  for (const moved of [false, true]) {
    const { a, b, id, clock, look } = await pair(t, { input: { repeat: 'once', date: '2030-01-01' } }); clock(1, '19:29');
    b.desk.specialistTurn = async (agentId, { prompt }) => { b.sent.push(prompt); b.store.put('run', 'chat', { ...b.store.get('run', 'chat'), state: 'queued' }); return b.store.get('run', 'chat'); };
    await b.desk.schedules.tick(at(1, '19:29')); assert.ok(b.get(id).pending); await b.store.cloud.flush();
    await a.page.change(id, { text: 'New words', repeat: 'once', date: moved ? '2030-01-02' : '2030-01-01', time: moved ? '09:00' : '19:30', workHours: false }); if (!moved) a.store.put('schedmsg', id, { ...a.get(id), nextAt: iso(1, '19:29') }); await a.store.cloud.flush(); await b.start(); assert.equal(Boolean(b.get(id).pending), !moved);
    for (const item of b.store.list('delivery')) b.desk.setDelivery(item.id, { state: 'taken' }); b.store.put('run', 'chat', { ...b.store.get('run', 'chat'), state: 'finished' }); await look(1, '19:31'); assert.equal(b.sent.length, 1); if (!moved) assert.equal(b.get(id).on, false);
    if (moved) { await look(2, '09:00'); assert.equal(b.sent.length, 2); assert.match(b.sent[1], /New words/); }
  }
});

test('kept off the cloud: a copy that is still there does not take the place of a later edit on the agent\'s computer', async t => {
  const { hub, a, b, id, clock } = await pair(t), value = JSON.stringify({ ...a.get(id), text: 'Old' }); for (const side of [a, b]) side.store.put('specialist', 'mai', { ...side.store.get('specialist', 'mai'), noCloud: true });
  clock(1, '09:00'); await b.page.change(id, daily('19:29', 'Here')); await b.store.cloud.flush(); hub.remote.prepare("UPDATE rex_records SET value=? WHERE kind='schedmsg'").run(value); await a.start(); assert.equal(a.get(id).text, 'Ping'); await b.start(); assert.equal(b.get(id).text, 'Here');
  clock(1, '10:00'); await b.page.change(id, { on: false }); hub.remote.prepare("INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,'schedmsg',?,?)").run(b.store.cloud.workspace, id, value); await b.start(); assert.equal(b.get(id).on, false, 'a pause too');
  assert.equal(hub.remote.prepare("SELECT COUNT(*) AS n FROM rex_records WHERE kind='schedmsg'").get().n, 0);
});

test('kept off the cloud and back while the agent\'s computer was off: a message that is with the agent stays followed and goes out once', async t => {
  const { hub, a, b, id, clock, look } = await pair(t, { input: { repeat: 'once', date: '2030-01-01' } }), card = extra => ({ ...b.store.get('specialist', 'mai'), outAt: iso(1, '08:00'), ...extra });
  for (const side of [a, b]) side.store.put('specialist', 'mai', card({ noCloud: true })); clock(1, '19:29');
  b.desk.specialistTurn = async (agentId, { prompt }) => { b.sent.push(prompt); b.store.put('run', 'chat', { ...b.store.get('run', 'chat'), state: 'queued' }); return b.store.get('run', 'chat'); };
  await b.desk.schedules.tick(at(1, '19:29')); const { delivery } = b.get(id).pending; await b.store.cloud.flush();
  const inCloud = () => hub.remote.prepare("SELECT COUNT(*) AS n FROM rex_records WHERE kind='delivery'").get().n; assert.equal(inCloud(), 0);
  await b.start(); assert.ok(b.store.get('delivery', delivery)); assert.ok(b.get(id).pending); assert.equal(inCloud(), 0, 'a start does not send it');
  a.store.put('specialist', 'mai', card({ noCloud: false, outAt: iso(1, '19:29') })); await a.store.cloud.flush(); await b.start();
  assert.equal(b.store.get('specialist', 'mai').noCloud, false); assert.ok(b.store.get('delivery', delivery), 'the cloud lacks it, but it was not removed there'); assert.ok(b.get(id).pending); assert.equal(inCloud(), 1);
  b.desk.setDelivery(delivery, { state: 'taken' }); b.store.put('run', 'chat', { ...b.store.get('run', 'chat'), state: 'finished' }); await look(1, '19:31'); assert.equal(b.sent.length, 1); assert.equal(b.get(id).on, false);
});

test('Rex Agent is at home on every computer: its schedules change here', async t => {
  const { a, b } = await pair(t, { linked: true }); a.desk.peers.forward = () => assert.fail('nothing goes to another computer'); const made = await a.desk.schedules.createFrom('main', daily('20:00', 'Mine')); assert.equal((await a.page.change(made.id, { on: false })).on, false); await a.page.remove(made.id); assert.ok(!b.get(made.id));
});

test('through the real routes: a change on the page of one computer is made on the computer of the agent, and one sent over never goes on', async t => {
  const runner = () => ({ async start() {}, async interrupt() {}, close() {} }), open = async name => { const app = await createApp({ dataDirectory: temporary(`home-${name}`), port: 0, requireAccount: false, catchUp: false, runnerFactory: runner }); t.after(() => app.close()); return app; };
  const a = await open('page'), b = await open('there'), here = b.store.nodeId, card = { id: 'mai', name: 'Mai', slug: 'mai', kind: 'specialist' };
  for (const [app, node] of [[a, here], [b, a.store.nodeId]]) app.store.put('specialist', 'mai', { ...card, node }); // b thinks the agent is on a: it must not send it back
  a.desk.peers.live.set(here, { schedIds: b.desk.peers.liveNow().schedIds }); const direct = a.desk.peers.direct; a.desk.peers.direct = node => node === here; b.desk.peers.direct = () => true; b.desk.peers.forward = () => assert.fail('sent on'); assert.ok(direct); a.desk.peers.byNode = () => ({ id: here, name: 'There', url: b.address }); b.desk.peers.checkKey = key => key === a.desk.peers.key();
  const page = async (method, url, data) => { const response = await fetch(`${a.address}${url}`, { method, headers: { 'content-type': 'application/json', 'x-rex-desk': '1', cookie: `rex_session=${a.store.token}` }, body: data && JSON.stringify(data) }), answer = await response.json(); assert.equal(response.status, 200, JSON.stringify(answer)); return answer; };
  const made = await page('POST', '/api/specialists/mai/schedules', daily('20:00', 'Hello')); assert.equal(b.store.get('schedmsg', made.id).text, 'Hello'); assert.equal(a.store.get('schedmsg', made.id).text, 'Hello');
  await page('PUT', `/api/schedules/${made.id}`, { on: false }); assert.equal(b.store.get('schedmsg', made.id).on, false); assert.equal(a.store.get('schedmsg', made.id).on, false);
  await page('PUT', `/api/schedules/${made.id}`, daily('21:00', 'Later')); assert.equal(b.store.get('schedmsg', made.id).text, 'Later'); await page('DELETE', `/api/schedules/${made.id}`); assert.ok(!b.store.get('schedmsg', made.id) && !a.store.get('schedmsg', made.id));
});

// The cloud does not answer this computer until down(false).
const down = (side, on) => { const { client } = side.store.cloud; client.real ||= client.batch; client.batch = on ? async () => { throw new Error('fetch failed'); } : client.real; };
const inCloud = (hub, id) => { const row = hub.remote.prepare("SELECT value FROM rex_records WHERE kind='schedmsg' AND id=?").get(id); return row && JSON.parse(row.value); };

for (const [old, who] of KINDS.filter(([old]) => old !== 'a')) test(`${who}: an edit that still waits to go up does not go over a later change made over the link`, async t => {
  for (const what of ['pause', 'edit', 'remove', 'agent']) for (const onItsWay of [false, true]) {
    const two = await pair(t, { old }), { hub, a, b, id, clock, starts } = two; let answer; down(a, true); if (onItsWay) a.store.cloud.client.batch = async statements => { await new Promise(resolve => { answer = resolve; }); return a.store.cloud.client.real(statements); };
    await a.page.change(id, daily('20:00', 'First edit')); const going = a.store.cloud.flush(); if (onItsWay) while (!answer) await new Promise(resolve => { setTimeout(resolve, 5); }); else await going;
    clock(1, '09:00'); two.link(true); if (what === 'agent') { a.desk.specialists.get = () => a.store.get('specialist', 'mai'); }
    const change = what === 'remove' ? a.page.remove(id) : what === 'pause' ? a.page.change(id, { on: false }) : what === 'edit' ? a.page.change(id, daily('21:00', 'Second edit')) : a.desk.schedules.forAgent({ id: 'main' }, a.store.get('specialist', 'mai'), { action: 'pause', id });
    if (onItsWay) { await new Promise(resolve => { setTimeout(resolve, 30); }); assert.equal(b.get(id).text, 'Ping', 'the one on its way comes first'); answer(); }
    await change; down(a, false); await b.store.cloud.flush(); await a.store.cloud.flush(); assert.equal(a.store.cloud.status().pending, 0);
    const right = item => (what === 'remove' ? assert.ok(!item) : assert.deepEqual([item.text, item.on], what === 'edit' ? ['Second edit', true] : ['First edit', false])); right(inCloud(hub, id)); await starts('ab'); right(a.get(id)); right(b.get(id)); assert.deepEqual(b.lines(), []);
  }
});

test('a waiting edit still goes up when the agent\'s computer gave no answer', async t => {
  const two = await pair(t), { hub, a, id, clock } = two; down(a, true); await a.page.change(id, daily('20:00', 'New words')); await a.store.cloud.flush(); two.link(true); const forward = a.desk.peers.forward;
  a.desk.peers.forward = async (node, method, ...rest) => { if (method !== 'GET') throw new Error('timed out'); return forward(node, method, ...rest); }; await assert.rejects(a.page.change(id, { on: false }), /timed out/);
  down(a, false); clock(1, '12:00'); await a.store.cloud.flush(); assert.equal(inCloud(hub, id).text, 'New words'); assert.ok(a.store.get('schedwait', id));
});

test('adding a new one again after no answer makes no second one, also when the words changed, the link is gone or Rex Desk started again there', async t => {
  for (const second of ['same', 'other words', 'not linked', 'started again', 'paused there']) {
    const two = await pair(t, { linked: true }), { a, b, id, look, starts } = two, forward = a.desk.peers.forward, input = { ...daily('20:00', 'New one'), id: 'a1b2c3d4e5f60718a1b2c3d4e5f60718' }; let late = true;
    a.desk.peers.forward = async (...call) => { const answer = await forward(...call); if (call[1] === 'POST' && late) { late = false; throw new Error('The operation was aborted due to timeout'); } return answer; };
    await assert.rejects(a.page.create(input), /timeout/); if (second === 'not linked') two.link(false); if (second === 'started again') { await b.start(); b.desk.schedules = new Schedules(b.store, b.desk); } if (second === 'paused there') b.desk.schedules.toggle(input.id, false);
    const made = await a.page.create({ ...input, ...(second === 'other words' ? { text: 'Better words' } : {}) }); await a.store.cloud.flush(); await b.store.cloud.flush(); await starts('ab');
    const mine = side => side.desk.schedules.list('mai').filter(item => item.id !== id); for (const side of [a, b]) { assert.equal(mine(side).length, 1, second); assert.equal(mine(side)[0].id, made.id); assert.equal(mine(side)[0].text, second === 'other words' ? 'Better words' : 'New one'); }
    await look(1, '20:00'); assert.equal(b.sent.filter(text => /New one|Better words/.test(text)).length, second === 'paused there' ? 0 : 1);
    if (second === 'same') { assert.notEqual((await a.page.create({ ...input, id: 'ffffffffffffffffffffffffffffffff' })).id, made.id, 'a new one with the same words is a new one'); await a.page.remove(made.id); assert.notEqual((await a.page.create(input)).id, made.id, 'the name of a removed one is not used again'); }
  }
});

test("0.0.218 on the agent's computer, linked and slow: a new one is made here once and arrives with its next start", async t => {
  const { a, b, id, starts } = await pair(t, { linked: true, old: 'b' }), forward = a.desk.peers.forward; a.desk.peers.forward = async (...call) => { const answer = await forward(...call); if (call[1] !== 'GET') throw new Error('timeout'); return answer; };
  const input = { ...daily('20:00', 'New one'), id: 'a1b2c3d4e5f60718a1b2c3d4e5f60718' }; await a.page.create(input); await a.page.create(input); await a.store.cloud.flush(); await starts('ba'); for (const side of [a, b]) assert.equal(side.desk.schedules.list('mai').filter(item => item.id !== id).length, 1);
});

test('an agent that sets one for an agent on another computer and tries again after no answer makes one, told once', async t => {
  const { a, b, id } = await pair(t, { linked: true }), forward = a.desk.peers.forward; let late = true; a.desk.peers.forward = async (...call) => { const answer = await forward(...call); if (call[1] === 'POST' && late) { late = false; throw new Error('timeout'); } return answer; };
  const ask = text => a.desk.schedules.forAgent({ id: 'main' }, a.store.get('specialist', 'mai'), { action: 'create', text, repeat: 'daily', time: '20:00' }); await assert.rejects(ask('Look'), /timeout/); await ask('Look');
  const mine = () => b.desk.schedules.list('mai').filter(item => item.id !== id); assert.equal(mine().length, 1); assert.equal(b.store.events('chat', { visible: true }).filter(event => event.kind === 'schedule-set').length, 1); await ask('Look'); assert.equal(mine().length, 2);
});

test('a pause while the agent\'s computer is just sending is refused, and the edit that waits here is kept', async t => {
  const two = await pair(t), { a, b, id } = two; await a.page.change(id, daily('20:00', 'New words')); two.link(true); const before = b.get(id); b.store.keepCopy('schedmsg', id, { ...before, pending: { runId: 'chat', delivery: 'd', due: iso(1, '19:29') } });
  await assert.rejects(a.page.change(id, { on: false }), /being sent right now/); assert.equal(a.get(id).text, 'New words'); assert.ok(a.store.get('schedwait', id)); assert.equal(b.get(id).on, true);
  b.store.keepCopy('schedmsg', id, before); await a.page.change(id, { on: false }); for (const side of [a, b]) assert.deepEqual([side.get(id).text, side.get(id).on], ['New words', false]);
});

test('of an edit that waits here and one made on the agent\'s computer the newer one counts; a pause there is no edit', async t => {
  for (const [there, here, text] of [['10:00', '09:00', 'Theirs'], ['09:00', '10:00', 'Mine'], ['pause', '09:00', 'Mine']]) {
    const two = await pair(t), { a, b, id, clock } = two, mine = async () => { clock(1, here); await a.page.change(id, daily('20:00', 'Mine')); }, theirs = async () => { clock(1, there === 'pause' ? '10:00' : there); await b.page.change(id, there === 'pause' ? { on: false } : daily('21:00', 'Theirs')); };
    for (const step of there === '09:00' ? [theirs, mine] : [mine, theirs]) await step(); clock(1, '11:00'); two.link(true); await a.page.change(id, { on: true }); for (const side of [a, b]) assert.deepEqual([side.get(id).text, side.get(id).on], [text, true], there);
  }
});

test('a one-time message moved to a time after the one that was sent late still goes out', async t => {
  const { a, b, id, clock, look } = await pair(t, { input: { repeat: 'once', date: '2030-01-01', time: '09:00' } }); clock(1, '08:30'); await a.page.change(id, { text: 'New words', repeat: 'once', date: '2030-01-01', time: '11:30', workHours: false });
  clock(1, '12:00'); await b.desk.schedules.tick(at(1, '12:00')); assert.equal(b.sent.length, 1); await b.store.cloud.flush(); a.store.put('schedmsg', id, a.get(id)); await a.store.cloud.flush(); await b.start(); assert.equal(b.get(id).on, true);
  await look(1, '12:01'); assert.equal(b.sent.length, 2); assert.match(b.sent[1], /New words/); await a.start(); await b.start(); await look(1, '12:02'); assert.equal(b.sent.length, 2);
});

test('taking the cloud\'s copy: a repeat that was sent late does not come again for the times it passed over', () => {
  const rule = makeRule({ repeat: 'custom', freq: 'hours', every: 1, window: { start: '00:00', end: '23:00' } }, { from: at(1, '08:00').getTime() }), item = { id: 's', agentId: 'mai', text: 'Ping', rule, on: true, sent: 1, nextAt: iso(1, '10:00') }, here = { ...item, sentFor: iso(1, '10:00'), lastAt: iso(1, '15:10'), doneAt: iso(1, '15:10'), nextAt: iso(1, '16:00') };
  assert.equal(takeCopy(here, item, true).item.nextAt, iso(1, '16:00')); assert.equal(takeCopy({ ...here, doneAt: iso(1, '09:00') }, { ...item, nextAt: iso(1, '15:00') }, true).item.nextAt, iso(1, '16:00'), 'sent by 0.0.218 since');
});

test('an agent kept off the cloud that moved here: its schedules stay off when an old copy is still in the cloud', async t => {
  const { hub, a, id, clock } = await pair(t), old = JSON.stringify(a.get(id)); clock(1, '09:00'); a.store.put('specialist', 'mai', { ...a.store.get('specialist', 'mai'), noCloud: true, node: a.store.nodeId }); assert.equal(a.desk.schedules.stopOld('mai').length, 1); await a.store.cloud.flush();
  hub.remote.prepare("INSERT OR REPLACE INTO rex_records(workspace,kind,id,value) VALUES(?,'schedmsg',?,?)").run(a.store.cloud.workspace, id, old); hub.remote.prepare("UPDATE rex_records SET value=? WHERE kind='specialist' AND id='mai'").run(JSON.stringify(a.store.get('specialist', 'mai')));
  await a.start(); assert.equal(a.get(id).on, false);
});
