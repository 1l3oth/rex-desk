import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, latestLocalMain } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { handleA2aRpc } from '../src/a2a.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };

// Each turn stays open until the test ends it, so the test says what is busy at any moment.
function setup() {
  const store = new Store(temporary('a2a-turns')), turns = [];
  const desk = new Desk(store, { root: temporary('a2a-turns-root'), memoryDirectory: temporary('a2a-turns-memory'), netJudge: async () => '{"verdict":"safe","reason":"ordinary"}', runnerFactory: options => {
    const turn = { options, interrupted: false };
    return { async start(prompt) {
      turn.prompt = prompt; turns.push(turn); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' });
      await new Promise(resolve => { turn.end = text => { if (text) options.event('agent-text', { text }); resolve(); }; options.controller.signal.addEventListener('abort', resolve); });
    }, async interrupt() { turn.interrupted = true; turn.end?.(); } };
  } });
  let call = 0;
  const rpc = async (method, params) => (await handleA2aRpc(desk, { jsonrpc: '2.0', id: ++call, method, params }, { waitMs: 0 }));
  const send = async text => (await rpc('message/send', { message: { parts: [{ kind: 'text', text }] }, configuration: { blocking: false } })).result;
  const get = async id => (await rpc('tasks/get', { id })).result;
  const answer = view => view.artifacts?.[0].parts[0].text ?? view.status.message?.parts[0].text ?? '';
  const main = () => latestLocalMain(store.list('run'));
  const idle = () => waitFor(() => !desk.live.size && !['queued', 'starting', 'running'].includes(main()?.state), 'the chat to be free');
  const turn = async count => { await waitFor(() => turns.length === count && turns[count - 1].end, `turn ${count}`); return turns[count - 1]; };
  const close = async () => { for (const each of turns) each.end?.(); await desk.shutdown?.(); store.close(); };
  return { desk, store, turns, turn, rpc, send, get, answer, main, idle, close };
}

test('a caller reads the answer to its own message', async () => {
  const s = setup();
  try {
    const task = await s.send('Is the cart fixed?');
    (await s.turn(1)).end('Yes, the cart is fixed.'); await s.idle();
    await s.desk.say(s.main().id, 'What is on my list today?');
    (await s.turn(2)).end('Your list: pay the rent.'); await s.idle();
    const view = await s.get(task.id);
    assert.equal(view.status.state, 'completed');
    assert.equal(s.answer(view), 'Yes, the cart is fixed.');
  } finally { await s.close(); }
});

test('a message that comes while the person is being answered waits for its own turn, and the person\'s next words wait for theirs', async () => {
  const s = setup();
  try {
    s.desk.specialists.ensureMain();
    await s.desk.specialistTurn('main', { prompt: 'Read my notes' });
    const first = await s.turn(1);
    const task = await s.send('Is the cart fixed?');
    assert.equal(task.status.state, 'submitted');
    assert.equal(first.options.inbox?.() || '', '', 'nothing is pushed into the person\'s turn');
    first.end('Your notes say: call the bank.');
    const second = await s.turn(2);
    assert.match(second.prompt, /Is the cart fixed\?/);
    await s.desk.say(s.main().id, 'And my list?');
    assert.equal(second.options.inbox?.() || '', '', 'the person\'s words are not read in the caller\'s turn');
    second.end('Yes, the cart is fixed.');
    (await s.turn(3)).end('Your list: pay the rent.'); await s.idle();
    const view = await s.get(task.id);
    assert.equal(view.status.state, 'completed');
    assert.equal(s.answer(view), 'Yes, the cart is fixed.');
  } finally { await s.close(); }
});

test('a caller can stop the turn that answers its own message', async () => {
  const s = setup();
  try {
    const done = await s.send('Is the cart fixed?');
    (await s.turn(1)).end('Yes.'); await s.idle();
    await s.desk.say(s.main().id, 'Write the report');
    const mine = await s.turn(2);
    assert.equal((await s.rpc('tasks/cancel', { id: done.id })).error.code, -32002);
    const waiting = await s.send('One more question');
    assert.equal((await s.rpc('tasks/cancel', { id: waiting.id })).result.status.state, 'canceled');
    assert.equal(mine.interrupted, false, 'the person\'s turn goes on');
    mine.end('The report is written.'); await s.idle();
    assert.equal(s.turns.length, 2, 'a canceled message is never read');

    const running = await s.send('Count the files');
    const own = await s.turn(3);
    await s.desk.say(s.main().id, 'Then tidy up');
    assert.equal((await s.rpc('tasks/cancel', { id: running.id })).result.status.state, 'canceled');
    assert.equal(own.interrupted, true);
    const next = await s.turn(4);
    assert.match(next.prompt, /Then tidy up/, 'what the person wrote meanwhile still gets answered');
  } finally { await s.close(); }
});

test('a task from before the update whose chat has ended says it failed, so the caller asks again', async () => {
  const s = setup();
  try {
    s.desk.specialists.ensureMain();
    await s.desk.specialistTurn('main', { prompt: 'Read my notes' });
    (await s.turn(1)).end('Done.'); await s.idle();
    s.store.put('a2a-task', 'old', { id: 'old', contextId: 'c', agentId: 'main', agentName: 'Rex Agent', from: 'another agent', text: 'Is the cart fixed?', createdAt: new Date().toISOString(), runId: s.main().id });
    assert.equal((await s.get('old')).status.state, 'failed');
  } finally { await s.close(); }
});
