// A Claude sign-in that has run out: the work goes on with another Claude account, or waits for a new sign-in. Made-up accounts and a made-up Claude only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { ClaudeRunner, signInOver } from '../src/runners.js';
import { TelegramBridge, TURN_WAITS } from '../src/telegram.js';
import { temporary } from './helpers.js';

delete process.env.CLAUDE_CONFIG_DIR; // never the account this test itself was started with
const OVER = 'Failed to authenticate: this login reached its time limit and cannot be renewed. Please run /login';
const until = async (check, what) => { for (let i = 0; i < 500; i++) { if (check()) return; await new Promise(done => setTimeout(done, 20)); } throw new Error(`Timed out waiting for ${what}`); };
const init = { type: 'system', subtype: 'init', session_id: '11111111-1111-1111-1111-111111111111', apiKeySource: 'none' };
const says = (text, more = {}) => ({ type: 'assistant', message: { model: 'claude-made-up', content: [{ type: 'text', text }], ...more } });
const answer = text => [init, says(text), { type: 'result', subtype: 'success', result: text, usage: {}, num_turns: 1 }];
const failed = (text, error) => [{ type: 'assistant', error, message: { model: '<synthetic>', content: [{ type: 'text', text }] } }, { type: 'result', subtype: 'success', is_error: true, result: text, usage: {} }];

// names: the accounts of this computer. ended: those whose sign-in has run out though the program says "signed in".
function open(t, names, { ended = ['one'], reply = null } = {}) {
  const home = temporary('signin-home'), folder = name => path.join(home, `.claude-${name}`), nameOf = env => /\.claude-([a-z]+)$/.exec(env.CLAUDE_CONFIG_DIR || '')?.[1] || '';
  const over = new Set(ended), out = new Set(), turns = [];
  const signIn = name => { mkdirSync(folder(name), { recursive: true }); writeFileSync(path.join(folder(name), '.credentials.json'), `made up ${'x'.repeat(turns.length + Math.floor(Math.random() * 5000))}`); over.delete(name); out.delete(name); };
  for (const name of names) { const was = over.has(name); signIn(name); if (was) over.add(name); }
  const sdk = { query: ({ prompt, options }) => {
    const iterator = (async function* () {
      const account = nameOf(options.env), text = (await prompt.next()).value.message.content[0].text; turns.push({ account, text });
      const own = reply?.({ account, text, turn: turns.length, signIn });
      yield* own || (over.has(account) ? [init, ...failed(OVER, 'authentication_failed')] : answer(`answer from ${account}`));
    })();
    return Object.assign(iterator, { interrupt: async () => {}, close() {} });
  } };
  const store = new Store(temporary('signin'));
  const desk = new Desk(store, { root: temporary('signin-root'), memoryDirectory: temporary('signin-memory'), runnerFactory: options => new ClaudeRunner({ ...options, sdk }) });
  desk.agents.roots = { home };
  desk.agents.run = async (command, args, env) => { const name = nameOf(env); return { code: 0, stdout: JSON.stringify({ loggedIn: names.includes(name) && !out.has(name), email: name ? `${name}@example.invalid` : '', subscriptionType: 'max' }), stderr: '' }; };
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: folder('one') } });
  t.after(async () => { await desk.shutdown(); store.close(); });
  const quiet = id => () => desk.run(id).state !== 'queued' && !desk.live.has(id), events = (id, kind) => store.events(id, { visible: true, limit: 200 }).filter(event => event.kind === kind);
  return { store, desk, turns, folder, signIn, over, out, events, quiet, settled: id => until(quiet(id), 'the turn to end'), said: id => events(id, 'agent-text').map(event => event.text) };
}

test('1. the same message goes on with another Claude account, with one quiet line and no error', async t => {
  const app = open(t, ['one', 'two']), run = await app.desk.startMain({ prompt: 'Hello there' }); await until(() => app.turns.length === 2, 'the second account'); await app.settled(run.id);
  assert.deepEqual(app.turns.map(turn => turn.account), ['one', 'two']);
  assert.match(app.turns[1].text, /Hello there/); assert.equal(app.desk.run(run.id).state, 'finished');
  assert.deepEqual(app.said(run.id), ['answer from two'], 'the words of the program are no answer');
  const [line, ...more] = app.events(run.id, 'account-switched'); assert.equal(more.length, 0); assert.match(line.text, /sign-in of this Claude account has ended\. Switched to two@example\.invalid \(max\)/);
  assert.equal(app.events(run.id, 'error').length, 0);
  assert.equal(app.store.config().agentProfiles.claude, app.folder('one'), 'the account the person chose stays chosen');
});

test('1. a later message is sent again word for word, but work that had begun carries on and is not done twice', async t => {
  let cut = false;
  const app = open(t, ['one', 'two'], { ended: [], reply: ({ account, text }) => account === 'one' && cut ? [init, ...(/build/.test(text) ? [says('Half of it is done.')] : []), ...failed(OVER, 'authentication_failed')] : null });
  const run = await app.desk.startMain({ prompt: 'Hi' }); await app.settled(run.id); cut = true;
  await app.desk.say(run.id, 'What is new?'); await until(() => app.turns.length === 3, 'the other account'); await app.settled(run.id);
  assert.match(app.turns[2].text, /What is new\?/); assert.equal(app.turns[2].account, 'two');
  app.desk.agents.clearEnded('claude', app.folder('one')); app.desk.agents.standIn.clear();
  await app.desk.say(run.id, 'Now build it'); await until(() => app.turns.length === 5, 'the other account again'); await app.settled(run.id);
  assert.match(app.turns[4].text, /Continue exactly where you left off/); assert.doesNotMatch(app.turns[4].text, /Now build it/);
});

test('1. a task from another agent is not marked as failed, and its result comes from the other account', async t => {
  const app = open(t, ['one', 'two'], { ended: [], reply: ({ account, text, turn }) => account === 'one' && turn > 1 && /Build the login page/.test(text) ? [init, ...failed(OVER, 'authentication_failed')] : null });
  app.desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
  const rex = await app.desk.startMain({ prompt: 'hi' }); await app.settled(rex.id);
  await app.desk.team.delegate(rex.id, { agent: 'Dev', task: 'Build the login page.', title: 'Login page' });
  const states = new Set(), task = () => app.desk.team.tasks()[0]; await until(() => { states.add(task().state); return task().state === 'done'; }, 'the task to be done');
  assert.ok(!states.has('failed')); assert.equal(task().answer, 'answer from two');
});

test('2. no agent takes the ended account again, until somebody signs in there again, which is noticed without a restart', async t => {
  const app = open(t, ['one', 'two']), run = await app.desk.startMain({ prompt: 'Hello' }); await until(() => app.turns.length === 2, 'the second account'); await app.settled(run.id);
  const agent = app.desk.specialists.create({ name: 'Other', purpose: 'Tests' }), ask = async text => { const count = app.turns.length; await app.desk.specialistTurn(agent.id, { prompt: text }); await until(() => app.turns.length > count, 'a turn'); await app.settled(app.store.get('specialist', agent.id).runId); };
  await ask('One'); await app.desk.say(run.id, 'Two'); await until(() => app.turns.length === 4, 'the first chat'); await app.settled(run.id);
  assert.deepEqual(app.turns.map(turn => turn.account), ['one', 'two', 'two', 'two']);
  // After a restart nothing but the store is left of it.
  app.desk.agents.standIn.clear(); await ask('Three'); assert.equal(app.turns.at(-1).account, 'two');
  assert.equal((await app.desk.agents.alternative('claude', app.folder('two'))), null, 'a usage limit does not send anybody there either');
  app.signIn('one'); await ask('Four'); assert.equal(app.turns.at(-1).account, 'one', 'back on the account the person chose');
});

test('2. a turn that still ran on the old sign-in does not shut out the new one', async t => {
  const app = open(t, ['one', 'two'], { ended: [], reply: ({ turn, signIn }) => { if (turn > 1) return null; signIn('one'); return [init, ...failed(OVER, 'authentication_failed')]; } });
  const run = await app.desk.startMain({ prompt: 'Hello' }); await until(() => app.turns.length === 2, 'the second try'); await app.settled(run.id);
  assert.deepEqual(app.turns.map(turn => turn.account), ['one', 'one']); assert.equal(app.desk.agents.signInEnded('claude', app.folder('one')), false);
});

test('3. with no other account the chat says so, keeps every message, and goes on after the new sign-in', async t => {
  const app = open(t, ['one']), run = await app.desk.startMain({ prompt: 'First thing' }); await app.settled(run.id);
  assert.equal(app.turns.length, 1); assert.equal(app.desk.run(run.id).state, 'finished');
  const [card] = app.events(run.id, 'error'); assert.equal(card.why, 'signin-ended'); assert.equal(card.message, 'The sign-in of one@example.invalid has ended. Sign in again and the work goes on by itself.');
  await app.desk.say(run.id, 'Second thing'); await app.settled(run.id); assert.equal(app.turns.length, 1, 'the ended account is not tried again');
  await app.desk.resumeTick(); assert.equal(app.turns.length, 1, 'still nobody signed in');
  app.signIn('one'); await app.desk.resumeTick(); await until(() => app.turns.length === 2, 'the work to go on'); await app.settled(run.id);
  assert.match(app.turns[1].text, /First thing/); assert.match(app.turns[1].text, /Second thing/); assert.deepEqual(app.said(run.id), ['answer from one']);
  await app.desk.resumeTick(); assert.equal(app.turns.length, 2, 'once'); assert.equal(app.desk.run(run.id).signInWait, undefined);
});

test('3. a message to a chat that was running for a while waits too, also when switching is off, and Stop drops it', async t => {
  const app = open(t, ['one', 'two'], { ended: [] }), run = await app.desk.startMain({ prompt: 'Hi' }); await app.settled(run.id);
  app.store.put('accounts', 'auto', { id: 'auto', off: true }); app.over.add('one');
  await app.desk.say(run.id, 'Water the plants'); await app.settled(run.id);
  assert.deepEqual(app.turns.map(turn => turn.account), ['one', 'one'], 'the person switched switching off'); assert.equal(app.desk.run(run.id).signInWait.text.includes('Water the plants'), true);
  app.store.put('accounts', 'auto', { id: 'auto', off: false }); await app.desk.resumeTick(); await until(() => app.turns.length === 3, 'the other account'); await app.settled(run.id);
  assert.equal(app.turns[2].account, 'two'); assert.match(app.turns[2].text, /Water the plants/);
  app.store.put('accounts', 'auto', { id: 'auto', off: true }); await app.desk.say(run.id, 'Never mind this'); await app.settled(run.id); await app.desk.stop(run.id);
  app.signIn('one'); await app.desk.resumeTick(); await new Promise(done => setTimeout(done, 100)); assert.equal(app.turns.length, 3, 'a stopped chat stays stopped');
});

test('3. a wait that is tried again by itself shows its card once and says "ready again" once, when the answer begins', async t => {
  const app = open(t, ['one']), run = await app.desk.startMain({ prompt: 'First thing' }), told = () => [app.events(run.id, 'error').length, app.events(run.id, 'signin-resumed').length]; await app.settled(run.id);
  // As on a Mac, where no file shows a new sign-in: after a while the chat simply tries.
  const again = async () => { const count = app.turns.length; app.desk.agents.clearEnded('claude', app.folder('one')); app.desk.signInLooks?.clear(); await app.desk.resumeTick(); await until(() => app.turns.length > count, 'the next try'); await app.settled(run.id); };
  for (let n = 0; n < 3; n++) await again();
  assert.equal(app.turns.length, 4); assert.deepEqual(told(), [1, 0]); assert.match(app.desk.run(run.id).signInWait.text, /First thing|^$/);
  await app.desk.say(run.id, 'Hello?'); await until(() => told()[0] === 2, 'an answer to the person'); await app.settled(run.id);
  await again(); assert.deepEqual(told(), [2, 0], 'and again only once');
  app.over.delete('one'); await again(); assert.deepEqual(told(), [2, 1]); assert.deepEqual(app.said(run.id), ['answer from one']); assert.match(app.turns.at(-1).text, /Hello\?/);
  const order = app.store.events(run.id, { visible: true, limit: 200 }).map(event => event.kind); assert.ok(order.indexOf('signin-resumed') < order.indexOf('agent-text')); assert.equal(app.desk.run(run.id).signInTold, undefined);
});

test('3. where no file shows a new sign-in, as on a Mac, the next message of the person is tried at once', async t => {
  const app = open(t, ['one']); rmSync(path.join(app.folder('one'), '.credentials.json'));
  const run = await app.desk.startMain({ prompt: 'First thing' }); await app.settled(run.id); assert.ok(app.desk.run(run.id).signInWait);
  await app.desk.resumeTick(); assert.equal(app.turns.length, 1, 'by itself it waits a while');
  app.out.add('one'); await app.desk.say(run.id, 'Still out?'); await app.settled(run.id); assert.equal(app.turns.length, 1, 'signed out: nothing to try');
  app.out.delete('one'); app.over.delete('one'); await app.desk.say(run.id, 'Hello?'); await until(() => app.turns.length === 2, 'the try'); await app.settled(run.id);
  assert.match(app.turns[1].text, /First thing[^]*Still out\?[^]*Hello\?/); assert.deepEqual(app.said(run.id), ['answer from one']); assert.equal(app.desk.run(run.id).signInWait, undefined);
});

test('3. where no file shows a new sign-in, tasks that wait do not set each other off, and all go on after the new sign-in', { timeout: 60000 }, async t => {
  // A try takes a moment, so the desk looks at the others while one is under way.
  const app = open(t, ['one'], { reply: ({ account }) => (async function* () { await new Promise(done => setTimeout(done, 60)); yield* app.over.has(account) ? [init, ...failed(OVER, 'authentication_failed')] : answer(`answer from ${account}`); })() });
  rmSync(path.join(app.folder('one'), '.credentials.json'));
  const chat = await app.desk.startMain({ prompt: 'chat 0' }), ids = [chat.id]; await app.settled(chat.id);
  for (let n = 1; n < 6; n++) { const agent = app.desk.specialists.create({ name: `Dev${n}`, purpose: 'x' }); await app.desk.specialistTurn(agent.id, { prompt: `task ${n}.` }); const { runId } = app.store.get('specialist', agent.id); await app.settled(runId); ids.push(runId); }
  for (const id of ids.slice(1)) { app.store.put('task', `t-${id}`, { id: `t-${id}`, title: 'T', description: '', category: 'inbox', source: 'local', runId: id }); app.desk.patchRun(id, { role: 'worker', taskId: `t-${id}`, worktree: temporary('signin-work'), plain: true }); }
  const waiting = () => ids.every(id => app.quiet(id)() && app.desk.run(id).signInWait), look = async () => { app.desk.signInLooks?.clear(); await app.desk.resumeTick(); await new Promise(done => setTimeout(done, 20)); };
  const cards = () => ids.slice(1).map(id => app.events(id, 'error').length), before = [app.turns.length, cards()];
  await app.desk.say(chat.id, 'Hello?'); for (let n = 0; n < 80; n++) await look();
  await until(waiting, 'everything to wait again');
  const tries = app.turns.length - before[0]; assert.ok(tries >= 1 && tries <= 1 + app.store.config().concurrency, `${tries} tries after one message`);
  assert.deepEqual(cards(), before[1], 'no second card');  // The new sign-in: nobody writes, they go on by themselves.
  const last = app.turns.length; app.over.delete('one'); app.desk.agents.clearEnded('claude', app.folder('one')); await look();
  await until(() => ids.every(id => app.said(id).length === 1), 'all of them to go on'); for (const id of ids) await app.settled(id);
  assert.equal(app.turns.length - last, 6, 'each once'); for (let n = 1; n < 6; n++) assert.ok(app.turns.slice(last).some(turn => turn.text.includes(`task ${n}.`)), `task ${n} is kept`);
  // The try put both messages in the talk that goes on; the newest one is sent again.
  assert.ok(app.turns.slice(before[0], last).some(turn => /chat 0[^]*Hello\?/.test(turn.text))); assert.ok(app.turns.slice(last).some(turn => /Hello\?/.test(turn.text))); assert.ok(ids.every(id => !app.desk.run(id).signInWait));
});

test('3. a message written while the chat tries by itself gets its card once, and is kept', async t => {
  let slow = false; const app = open(t, ['one'], { reply: ({ account }) => slow && app.over.has(account) ? (async function* () { await new Promise(done => setTimeout(done, 300)); yield* [init, ...failed(OVER, 'authentication_failed')]; })() : null });
  const run = await app.desk.startMain({ prompt: 'First' }), cards = () => app.events(run.id, 'error').filter(event => event.why === 'signin-ended').length; await app.settled(run.id); assert.equal(cards(), 1);
  const again = async () => { const count = app.turns.length; app.desk.agents.clearEnded('claude', app.folder('one')); app.desk.signInLooks?.clear(); await app.desk.resumeTick(); await until(() => app.turns.length > count, 'the next try'); };
  slow = true; await again(); assert.deepEqual(await app.desk.say(run.id, 'Written meanwhile'), { queued: true }); await until(() => cards() === 2, 'the card for it'); await app.settled(run.id);
  await again(); await app.settled(run.id); assert.equal(cards(), 2, 'not again by itself');
  app.over.delete('one'); await again(); await until(() => app.said(run.id).length, 'the answer'); await app.settled(run.id);
  assert.equal(app.turns.filter(turn => /Written meanwhile/.test(turn.text) && turn === app.turns.at(-1)).length, 1);
});

// A try the chat makes by itself, that ends in another way than with the ended sign-in.
const LIMITED = 'Claude AI usage limit reached|4102444800';
for (const [what, turn] of [['the person stops', async function* () { yield init; await new Promise(done => setTimeout(done, 400)); }], ['fails for another reason', () => { throw new Error('The network is down'); }]]) test(`3. after a try that ${what}, the next message shows the card again, and Telegram says it once for that message`, async t => {
  let odd = false; const app = open(t, ['one'], { reply: () => odd ? turn() : null }), run = await app.desk.startMain({ prompt: 'First' }), sent = [], cards = () => app.events(run.id, 'error').filter(event => event.why === 'signin-ended').length; await app.settled(run.id);
  app.desk.telegram = new TelegramBridge(app.desk, { fetcher: async () => new Response('{"ok":true}') }); app.desk.agentBots = { reply: async (to, text) => { sent.push(text); } };
  const again = async () => { const count = app.turns.length; app.desk.agents.clearEnded('claude', app.folder('one')); app.desk.signInLooks?.clear(); await app.desk.resumeTick(); await until(() => app.turns.length > count, 'the next try'); };
  odd = true; await again(); if (/stops/.test(what)) await app.desk.stop(run.id); await app.settled(run.id); odd = false; assert.equal(cards(), 1);
  await app.desk.resume(run.id, { prompt: 'Hello again', telegram: { agentId: 'main', linkId: 'agentbot:main', chatId: '42', at: new Date().toISOString(), keys: [] } }); await app.settled(run.id);
  assert.equal(cards(), 2, 'he is told why no answer comes'); assert.match(app.desk.run(run.id).signInWait.text, /Hello again/);
  await again(); await app.settled(run.id); await again(); await app.settled(run.id); assert.equal(cards(), 2, 'not again by itself'); assert.deepEqual(sent, [TURN_WAITS]);
});

test('3. a try that meets a usage limit and carries on by itself does not show the card again', async t => {
  let limited = false; const app = open(t, ['one'], { reply: () => limited ? [init, { type: 'result', subtype: 'success', is_error: true, result: LIMITED, usage: {} }] : null }), run = await app.desk.startMain({ prompt: 'First' }), cards = () => app.events(run.id, 'error').filter(event => event.why === 'signin-ended').length; await app.settled(run.id);
  limited = true; app.desk.agents.clearEnded('claude', app.folder('one')); app.desk.signInLooks?.clear(); await app.desk.resumeTick(); await until(() => app.turns.length === 2, 'the try'); await app.settled(run.id); limited = false;
  assert.ok(app.desk.run(run.id).resumeAt, 'it waits for the limit'); await app.desk.resumeTick(Date.now(), () => true); await until(() => app.desk.run(run.id).signInWait, 'the wait for the sign-in'); await app.settled(run.id);
  assert.equal(cards(), 1);
});

test('3. Telegram hears once that the message is kept, never "send it again", and gets the answer after the new sign-in', async t => {
  const app = open(t, ['one'], { ended: [] }), run = await app.desk.startMain({ prompt: 'Hi' }), sent = []; await app.settled(run.id);
  app.desk.telegram = new TelegramBridge(app.desk, { fetcher: async () => new Response('{"ok":true}') }); app.desk.agentBots = { reply: async (turn, text) => { sent.push([turn.chatId, text]); } };
  app.over.add('one'); const again = async () => { const count = app.turns.length; app.desk.agents.clearEnded('claude', app.folder('one')); app.desk.signInLooks?.clear(); await app.desk.resumeTick(); await until(() => app.turns.length > count, 'the next try'); await app.settled(run.id); };
  await app.desk.resume(run.id, { prompt: 'Water the plants', telegram: { agentId: 'main', linkId: 'agentbot:main', chatId: '42', at: new Date().toISOString(), keys: [] } }); await until(() => sent.length, 'a word in Telegram'); await app.settled(run.id);
  await again(); await again(); assert.deepEqual(sent, [['42', TURN_WAITS]]); assert.doesNotMatch(TURN_WAITS, /again/);
  app.over.delete('one'); await again(); await until(() => sent.length === 2, 'the answer'); assert.deepEqual(sent[1], ['42', 'answer from one']);
});

test('5. only Claude accounts are asked, one at its usage limit is left out, and a second ended one is passed over', async t => {
  const app = open(t, ['one', 'two', 'three', 'four'], { ended: ['one', 'three'] }), asked = [], real = app.desk.agents.alternative.bind(app.desk.agents);
  app.desk.agents.alternative = (provider, profile) => { asked.push(provider); return real(provider, profile); };
  app.desk.agents.markLimited(app.folder('four'), Date.now() + 3600000);
  app.over.add('two'); const run = await app.desk.startMain({ prompt: 'Hello' }); await until(() => app.events(run.id, 'error').length, 'the wait'); await app.settled(run.id);
  assert.deepEqual(app.turns.map(turn => turn.account).sort(), ['one', 'three', 'two'], 'each ended one is met once, the one at its limit never');
  assert.deepEqual([...new Set(asked)], ['claude']); assert.equal(app.desk.run(run.id).provider || 'claude', 'claude');
});

for (const [what, text, error] of [['a network fault', 'API Error: Connection error. (ECONNRESET)', 'unknown'], ['an answer 529', 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}', 'server_error'], ['a server error while signing in', 'Failed to authenticate. API Error: 503 Service Unavailable', 'authentication_failed']]) test(`6. ${what} is not an ended sign-in`, async t => {
  const app = open(t, ['one', 'two'], { ended: [], reply: () => [init, ...failed(text, error)] }), run = await app.desk.startMain({ prompt: 'Hello' }); await app.settled(run.id);
  assert.equal(app.turns.length, 1); assert.equal(app.desk.run(run.id).state, 'failed'); assert.equal(app.desk.agents.signInEnded('claude', app.folder('one')), false);
});

test('6. an agent that writes about a sign-in has not lost its own', async t => {
  const words = 'The log says: Not logged in. Please run /login, then try again.';
  const app = open(t, ['one', 'two'], { ended: [], reply: () => answer(words) }), run = await app.desk.startMain({ prompt: 'Hello' }); await app.settled(run.id);
  assert.deepEqual([app.turns.length, app.desk.run(run.id).state, app.said(run.id)], [1, 'finished', [words]]);
});

test("Claude Code's words for an ended sign-in", () => {
  for (const text of [OVER, 'this login reached its time limit and cannot be renewed', 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Invalid authentication credentials"}}', 'OAuth token has expired', 'Not logged in · Please run /login']) assert.ok(signInOver(text), text);
  for (const text of ['Claude AI usage limit reached', 'API Error: 500 Internal server error', 'Unable to connect to API (ECONNREFUSED)', 'Failed to authenticate: fetch failed', '', undefined]) assert.ok(!signInOver(text), String(text));
});
