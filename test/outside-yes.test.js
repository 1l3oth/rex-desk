// Only the person's own press lets anything in: the one place that takes a yes (row M2).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { computerGuard, createMcp } from '../src/mcp.js';
import { createApp } from '../src/server.js';
import { TelegramBridge } from '../src/telegram.js';
import { Question } from '../src/outside/question.js';
import { AgentBrowser } from '../src/agent-browser.js';
import { ACTIONS as MARKED } from '../src/outside/mark.js';
import { outsideDesk, until } from './pretend-line.js';
import { quietRunner, testFolder } from './test-desk.js';
import { temporary } from './helpers.js';

// Every action of CONTRACT section 7, with what a marked chat and a connected tool ask.
const EVERY = ['door.open', 'door.longer', 'connection.let-in', 'connection.more', 'connection.go-on', 'all.on', 'project.read', 'limits.raise',
  'tool.skip', 'tool.changed', 'tool.allow', 'phone.new', 'task.start', 'task.take-in', 'answer.send', ...MARKED.map(what => `marked.${what}`)];
const WINDOW = { window: true }, PHONE = { phone: 'yes-phone' };

function yesDesk(t, { dir = temporary('yes'), now } = {}) {
  const store = new Store(dir), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: quietRunner });
  desk.phoneRelay = { approved: id => id === 'yes-phone', pending: () => [], view: () => null };
  const notices = []; desk.notifier.notify = notice => notices.push(notice);
  const question = desk.question = new Question(desk, now ? { now } : {}), done = [];
  for (const action of EVERY) question.signUp(action, pressed => { done.push(pressed); return { ok: true }; });
  const ask = (action = 'door.open', more = {}) => question.askPerson({ action, from: { cn: 'cn_1', name: 'ChatGPT' }, facts: ['ChatGPT wants in.', 'It may ask.', 'Say yes only if you asked for it.'], details: [], choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], then: { do: action, cn: 'cn_1' }, ...more });
  const state = id => store.get('interaction', id).state;
  return { store, desk, question, done, ask, state, notices, dir };
}

test('every action: eight who are not the person are refused, the window and an approved phone pass', async t => {
  const { store, desk, question, done, ask, state } = yesDesk(t);
  store.put('run', 'chat', { id: 'chat', role: 'coordinator', main: true, state: 'finished', provider: 'claude', createdAt: new Date().toISOString(), cwd: temporary('chat'), taskIds: [] });
  store.put('connector', 'tg', { id: 'tg', connectorId: 'telegram', name: 'Telegram', at: new Date().toISOString() });
  store.put('secret', 'connector:tg', store.encrypt(JSON.stringify({ botToken: '1:a', chatId: '5' })));
  const telegram = desk.telegram = new TelegramBridge(desk), told = [], failed = [];
  telegram.call = async (token, method, body) => { told.push([method, body]); return { message_id: 7 }; };
  telegram.answerError = error => failed.push(error.message);
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await createMcp(desk, { role: 'coordinator', runId: 'chat' }).connect(serverSide);
  const agent = new Client({ name: 'outside-yes-test', version: '1' }); await agent.connect(clientSide);
  const refusal = /Answer this in Rex Desk on /;

  for (const action of EVERY) {
    const before = done.length, shown = await ask(action), { once } = question.hand(shown.id, WINDOW), id = shown.id;
    // 1 Babysit, 2 OK all, 3 Telegram (its button and a typed reply), 4 another computer
    await assert.rejects(desk.babysit.deliver({ ref: `interaction:${id}` }, 'yes', 'main'), refusal, action);
    assert.throws(() => desk.okAll([id]), /Nothing is waiting/, action);
    telegram.sentMessage = () => ({ kind: 'ask', interactionId: id });
    failed.length = 0;
    await telegram.handleCallback({ id: 'cb', data: `${id}:accept`, message: { message_id: 7, chat: { id: 5 } } }, { values: { botToken: '1:a', chatId: '5' }, link: { id: 'tg' } });
    await telegram.answerAsk(id, 'answer', 'yes', { values: { botToken: '1:a', chatId: '5' } }, 7);
    assert.equal(failed.length, 2, action);
    const command = { id: `cmd-${id}`, action: 'answer', target: desk.peers.self.id, at: new Date().toISOString(), input: { interactionId: id, answer: { action: 'accept', content: {} } } };
    await desk.peers.runCommand(command);
    assert.match(store.get('peercmd', command.id).error, refusal, action);
    // 5 an agent's own tools, 6 a "yes" in the chat
    const read = await agent.callTool({ name: 'desk_question', arguments: { questionId: id } });
    assert.match(read.content[0].text, /Question not found/, action);
    await desk.say('chat', 'yes');
    // Nobody the server did not see as the window or an approved phone, whatever the message says.
    for (const by of [undefined, null, { computer: 'other' }, { phone: 'known-only' }, { window: 'true' }]) assert.match((await question.press({ id, once, choice: 'yes', by })).refused, refusal, action);
    assert.match((await question.press({ id, once, choice: 'not offered', by: WINDOW })).refused, refusal, `${action}: a choice the question does not have`);
    // 7 a code used before, 8 a code for another text
    const changed = await ask(action), code = question.hand(changed.id, WINDOW).once;
    store.put('interaction', changed.id, { ...store.get('interaction', changed.id), facts: ['ChatGPT wants everything.'] });
    assert.match((await question.press({ id: changed.id, once: code, choice: 'yes', by: WINDOW })).refused, refusal, action);
    assert.match((await question.press({ id, once: code, choice: 'yes', by: WINDOW })).refused, refusal, `${action}: the code of another question`);
    assert.deepEqual([done.length, state(id), state(changed.id)], [before, 'pending', 'pending'], action);

    assert.deepEqual(await question.press({ id, once, choice: 'yes', by: WINDOW }), { ok: true }, action);
    assert.match((await question.press({ id, once, choice: 'yes', by: WINDOW })).refused, refusal, `${action}: used`);
    const second = await ask(action);
    assert.deepEqual(await question.press({ id: second.id, once: question.hand(second.id, PHONE).once, choice: 'no', by: PHONE }), { ok: true }, action);
    const [yes, no] = done.slice(before);
    assert.equal(done.length, before + 2, action);
    assert.ok(question.isPressed(yes, action, 'cn_1') && question.isPressed(no, action, 'cn_1'), action);
    assert.deepEqual([yes.values.choice, yes.by, no.values.choice, no.by], ['yes', WINDOW, 'no', PHONE], action);
    assert.equal(question.isPressed({ ...yes }, action, 'cn_1'), false, 'a copy is not a press');
    assert.equal(question.isPressed(yes, action, 'cn_2'), false);
    question.close();
  }
  await agent.close();
});

test('it lives through a restart: the code is new, what the yes does is not', async t => {
  const first = yesDesk(t), shown = await first.ask('task.start', { hours: 24, then: { do: 'task.start', cn: 'cn_1', number: 'q-7' } });
  const { once: old, number, at } = first.question.hand(shown.id, WINDOW);
  assert.deepEqual([number, at], ['q-7', first.store.get('interaction', shown.id).createdAt], 'the page finds what was done, and when it was asked');
  first.store.close();
  const second = yesDesk(t, { dir: first.dir });
  assert.equal(second.state(shown.id), 'pending');
  assert.match((await second.question.press({ id: shown.id, once: old, choice: 'yes', by: WINDOW })).refused, /Answer this/);
  assert.deepEqual(await second.question.press({ id: shown.id, once: second.question.hand(shown.id, WINDOW).once, choice: 'yes', by: WINDOW }), { ok: true });
  assert.deepEqual(second.done.map(pressed => pressed.values), [{ do: 'task.start', cn: 'cn_1', number: 'q-7', choice: 'yes' }]);
});

test('while one is on this screen, no agent controls the computer or the browser', async t => {
  const { question, ask, desk } = yesDesk(t), shown = await ask(), sound = { group: 'Sound' };
  computerGuard(desk, sound);
  question.hand(shown.id, PHONE);
  computerGuard(desk, sound);
  const { once } = question.hand(shown.id, WINDOW);
  assert.throws(() => computerGuard(desk, sound), /only the person may answer/);
  assert.throws(() => computerGuard(desk), /only the person may answer/, 'a screenshot');
  let drove = 0; desk.evidence.action = async () => { drove += 1; return {}; };
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  desk.store.put('run', 'work', { id: 'work', role: 'worker', state: 'running', createdAt: new Date().toISOString(), taskIds: [] });
  await createMcp(desk, { role: 'worker', runId: 'work' }).connect(serverSide);
  const agent = new Client({ name: 'outside-yes-test', version: '1' }); await agent.connect(clientSide);
  const browse = async () => (await agent.callTool({ name: 'desk_run', arguments: { use: 'desk_browser', input: { action: 'screenshot' } } })).content[0].text;
  assert.match(await browse(), /only the person may answer/); assert.equal(drove, 0);
  await question.press({ id: shown.id, once, choice: 'no', by: WINDOW });
  computerGuard(desk, sound);
  await browse(); assert.equal(drove, 1);
  await agent.close();
});

test('a long text is shown cut, and a yes counts only after the whole of it was opened', async t => {
  const { question, ask } = yesDesk(t), long = 'a'.repeat(420), shown = await ask('task.start', { details: [long] });
  const handed = question.hand(shown.id, WINDOW);
  assert.equal(handed.long, true);
  assert.equal(handed.details[0], `${'a'.repeat(300)}… and 120 more letters`);
  assert.match((await question.press({ id: shown.id, once: handed.once, choice: 'yes', by: WINDOW })).refused, /whole text/);
  assert.equal(question.read(shown.id, { phone: 'known-only' }), null);
  assert.equal(question.read(shown.id, WINDOW).details[0], long);
  assert.deepEqual(await question.press({ id: shown.id, once: handed.once, choice: 'yes', by: WINDOW }), { ok: true });
  const other = await ask('task.start', { details: [long] });
  assert.deepEqual(await question.press({ id: other.id, once: question.hand(other.id, WINDOW).once, choice: 'no', by: WINDOW }), { ok: true }, 'No needs no reading');
});

test('it runs out, and closing one connection leaves the others', async t => {
  let clock = Date.now();
  const { question, ask, state } = yesDesk(t, { now: () => clock });
  const soon = await ask(), tool = await ask('tool.allow', { from: { cn: '', name: 'slack' }, hours: 24 });
  const one = await ask('task.start', { then: { do: 'task.start', cn: 'cn_1', number: 'q-1' }, hours: 24 });
  const two = await ask('answer.send', { then: { do: 'answer.send', cn: 'cn_1', number: 'q-2' }, hours: 24 });
  const theirs = await ask('task.start', { from: { cn: 'cn_2', name: 'Codex' }, hours: 24 });
  const { once } = question.hand(soon.id, WINDOW);
  clock += 11 * 60_000;
  assert.match((await question.press({ id: soon.id, once, choice: 'yes', by: WINDOW })).refused, /Answer this/);
  assert.equal(state(soon.id), 'expired');
  question.close('cn_1', 'q-1');
  assert.deepEqual([state(one.id), state(two.id)], ['expired', 'pending']);
  question.close('cn_1');
  assert.deepEqual([state(two.id), state(theirs.id), state(tool.id)], ['expired', 'pending', 'pending']);
  const work = await ask('task.take-in', { then: { do: 'task.take-in', cn: 'cn_1', number: 'q-3' }, hours: 24 });
  question.close();
  assert.deepEqual([state(theirs.id), state(tool.id), state(work.id)], ['expired', 'pending', 'pending'], 'what a tool asks stays, and finished work');
  question.close('cn_1'); assert.equal(state(work.id), 'expired');
});

test('"Show once more that it is you" leaves the press to be sent again', async t => {
  const { question, ask, state } = yesDesk(t);
  let fresh = false;
  question.signUp('door.open', () => (fresh ? { ok: true } : { why: 'confirm_needed', by: ['code'] }));
  const shown = await ask(), press = { id: shown.id, once: question.hand(shown.id, WINDOW).once, choice: 'yes', by: WINDOW };
  assert.deepEqual(await question.press(press), { why: 'confirm_needed', by: ['code'] });
  assert.equal(state(shown.id), 'pending');
  fresh = true;
  assert.deepEqual(await question.press(press), { ok: true });
  assert.equal(state(shown.id), 'answered');
});

test('two presses at once make one yes', async t => {
  const { question, done, ask } = yesDesk(t), shown = await ask(), press = { id: shown.id, once: question.hand(shown.id, WINDOW).once, choice: 'yes', by: WINDOW };
  await Promise.all([question.press(press), question.press(press)]);
  assert.equal(done.length, 1);
});

test('its texts and its code leave this computer\'s screen nowhere', async t => {
  const { store, desk, question, ask, notices } = yesDesk(t);
  store.put('connector', 'tg', { id: 'tg', connectorId: 'telegram', name: 'Telegram', at: new Date().toISOString() });
  store.put('secret', 'connector:tg', store.encrypt(JSON.stringify({ botToken: '1:a', chatId: '5' })));
  const telegram = desk.telegram = new TelegramBridge(desk), told = [];
  desk.notifier.start();
  telegram.call = async (token, method, body) => { told.push(body.text); return { message_id: 7 }; };
  const shown = await ask('door.open', { facts: ['SECRET-FACT'], details: ['SECRET-DETAIL'] }), { once } = question.hand(shown.id, WINDOW);
  await until(() => told.length && notices.length);
  assert.deepEqual(notices.map(({ title, body }) => [title, body]), [['Needs your OK', `${store.get('interaction', shown.id).title} in Rex Desk.`]]);
  const elsewhere = JSON.stringify([told, notices, desk.snapshot().interactions, desk.peers.liveNow()]);
  assert.doesNotMatch(elsewhere, /SECRET/);
  assert.equal(`${elsewhere}${JSON.stringify(store.get('interaction', shown.id))}`.includes(once), false, 'the code is not even stored');
  assert.deepEqual(desk.snapshot().interactions, []);
  assert.match(told[0], /^Something waits for you on .+\. Answer it in Rex Desk\.$/);
  assert.equal(store.isPrivate('interaction', store.get('interaction', shown.id)), true, 'never in the cloud copy');
  // Another computer learns only that something waits.
  assert.equal(desk.peers.mineStatus().outsideWaiting, 1);
  desk.peers.hear('laptop'); desk.peers.cloudSeen = new Map([['laptop', { node: 'laptop', name: 'Laptop', at: Date.now(), agents: desk.peers.mineStatus() }]]);
  assert.equal(desk.peers.status().peers[0].outsideWaiting, true, 'the other computer says it on its page');
  assert.equal(desk.peers.liveNow().agents.outsideWaiting, 1);
  assert.deepEqual(desk.peers.liveNow().interactions, []);
  question.close();
  assert.equal(desk.peers.mineStatus().outsideWaiting, undefined);
});

test('a door opens and a connection is let in through the real yes', async t => {
  const question = new Question(null), { desk, server, outside, page } = outsideDesk(t, { question });
  question.desk = desk;
  const { ask } = await page('open', { app: 'claude', agents: ['app'], rights: { ask: true, task: true } }), cn = ask.from.cn;
  assert.match((await page('press', { id: ask.id, once: ask.once, choice: 'yes' }, null)).refused, /Answer this/);
  assert.deepEqual(await page('press', { id: ask.id, once: ask.once, choice: 'yes' }), { ok: true });
  assert.match(await server.signIn(cn), /^[0-9a-f]{64}$/);
  await until(() => question.pending().some(item => item.action === 'connection.let-in'));
  const [letIn] = question.waiting(WINDOW);
  assert.deepEqual(await page('press', { id: letIn.id, once: letIn.once, choice: 'yes' }), { ok: true });
  assert.equal(outside.get(cn).state, 'code');
  assert.equal((await server.call(cn, 'finish_connecting', { code: outside.showCode(cn) })).state, 'connected');
});

test('through the server: the window presses, and the other ways of answering say where to go', async () => {
  const { dir, remove } = testFolder('outside-yes');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory: quietRunner });
  try {
    const { desk } = app, address = app.address;
    const send = async (route, body) => (await fetch(`${address}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: address, 'x-rex-desk': '1' }, body: JSON.stringify(body) })).json();
    const { ask } = await send('/api/outside/limits', { usd: 99, questions: 500, tasks: 50 });
    assert.ok(ask.once);
    assert.match((await send(`/api/interactions/${ask.id}/answer`, { action: 'accept', content: {} })).refused, /Answer this in Rex Desk on /);
    assert.match((await send('/api/interactions/ok-all', { ids: [ask.id] })).refused, /Answer this in Rex Desk on /);
    assert.equal(desk.store.get('interaction', ask.id).state, 'pending');
    assert.deepEqual(await send('/api/outside/press', { id: ask.id, once: ask.once, choice: 'yes' }), { ok: true });
    assert.equal(desk.outside.settings().limits.usd, 99);
  } finally { await app.close(); remove(); }
});

test('closing reaches a question whose press is still running', async t => {
  const { question, ask, state } = yesDesk(t);
  let answer; question.signUp('door.open', () => new Promise(resolve => { answer = resolve; }));
  for (const [close, ended] of [[() => question.close(), true], [() => question.close('cn_1'), true], [() => question.close('cn_2'), false]]) {
    const shown = await ask(), { once } = question.hand(shown.id, WINDOW), pressed = question.press({ id: shown.id, once, choice: 'yes', by: WINDOW });
    await until(() => answer); close(); answer({ why: 'confirm_needed', by: ['code'] }); answer = undefined;
    assert.equal((await pressed).why, ended ? 'failed' : 'confirm_needed');
    assert.equal(state(shown.id), ended ? 'expired' : 'pending');
  }
});

test('a long text opened on one screen is not opened on another', async t => {
  const { question, ask } = yesDesk(t), shown = await ask('task.start', { details: ['a'.repeat(400)] });
  const { once } = question.hand(shown.id, WINDOW); question.read(shown.id, PHONE);
  assert.match((await question.press({ id: shown.id, once, choice: 'yes', by: WINDOW })).refused, /whole/);
  assert.equal((await question.press({ id: shown.id, once, choice: 'yes', by: PHONE })).ok, true);
});

test('the other browser of the agents waits too, and never opens the app itself', async t => {
  const { desk, store, question, ask } = yesDesk(t); desk.port = 4999;
  const chat = (id, record) => store.put('run', id, { id, state: 'finished', provider: 'claude', createdAt: new Date().toISOString(), taskIds: [], ...record });
  chat('work', { role: 'coordinator', main: true }); store.put('specialist', 'qa', { id: 'qa', name: 'QA', role: 'qa' }); chat('test', { role: 'specialist', specialistId: 'qa', port: 0 });
  const opened = [], browser = new AgentBrowser(desk);
  Object.assign(browser, { choice: () => 'obscura', ensure: async () => ({ exe: 'x' }), connect: async () => ({ callTool: async asked => { opened.push(asked.arguments.url || asked.name); return { content: [] }; }, close: async () => {} }) });
  Object.defineProperty(desk, 'agentBrowser', { configurable: true, value: browser });
  t.after(() => browser.closeAll());
  const go = url => browser.call('test', 'browser_navigate', { url });
  assert.equal((await go('http://127.0.0.1:4999/')).failed, true, 'the app itself');
  await go('http://127.0.0.1:4998/'); assert.deepEqual(opened, ['http://127.0.0.1:4998/']);
  const shown = await ask();
  assert.equal((await browser.call('test', 'browser_click', { selector: '#a' })).failed, true, 'a browser that opens local pages waits for any question');
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await createMcp(desk, { role: 'coordinator', runId: 'work' }).connect(serverSide);
  const agent = new Client({ name: 'outside-yes-test', version: '1' }); await agent.connect(clientSide); t.after(() => agent.close());
  const use = async () => (await agent.callTool({ name: 'desk_run', arguments: { use: 'obscura/browser_snapshot' } })).content[0].text;
  assert.doesNotMatch(await use(), /may answer/);
  question.hand(shown.id, WINDOW); const before = opened.length;
  assert.match(await use(), /may answer/); assert.equal(opened.length, before);
});

test('a waiting question, which belongs to no chat, holds back no finished work', async t => {
  const { desk, ask } = yesDesk(t), task = { state: 'done', runId: '', startedAt: '' };
  await ask();
  assert.equal(desk.reports.outcome(task, desk.reports.asksByRun()), 'done');
});

test('Off while more rights are being given: nothing more is kept or copied', async t => {
  const question = new Question(null), d = outsideDesk(t, { question }); question.desk = d.desk; const { page, server, store, outside } = d;
  const { ask } = await page('open', { app: 'claude', agents: ['app'], rights: { ask: true } }), cn = ask.from.cn;
  await page('press', { id: ask.id, once: ask.once, choice: 'yes' }); await server.signIn(cn);
  const letIn = await until(() => question.waiting(WINDOW).find(item => item.action === 'connection.let-in'));
  await page('press', { id: letIn.id, once: letIn.once, choice: 'yes' }); await server.call(cn, 'finish_connecting', { code: outside.showCode(cn) });
  const more = (await page('more', { id: cn, agents: ['app', 'rel'], rights: { ask: true, task: true } })).ask, copied = [];
  outside.readProject = id => copied.push(id);
  const fetch = server.fetch;
  d.desk.net.fetcher = async (url, options) => { const reply = await fetch(url, options); if (String(url).endsWith('/v1/ai/more')) await page('off', { id: cn }); return reply; };
  await page('press', { id: more.id, once: more.once, choice: 'yes' });
  assert.equal(outside.get(cn).state, 'off'); assert.equal(outside.get(cn).rights.task, false); assert.deepEqual(copied, []);
  assert.ok(store.get('interaction', more.id).state !== 'pending');
});
