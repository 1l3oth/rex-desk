import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

// A clone's chat shows on the person's other computers like any agent's chat, live, and it can be seen, killed and stopped
// from there; when it ends its chat is gone everywhere (0.0.158). Two desks on a fake network, like test/peers.test.js.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const SESSION = '7c3a8d71-d78d-409a-9a84-91fb162c1be3';
const waitFor = async (predicate, label = 'timed out') => { for (let attempt = 0; attempt < 240; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(label); };

function computers() {
  const network = { a: null, b: null };
  const transport = () => async (peer, method, route) => {
    const desk = network[new URL(peer.url).hostname]; if (!desk) throw new Error('fetch failed');
    const url = new URL(route, 'http://x');
    if (url.pathname === '/api/peer/hello') return desk.peers.self;
    if (url.pathname === '/api/peer/pull') return desk.peers.serve({ since: Number(url.searchParams.get('since')), filesSince: Number(url.searchParams.get('files')) });
    throw new Error(`no route ${route}`);
  };
  const make = (name, label) => {
    const projects = temporary(`${name}-projects`), directory = path.join(projects, label);
    mkdirSync(path.join(directory, '.git'), { recursive: true }); writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: label }));
    const turns = [];
    const desk = new Desk(new Store(temporary(name)), { root: temporary(`${name}-root`), memoryDirectory: temporary(`${name}-memory`), peerTransport: (...args) => transport()(...args),
      runnerFactory: options => ({ start: async prompt => { turns.push({ run: options.run, prompt }); options.event('session', { sessionId: SESSION }); options.event('agent-text', { text: `${name} here` }); }, interrupt: async () => {} }) });
    desk.memory.scan({ roots: [projects] }); desk.peers.rename(name === 'a' ? 'Work laptop' : 'Home laptop');
    desk.shadow.freeMemory = () => 8 * 1024 ** 3;
    return { desk, turns };
  };
  const a = make('a', 'shop'), b = make('b', 'blog');
  network.a = a.desk; network.b = b.desk;
  b.desk.peers.join(a.desk.peers.key());
  return { a, b };
}

test('a clone started on one computer shows on the other with its chat, live; it is seen and killed from there, the agent takes over, and its chat is gone on both', async () => {
  const { a, b } = computers();
  try {
    const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
    const task = await a.desk.localTasks.create({ title: 'Fix the cart bug', project: 'shop', assignee: dara.id });
    await a.desk.specialistTurn(dara.id, { prompt: 'Hello.' });
    await b.desk.peers.add('a');
    const pull = () => b.desk.peers.pullFrom(b.desk.peers.byNode(a.desk.store.nodeId));
    const back = () => a.desk.peers.pullFrom({ id: b.desk.store.nodeId, url: 'http://b' });

    const started = await a.desk.shadow.startMany(dara.id, [task.id]);
    assert.equal(started.made.length, 1);
    const cloneId = started.made[0].clone, clone = a.desk.store.get('specialist', cloneId);
    assert.equal(clone.node, a.desk.store.nodeId, 'the clone runs where it was made');
    assert.equal(clone.noCloud, false, 'shared like its agent, not kept out of the cloud');
    await waitFor(() => a.desk.store.get('specialist', cloneId).runId && !a.desk.live.size, 'clone turn');
    const runId = a.desk.store.get('specialist', cloneId).runId;
    assert.equal(a.desk.store.privateRun(runId), false, 'its chat goes to the cloud for computers without a direct link (it was kept out before)');
    a.desk.peers.copyChat(runId);
    await pull();

    // The other computer: the clone hangs under its agent, and its chat shows with what it said.
    const there = b.desk.store.get('specialist', cloneId);
    assert.ok(there?.shadowOf === dara.id, 'the clone card arrived'); assert.ok(b.desk.peers.isRemote(there));
    assert.ok(b.desk.snapshot().specialists.some(item => item.id === cloneId && item.shadowOf === dara.id), 'the screen lists it under its agent');
    const copy = b.desk.store.get('chatcopy', runId);
    assert.ok(copy, 'its chat is readable here'); assert.ok(b.desk.snapshot().runs.some(run => run.id === runId), 'and listed');
    assert.ok(copy.events.some(event => /a here/.test(event.text || '')), 'with what it said');

    // Live: a new step on the first computer reaches the second.
    a.desk.store.event(runId, 'message', { message: 'Found the cause: the total is added twice.' }, true);
    a.desk.peers.copyChat(runId); await pull();
    assert.ok(b.desk.store.get('chatcopy', runId).events.some(event => /added twice/.test(event.message || event.text || '')), 'the new step shows on the other computer');
    const view = await b.desk.shadow.view(dara.id);
    assert.equal(view.clones.length, 1); assert.equal(view.clones[0].on, 'Work laptop'); assert.match(view.clones[0].lastAction, /added twice/);

    // Killed from the second computer: the first one does it, the agent takes over, and the chat goes on both.
    const asked = await b.desk.shadow.kill(cloneId, { by: 'you' });
    assert.equal(asked.queued, true); assert.ok(b.desk.store.get('specialist', cloneId), 'nothing is removed by the copy itself');
    await back();
    await waitFor(() => !a.desk.store.get('specialist', cloneId), 'killed on the first computer');
    assert.equal(a.desk.store.get('task', task.id).chatWork.agentId, dara.id, 'the agent holds the task again');
    await waitFor(() => a.turns.some(turn => /You take this task over now/.test(turn.prompt)), 'the agent takes over');
    assert.ok(!a.desk.store.get('chatcopy', runId), 'the shared chat copy is removed');
    await pull();
    assert.ok(!b.desk.store.get('specialist', cloneId), 'the clone is gone from the other computer too');
    assert.ok(!b.desk.store.get('chatcopy', runId), 'and its chat');
    assert.ok(!b.desk.snapshot().specialists.some(item => item.id === cloneId));
  } finally { for (const desk of [a.desk, b.desk]) { await desk.shutdown?.(); desk.store.close(); } }
});

test('Stop all clones and /clone typed on the other computer are done by the computer running the clones', async () => {
  const { a, b } = computers();
  try {
    const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
    const one = await a.desk.localTasks.create({ title: 'Fix the menu bug', project: 'shop', assignee: dara.id });
    const two = await a.desk.localTasks.create({ title: 'Fix the footer bug', project: 'shop', assignee: dara.id });
    await a.desk.specialistTurn(dara.id, { prompt: 'Hello.' });
    await waitFor(() => !a.desk.live.size);
    await b.desk.peers.add('a');
    const pull = () => b.desk.peers.pullFrom(b.desk.peers.byNode(a.desk.store.nodeId));
    const back = () => a.desk.peers.pullFrom({ id: b.desk.store.nodeId, url: 'http://b' });
    // The person types /clone in Dara's chat on the second computer.
    await pull();
    const chat = a.desk.store.get('specialist', dara.id).runId;
    a.desk.peers.copyChat(chat); await pull();
    await b.desk.peers.chatAction(b.desk.store.get('chatcopy', chat), 'say', { text: `/clone ${one.taskNumber} ${two.taskNumber}` });
    await back();
    await waitFor(() => a.desk.shadow.clonesOf(dara.id).length === 2, 'two clones on the first computer');
    assert.ok(!a.turns.some(turn => /\/clone/.test(turn.prompt)), 'the command never went to the agent as text');
    await waitFor(() => !a.desk.live.size);
    await pull();
    assert.equal(b.desk.shadow.clonesOf(dara.id).length, 2, 'both show on the second computer');
    const stopped = await b.desk.shadow.stopAll();
    assert.equal(stopped.asked, 1, 'asked the computer running them');
    await back();
    await waitFor(() => a.desk.shadow.clonesOf(dara.id).length === 0, 'stopped there');
    await pull();
    assert.equal(b.desk.shadow.clonesOf(dara.id).length, 0);
  } finally { for (const desk of [a.desk, b.desk]) { await desk.shutdown?.(); desk.store.close(); } }
});
