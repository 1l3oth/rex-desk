import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

const waitFor = async predicate => { for (let attempt = 0; attempt < 240; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };

// Two computers of one person that only share the cloud database (no direct network).
function computers() {
  const make = name => {
    const projects = temporary(`${name}-projects`), directory = path.join(projects, 'shop');
    mkdirSync(path.join(directory, '.git'), { recursive: true }); writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop' }));
    const turns = [];
    const desk = new Desk(new Store(temporary(name)), { root: temporary(`${name}-root`), memoryDirectory: temporary(`${name}-memory`), peerTransport: async () => { throw new Error('fetch failed'); },
      runnerFactory: options => ({ start: async prompt => { turns.push({ run: { ...options.run }, prompt }); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: 'done' }); }, interrupt: async () => {} }) });
    desk.memory.scan({ roots: [projects] });
    return { desk, turns };
  };
  const a = make('switch-a'), b = make('switch-b');
  b.desk.peers.join(a.desk.peers.key());
  const carry = (from, to, kinds) => to.desk.peers.applyAll(kinds.flatMap(kind => from.desk.store.list(kind).map(value => ({ kind, id: value.id, value }))));
  return { a, b, carry };
}

test('a model, effort and mode picked on another computer reach the agent\'s next turn, and that computer then shows them', async () => {
  const { a, b, carry } = computers();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Hello.' });
  const runId = a.desk.store.get('specialist', dara.id).runId, idle = () => !['queued', 'starting', 'running'].includes(a.desk.store.get('run', runId).state);
  await waitFor(idle);
  assert.notEqual(a.turns.at(-1).run.model, 'claude-haiku-5-5');
  a.desk.peers.copyChat(runId); carry(a, b, ['specialist', 'chatcopy']);

  await b.desk.peers.chatAction(b.desk.peers.chatCopy(runId), 'resume', { prompt: 'Switch please', provider: 'claude', model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'plan' });
  carry(b, a, ['peercmd']);
  await waitFor(() => a.turns.some(turn => /Switch please/.test(turn.prompt)));
  const turn = a.turns.find(item => /Switch please/.test(item.prompt)).run;
  assert.deepEqual([turn.model, turn.effort, turn.permissionMode], ['claude-haiku-5-5', 'low', 'plan'], 'the agent ran the turn on what was picked on the other computer');
  await waitFor(idle);

  // The other computer's copy of the chat now names the new values, so its pickers show them.
  a.desk.peers.copyChat(runId); carry(a, b, ['chatcopy']);
  const shown = b.desk.snapshot().runs.find(run => run.id === runId);
  assert.deepEqual([shown.model, shown.effort, shown.permissionMode], ['claude-haiku-5-5', 'low', 'plan']);

  // The next turn keeps them without picking again.
  await b.desk.peers.chatAction(b.desk.peers.chatCopy(runId), 'resume', { prompt: 'And again' });
  carry(b, a, ['peercmd']);
  await waitFor(() => a.turns.some(item => /And again/.test(item.prompt)));
  assert.equal(a.turns.find(item => /And again/.test(item.prompt)).run.model, 'claude-haiku-5-5');
});

test('a model the agent\'s computer does not list, or one picked for another AI, is left out and the message still arrives', async () => {
  const { a, b, carry } = computers();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Hello.' });
  const runId = a.desk.store.get('specialist', dara.id).runId, before = a.desk.store.get('run', runId).model || '';
  await waitFor(() => !['queued', 'starting', 'running'].includes(a.desk.store.get('run', runId).state));
  a.desk.peers.copyChat(runId); carry(a, b, ['specialist', 'chatcopy']);
  await b.desk.peers.chatAction(b.desk.peers.chatCopy(runId), 'resume', { prompt: 'Unknown model', provider: 'claude', model: 'claude-made-up-9', effort: 'high' });
  carry(b, a, ['peercmd']);
  await waitFor(() => a.turns.some(turn => /Unknown model/.test(turn.prompt)));
  const turn = a.turns.find(item => /Unknown model/.test(item.prompt)).run;
  assert.equal(turn.model || '', before); assert.equal(turn.effort, 'high', 'what this computer has still applies');
  await waitFor(() => a.desk.store.list('peercmd').every(item => item.done));
  assert.ok(a.desk.store.list('peercmd').every(item => !item.error));

  await b.desk.peers.chatAction(b.desk.peers.chatCopy(runId), 'resume', { prompt: 'Codex pick', provider: 'codex', model: 'claude-haiku-5-5', permissionMode: 'plan' });
  carry(b, a, ['peercmd']);
  await waitFor(() => a.turns.some(turn => /Codex pick/.test(turn.prompt)));
  assert.notEqual(a.turns.find(item => /Codex pick/.test(item.prompt)).run.model, 'claude-haiku-5-5');
});
