// Connect in two presses: the press is the yes, so every door it must not open is here, with the pretend server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { accountApp, browser } from './fake-cloud.js';
import { temporary } from './helpers.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcp } from '../src/mcp.js';
import { Desk } from '../src/coordinator.js';
import { Question } from '../src/outside/question.js';
import { OutsideLine, AI } from '../src/outside/line.js';
import { view } from '../src/outside/page.js';
import { RELAY_OP } from '../src/phone-relay-frame.js';
import { readRelayFrame } from '../src/phone-relay-frame.js';
import { BACK, outsideDesk, until } from './pretend-line.js';

const DOOR = '/v1/ai/door';
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
const clock = () => { const time = { at: Date.now(), now: () => time.at }; return time; };
const records = outside => JSON.stringify(outside.list().sort((a, b) => a.id.localeCompare(b.id)));
const asked = (server, route = DOOR) => server.said.filter(each => each.route === route);
const connected = notices => notices.filter(notice => / is connected$/.test(notice.title));
// The desk with the real "one place that takes a yes", so the lock on a mouse an agent holds is the real one.
function realDesk(t, more = {}) {
  const time = clock(), question = new Question(null, { now: time.now });
  const d = outsideDesk(t, { question, ...more });
  question.desk = d.desk; d.desk.question = question;
  return { ...d, time };
}

test('Connect opens the door from the window and from a phone with a yes, and from nobody else', async t => {
  const d = realDesk(t);
  d.relay.approved = phone => phone === 'mine';
  for (const by of [null, {}, { window: false }, { phone: 'a-stranger' }, { agent: true }]) {
    assert.ok((await d.page('connect', { app: 'claude' }, by)).refused, JSON.stringify(by));
  }
  // Past the page's own look, Question takes a press only from a person too.
  assert.ok(d.question.straight({ action: 'door.open', values: { app: 'claude' }, by: { phone: 'a-stranger' } }).refused);
  assert.deepEqual([asked(d.server).length, d.outside.list().length, d.store.list('interaction').length], [0, 0, 0]);
  assert.equal((await d.page('connect', { app: 'claude' }, { phone: 'mine' })).ok, true);
  assert.equal((await d.page('connect', { app: 'chatgpt' })).ok, true);
  assert.equal(d.store.list('interaction').length, 0, 'nothing waits for a yes');
  assert.deepEqual(d.notices, []);
  // What is set up on this computer is pressed here.
  assert.match((await d.page('connect', { app: 'codex' }, { phone: 'mine' })).refused, /Do this on Home PC/);
  assert.equal(d.programs.said.filter(each => each[0] === 'start').length, 0);
  for (const app of ['__proto__', 'gemini', '']) assert.equal((await d.page('connect', { app })).why, 'failed', app);
});

test('the press in the window does nothing while an agent has the mouse, and for 15 seconds after', async t => {
  const d = realDesk(t);
  let during;
  d.desk.authorize = (...args) => Desk.prototype.authorize.apply({}, args);
  const settings = d.store.config.bind(d.store);
  d.store.config = () => ({ ...settings(), control: { enabled: true, agents: true, confirm: false } });
  d.desk.computer = {
    action: id => ({ id, title: id, group: 'Mouse & keyboard', read: id === 'screen_items' }),
    run: async () => { during = await d.page('connect', { app: 'claude' }); return { ok: true }; },
  };
  const server = createMcp(d.desk, { role: 'external' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  t.after(() => client.close());
  const computer = action => client.callTool({ name: 'desk_run', arguments: { use: 'desk_computer', input: { action } } });

  // Reading the screen moves nothing.
  await computer('screen_items');
  assert.equal(during.ok, true, JSON.stringify(during));
  d.outside.off(d.outside.list()[0].id);
  const before = asked(d.server).length;

  await computer('click');
  assert.equal(during.why, 'agent_hands');
  d.time.at += 14_000;
  assert.equal((await d.page('connect', { app: 'claude' })).why, 'agent_hands');
  assert.equal(asked(d.server).length, before, 'nothing left this computer');
  d.time.at += 2000;
  assert.equal((await d.page('connect', { app: 'claude' })).ok, true);
});

test('news of a connection that is off, paused, unknown, over by time or older than the door opens nothing', async t => {
  const time = clock(), d = outsideDesk(t, { now: time.now });
  const say = (cn, app = 'claude', more = {}) => d.server.state([{ cn, state: 'live', why: '', app, back: BACK[app], task: true, at: time.at, ...more }]);
  const state = cn => d.outside.get(cn)?.state;

  const off = await d.press('claude');
  d.outside.off(off);
  say(off);
  const paused = await d.connect({ app: 'chatgpt' });
  d.outside.pause(paused);
  say(paused, 'chatgpt');
  say(`cn_${'9'.repeat(24)}`);
  await later(20);
  assert.deepEqual([state(off), state(paused), d.outside.list().length, d.outside.get(paused).rights.task], ['off', 'paused', 2, true]);

  const old = await d.press('codex');
  say(old, 'codex', { at: time.at - 31 * 60_000 });
  assert.equal(state(old), 'door', 'older than the door');
  d.server.allow(old, { at: Date.now() - 2 * 3600_000, tell: false });
  await d.outside.look();
  assert.equal(state(old), 'door', 'the list has the old time too');
  time.at += 31 * 60_000;
  say(old, 'codex');
  await later(20);
  assert.equal(state(old), 'door', 'allowed only after the door was over');
  await d.outside.look();
  assert.deepEqual([state(old), d.outside.get(old).why], ['off', 'door_over']);
  assert.equal(connected(d.notices).length, 1, 'only the one that really was connected');
});

test('a task counts only as true and only at the turn, and a project is never carried over', async t => {
  const d = outsideDesk(t);
  for (const [task, takes] of [[true, true], ['true', false], [1, false], [{}, false], [false, false]]) {
    const cn = await d.press('other');
    d.server.state([{ cn, state: 'live', app: 'other', back: BACK.other, task, project: 'site', rights: { task: true, project: 'site' }, at: Date.now() }]);
    assert.deepEqual(d.outside.get(cn).rights, { ask: true, task: takes, project: null }, String(task));
    d.server.state([{ cn, state: 'live', app: 'other', back: BACK.other, task: true, project: 'site', at: Date.now() }]);
    assert.equal(d.outside.get(cn).rights.task, takes, 'never later');
  }
  assert.deepEqual(d.copies, []);
});

test('when the server says no, the old record is back as it was and a new one is gone', async t => {
  const d = outsideDesk(t);
  const cn = await d.connect({ app: 'chatgpt' });
  d.outside.off(cn);
  const before = records(d.outside);
  for (const no of [{ status: 400, body: { error: { code: 'update_first' } } }, { status: 403, body: {} }]) {
    d.server.refuse[DOOR] = no;
    assert.equal((await d.page('connect', { app: 'chatgpt' })).why, 'failed');
    assert.equal(records(d.outside), before, 'byte for byte');
    assert.equal((await d.page('connect', { app: 'claude' })).why, 'failed');
    assert.equal(records(d.outside), before, 'nothing new stays');
  }
});

test('news of the new door that comes before its answer is not answered with "off"', async t => {
  // One that never let anybody in: its address is used again.
  const d = outsideDesk(t), cn = await d.press('chatgpt');
  d.outside.off(cn);
  await until(() => d.server.connections.get(cn).state === 'off', 'the server heard it');
  const from = d.server.said.length;
  let go;
  d.server.hold = { route: DOOR, until: new Promise(resolve => { go = resolve; }) };
  const pressed = d.page('connect', { app: 'chatgpt' });
  await until(() => d.server.said.slice(from).some(each => each.route === DOOR), 'asked');
  d.server.state([{ cn, state: 'door', why: '' }]);
  await later(20);
  go();
  assert.equal((await pressed).ok, true);
  assert.deepEqual(d.server.said.slice(from).map(each => each.route), [DOOR]);
});

test('the line, a look and the first call: each alone makes it live, with one notice', async t => {
  const byLine = outsideDesk(t), one = await byLine.press('chatgpt');
  byLine.server.refuse['/v1/ai/connections'] = { status: 500, body: {} };
  byLine.server.state([{ cn: one, state: 'live', app: 'chatgpt', back: 'chatgpt.com', at: Date.now() }]);
  assert.equal(byLine.outside.get(one).state, 'live');

  // As the server says it itself when the keys are made.
  const bySaying = outsideDesk(t), two = await bySaying.press('chatgpt');
  bySaying.server.refuse['/v1/ai/connections'] = { status: 500, body: {} };
  bySaying.server.allow(two);
  await until(() => bySaying.outside.get(two).state === 'live', 'the line said so');
  bySaying.server.refuse = {};

  const byLook = outsideDesk(t), three = await byLook.press('claude');
  // The line's own first news, of the door, is through before the Allow.
  await later(20);
  byLook.server.allow(three, { tell: false });
  await later(20);
  assert.equal(byLook.outside.get(three).state, 'door');
  byLook.outside.lookedAt = -Infinity;
  view(byLook.outside, { window: true });
  await until(() => byLook.outside.get(three).state === 'live', 'the page asked');

  const byCall = outsideDesk(t), four = await byCall.press('claude');
  await later(20);
  byCall.server.allow(four, { tell: false });
  assert.equal((await byCall.server.call(four, 'list_agents')).agents.length, 1);
  assert.equal(byCall.outside.get(four).state, 'live');

  for (const d of [byLine, bySaying, byLook, byCall]) {
    d.server.state();
    await d.outside.look();
    assert.deepEqual(connected(d.notices).map(notice => notice.body), ['It can ask Rex Agent.']);
  }
});

test('the proof that this is the home computer is said again when no word comes, six times on a line at most', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const outside = { desk: { phoneRelay: { socket: { readyState: 1 }, send: op => sent.push(op) } }, home: 'h', account: 'a', homeKey: () => ({ sign: () => 'x' }), wanted: () => true, welcomed() {}, stated() {} };
  const line = new OutsideLine(outside), fresh = () => line.welcome({ on: true, nonce: 'n', now: Date.now() });
  fresh();
  t.mock.timers.tick(4999);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(1);
  assert.equal(sent.length, 2, 'lost: once more after 5 seconds');
  line.frame(AI.STATE, Buffer.from('{"error":true}'));
  t.mock.timers.tick(1999);
  assert.equal(sent.length, 2);
  t.mock.timers.tick(1);
  assert.equal(sent.length, 3, 'an error: once more after 2 seconds');
  line.frame(AI.STATE, Buffer.from('{"on":true,"list":[]}'));
  t.mock.timers.tick(60_000);
  assert.equal(sent.length, 3, 'answered: quiet');
  fresh();
  for (let count = 0; count < 20; count++) t.mock.timers.tick(5000);
  assert.equal(sent.length, 9, 'a new line starts at one and ends at six');
  for (let count = 0; count < 3; count++) line.frame(AI.STATE, Buffer.from('{"error":true}'));
  t.mock.timers.tick(10_000);
  assert.equal(sent.length, 9);
  assert.ok(sent.every(op => op === AI.LINE));
  line.lost();
});

test('a big answer to a phone does not hold up what comes after it on the line', async t => {
  const big = Buffer.alloc(5 * 1024 * 1024, 7);
  const desk = http.createServer((request, response) => response.end(big));
  await new Promise(resolve => desk.listen(0, '127.0.0.1', resolve));
  t.after(() => desk.close());
  const d = outsideDesk(t);
  d.desk.port = desk.address().port;
  let queued = 0, small = 0, body = 0, ended = false;
  const socket = { readyState: 1, bufferedAmount: 0, addEventListener() {}, close() {}, send(bytes) {
    const frame = readRelayFrame(bytes);
    if (frame.op === AI.ANSWER) { small = queued; return; }
    queued += bytes.length; socket.bufferedAmount += bytes.length;
    if (frame.op === RELAY_OP.RES_BODY) { body += frame.payload.length; ended ||= !frame.payload.length; }
    if (queued > 1024 * 1024 && !socket.asked) { socket.asked = true; setTimeout(() => d.relay.send(AI.ANSWER, 0, Buffer.from('small')), 100); }
  } };
  // The line sends about 6 MB a second.
  const drain = setInterval(() => { socket.bufferedAmount = Math.max(0, socket.bufferedAmount - 64 * 1024); }, 10);
  t.after(() => clearInterval(drain));
  d.relay.socket = socket;
  d.relay.openStream(7, { method: 'GET', path: '/', end: true });
  await until(() => ended && small, 'all of it', 15_000);
  d.relay.socket = null;
  assert.equal(body, big.length, 'nothing is lost by waiting');
  assert.ok(small < 2 * 1024 * 1024, `the small one left behind ${small} bytes`);
});

test('no door when all is off, when signed out, when no agent can answer, or for a second AI on a free account', async t => {
  const d = outsideDesk(t);
  await d.outside.allOff();
  assert.equal((await d.page('connect', { app: 'claude' })).why, 'off');
  d.outside.set({ off: false });
  const token = d.desk.net.token;
  d.desk.net.token = () => '';
  assert.equal((await d.page('connect', { app: 'claude' })).why, 'failed');
  d.desk.net.token = token;
  d.outside.set({ answers: { main: 'codex', app: 'codex', rel: 'codex' } });
  assert.equal((await d.page('connect', { app: 'claude' })).why, 'no_agent');
  assert.deepEqual([asked(d.server).length, d.outside.list().length], [0, 0]);

  const free = outsideDesk(t, { paid: false }), first = await free.connect({ app: 'chatgpt', rights: { ask: true, task: false } });
  const before = records(free.outside), second = await free.page('connect', { app: 'claude' });
  assert.deepEqual([second.why, second.cn, second.app, second.computer], ['one_on_free', first, 'chatgpt', 'Home PC']);
  assert.equal(records(free.outside), before);

  const twice = outsideDesk(t);
  twice.server.refuse[DOOR] = { status: 403, body: { error: { code: 'confirm_needed', by: 'email' } } };
  assert.deepEqual(await twice.page('connect', { app: 'claude' }), { why: 'confirm_needed', by: 'email' });
  assert.equal(twice.outside.list().length, 0);
  twice.server.refuse = {};
  assert.equal((await twice.page('connect', { app: 'claude' })).ok, true, 'the same press is sent again after the step');
});

test('two presses at the same moment leave one door, and Cancel while the server is asked leaves none', async t => {
  const d = outsideDesk(t);
  const [first, second] = await Promise.all([d.page('connect', { app: 'claude' }), d.page('connect', { app: 'claude' })]);
  assert.equal(first.address, second.address);
  await Promise.all([d.page('connect', { app: 'chatgpt' }), d.page('connect', { app: 'codex' })]);
  assert.deepEqual(d.outside.list().filter(each => each.state === 'door').map(each => each.app), ['codex']);
  let go;
  d.server.hold = { route: DOOR, until: new Promise(resolve => { go = resolve; }) };
  const from = d.server.said.length, pressed = d.page('connect', { app: 'chatgpt' });
  await until(() => d.server.said.slice(from).some(each => each.route === DOOR), 'asked');
  const cn = d.server.said.slice(from).find(each => each.route === DOOR).cn;
  d.outside.off(cn);
  go();
  assert.equal((await pressed).why, 'failed');
  await until(() => d.server.connections.get(cn).state === 'off', 'the server heard it after its door');
});

test('the programs of this computer: set up after the press, taken out with Off, their lines only when it failed', async t => {
  const d = outsideDesk(t), cn = await d.press('codex'), address = `${d.server.root}/${cn}`;
  assert.deepEqual(d.programs.said, [['start', 'codex', address]]);
  assert.deepEqual([view(d.outside, { window: true }).door.step, view(d.outside, { window: true }).door.lines], ['busy', undefined]);
  d.programs.states.codex = 'failed';
  assert.equal(view(d.outside, { window: true }).door.lines.length, 2);
  const hidden = view(d.outside, null).door;
  assert.deepEqual([hidden.address, hidden.open, hidden.lines], [undefined, undefined, undefined]);
  d.programs.said.length = 0;
  d.outside.off(cn);
  // Never stop(): that could end a newer sign-in.
  assert.deepEqual(d.programs.said, [['remove', 'codex', address]]);
  d.programs.here = [];
  assert.deepEqual(view(d.outside, { window: true }).programs, { 'claude-code': false, codex: false });
});

test('the whole way: press, address, Allow, live, a question, an answer', async t => {
  const d = outsideDesk(t), answer = await d.page('connect', { app: 'chatgpt' });
  assert.match(answer.address, /^https:\/\/mcp\.rexdesk\.dev\/cn_[0-9a-f]{24}$/);
  assert.equal(answer.open, 'https://chatgpt.com/plugins');
  const sent = asked(d.server)[0];
  assert.deepEqual([sent.app, sent.agents, sent.rights], ['chatgpt', ['Rex Agent'], { ask: true, task: false }]);
  assert.match(sent.secret, /^[0-9a-f]{64}$/);
  await d.online();
  assert.equal(d.server.allow(sent.cn), true);
  await until(() => d.outside.get(sent.cn).state === 'live', 'live');
  assert.deepEqual(view(d.outside, { window: true }).news, { id: sent.cn, app: 'chatgpt', name: 'ChatGPT', agent: 'Rex Agent' });
  const got = await d.server.call(sent.cn, 'ask_agent', { agent: 'Rex Agent', question: 'What is open today?' });
  assert.deepEqual([got.state, got.answer], ['done', 'All good.']);
  assert.equal(view(d.outside, { window: true }).news, undefined, 'the first question puts the note away');
});

test('an address is used again only when it never let anybody in, or for Connect again of a live one', async t => {
  const d = outsideDesk(t), last = answer => answer.address.split('/').at(-1);
  const never = await d.press('chatgpt');
  d.outside.off(never);
  assert.equal(last(await d.page('connect', { app: 'chatgpt' })), never, 'nobody ever came in there');
  d.outside.off(never);
  d.outside.save(d.outside.get(never), { account: 'somebody-else' });
  assert.notEqual(last(await d.page('connect', { app: 'chatgpt' })), never, 'another account');
  assert.equal((await d.page('connect', { id: never })).why, 'failed');

  const cn = await d.connect({ app: 'claude', agents: ['app', 'rel'] });
  d.outside.save(d.outside.get(cn), { rights: { ask: true, task: true, project: 'site' } });
  assert.equal(last(await d.page('connect', { id: cn })), cn, 'Connect again of a live one');
  assert.deepEqual([d.outside.get(cn).agents, d.outside.get(cn).rights], [['app', 'rel'], { ask: true, task: false, project: null }]);
  // That door has been live before: after Cancel its address is spent.
  d.outside.off(cn);
  const next = last(await d.page('connect', { app: 'claude' }));
  assert.notEqual(next, cn, 'after Off, a new address');
  assert.deepEqual(d.outside.get(next).rights, { ask: true, task: false, project: null });
  d.outside.off(next);
  assert.notEqual(last(await d.page('connect', { id: cn })), cn, 'Connect again of one that is off');

  const paused = await d.connect({ app: 'other' });
  d.outside.pause(paused);
  assert.equal(last(await d.page('connect', { id: paused })), paused, 'Connect again of a paused one');
});

test('an app whose keys went somewhere else than its own place is shown as another app, with that place', async t => {
  const d = outsideDesk(t), cn = await d.press('claude');
  d.server.allow(cn, { back: 'https://elsewhere.example/cb' });
  await until(() => d.outside.get(cn).state === 'live', 'live');
  assert.deepEqual([d.outside.get(cn).app, d.outside.get(cn).name, d.outside.get(cn).back], ['other', 'Another AI', 'https://elsewhere.example/cb']);
});

test('a program that comes back to this computer by any of its names keeps its own name and entry', async t => {
  for (const back of ['localhost', '127.0.0.1', '[::1]']) for (const app of ['claude-code', 'codex']) {
    const d = outsideDesk(t), cn = await d.press(app);
    d.programs.said.length = 0;
    d.server.allow(cn, { back });
    await until(() => d.outside.get(cn).state === 'live', 'live');
    assert.deepEqual([d.outside.get(cn).app, d.programs.said], [app, []], `${app} at ${back}`);
  }
});

test('what the version before made, and what was left half open, is closed at the start without a word', t => {
  const first = outsideDesk(t), { store } = first, made = id => `https://mcp.rexdesk.dev/${id}`;
  const records = [['cn_asks', 'asks'], ['cn_code', 'code'], ['cn_open', 'door'], ['cn_old', 'live', 'https://mcp.rexdesk.dev'], ['cn_oldpaused', 'paused', 'https://mcp.rexdesk.dev'], ['cn_none', 'live'], ['cn_live', 'live', made('cn_live')], ['cn_paused', 'paused', made('cn_paused')]];
  for (const [id, state, address] of records) {
    store.put('outside-connection', id, { id, app: 'claude', name: 'Claude', state, agents: ['app'], rights: { ask: true, task: false, project: null }, createdAt: new Date().toISOString(), sealed: true, ...(address ? { address } : {}) });
  }
  const second = outsideDesk(t, { store });
  assert.deepEqual(records.map(([id]) => second.outside.get(id).state), ['off', 'off', 'off', 'off', 'off', 'off', 'live', 'paused']);
  assert.deepEqual(second.notices, []);
});

test('the last connection, ended somewhere else while this desk had no line, goes from the page', async t => {
  const d = outsideDesk(t), cn = await d.connect({ app: 'chatgpt' });
  d.server.cut();
  Object.assign(d.server.connections.get(cn), { state: 'off', why: 'person' });
  await until(() => d.outside.get(cn).state === 'off', 'off', 9000);
  assert.deepEqual(view(d.outside, { window: true }).mine, []);
});

test('the app that really came in is shown, and the entry of the program that was set up instead goes', async t => {
  const d = outsideDesk(t), cn = await d.press('codex'), address = `${d.server.root}/${cn}`;
  d.programs.said.length = 0;
  d.server.allow(cn, { app: 'claude' });
  await until(() => d.outside.get(cn).state === 'live', 'live');
  assert.deepEqual([d.outside.get(cn).app, d.outside.get(cn).name], ['claude', 'Claude']);
  assert.deepEqual(d.programs.said, [['remove', 'codex', address]]);
});

test('an AI sees only what was asked under its own sign-in: not the list, not an answer, not the same words again', async t => {
  const d = outsideDesk(t), cn = await d.connect({ app: 'chatgpt' }), ask = { agent: 'App Agent', question: 'What is open today?' };
  const first = await d.server.call(cn, 'ask_agent', ask);
  const task = await d.server.call(cn, 'hand_in_task', { agent: 'App Agent', task: 'Write the note.' });
  assert.equal((await d.server.call(cn, 'get_result', {})).list.length, 2);
  await later(5);
  // Connect again: somebody signs in at the same address.
  assert.ok((await d.page('connect', { id: cn })).address.endsWith(`/${cn}`));
  assert.equal(d.server.allow(cn), true);
  await until(() => d.outside.get(cn).state === 'live', 'live');
  assert.equal((await d.page('more', { id: cn, agents: ['app'], rights: { ask: true, task: true, project: null } })).ask !== undefined, true);
  await d.question.yes('connection.more');
  assert.deepEqual((await d.server.call(cn, 'get_result', {})).list, []);
  for (const number of [first.number, task.number]) {
    assert.equal((await d.server.call(cn, 'get_result', { number })).refuse, 'unknown');
    assert.equal((await d.server.call(cn, 'stop_task', { number })).refuse, 'unknown');
  }
  assert.equal((await d.server.call(cn, 'ask_agent', { ...ask, number: first.number })).refuse, 'unknown');
  assert.notEqual((await d.server.call(cn, 'hand_in_task', { agent: 'App Agent', task: 'Write the note.' })).number, task.number, 'not the old one again');
});

test('while an AI is being connected no agent clicks, types, reads the clipboard or looks at the screen', async t => {
  const time = clock(), d = outsideDesk(t, { now: time.now }), ran = [];
  d.desk.authorize = (...args) => Desk.prototype.authorize.apply({}, args);
  const settings = d.store.config.bind(d.store);
  d.store.config = () => ({ ...settings(), control: { enabled: true, agents: true, confirm: false } });
  const GROUP = { screenshot: 'Screen', volume_up: 'Sound & media' }, shot = path.join(temporary('shot'), 'screen.jpg');
  writeFileSync(shot, 'x');
  d.desk.computer = { action: id => ({ id, title: id, group: GROUP[id] || 'Mouse & keyboard', read: ['screen_items', 'clipboard_read', 'screenshot'].includes(id) }),
    run: async id => { ran.push(id); return { ok: true }; }, screenshot: async () => { ran.push('shot'); return { path: shot, width: 1, height: 1 }; } };
  const server = createMcp(d.desk, { role: 'external' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  t.after(() => client.close());
  const LOOKS = ['click', 'type_text', 'press_keys', 'screen_items', 'clipboard_read', 'clipboard_write', 'screenshot'];
  const all = async () => {
    ran.length = 0;
    const said = [];
    for (const action of LOOKS) said.push(await client.callTool({ name: 'desk_run', arguments: { use: 'desk_computer', input: { action } } }));
    said.push(await client.callTool({ name: 'desk_computer_screenshot', arguments: {} }));
    return said.map(each => JSON.stringify(each.content));
  };
  const open = async () => { assert.equal((await all()).length, 8); assert.deepEqual(ran, [...LOOKS, 'shot']); };
  const shut = async () => {
    for (const each of await all()) assert.match(each, /An AI is being connected right now\. Try again when that is done\./);
    assert.deepEqual(ran, []);
  };
  await open();
  const cn = await d.press('claude');
  await shut();
  ran.length = 0;
  await client.callTool({ name: 'desk_run', arguments: { use: 'desk_computer', input: { action: 'volume_up' } } });
  assert.deepEqual(ran, ['volume_up'], 'what cannot press or look goes on');
  d.outside.off(cn);
  await open();
  await d.connect({ app: 'claude' });
  await open();
  const no = await d.press('chatgpt');
  d.server.state([{ cn: no, state: 'off', why: 'said_no' }]);
  await open();
  await d.press('chatgpt');
  time.at += 31 * 60_000;
  await open();
});

test('a lost answer leaves nothing open, and an old live AI comes back only when the server still calls it live', async t => {
  const d = outsideDesk(t), theirs = cn => d.server.connections.get(cn)?.state;
  // A new door the server opened.
  d.server.lose = DOOR;
  assert.equal((await d.page('connect', { app: 'chatgpt' })).why, 'failed');
  const [first] = d.outside.list();
  assert.deepEqual([first.state, theirs(first.id)], ['off', 'off']);
  // An answer with an address that does not fit is no answer either.
  d.server.root = 'https://evil.example';
  assert.equal((await d.page('connect', { app: 'claude' })).why, 'failed');
  d.server.root = 'https://mcp.rexdesk.dev';
  assert.deepEqual([...d.server.connections.values()].map(each => each.state), ['off', 'off']);
  assert.equal(d.outside.list().filter(each => each.state !== 'off').length, 0);

  // Connect again of a live one that never reached the server: it stays.
  const live = await d.connect({ app: 'other' }), was = records(d.outside);
  d.server.refuse[DOOR] = { status: 500, body: {} };
  assert.equal((await d.page('connect', { id: live })).why, 'failed');
  assert.equal(records(d.outside), was);
  // And one the server did open: its keys are gone there, so it is off here and there.
  d.server.refuse = {};
  d.server.lose = DOOR;
  assert.equal((await d.page('connect', { id: live })).why, 'failed');
  assert.deepEqual([d.outside.get(live).state, theirs(live)], ['off', 'off']);

  // Nothing answers before the press is sent, as without internet: the server hears no press and what worked goes on working.
  const gone = await d.connect({ app: 'other' }), before = records(d.outside), presses = asked(d.server).length, down = { status: 500, body: {} };
  d.server.refuse = { [DOOR]: down, '/v1/ai/connections': down, '/v1/ai/connection': down };
  assert.equal((await d.page('connect', { id: gone })).why, 'failed');
  assert.deepEqual([records(d.outside), asked(d.server).length], [before, presses]);
  // The line breaks right after that look: off here, and said again until the server has heard.
  let looks = 0;
  d.server.refuse = { [DOOR]: down, '/v1/ai/connection': down, get '/v1/ai/connections'() { return looks++ ? down : undefined; } };
  assert.equal((await d.page('connect', { id: gone })).why, 'failed');
  assert.deepEqual([d.outside.get(gone).state, d.outside.get(gone).untold], ['off', true]);
});

test('a door the server names that is none here is told off, another computer\'s is left alone', async t => {
  const d = outsideDesk(t), [mine, other] = ['1', '2'].map(digit => `cn_${digit.repeat(24)}`);
  const door = (cn, home) => d.server.connections.set(cn, { cn, app: 'claude', home, state: 'door', why: '', back: '', lastAt: null, key: '' });
  door(mine, d.outside.home); door(other, 'another-computer');
  await d.outside.look();
  await until(() => d.server.connections.get(mine).state === 'off', 'told');
  assert.equal(d.server.connections.get(other).state, 'door');
  // The same when the line says it.
  door(mine, d.outside.home);
  d.outside.stated({ on: true, list: [{ cn: mine, state: 'door', why: '' }] });
  await until(() => d.server.connections.get(mine).state === 'off', 'told from the line');
});

test('only our own host is taken as the address, another one only beside a server on this computer', async t => {
  const d = outsideDesk(t);
  for (const root of ['https://not-rexdesk.example', 'http://localhost:9', 'https://mcp.rexdesk.dev.evil.example', 'https://mcp.rexdesk.dev:8443', 'http://mcp.rexdesk.dev']) {
    d.server.root = root;
    assert.equal((await d.page('connect', { app: 'chatgpt' })).why, 'failed', root);
  }
  d.desk.net.base = 'http://127.0.0.1:8787';
  d.server.root = 'https://not-rexdesk.example';
  assert.equal((await d.page('connect', { app: 'chatgpt' })).why, 'failed', 'still not a host out there');
  d.server.root = 'http://localhost:8787';
  assert.equal((await d.page('connect', { app: 'chatgpt' })).ok, true);
});

test('signing out closes an open door first and takes its entry out, and never waits long', async t => {
  const d = outsideDesk(t), cn = await d.press('codex'), live = `cn_${'5'.repeat(24)}`;
  d.outside.store.put('outside-connection', live, { ...d.outside.get(cn), id: live, state: 'live', app: 'chatgpt', address: `${d.server.root}/${live}` });
  d.programs.said.length = 0;
  await d.outside.leave();
  assert.deepEqual([d.outside.get(cn).state, d.server.connections.get(cn).state, d.outside.get(live).state], ['off', 'off', 'live']);
  assert.deepEqual(d.programs.said, [['remove', 'codex', `${d.server.root}/${cn}`]]);
  await d.press('chatgpt');
  d.server.hold = { route: '/v1/ai/connection', until: new Promise(() => {}) };
  const from = Date.now();
  await d.outside.leave();
  assert.ok(Date.now() - from < 4000, 'three seconds at most');
});

test('signing out in the app says off with the key that still works, on every way out', async () => {
  const app = await accountApp(temporary('leave')), person = browser(app), passphrase = 'correct horse battery';
  try {
    const out = [];
    const door = async () => {
      const cn = `cn_${'7'.repeat(24)}`, { desk } = app;
      desk.net.token = () => 'desk-token';
      desk.net.fetcher = async (url, { body } = {}) => { out.push({ route: new URL(url).pathname, ...(body ? JSON.parse(body) : {}), open: app.desk === desk }); return new Response('{}'); };
      desk.outside.store.put('outside-connection', cn, { id: cn, app: 'chatgpt', name: 'ChatGPT', state: 'door', why: '', agents: ['main'], rights: { ask: true, task: false, project: null }, confirmed: true, address: `https://mcp.rexdesk.dev/${cn}`, until: Date.now() + 60_000, createdAt: new Date().toISOString() });
      return cn;
    };
    const told = () => out.splice(0).filter(each => each.route === '/v1/ai/connection').map(each => [each.state, each.open]);
    await person('/api/auth/create', { method: 'POST', data: { email: 'owner@example.com', passphrase } });
    await door();
    await person('/api/auth/logout', { method: 'POST' });
    assert.deepEqual(told(), [['off', true]], 'sign out');
    await person('/api/auth/login', { method: 'POST', data: { email: 'owner@example.com', passphrase } });
    await door();
    await person('/api/auth/create', { method: 'POST', data: { email: 'qa@example.com', passphrase } });
    assert.deepEqual(told(), [['off', true]], 'another account');
  } finally { await app.close(); }
});

test('after a restart a door for a program is closed and the row says why, a door for another app stays', async t => {
  const first = outsideDesk(t), codex = await first.press('codex');
  first.outside.stop();
  const second = outsideDesk(t, { store: first.store });
  assert.deepEqual([second.outside.get(codex).state, view(second.outside, { window: true }).ended], ['off', { codex: 'restarted' }]);
  assert.deepEqual(second.programs.said, [['remove', 'codex', `${first.server.root}/${codex}`]]);
  await until(() => second.server.said.some(each => each.cn === codex && each.state === 'off'), 'the server is told');
  const chatgpt = await second.press('chatgpt');
  second.outside.stop();
  assert.equal(outsideDesk(t, { store: first.store }).outside.get(chatgpt).state, 'door');
});

test('No ends the door: the row is back with a word, a program that waits is stopped, no notice', async t => {
  for (const way of ['line', 'look']) {
    const d = outsideDesk(t), cn = await d.press('codex');
    Object.assign(d.server.connections.get(cn), { state: 'off', why: 'said_no' });
    d.programs.said.length = 0;
    if (way === 'line') d.server.state(); else await d.outside.look();
    await until(() => d.outside.get(cn).state === 'off', way);
    const page = view(d.outside, { window: true });
    assert.deepEqual([page.door, page.ended, d.outside.get(cn).why], [null, { codex: 'said_no' }, 'said_no'], way);
    assert.deepEqual(d.programs.said, [['remove', 'codex', `${d.server.root}/${cn}`]]);
    assert.deepEqual(d.notices, []);
  }
});

test('an Allow given in time counts, also when we hear of it after the door was over', async t => {
  const time = clock(), d = outsideDesk(t, { now: time.now });
  const late = await d.press('claude');
  time.at += 40 * 60_000;
  // No answer: nothing is closed yet, and the page shows no open door.
  d.server.refuse['/v1/ai/connections'] = { status: 500, body: {} };
  await d.outside.look();
  assert.equal(d.outside.get(late).state, 'door');
  assert.deepEqual([view(d.outside, { window: true }).door, view(d.outside, { window: true }).ended, d.outside.connecting()], [null, { claude: 'late' }, false]);
  // Allowed in minute 25.
  d.server.refuse = {};
  d.server.allow(late, { at: Date.now() + 25 * 60_000, tell: false });
  await d.outside.look();
  assert.equal(d.outside.get(late).state, 'live');
  // Never allowed: closed at the first look the server answers.
  const never = await d.press('chatgpt');
  time.at += 40 * 60_000;
  await d.outside.look();
  assert.deepEqual([d.outside.get(never).state, d.outside.get(never).why, view(d.outside, { window: true }).ended], ['off', 'door_over', { chatgpt: 'late' }]);
});
