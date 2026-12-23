import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { findModel, matchIn } from '../src/model-match.js';
import { temporary } from './helpers.js';

const CODEX = [{ id: 'gpt-6-sol', label: 'GPT-6-Sol' }, { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' }, { id: 'gpt-6-mini', label: 'GPT-6 Mini' }];
function lists(store, { codex = CODEX } = {}) {
  store.put('models', 'list', { id: 'list', items: [{ id: 'opus', label: 'Opus 5.5' }, { id: 'sonnet', label: 'Sonnet 5.5' }, { id: 'claude-opus-4-8', label: 'Opus 4.8' }] });
  store.put('models', 'codex', { id: 'codex', items: codex, refused: ['gpt-6.2-astra'], refusedItems: [{ id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' }] });
  store.put('models', 'gemini', { id: 'gemini', items: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }, { id: 'gemini-4-mini', label: 'Gemini 4 Mini' }] });
  store.put('models', 'openrouter', { id: 'openrouter', items: [{ id: 'anthropic/claude-opus-5.5', label: 'Anthropic: Claude Opus 5.5' }, { id: 'anthropic/claude-mythos-5.2', label: 'Anthropic: Claude Mythos 5.2' }] });
}
function setup() {
  const store = new Store(temporary('models')), desk = new Desk(store, { root: temporary('models-root'), memoryDirectory: temporary('models-memory') });
  lists(store); return { store, desk };
}

test('a model named in plain words is found on whichever AI has it; the agent\'s own AI wins, OpenRouter only as a last resort', () => {
  const { store } = setup();
  assert.deepEqual(findModel(store, 'Astra 6.3', { current: 'claude' }), { provider: 'codex', model: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' });
  assert.equal(findModel(store, 'GPT-6.3 Astra', { current: 'claude' }).model, 'gpt-6.3-astra');
  assert.equal(findModel(store, 'gpt-6.3-astra').provider, 'codex');
  assert.deepEqual(findModel(store, 'Opus 5.5', { current: 'codex', openrouter: true }), { provider: 'claude', model: 'opus', label: 'Opus 5.5' }, 'Claude itself, not OpenRouter');
  assert.equal(findModel(store, 'opus 4.8', { current: 'claude' }).model, 'claude-opus-4-8');
  assert.equal(findModel(store, 'Mythos 5.2', { openrouter: true }).provider, 'openrouter');
  assert.throws(() => findModel(store, 'Mythos 5.2'), /No AI signed in here offers a model called "Mythos 5.2"/, 'OpenRouter without a key is not used');
  assert.throws(() => findModel(store, 'mini', { current: 'claude' }), error => error.ambiguous?.length === 2 && /more than one AI: GPT-6 Mini on Codex and Gemini 4 Mini on Gemini/.test(error.message));
  assert.equal(findModel(store, 'mini', { current: 'gemini' }).model, 'gemini-4-mini', 'its own AI settles it');
  assert.throws(() => findModel(store, 'Astra 6.2'), /GPT-6.2-Astra is not available on this Codex account: Codex refused it earlier because the plan does not include it/);
  assert.throws(() => findModel(store, 'Astra 6.4'), /Codex on this account does not offer "Astra 6.4", and it refused GPT-6.2-Astra earlier because the plan does not include it\. A higher plan would likely be needed; the models it offers now are GPT-6-Sol, GPT-6.3-Astra, GPT-6 Mini\./);
  assert.equal(matchIn(CODEX, 'astra'), CODEX[1]);
  assert.equal(matchIn(CODEX, 'astra 7'), null);
});

test('an unknown name refreshes every AI\'s list once before saying no, so a model out this week is found', async () => {
  const { store, desk } = setup();
  store.put('models', 'codex', { id: 'codex', items: CODEX.filter(item => item.id !== 'gpt-6.3-astra') });
  const asked = [];
  desk.refreshModels = async ({ provider }) => { asked.push(provider); if (provider === 'codex') store.put('models', 'codex', { id: 'codex', items: CODEX }); return []; };
  assert.deepEqual(await desk.pickModel('Astra 6.3', { current: 'claude' }), { provider: 'codex', model: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' });
  assert.deepEqual(asked.sort(), ['claude', 'codex', 'gemini'], 'every signed-in AI, OpenRouter only with a key');
  asked.length = 0;
  await assert.rejects(desk.pickModel('Astra 9.9'), /No AI signed in here offers a model called "Astra 9.9"/);
  assert.equal(asked.length, 3, 'refreshed before refusing');
  asked.length = 0;
  assert.equal((await desk.pickModel('Opus 5.5', { current: 'claude' })).model, 'opus'); assert.equal(asked.length, 0, 'a known name needs no refresh');
});

test('desk_update_agent "Astra 6.3" switches a Claude agent to Codex with that model; a renamed agent\'s open question uses its new name', async () => {
  const { store, desk } = setup();
  desk.refreshModels = async () => [];
  const agent = desk.specialists.create({ name: 'Agent 1', purpose: 'Build things', provider: 'claude' });
  const main = desk.specialists.ensureMain(); store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, state: 'done', createdAt: now() });
  const old = { id: 'q-old', runId: 'main-chat', state: 'pending', title: 'Is Agent 1 of the old team done?', createdAt: '2020-01-01T00:00:00.000Z' };
  const question = { id: 'q-new', runId: 'main-chat', state: 'pending', kind: 'question', title: 'Agent 1 is made. Which model should Agent 1 use?', request: { requestedSchema: { properties: { model: { type: 'string', title: 'Model for Agent 1' } } } }, createdAt: now() };
  const approval = { id: 'a-new', runId: 'main-chat', state: 'pending', kind: 'approval', title: 'Run rm -rf D:/work/Agent 1', request: { command: 'rm -rf D:/work/Agent 1' }, createdAt: now() };
  store.put('interaction', old.id, old); store.put('interaction', question.id, question); store.put('interaction', approval.id, approval);
  assert.ok(main);
  store.event('main-chat', 'human-message', { text: 'Rename Agent 1 to Astra and run it on Astra 6.3', via: 'rex' }, true);
  const server = createMcp(desk, { role: 'coordinator', runId: 'main-chat' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  try {
    const answer = await client.callTool({ name: 'desk_update_agent', arguments: { agent: 'Agent 1', name: 'Astra', model: 'Astra 6.3' } });
    assert.notEqual(answer.isError, true, answer.content[0].text);
    const saved = store.get('specialist', agent.id);
    assert.equal(saved.name, 'Astra'); assert.equal(saved.provider, 'codex'); assert.equal(saved.model, 'gpt-6.3-astra');
    const renamed = store.get('interaction', 'q-new');
    assert.equal(renamed.title, 'Astra is made. Which model should Astra use?');
    assert.equal(renamed.request.requestedSchema.properties.model.title, 'Model for Astra');
    assert.equal(store.get('interaction', 'q-old').title, old.title, 'a question from before the agent existed is left alone');
    assert.deepEqual(store.get('interaction', 'a-new'), approval, 'an approval reads exactly what it will run');
    const later = await client.callTool({ name: 'desk_update_agent', arguments: { agent: 'Astra', model: 'Astra 6.2' } });
    assert.notEqual(later.isError, true, later.content[0].text);
    assert.match(later.content[0].text, /not available on this Codex account.*uses the account's own default model, and switches to Astra 6.2 by itself once the account offers it/s);
    let waiting = store.get('specialist', agent.id);
    assert.equal(waiting.provider, 'codex'); assert.equal(waiting.model, '', 'the account decides for now');
    assert.deepEqual(waiting.wantModel, { provider: 'codex', name: 'Astra 6.2' });
    desk.wantedArrived('codex');
    assert.equal(store.get('specialist', agent.id).model, '', 'still not offered');
    store.put('models', 'codex', { id: 'codex', items: [...CODEX, { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' }], refused: [], refusedItems: [] });
    desk.wantedArrived('codex');
    waiting = store.get('specialist', agent.id);
    assert.equal(waiting.model, 'gpt-6.2-astra', 'switched once the account offers it'); assert.equal(waiting.wantModel, undefined);
    const typo = await client.callTool({ name: 'desk_update_agent', arguments: { agent: 'Astra', model: 'Zorblax 9' } });
    assert.equal(typo.isError, true); assert.match(typo.content[0].text, /No AI signed in here offers a model called \W+Zorblax 9/);
  } finally { await client.close(); }
});
