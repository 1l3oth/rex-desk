import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { LEAN_RULE, HANDOFF_RULE } from '../src/specialists.js';
import { temporary } from './helpers.js';

const waitFor = async predicate => { for (let attempt = 0; attempt < 240; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };

function setup() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const store = new Store(temporary('lean')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async prompt => { turns.push({ run: options.run, prompt }); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); }, stop() {} }) });
  desk.memory.scan({ roots: [projects] });
  return { store, desk, turns };
}

test('every agent gets the work-lean rules on each AI, and a manager also gets the handoff rules', async () => {
  const { desk, turns } = setup();
  for (const provider of ['claude', 'codex', 'gemini', 'openrouter']) {
    const agent = desk.specialists.create({ name: `Agent ${provider}`, projectSlug: 'shop', provider });
    await desk.specialistTurn(agent.id, { prompt: 'Hello.' });
    await waitFor(() => turns.some(item => item.run.specialistId === agent.id));
    const turn = turns.find(item => item.run.specialistId === agent.id);
    assert.equal(turn.run.provider, provider);
    assert.ok(turn.prompt.includes(LEAN_RULE), `${provider} turn has the work-lean rules`);
    assert.ok(!turn.prompt.includes(HANDOFF_RULE), `${provider} agent is no manager`);
  }
  const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' });
  desk.specialists.setManager(boss.id, true);
  await desk.specialistTurn(boss.id, { prompt: 'Hello.' });
  await waitFor(() => turns.some(item => item.run.specialistId === boss.id));
  assert.ok(turns.find(item => item.run.specialistId === boss.id).prompt.includes(HANDOFF_RULE), 'a manager gets the handoff rules');
});

test('Local AI (light mode) gets the work-lean rules too', () => {
  const { desk } = setup();
  const agent = desk.specialists.create({ name: 'Local', projectSlug: 'shop' });
  desk.localAi.server = () => ({ id: 'ollama', url: 'http://127.0.0.1:11434' });
  const { system } = desk.lightTurn({ id: 'r1', specialistId: agent.id, title: 'Local' }, { serverId: 'ollama', model: 'qwen3:8b' });
  assert.ok(system.includes(LEAN_RULE));
});
