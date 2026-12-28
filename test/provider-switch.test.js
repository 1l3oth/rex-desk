import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

function setup(role = 'worker') {
  const store = new Store(temporary('switch')), desk = new Desk(store, { root: temporary('root') });
  desk.closed = true;
  store.put('run', 'run-1', { id: 'run-1', title: 'Fix', state: 'finished', provider: 'codex', role, prompt: 'Dispatch the issues.', instructions: 'Investigate.', sessionId: 'orca:abc', createdAt: now() });
  store.event('run-1', 'message', { text: 'The cause is in PostHeader.js line 88.' }, true);
  store.event('run-1', 'human-message', { text: 'Fix it, keep tests green.' }, true);
  return { store, desk };
}

test('a Codex run switched to Claude Code is handed the recorded chat', async () => {
  const { store, desk } = setup();
  await desk.resume('run-1', { prompt: 'Go on.', provider: 'claude' });
  const run = store.get('run', 'run-1');
  assert.equal(run.provider, 'claude');
  assert.equal(run.sessionId, undefined, 'the other CLI cannot reopen the old session');
  assert.match(run.instructions, /Codex: The cause is in PostHeader\.js line 88\./);
  assert.match(run.instructions, /Human: Fix it, keep tests green\./);
  assert.match(run.instructions, /Go on\./);
  const events = store.events('run-1', { visible: true });
  assert.ok(events.some(item => item.kind === 'message' && /PostHeader/.test(item.text)) && events.some(item => item.kind === 'human-message' && /keep tests green/.test(item.text)), 'the history is still on the run');
  assert.ok(events.some(item => item.kind === 'provider-switch' && item.to === 'claude' && item.usage?.input > 0));
});

test('resuming a Claude Code run keeps the session and adds no handover', async () => {
  const { store, desk } = setup();
  store.put('run', 'run-1', { ...store.get('run', 'run-1'), provider: 'claude' });
  await desk.resume('run-1', { prompt: 'Go on.' });
  const run = store.get('run', 'run-1');
  assert.equal(run.provider, 'claude');
  assert.equal(run.sessionId, 'orca:abc');
  assert.ok(!/conversation so far/.test(run.instructions));
});

test('a main agent that switches provider gets the handover and the follow-up in its prompt', async () => {
  const { store, desk } = setup('coordinator');
  await desk.resume('run-1', { prompt: 'Only dispatch the Gmail issue.', provider: 'claude' });
  const run = store.get('run', 'run-1');
  assert.match(run.prompt, /Dispatch the issues\./);
  assert.match(run.prompt, /conversation so far/);
  assert.match(run.prompt, /Only dispatch the Gmail issue\./);
});

test('a follow-up sent on resume appears in the chat history', async () => {
  const { store, desk } = setup();
  await desk.resume('run-1', { prompt: 'Please also check the Safari case.' });
  const events = store.events('run-1', { visible: true });
  assert.equal(events.at(-1).kind, 'human-message');
  assert.equal(events.at(-1).text, 'Please also check the Safari case.');
});

test('a Codex run resumes as Codex and keeps its own session', async () => {
  const { store, desk } = setup();
  store.put('run', 'run-1', { ...store.get('run', 'run-1'), sessionId: '019a0000-0000-7000-8000-000000000001' });
  await desk.resume('run-1', { prompt: 'Go on.' });
  const run = store.get('run', 'run-1');
  assert.equal(run.provider, 'codex');
  assert.equal(run.sessionId, '019a0000-0000-7000-8000-000000000001');
});

for (const role of ['coordinator', 'specialist']) test(`messages kept while the AI could not start go whole to another AI, in the order written (${role})`, async () => {
  const { store, desk } = setup(role), long = `Delete the old folder. ${'x'.repeat(7000)} THE-END`;
  store.put('run', 'run-1', { ...store.get('run', 'run-1'), state: 'failed', queued: [long], queueRetried: true });
  await desk.resume('run-1', { prompt: 'No, leave it.', provider: 'claude' });
  const run = store.get('run', 'run-1'), read = role === 'coordinator' ? run.prompt : run.instructions;
  assert.equal(run.provider, 'claude'); assert.deepEqual(run.queued, []);
  assert.ok(read.includes(`${long}\nNo, leave it.`), read);
  assert.equal(store.events('run-1', { visible: true }).filter(event => event.text === 'No, leave it.').length, 1);
});

for (const [role, silent] of [['specialist', false], ['specialist', true], ['coordinator', false], ['coordinator', true]]) test(`the message that comes when another AI was picked is read by it, once (${role}, ${silent ? 'from another agent' : 'typed'})`, async () => {
  const { store, desk } = setup(role);
  await desk.resume('run-1', { prompt: 'Paint the shop blue.', provider: 'claude', silent });
  const run = store.get('run', 'run-1'), read = role === 'coordinator' ? run.prompt : run.instructions;
  assert.equal(read.split('Paint the shop blue.').length - 1, 1, read);
  assert.equal(store.events('run-1', { visible: true }).filter(event => event.text === 'Paint the shop blue.').length, silent ? 0 : 1);
});
