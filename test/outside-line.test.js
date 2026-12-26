// The line between our server and this computer, with a pretend server (CONTRACT sections 3 and 4; the Speed row).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lock, open } from '../src/outside/box.js';
import { outsideDesk, until } from './pretend-line.js';

const samples = JSON.parse(readFileSync(new URL('./outside-samples.json', import.meta.url), 'utf8'));
const bytes = hex => Buffer.from(hex, 'hex');
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
// A locked talk that ends when the test says so, or when it is stopped.
const held = () => {
  const talks = [];
  const turn = ({ signal, text }) => new Promise(resolve => {
    talks.push({ text, signal, end: (answer = `about ${text}`) => resolve({ end: 'done', text: answer, used: {} }) });
    signal.addEventListener('abort', () => resolve({ end: 'stopped', text: '', used: {} }), { once: true });
  });
  return { talks, turn };
};

test('the sample boxes of the contract: the same bytes out, the good ones open, the others stay shut', async () => {
  for (const sample of samples.boxes) {
    const secret = bytes(sample.secret), opened = await open(secret, sample.way, bytes(sample.box), sample.want);
    assert.equal(Boolean(opened), sample.opens, sample.name);
    if (!sample.opens || !sample.body) continue;
    assert.deepEqual(opened.body, sample.body, sample.name);
    assert.equal(Buffer.from(await lock(secret, sample.way, sample.head, sample.body, bytes(sample.number))).toString('hex'), sample.box, sample.name);
  }
  assert.ok(samples.boxes.length >= 5);
});

test('a connection is made over the line, then a question is answered; the secret is nowhere in clear', async t => {
  const { server, store, outside, connect, turns, question } = outsideDesk(t), cn = await connect();
  assert.ok(server.dials.every(url => url.includes('ai=1')), 'the line says what it is for');
  assert.ok(server.lines >= 1, 'proved as the home computer with its own key');
  assert.deepEqual(question.of('connection.let-in').facts.slice(0, 2), ['Claude wants to come in.', 'Its keys go to claude.ai.']);
  const got = await server.call(cn, 'ask_agent', { agent: 'app agent', question: 'What did you do today?' });
  assert.deepEqual([got.state, got.answer, got.gots], ['done', 'All good.', 1]);
  assert.match(got.number, /^Q\d{6}$/);
  assert.deepEqual([turns[0].agentId, turns[0].talk.from, turns[0].text], ['app', 'Claude', 'What did you do today?']);
  const secret = server.connections.get(cn).secret.toString('hex'), everything = JSON.stringify(store.db.prepare('SELECT value FROM records').all());
  assert.ok(!everything.includes(secret)); assert.ok(!everything.includes('PRIVATE KEY'));
  assert.deepEqual((await server.call(cn, 'list_agents')).agents, [{ name: 'App Agent' }]);
  assert.equal((await server.call(cn, 'get_result', { number: got.number })).answer, 'All good.');
  assert.deepEqual((await server.call(cn, 'get_result')).list.map(each => [each.number, each.kind, each.state, each.agent]), [[got.number, 'question', 'done', 'App Agent']]);
  assert.equal((await server.call(cn, 'get_result', { number: 'Q000000' })).refuse, 'unknown');
  assert.equal(outside.get(cn).state, 'live');
});

test('a free account: the line refused as not paid is dialled again, saying it is for an outside AI', async t => {
  const { server, relay, connect, store } = outsideDesk(t, { paid: false });
  store.put('phone-relay', 'main', { enabled: true, devices: [], pending: [] });
  relay.start();
  await until(() => relay.state === 'not-paid', 'refused');
  relay.ensure();
  assert.equal(server.dials.length, 1, 'without an outside AI it stays refused');
  const cn = await connect();
  assert.ok(!server.dials[0].includes('ai=1') && server.dials[1].includes('ai=1'));
  assert.deepEqual([relay.view().state, relay.view().problem.reason, relay.online, relay.sync('x')], ['not-paid', 'not-paid', false, false], 'phones and sync stay as for a free account');
  assert.equal((await server.call(cn, 'list_agents')).agents.length, 1);
});

test('the same call twice runs once, and two at once get their own answers', async t => {
  const { desk, server, connect, turns } = outsideDesk(t), one = await connect(), two = await connect({ app: 'codex' }), { talks, turn } = held();
  desk.turn = turn;
  const first = await server.box(one, 'ask_agent', { agent: 'App Agent', question: 'first' });
  const a = server.deliver(first);
  await until(() => talks.length === 1);
  const b = server.call(two, 'ask_agent', { agent: 'App Agent', question: 'second' });
  await until(() => talks.length === 2);
  const again = server.deliver(first);
  await later(20);
  talks[1].end(); talks[0].end();
  assert.deepEqual([(await b).answer, (await again).answer, turns.length], ['about second', 'about first', 2]);
  assert.equal((await server.deliver(first)).answer, 'about first', 'also later');
  assert.equal(turns.length, 2);
  void a.catch(() => {});
});

test('the line is cut while it works: the finished answer goes up on the next line', async t => {
  const { desk, server, connect, relay } = outsideDesk(t), cn = await connect(), { talks, turn } = held();
  desk.turn = turn;
  const call = await server.box(cn, 'ask_agent', { agent: 'App Agent', question: 'long' });
  const back = server.deliver(call);
  await until(() => talks.length === 1);
  server.cut();
  talks[0].end();
  await later(30);
  relay.redial();
  assert.equal((await back).answer, 'about long');
});

test('a long answer: "working" with its number before the server gives up, and it is there later', async t => {
  const { desk, server, connect } = outsideDesk(t), cn = await connect(), { talks, turn } = held();
  desk.turn = turn;
  const started = Date.now();
  const first = await server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'slow one' }, { at: Date.now() - 29_700 });
  assert.equal(first.state, 'working'); assert.match(first.number, /^Q\d{6}$/);
  assert.ok(Date.now() - started < 5000);
  assert.equal((await server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'slow one' }, { at: Date.now() - 29_900 })).number, first.number, 'the same text gives the same number');
  assert.equal(talks.length, 1);
  talks[0].end();
  assert.equal((await server.call(cn, 'get_result', { number: first.number })).answer, 'about slow one');
});

test('stop ends the work within a second', async t => {
  const { desk, server, connect } = outsideDesk(t), cn = await connect(), { talks, turn } = held();
  desk.turn = turn;
  const { number } = await server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'stop me' }, { at: Date.now() - 29_900 });
  const started = Date.now();
  assert.equal((await server.call(cn, 'stop_task', { number })).state, 'stopped');
  assert.ok(talks[0].signal.aborted && Date.now() - started < 1000);
  await later(10);
  assert.equal((await server.call(cn, 'get_result', { number })).state, 'stopped');
});

test('a computer that was quiet answers 16 of 16', async t => {
  const { server, connect } = outsideDesk(t), cn = await connect();
  const all = await Promise.all(Array.from({ length: 16 }, () => server.call(cn, 'list_agents')));
  assert.equal(all.filter(each => each.agents?.length === 1).length, 16);
});

test('no line, no door: the page is told, and nothing is made', async t => {
  const { server, page, question, outside } = outsideDesk(t);
  server.flag = false;
  await page('open', { app: 'claude', agents: ['app'] });
  assert.deepEqual(await question.yes('door.open'), { why: 'no_line' });
  assert.equal(server.said.filter(each => each.route === '/v1/ai/door').length, 0);
  assert.deepEqual(outside.list(), []);
});

test('a door the server does not name to this computer is closed again', async t => {
  const { server, page, question, outside } = outsideDesk(t);
  server.names = false;
  await page('open', { app: 'claude', agents: ['app'] });
  assert.deepEqual(await question.yes('door.open'), { why: 'no_line' });
  assert.deepEqual(outside.list().map(each => each.state), ['off']);
  await until(() => server.said.some(each => each.route === '/v1/ai/connection' && each.state === 'off'), 'the server hears it');
});

test('Go on and Turn on again hold, though the server tells of them before it answers', async t => {
  const { outside, server, question, connect, page } = outsideDesk(t), cn = await connect();
  await page('pause', { id: cn });
  await until(() => server.connections.get(cn).state === 'paused', 'the server hears of the pause');
  await page('go-on', { id: cn });
  assert.deepEqual(await question.yes('connection.go-on'), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual([outside.get(cn).state, server.connections.get(cn).state], ['live', 'live']);
  await page('all-off');
  await page('all-on');
  assert.deepEqual(await question.yes('all.on'), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual([outside.settings().off, server.on], [false, true]);
});

// The server's answer to a call that opens something, held back until let go.
function heldAnswer(d, word) {
  const real = d.desk.net.fetcher; let go; const gate = new Promise(resolve => { go = resolve; });
  d.desk.net.fetcher = async (url, options) => { const reply = await real(url, options); if (String(options?.body).includes(word)) await gate; return reply; };
  return go;
}

test('Pause or All off pressed while we wait for the server to open wins', async t => {
  const d = outsideDesk(t), cn = await d.connect();
  await d.page('pause', { id: cn }); await later(30);
  let go = heldAnswer(d, '"live"');
  await d.page('go-on', { id: cn }); let yes = d.question.yes('connection.go-on'); await later(30);
  await d.page('pause', { id: cn }); go(); await yes; await later(60);
  assert.equal(d.outside.get(cn).state, 'paused');
  assert.equal(d.server.connections.get(cn).state, 'paused');
  await d.page('all-off'); await later(30);
  go = heldAnswer(d, '"on":true');
  await d.page('all-on'); yes = d.question.yes('all.on'); await later(30);
  await d.page('all-off'); go(); await yes; await later(60);
  assert.equal(d.outside.settings().off, true);
  assert.equal(d.server.on, false);
});

test('a project or an agent taken back while it answers: the talk stops and nothing of it leaves', async t => {
  const d = outsideDesk(t);
  d.store.put('config', 'main', { ...d.store.config(), repositories: [{ id: 'shop', name: 'Site', path: 'D:/nowhere' }] });
  const cn = await d.connect({ rights: { ask: true, task: true, project: 'shop' } });
  d.desk.net.copies = { take: () => d.desk.net.folder('app'), make: async () => d.desk.net.folder('app'), drop: async () => {}, tidy: async () => {} };
  let talk; d.desk.turn = ({ signal }) => new Promise(resolve => { talk = { signal, end: () => resolve({ end: 'done', text: 'text out of the project', used: {} }) }; });
  const asked = d.server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'what is in the config' });
  await until(() => talk);
  await d.page('more', { id: cn, agents: ['app'], rights: { ask: true, task: true, project: null } });
  assert.equal(talk.signal.aborted, true);
  talk.end();
  const reply = await asked;
  assert.equal(reply.refuse, 'not_allowed');
  assert.doesNotMatch(JSON.stringify(reply), /out of the project/);
});

test('All off during Go on wins for a connection paused before this start', async t => {
  const d = outsideDesk(t), cn = await d.connect();
  await d.page('pause', { id: cn }); await later(30);
  d.outside.narrowed.clear();
  const go = heldAnswer(d, '"live"');
  await d.page('go-on', { id: cn }); const yes = d.question.yes('connection.go-on'); await later(30);
  await d.page('all-off'); go(); await yes; await later(60);
  assert.equal(d.outside.get(cn).state, 'paused');
});

test('the answer to what was asked back is refused once the project is taken away', async t => {
  const d = outsideDesk(t);
  d.store.put('config', 'main', { ...d.store.config(), repositories: [{ id: 'shop', name: 'Site', path: 'D:/nowhere' }] });
  const cn = await d.connect({ rights: { ask: true, task: true, project: 'shop' } });
  d.desk.net.copies = { take: () => d.desk.net.folder('app'), make: async () => d.desk.net.folder('app'), drop: async () => {}, tidy: async () => {} };
  let turns = 0; d.desk.turn = async () => { turns += 1; return { end: 'asks', text: 'which of the two files', used: {} }; };
  const first = await d.server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'what is in the config' });
  await d.page('more', { id: cn, agents: ['app'], rights: { ask: true, task: true, project: null } });
  const reply = await d.server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'the first', number: first.number });
  assert.equal(reply.refuse, 'not_allowed');
  assert.equal(turns, 1);
});

test('a secret saved as JSON is known value by value', async t => {
  const d = outsideDesk(t), cn = await d.connect(), token = 'Quiet7Harbour2Lantern9Meadow';
  d.store.put('secret', 'connector:x', d.store.encrypt(JSON.stringify({ deep: { botToken: token } })));
  d.desk.turn = async () => ({ end: 'done', text: `It is ${token} I think.`, used: {} });
  const reply = await d.server.call(cn, 'ask_agent', { agent: 'App Agent', question: 'which token' });
  assert.equal(reply.state, 'waiting_yes');
});

test('an Off the server did not hear keeps the line wanted until it has', async t => {
  const d = outsideDesk(t), cn = await d.connect();
  d.server.refuse['/v1/ai/connection'] = { status: 503, body: {} };
  await d.page('off', { id: cn }); await later(50);
  assert.equal(d.relay.wanted(), true);
  delete d.server.refuse['/v1/ai/connection'];
  await d.outside.tidy(); await later(50);
  assert.equal(d.server.connections.get(cn).state, 'off');
  assert.equal(d.relay.wanted(), false);
});

test('without the time of the server no call is fresh', async t => {
  const d = outsideDesk(t), cn = await d.connect();
  const old = await d.server.box(cn, 'list_agents', {}, { at: Date.now() - 3 * 86400000 });
  d.outside.line.ai = null;
  assert.equal((await d.outside.take(old.bytes)).no, 'time');
});

test('a line that was open before outside AIs were switched on is dialled again for the door', async t => {
  const d = outsideDesk(t);
  d.store.put('phone-relay', 'main', { enabled: true, devices: [], pending: [] });
  d.server.flag = false; d.relay.start(); await until(() => d.relay.state === 'online');
  d.server.flag = true;
  await d.page('open', { app: 'claude', agents: ['app'] });
  assert.equal((await d.question.yes('door.open')).ok, true);
});

test('an answer that waited for a line stays here after Off or Pause, and when it is too old', async t => {
  const { desk, server, outside, page, connect } = outsideDesk(t), one = await connect(), two = await connect({ app: 'codex' }), { talks, turn } = held();
  desk.turn = turn;
  const lost = async call => server.deliver(call, 2000).then(() => 'sent', () => 'kept');
  // Ready while there is no line.
  const paused = lost(await server.box(one, 'ask_agent', { agent: 'App Agent', question: 'one' }));
  await until(() => talks.length === 1);
  server.socket.readyState = 3; talks[0].end(); await later(100);
  await page('pause', { id: one });
  server.socket.readyState = 1; server.state();
  assert.equal(await paused, 'kept');

  // Its time is up half a second after it was asked.
  const late = lost(await server.box(two, 'ask_agent', { agent: 'App Agent', question: 'two' }, { at: Date.now() - 39_500 }));
  server.socket.readyState = 3; await later(600);
  assert.equal(outside.line.unsent.length, 1);
  server.socket.readyState = 1; server.state();
  assert.equal(await late, 'kept');
});

test('a free account dials for an outside AI by itself, and once more when the first dial did not say so', async t => {
  const connection = { id: 'cn_0123456789abcdef01234567', app: 'claude', name: 'Claude', state: 'live', agents: ['app'], rights: { ask: true }, createdAt: new Date().toISOString() };
  for (const when of ['after the refusal', 'while the first dial is out']) {
    const { server, relay, store, outside } = outsideDesk(t, { paid: false });
    store.put('phone-relay', 'main', { enabled: true, devices: [], pending: [] });
    relay.start();
    if (when === 'after the refusal') {
      await until(() => relay.state === 'not-paid', 'refused');
      outside.save(connection, {});
      relay.ensure();
    } else outside.save(connection, {});
    await until(() => server.dials.length === 2, when, 15_000);
    assert.ok(server.dials[1].includes('ai=1'), when);
  }
});
