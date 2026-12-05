import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

// A model, effort or mode picked for a chat (on this computer or sent from a phone) goes out with the next message, and the
// turn that message starts runs on it. A pretend runner records what each turn was started with; no AI runs.
const waitFor = async (check, what) => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
function setup() {
  const store = new Store(temporary('ai-switch')), turns = [];
  const runnerFactory = options => ({ async start() { turns.push(options); options.event('session', { sessionId: `s${turns.length}` }); options.event('agent-text', { text: 'Done.' }); }, async interrupt() {}, close() {} });
  const desk = new Desk(store, { root: temporary('ai-switch-root'), memoryDirectory: temporary('ai-switch-memory'), runnerFactory });
  return { store, desk, turns };
}

test('Gemini: switching the model, thinking level and mode makes the next turn run on them', async () => {
  const { store, desk, turns } = setup();
  store.put('models', 'gemini', { id: 'gemini', items: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }, { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' }] });
  try {
    const run = await desk.startMain({ prompt: 'Hi', provider: 'gemini', model: 'gemini-4-hydrogen', effort: 'low', permissionMode: 'plan' });
    await waitFor(() => turns.length === 1 && desk.run(run.id).state === 'finished', 'the first turn');
    assert.deepEqual([turns[0].model, turns[0].run.effort, turns[0].run.permissionMode], ['gemini-4-hydrogen', 'low', 'plan']);
    await desk.resume(run.id, { prompt: 'Go on', model: 'gemini-3.8-flash', effort: 'xhigh', permissionMode: 'acceptEdits' });
    await waitFor(() => turns.length === 2 && desk.run(run.id).state === 'finished', 'the switched turn');
    assert.deepEqual([turns[1].run.provider, turns[1].model, turns[1].run.effort, turns[1].run.permissionMode], ['gemini', 'gemini-3.8-flash', 'xhigh', 'acceptEdits']);
    // Claude's Max is not one of agy's levels, so it is refused instead of reaching Gemini.
    await assert.rejects(desk.resume(run.id, { prompt: 'Harder', effort: 'max' }));
  } finally { await desk.close?.(); }
});

test('Local AI: switching to another model on this computer makes the next turn use it', async () => {
  const { store, desk, turns } = setup();
  store.put('models', 'local', { id: 'local', items: [{ id: 'local:ollama/qwen3:1.7b', label: 'qwen3:1.7b', local: true }, { id: 'local:ollama/llama3.2:3b', label: 'llama3.2:3b', local: true }] });
  desk.localAi.server = () => ({ id: 'ollama', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434' });
  desk.mcpUrl ||= 'http://127.0.0.1:9/mcp';
  try {
    const run = await desk.startMain({ prompt: 'Hi', provider: 'claude', model: 'local:ollama/qwen3:1.7b' });
    await waitFor(() => turns.length === 1 && desk.run(run.id).state === 'finished', 'the first turn');
    // The turn talks to that model on this computer (the pretend runner stands in for Claude Code pointed at Ollama).
    assert.deepEqual([turns[0].model, turns[0].agentEnv.ANTHROPIC_BASE_URL], ['qwen3:1.7b', 'http://127.0.0.1:11434']);
    await desk.resume(run.id, { prompt: 'Go on', model: 'local:ollama/llama3.2:3b' });
    await waitFor(() => turns.length === 2 && desk.run(run.id).state === 'finished', 'the switched turn');
    assert.deepEqual([turns[1].model, turns[1].agentEnv.ANTHROPIC_MODEL], ['llama3.2:3b', 'llama3.2:3b']);
  } finally { await desk.close?.(); }
});
