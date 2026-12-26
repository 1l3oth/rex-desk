// A server that bends a call gets nothing: the computer goes by its own list (rows M3 and M7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { open } from '../src/outside/box.js';
import { Outside } from '../src/outside/connections.js';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { quietRunner, testFolder } from './test-desk.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';
import { BACK, outsideDesk, until } from './pretend-line.js';

const ask = { agent: 'App Agent', question: 'Hello?' };
const newId = () => `cl_${randomBytes(16).toString('hex')}`;
const said = (server, route, more = {}) => server.said.filter(each => each.route === route && Object.entries(more).every(([key, value]) => each[key] === value));

test('seven ways a server could bend a call are refused, and nothing runs', async t => {
  const { server, connect, turns, relay } = outsideDesk(t), one = await connect({ rights: { ask: true, task: false } }), two = await connect({ app: 'codex' });
  const first = server.connections.get(one).secret, second = server.connections.get(two).secret;
  const bent = async (more, why, name) => assert.equal((await server.call(one, 'ask_agent', ask, more)).no, why, name);
  await bent({ head: { cn: two } }, 'box', 'another connection, the box locked for this one');
  await bent({ secret: second }, 'box', 'the secret of another connection');
  await bent({ head: { account: 'user-2' } }, 'unknown', 'another account');
  await bent({ head: { home: 'other-computer' } }, 'unknown', 'another computer');
  await bent({ head: { v: 2 } }, 'version', 'a new kind of call');
  const spoiled = await server.box(one, 'ask_agent', ask);
  spoiled.bytes[spoiled.bytes.length - 20] ^= 1;
  assert.equal((await server.deliver(spoiled)).no, 'box', 'a changed text');
  const lines = server.dials.length;
  await bent({ at: Date.now() - 180_000 }, 'time', 'three minutes old');
  await until(() => server.dials.length > lines && relay.state === 'online', 'a new line for the time');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(turns.length, 0);
  assert.equal((await server.call(one, 'hand_in_task', { agent: 'App Agent', task: 'Do it' })).refuse, 'not_allowed', 'a right the person did not give');
  assert.equal((await server.call(one, 'ask_agent', { agent: 'Release Agent', question: 'Hello?' })).refuse, 'wrong_agent', 'an agent the person did not pick');
  // The same call a second time gets the same answer and does not run again.
  const call = await server.box(one, 'ask_agent', ask);
  assert.equal((await server.deliver(call)).state, 'done');
  assert.equal((await server.deliver(call)).state, 'done');
  assert.equal(turns.length, 1);
  assert.ok(first.length === 32);
});

test('two answers swapped by the server give neither away', async t => {
  const { desk, server, connect } = outsideDesk(t), cn = await connect();
  desk.turn = async ({ text }) => ({ end: 'done', text: `about ${text}`, used: {} });
  const a = await server.box(cn, 'ask_agent', { agent: 'App Agent', question: 'one' });
  const one = await server.deliver(a), two = await server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'two' }, { id: newId() });
  assert.equal(await open(a.secret, 'up', two.box, { id: a.head.id, cn }), null);
  assert.equal((await open(a.secret, 'up', one.box, { id: a.head.id, cn })).body.answer, 'about one');
  // The same call number given to another connection runs as its own and never fetches the first one's answer.
  const other = await connect({ app: 'codex' }), stolen = await server.call(other, 'ask_agent', { agent: 'App Agent', question: 'mine' }, { id: a.head.id });
  assert.equal(stolen.answer, 'about mine');
});

test('the door: only the app it was opened for, and the first sign-in keeps it', async t => {
  const { server, outside, page, question } = outsideDesk(t);
  const open_ = async app => { await page('open', { app, agents: ['app'] }); const cn = question.of('door.open').then.cn; await question.yes('door.open'); return cn; };
  const one = await open_('chatgpt');
  assert.equal(await server.signIn(one, { app: 'claude', back: 'claude.ai' }), '', 'another app');
  assert.deepEqual([outside.get(one).state, outside.get(one).why], ['off', 'door_over']);
  const two = await open_('claude');
  assert.equal(await server.signIn(two, { back: 'claude.ai.evil.example' }), '', 'another return address');
  assert.equal(outside.get(two).state, 'off');
  const three = await open_('codex'), secret = await server.signIn(three, { ask: 'first', back: BACK.codex });
  assert.match(secret, /^[0-9a-f]{64}$/);
  assert.equal(await server.signIn(three, { ask: 'first' }), secret, 'the same question again');
  assert.equal(await server.signIn(three, { ask: 'somebody else' }), '', 'a second sign-in gets nothing');
  assert.equal(outside.get(three).state, 'asks');
  assert.equal(question.asked.filter(each => each.action === 'connection.let-in' && each.then.cn === three).length, 1, 'the person is asked once');
  outside.save(outside.get(three), { until: Date.now() - 1 });
  assert.equal(await server.signIn(three, { ask: 'first' }), '', 'the door ran out');
  assert.deepEqual([outside.get(three).state, outside.get(three).why, outside.get(three).secret], ['off', 'door_over', '']);
});

test('the code: nothing before "Let it in", five wrong close it, and the server hears it first', async t => {
  const { server, outside, page, question, store } = outsideDesk(t);
  await page('open', { app: 'claude', agents: ['app'] }); await question.yes('door.open');
  const cn = question.of('door.open').then.cn;
  await server.signIn(cn);
  assert.equal((await server.call(cn, 'finish_connecting', { code: '000000' })).refuse, 'need_code', 'not let in yet');
  assert.equal((await server.call(cn, 'list_agents')).refuse, 'need_code');
  await question.yes('connection.let-in');
  const code = outside.showCode(cn), wrong = code === '111 111' ? '222222' : '111111';
  assert.match(code, /^\d{3} \d{3}$/);
  assert.ok(!JSON.stringify(store.get('outside-connection', cn)).includes(code.replace(' ', '')), 'kept locked');
  for (let i = 0; i < 4; i++) assert.equal((await server.call(cn, 'finish_connecting', { code: wrong })).refuse, 'wrong_code');
  server.refuse['/v1/ai/connection'] = { status: 500, body: {} };
  assert.equal((await server.call(cn, 'finish_connecting', { code })).refuse, 'try_again');
  assert.equal(outside.get(cn).state, 'code', 'the server does not know yet, so it is not live');
  delete server.refuse['/v1/ai/connection'];
  assert.equal((await server.call(cn, 'finish_connecting', { code: ` ${code.replace(' ', '-')} ` })).state, 'connected');
  assert.equal(said(server, '/v1/ai/connection', { state: 'live' }).at(-1).home, store.nodeId, 'with the number of this computer');
  assert.equal((await server.call(cn, 'finish_connecting', { code: wrong })).state, 'connected', 'live already');

  await page('open', { app: 'codex', agents: ['app'] }); await question.yes('door.open');
  const two = question.of('door.open').then.cn;
  await server.signIn(two); await question.yes('connection.let-in');
  const other = outside.showCode(two) === '111 111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.equal((await server.call(two, 'finish_connecting', { code: other })).refuse, 'wrong_code');
  assert.deepEqual([outside.get(two).state, outside.get(two).why], ['off', 'five_wrong']);
  await until(() => said(server, '/v1/ai/connection', { cn: two, state: 'off', why: 'five_wrong' }).length, 'the server hears why');
});

test('nothing widens without its own press, and a press counts once', async t => {
  const { server, outside, page, question, connect } = outsideDesk(t), cn = await connect({ rights: { ask: true, task: false } });
  const forged = { action: 'connection.more', cn, values: { agents: ['app', 'rel'], rights: { ask: true, task: true }, choice: 'yes' }, by: { window: true } };
  for (const [name, run] of [['more', pressed => outside.change(pressed)], ['open', pressed => outside.openDoor(pressed)], ['go on', pressed => outside.goOn(pressed)], ['all on', pressed => outside.allOn(pressed)]]) {
    await assert.rejects(async () => run(forged), /Answer this in Rex Desk on Home PC/, name);
    await assert.rejects(async () => run(null), /Answer this/, `${name}, no press`);
  }
  assert.throws(() => outside.letIn(forged), /Answer this/);
  assert.throws(() => outside.raise(forged), /Answer this/);
  assert.ok((await page('more', { id: cn, agents: ['app', 'rel'], rights: { ask: true, task: true } })).ask);
  assert.deepEqual(outside.get(cn).rights.task, false, 'asking changes nothing');
  const pressed = question.pressed('connection.more');
  assert.deepEqual(await outside.change(pressed), { ok: true });
  assert.deepEqual([outside.get(cn).agents, outside.get(cn).rights.task], [['app', 'rel'], true]);
  await assert.rejects(() => outside.change(pressed), /Answer this/, 'used up');
  // Narrower is at once, without a question.
  const asked = question.asked.length;
  assert.deepEqual(await page('more', { id: cn, agents: ['app'], rights: { ask: true, task: false } }), { ok: true });
  assert.deepEqual([outside.get(cn).agents, outside.get(cn).rights.task, question.asked.length], [['app'], false, asked]);
  // After the second step the same press is sent again.
  await page('more', { id: cn, agents: ['app', 'rel'], rights: { ask: true, task: false } });
  const stepped = question.pressed('connection.more');
  server.refuse['/v1/ai/more'] = { status: 403, body: { error: { code: 'confirm_needed', by: ['code'] } } };
  assert.deepEqual(await outside.change(stepped), { why: 'confirm_needed', by: ['code'] });
  delete server.refuse['/v1/ai/more'];
  assert.deepEqual(await outside.change(stepped), { ok: true });
  // A page nobody can vouch for can neither do anything nor see a code.
  assert.deepEqual(await page('pause', { id: cn }, null), { refused: 'Answer this in Rex Desk on Home PC' });
  assert.equal(outside.get(cn).state, 'live');
});

test('a second door says where the first one is open', async t => {
  const { server, page, question } = outsideDesk(t);
  server.refuse['/v1/ai/door'] = { status: 409, body: { error: 'door_open', cn: 'cn_1', app: 'codex', computer: 'Laptop' } };
  await page('open', { app: 'claude', agents: ['app'] });
  assert.deepEqual(await question.yes('door.open'), { why: 'door_open', cn: 'cn_1', app: 'codex', computer: 'Laptop' });
});

test('what the server says only ever makes it narrower', async t => {
  const { server, outside, connect, notices } = outsideDesk(t), one = await connect(), two = await connect({ app: 'codex' });
  server.state([{ cn: one, state: 'paused', why: 'unused' }, { cn: two, state: 'door', why: '' }]);
  assert.deepEqual([outside.get(one).state, outside.get(one).why, outside.get(two).state], ['paused', 'unused', 'live']);
  assert.ok(notices.some(each => each.title === 'Claude is paused' && /30 days/.test(each.body)));
  const before = said(server, '/v1/ai/connection', { cn: one, state: 'paused' }).length;
  server.state([{ cn: one, state: 'live', why: '' }]);
  assert.equal(outside.get(one).state, 'paused', 'a wider state changes nothing');
  await until(() => said(server, '/v1/ai/connection', { cn: one, state: 'paused' }).length > before, 'and is told again');
  server.state([{ cn: two, state: 'off', why: 'used_key' }]);
  assert.deepEqual([outside.get(two).state, outside.get(two).why, outside.get(two).secret], ['off', 'used_key', '']);
  server.state([{ cn: two, state: 'live', why: '' }]);
  assert.equal(outside.get(two).state, 'off', 'off never comes back');
  server.state([], false);
  assert.equal(outside.settings().off, true);
  server.state([], true);
  assert.equal(outside.settings().off, true, 'on again only with a press here');
  await until(() => said(server, '/v1/ai/all', { on: false }).length, 'and is told again');
});

test('Off, Pause and All off end everything at once, also an answer on its way', async t => {
  const { desk, server, outside, page, question, connect } = outsideDesk(t), one = await connect(), two = await connect({ app: 'codex' });
  let talk;
  desk.turn = ({ signal }) => new Promise(resolve => { talk = { signal, end: () => resolve({ end: 'done', text: 'secret plans', used: {} }) }; signal.addEventListener('abort', () => resolve({ end: 'stopped', text: '', used: {} })); });
  const waiting = server.call(one, 'ask_agent', ask);
  await until(() => talk);
  assert.deepEqual(await page('pause', { id: one }), { ok: true });
  talk.end();
  assert.equal((await waiting).refuse, 'paused');
  assert.equal((await server.call(one, 'get_result')).refuse, 'paused');
  assert.ok((await page('go-on', { id: one })).ask);
  assert.equal(outside.get(one).state, 'paused');
  await question.yes('connection.go-on');
  assert.equal((await server.call(one, 'get_result')).list.length, 1, 'the ready answer was kept');

  talk = null;
  const second = await server.box(two, 'ask_agent', ask);
  const lost = server.deliver(second, 300).catch(() => 'nothing');
  await until(() => talk);
  assert.deepEqual(await page('off', { id: two }), { ok: true });
  assert.ok(talk.signal.aborted);
  assert.notEqual((await lost).answer, 'secret plans');
  assert.ok(question.closed.some(([cn]) => cn === two), 'its open questions close');
  assert.equal((await server.call(one, 'list_agents')).agents.length, 1);
  await page('all-off', {});
  assert.equal((await server.call(one, 'list_agents')).refuse, 'paused');
  assert.equal(server.on, false);
  assert.ok((await page('all-on', {})).ask);
  assert.equal(outside.settings().off, true);
  await question.yes('all.on');
  assert.equal((await server.call(one, 'list_agents')).agents.length, 1);
});

test('a right or an agent taken back while it works: the answer is not told', async t => {
  const { desk, server, connect, page } = outsideDesk(t), cn = await connect({ agents: ['app', 'rel'] });
  let end;
  desk.turn = () => new Promise(resolve => { end = () => resolve({ end: 'done', text: 'late answer', used: {} }); });
  const waiting = server.call(cn, 'ask_agent', ask);
  await until(() => end);
  assert.deepEqual(await page('more', { id: cn, agents: ['rel'], rights: { ask: true, task: true } }), { ok: true });
  end();
  const got = await waiting;
  assert.deepEqual([got.refuse, got.answer], ['not_allowed', undefined]);
});

test('the log says which app asked which agent, never what, and old lines go', async t => {
  let clock = Date.now();
  const { server, outside, store, connect } = outsideDesk(t, { now: () => clock }), cn = await connect({ app: 'codex' });
  await server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'MARKERQUESTION' });
  clock += 1000;
  await server.call(cn, 'ask_agent', { agent: 'Release Agent', question: 'MARKERQUESTION' });
  const lines = outside.log(cn).filter(line => line.tool === 'ask_agent');
  assert.deepEqual(lines.map(({ app, agent, word }) => [app, agent, word]), [['Codex', 'App Agent', 'done'], ['Codex', '', 'wrong_agent']]);
  assert.doesNotMatch(JSON.stringify(outside.log()), /MARKERQUESTION|All good/);
  assert.equal(outside.log().every(line => line.sealed), true);
  outside.calls.failed(Object.assign(new Error('near MARKERQUESTION'), { code: 'EBROKEN' }));
  assert.doesNotMatch(JSON.stringify(outside.log()), /MARKERQUESTION/);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind='outside-error'").get().n, 0);
  clock += 31 * 86_400_000;
  await outside.tidy();
  assert.deepEqual(outside.log(), []);
});

test('closing the app keeps what waits for a yes, and what was in work is failed at the next start', async t => {
  const first = outsideDesk(t), cn = await first.connect();
  first.desk.turn = () => new Promise(() => {});
  const { number: task } = await first.server.call(cn, 'hand_in_task', { agent: 'App Agent', task: 'later' });
  const { number: asked } = await first.server.call(cn, 'ask_agent', ask, { at: Date.now() - 29_900 });
  first.outside.stop();
  assert.equal(first.outside.calls.item(cn, task).state, 'waiting_yes');
  const second = new Outside(first.desk, { tidy: false });
  assert.deepEqual([second.calls.item(cn, task).state, second.calls.item(cn, asked).state], ['waiting_yes', 'failed']);
});

test('nothing of an outside talk goes into the cloud copy or to another computer', async t => {
  const hub = fakeTurso(), store = new Store(temporary('outside-cloud'));
  store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3_600_000 });
  store.cloud.account.save({ token: 'made-up', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), user: { id: 'u1' } }, { url: 'libsql://rex-test.example.invalid' });
  store.cloud.checkSpace = async () => null;
  Object.assign(store.cloud.account, { due: () => false, listFiles: async () => [], putFile: async () => {}, deleteFile: async () => {}, getFile: async () => null });
  await store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' });
  t.after(() => store.cloud.close());
  const { desk, server, connect, page } = outsideDesk(t, { store });
  desk.turn = async () => ({ end: 'done', text: 'MARKERANSWER', used: {} });
  const cn = await connect();
  await server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'MARKERQUESTION' });
  await server.call(cn, 'hand_in_task', { agent: 'App Agent', task: 'MARKERTASK' });
  await page('off', { id: cn });
  // A stranger's message in a normal chat is the person's own to keep.
  store.put('roommsg', 'm1', { id: 'm1', roomId: 'r1', text: 'MARKERTELEGRAM', outside: true });
  const kinds = ['outside-connection', 'outside-item', 'outside-call', 'outside-settings'];
  for (const kind of kinds) { const all = store.list(kind); assert.ok(all.length, kind); for (const record of all) assert.equal(store.isPrivate(kind, record), true, kind); }
  store.put('run', 'sealed-run', { id: 'sealed-run', sealed: true, state: 'completed' });
  assert.equal(store.privateRun('sealed-run'), true);
  store.event('sealed-run', 'agent-text', { text: 'MARKEREVENT' }, true);
  store.delete('outside-connection', cn);
  await store.cloud.flush();
  const up = JSON.stringify(hub.remote.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().flatMap(({ name }) => hub.remote.prepare(`SELECT * FROM "${name}"`).all()));
  assert.ok(up.includes('MARKERTELEGRAM'), 'the cloud copy works in this test');
  for (const marker of ['MARKERQUESTION', 'MARKERANSWER', 'MARKERTASK', 'MARKEREVENT', 'outside-', cn]) assert.ok(!up.includes(marker), marker);
});

test('through the server: who may see the codes and press is read from the connection, not from the message', async t => {
  const { dir, remove } = testFolder('outside-http');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  t.after(async () => { await app.close(); remove(); });
  const { phoneRelay, outside } = app.desk; phoneRelay.save({ enabled: true }); phoneRelay.account = 'me';
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const phone = () => ({ 'x-rex-relay': phoneRelay.secret, 'x-rex-relay-device': 'lina', 'x-rex-relay-name': 'iPhone', 'x-rex-relay-account': 'me' });
  const asked = phoneRelay.pendingFor(phoneRelay.admit({ headers: phone() }).phone); phoneRelay.approve(asked.ref, asked.code);
  const see = async headers => (await fetch(`${base}/api/outside`, { headers })).json();
  const press = async headers => (await fetch(`${base}/api/outside/all-off`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1', ...headers }, body: JSON.stringify({ by: { window: true } }) })).json();
  assert.equal((await see({})).locked, undefined);
  assert.equal((await see(phone())).locked, undefined);
  // In, but without a yes of this computer.
  const known = phoneRelay.approved.bind(phoneRelay); phoneRelay.approved = () => false;
  assert.equal((await see(phone())).locked, true);
  assert.match((await press(phone())).refused, /Answer this in Rex Desk/);
  assert.equal(outside.settings().off, false);
  phoneRelay.approved = known;
  assert.deepEqual(await press(phone()), { ok: true });
  assert.equal(outside.settings().off, true);
});
