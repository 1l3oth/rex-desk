import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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
  assert.equal(run.followUp, 'Go on.');
  assert.deepEqual(run.aiMove, { from: 'codex' }, 'the next turn starts with a full handoff');
  const events = store.events('run-1', { visible: true });
  assert.ok(events.some(item => item.kind === 'message' && /PostHeader/.test(item.text)) && events.some(item => item.kind === 'human-message' && /keep tests green/.test(item.text)), 'the history is still on the run');
  assert.ok(events.some(item => item.kind === 'provider-switch' && item.to === 'claude'));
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

test('a main agent that switches provider keeps its prompt and answers the follow-up after the handoff', async () => {
  const { store, desk } = setup('coordinator');
  await desk.resume('run-1', { prompt: 'Only dispatch the Gmail issue.', provider: 'claude' });
  const run = store.get('run', 'run-1');
  assert.match(run.prompt, /Dispatch the issues\./);
  assert.equal(run.followUp, 'Only dispatch the Gmail issue.');
  assert.deepEqual(run.aiMove, { from: 'codex' });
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

test('an agent that moves to another AI starts with a full handoff in its first message, once', async () => {
  const store = new Store(temporary('ai-move')), turns = [];
  const runnerFactory = options => ({ async start(prompt) { turns.push({ provider: options.run.provider, prompt: String(prompt) }); options.event('session', { sessionId: `s${turns.length}` }); options.event('agent-text', { text: 'Done.' }); }, async interrupt() {}, close() {} });
  const desk = new Desk(store, { root: temporary('ai-move-root'), memoryDirectory: temporary('ai-move-memory'), runnerFactory });
  const ended = async count => { for (let attempt = 0; attempt < 400; attempt++) { if (turns.length === count && !desk.live.size) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`turn ${count} did not end`); };
  try {
    const { id } = await desk.startMain({ prompt: 'Hi', provider: 'codex' }); await ended(1);
    const long = `The cause is in PostHeader.js line 88. ${'It also touches the footer. '.repeat(20)}The last word is tangerine.`;
    store.event(id, 'message', { text: long }, true);
    store.event(id, 'human-message', { text: 'Fix it, keep tests green.' }, true);
    const file = `${temporary('ai-move-notes')}/notes.md`; writeFileSync(file, '## Goal\nFix the header\n## Next step\nWrite the failing test');
    store.put('run', id, { ...store.get('run', id), workNotes: { file, at: new Date(Date.now() - 60000).toISOString() } });
    await desk.resume(id, { prompt: 'Go on.', provider: 'gemini' }); await ended(2);
    const first = turns[1].prompt;
    assert.equal(turns[1].provider, 'gemini');
    assert.match(first, /You take this chat over from Codex/);
    assert.match(first, /The last word is tangerine\./, 'a long answer goes along to its end');
    assert.match(first, /Fix it, keep tests green\./);
    assert.match(first, /Write the failing test/, 'its live notes go along');
    assert.match(first, /Answer this now:\nGo on\./);
    const run = store.get('run', id);
    assert.equal(run.aiMove, undefined); assert.equal(run.handoffFile, undefined);
    assert.equal(store.events(id, { visible: true, limit: 200 }).filter(event => ['provider-switch', 'account-switched', 'chat-cleared'].includes(event.kind)).length, 1, 'the chat shows one line for the move');
    await desk.resume(id, { prompt: 'And now?' }); await ended(3);
    assert.doesNotMatch(turns[2].prompt, /You take this chat over/, 'only the first message has it');
  } finally { await desk.close?.(); }
});
