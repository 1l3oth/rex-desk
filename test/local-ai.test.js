import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { LocalAi, toOpenAi, fromOpenAi, streamToAnthropic, parseLocalModel } from '../src/local-ai.js';
import { modelList } from '../src/choices.js';
import { listClaudeModels } from './helpers.js';

const store = () => new Store(path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-local-ai-')), 'data'));
const reply = data => ({ ok: true, status: 200, json: async () => data });

test('local models join the Claude Code model list, and only ones that can use tools', async () => {
  const s = store(); listClaudeModels(s);
  const fetcher = async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return reply({ models: [{ name: 'qwen3:8b', size: 5e9, details: { parameter_size: '8B' } }, { name: 'tiny:1b', size: 1e9, details: {} }] });
    if (url.endsWith('/api/show')) return reply({ capabilities: JSON.parse(options.body).model === 'qwen3:8b' ? ['completion', 'tools'] : ['completion'], model_info: { 'qwen3.context_length': 40960 } });
    throw new Error('not running');
  };
  const local = new LocalAi(s, { fetcher });
  const status = await local.status();
  assert.equal(status.servers[0].running, true);
  assert.deepEqual(status.servers[0].models.map(model => [model.name, model.tools]), [['qwen3:8b', true], ['tiny:1b', false]]);
  const ids = modelList(s, 'claude').map(item => item.id);
  assert.ok(ids.includes('local:ollama/qwen3:8b'));
  assert.ok(!ids.includes('local:ollama/tiny:1b'), 'a model without tools is not offered to agents');
  assert.ok(ids.some(id => id.startsWith('claude-')), 'Claude models stay in the list');
  assert.deepEqual(modelList(s, 'codex').filter(item => item.local), [], 'other AIs do not get local models');

  await new LocalAi(s, { fetcher: async () => { throw new Error('down'); } }).status();
  assert.ok(modelList(s, 'claude').some(item => item.id === 'local:ollama/qwen3:8b'));
  s.close();
});

test('an agent on a local model reaches Ollama directly, and other servers through the Rex Desk bridge', () => {
  const s = store(), local = new LocalAi(s);
  local.addServer({ name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' });
  assert.deepEqual(parseLocalModel('local:lm-studio/qwen/qwen3-8b'), { serverId: 'lm-studio', model: 'qwen/qwen3-8b' });
  const ollama = local.route('local:ollama/qwen3:8b', { base: 'http://127.0.0.1:4317', token: 'run-token' });
  assert.equal(ollama.model, 'qwen3:8b');
  assert.equal(ollama.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:11434');
  assert.equal(ollama.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'qwen3:8b', 'side jobs stay on the local model too');
  const studio = local.route('local:lm-studio/qwen/qwen3-8b', { base: 'http://127.0.0.1:4317', token: 'run-token' });
  assert.equal(studio.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:4317/local-ai/lm-studio');
  assert.equal(studio.env.ANTHROPIC_AUTH_TOKEN, 'run-token');
  assert.equal(local.route('claude-opus-5-5', { base: '', token: '' }), null, 'Claude models are left alone');
  assert.throws(() => local.addServer({ name: 'x', url: 'not an address' }), /address/);
  s.close();
});

test('the bridge turns a Claude request with tools into an OpenAI one, and the answer back', () => {
  const request = toOpenAi({ model: 'm', system: [{ type: 'text', text: 'Be brief.' }], max_tokens: 100, stream: true,
    tools: [{ name: 'Read', description: 'Read a file', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }],
    messages: [
      { role: 'user', content: 'Open a.txt' },
      { role: 'assistant', content: [{ type: 'text', text: 'Reading it.' }, { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { path: 'a.txt' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'hello' }] }, { type: 'text', text: 'Now what?' }] },
    ] });
  assert.equal(request.messages[0].role, 'system');
  assert.equal(request.messages[2].tool_calls[0].function.arguments, '{"path":"a.txt"}');
  assert.deepEqual(request.messages[3], { role: 'tool', tool_call_id: 'toolu_1', content: 'hello' });
  assert.equal(request.messages[4].content, 'Now what?');
  assert.equal(request.tools[0].function.name, 'Read');
  const answer = fromOpenAi({ choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'c1', function: { name: 'Read', arguments: '{"path":"b.txt"}' } }] } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }, 'm');
  assert.equal(answer.stop_reason, 'tool_use');
  assert.deepEqual(answer.content[0], { type: 'tool_use', id: 'c1', name: 'Read', input: { path: 'b.txt' } });
});

test('a streamed OpenAI answer comes back as Claude stream events, text and tool calls', async () => {
  const lines = [
    { choices: [{ delta: { content: 'Hi ' } }] }, { choices: [{ delta: { content: 'there' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'Bash', arguments: '{"command":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"ls"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } },
  ].map(item => `data: ${JSON.stringify(item)}\n\n`).join('') + 'data: [DONE]\n\n';
  let out = '';
  await streamToAnthropic([new TextEncoder().encode(lines)], text => { out += text; }, 'm');
  const events = out.trim().split('\n\n').map(block => JSON.parse(block.split('\n')[1].slice(6)));
  assert.deepEqual(events.map(event => event.type), ['message_start', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
  assert.equal(events[5].content_block.name, 'Bash');
  assert.equal(events.filter(event => event.delta?.type === 'input_json_delta').map(event => event.delta.partial_json).join(''), '{"command":"ls"}');
  assert.equal(events[9].delta.stop_reason, 'tool_use');
  assert.equal(events[9].usage.output_tokens, 4);
});

test('Set up installs Ollama when it is missing, starts it, and downloads a starter model that fits the computer', async () => {
  const library = ['newcoder|4b,30b|9,000', 'lesser|2b|100', 'cloudonly||'].map(item => { const [name, sizes, downloads] = item.split('|'); return `<a href="/library/${name}">${downloads ? `<span title="${downloads} downloads"></span>` : ''}${sizes.split(',').map(size => `<span>${size}</span>`).join('')}</a>`; }).join('');
  const s = store(), steps = []; let installed = false, running = false, pulled = false;
  const fetcher = async (url) => {
    if (url.startsWith('https://ollama.com/')) return { ok: true, status: 200, text: async () => library };
    if (url.startsWith('https://registry.ollama.ai/')) return reply({ layers: [{ size: url.endsWith('/30b') ? 19e9 : 2.6e9 }] });
    if (!running) throw new Error('not running');
    if (url.endsWith('/api/version')) return reply({ version: '1' });
    if (url.endsWith('/api/tags')) return reply({ models: pulled ? [{ name: 'newcoder:4b', size: 2.6e9, details: {} }] : [] });
    if (url.endsWith('/api/show')) return reply({ capabilities: ['completion', 'tools'], model_info: {} });
    if (url.endsWith('/api/pull')) { steps.push('pull'); pulled = true; return { ok: true, status: 200, body: [new TextEncoder().encode('{"status":"success"}\n')] }; }
    throw new Error(`unexpected ${url}`);
  };
  const local = new LocalAi(s, { fetcher });
  const job = local.setup({ platform: 'win32', wait: 10, memory: 16 * 2 ** 30, free: () => 50e9,
    find: () => installed ? 'ollama.exe' : '', run: async () => { steps.push('install'); installed = true; return true; }, start: () => { steps.push('start'); running = true; } });
  for (let i = 0; i < 400 && job.state === 'downloading'; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(job.state, 'done', job.error);
  assert.equal(job.model, 'newcoder:4b', 'the most downloaded model that fits, not the 19 GB one');
  assert.deepEqual(steps, ['install', 'start', 'pull']);
  assert.ok(modelList(s, 'claude').some(item => item.id === 'local:ollama/newcoder:4b'));

  pulled = false;
  const full = new LocalAi(s, { fetcher }).setup({ wait: 10, memory: 16 * 2 ** 30, free: () => 1e9, find: () => 'ollama.exe', run: async () => true, start: () => {} });
  for (let i = 0; i < 200 && full.state === 'downloading'; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(full.state, 'failed'); assert.match(full.error, /Not enough free space/);
  s.close();
});

test('an agent on a local model needs no Claude account: the "is it signed in" check is skipped for it', async () => {
  const { Desk } = await import('../src/coordinator.js');
  const data = store(), desk = new Desk(data, { root: mkdtempSync(path.join(os.tmpdir(), 'rex-desk-local-root-')) });
  try {
    assert.equal(desk.usesLocalModel({ provider: 'claude', model: 'local:ollama/qwen3-coder:30b' }), true);
    assert.equal(desk.usesLocalModel({ model: 'local:colibri/qwen3-coder-30b-a3b' }), true, 'Claude Code is the default AI');
    assert.equal(desk.usesLocalModel({ provider: 'claude', model: 'opus' }), false, 'a Claude model still needs the account');
    assert.equal(desk.usesLocalModel({ provider: 'codex', model: 'local:ollama/qwen3-coder:30b' }), false, 'Local AI runs through Claude Code only');
    assert.equal(desk.usesLocalModel({ provider: 'claude', model: 'local:ollama/qwen3-coder:30b', modelFallback: true }), false, 'a fallback turn uses the account default');
    data.saveConfig({ ...data.publicConfig(), models: { ...data.config().models, claude: 'local:ollama/qwen3-coder:30b' } });
    if (data.config().models.claude === 'local:ollama/qwen3-coder:30b') assert.equal(desk.usesLocalModel({ provider: 'claude' }), true, 'chosen as the default model in Settings');
  } finally { await desk.shutdown(); data.close(); }
});
