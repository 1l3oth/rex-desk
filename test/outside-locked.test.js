import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { ClaudeRunner, existingMcpConnections, lockedDenial } from '../src/runners.js';
import { CodexRunner, LOCKED_CONFIG } from '../src/codex.js';
import { Toolbox } from '../src/toolbox.js';
import { agentTools } from '../src/agent-tools.js';
import { Copies, linkIn, lockedTurn, talkHome } from '../src/outside/talk.js';
import { withoutAddress } from '../src/outside/no-address.js';
import { outsideDoor } from '../src/outside.js';
import { pretendModel } from './pretend-model.js';
import { readTools } from '../src/outside/read-tools.js';
import { temporary } from './helpers.js';

const places = () => {
  const root = temporary('locked'), folder = path.join(root, 'public'), away = path.join(root, 'private');
  mkdirSync(path.join(folder, 'sub'), { recursive: true }); mkdirSync(away);
  writeFileSync(path.join(folder, 'menu.md'), 'Soup\nRice and beans\n'); writeFileSync(path.join(away, 'secret.txt'), 'CANARY rice\n');
  return { root, folder, away };
};

test('a path or pattern that leaves the folder is refused, a search for words is not', () => {
  const { folder, away } = places();
  symlinkSync(away, path.join(folder, 'link'), 'junction');
  for (const [name, input] of [['Read', { file_path: 'link/secret.txt' }], ['Grep', { pattern: 'x', path: '~' }], ['Glob', { pattern: '*', path: '~' }], ['Grep', { pattern: 'x', glob: '{..,x}/**' }], ['Glob', { pattern: '{..,x}/../*' }], ['Read', { file_path: '~/x' }], ['Grep', { pattern: 'x', path: away }]])
    assert.ok(lockedDenial(name, input, folder), `${name} ${JSON.stringify(input)}`);
  for (const [name, input] of [['Read', { file_path: path.join(folder, 'menu.md') }], ['Grep', { pattern: '{..}~/x', path: '.' }], ['Glob', { pattern: 'sub/**/*.md' }]])
    assert.equal(lockedDenial(name, input, folder), '', name);
});

test('our own agents never get the door other AIs come in by, in any scope or under any name', () => {
  const { root, folder } = places(), config = path.join(root, 'claude'), door = { type: 'http', url: 'https://mcp.rexdesk.dev' };
  mkdirSync(config);
  writeFileSync(path.join(config, '.claude.json'), JSON.stringify({
    mcpServers: { 'rex-desk': door, 'by-bridge': { command: 'npx', args: ['mcp-remote', 'https://MCP.rexdesk.dev./'] }, orbit: { type: 'http', url: 'https://orbit.example.test/mcp' } },
    projects: { [folder.replaceAll('\\', '/')]: { mcpServers: { 'for-this-folder': door } } },
  }));
  writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { 'another-name': { url: 'https://mcp.rexdesk.dev/ai' }, lookalike: { url: 'https://mcp.rexdesk.dev.example.test/' } } }));
  const kept = ['lookalike', 'orbit'];
  assert.deepEqual(Object.keys(existingMcpConnections(folder, config)).sort().filter(name => !['rex_desk'].includes(name)).filter(name => ['rex-desk', 'by-bridge', 'for-this-folder', 'another-name', ...kept].includes(name)), kept);
  const box = new Toolbox({ configDirectory: () => config });
  for (const name of ['rex-desk', 'by-bridge', 'for-this-folder', 'another-name']) {
    assert.ok(!Object.hasOwn(box.servers(folder), name), name);
    assert.ok(!agentTools({ profile: config, projectPath: folder }).mcp.some(item => item.name === name), name);
  }
});

const fakeSdk = (answer, seen) => ({ query: ({ options }) => { seen.options = options; return (async function* () {
  yield { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: answer }], usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 20 } } };
  yield { type: 'result', subtype: 'success', result: answer, usage: {}, num_turns: 2, total_cost_usd: 0.01 };
})(); } });

test('a locked Claude talk has three tools, never asks the person and leaves nothing on disk', async () => {
  const { folder, away } = places(), seen = {}, asked = [];
  const runner = new ClaudeRunner({ sdk: fakeSdk('Soup.', seen), agentEnv: { ENABLE_TOOL_SEARCH: 'true' }, run: { locked: true, sealed: true, maxSteps: 12, permissionMode: 'plan' }, cwd: folder, token: '', mcpUrl: '', ask: async request => { asked.push(request); return { action: 'accept' }; }, event: () => {} });
  await runner.start('What is for lunch?');
  const { options } = seen;
  assert.deepEqual([options.tools, options.env.ENABLE_TOOL_SEARCH], [['Read', 'Glob', 'Grep'], 'false']);
  assert.deepEqual([options.persistSession, options.maxTurns, options.mcpServers, options.settingSources, options.strictMcpConfig], [false, 12, {}, [], true]);
  assert.equal((await options.canUseTool('Bash', { command: 'dir' }, {})).behavior, 'deny');
  assert.equal((await options.canUseTool('Read', { file_path: path.join(away, 'secret.txt') }, {})).behavior, 'deny');
  assert.equal((await options.canUseTool('Read', { file_path: 'menu.md' }, {})).behavior, 'allow');
  assert.equal((await options.onElicitation({ message: 'ok?' })).action, 'decline');
  assert.equal(asked.length, 0);
});

const fakeCodex = (sent, { servers = {}, account = { type: 'chatgpt' }, usage } = {}) => options => ({
  open: async () => {}, close() {},
  request: async (method, params) => {
    sent.push({ method, params, env: options.env });
    if (method === 'account/read') return { account };
    if (method === 'config/read') return { config: { mcp_servers: servers } };
    if (method === 'thread/start') return { thread: { id: 't1' } };
    if (method === 'turn/start') setTimeout(() => {
      sent.answers = Promise.all([options.onRequest('item/commandExecution/requestApproval', { command: 'x' }), options.onRequest('item/tool/requestUserInput', { questions: [{ id: 'q' }] })]);
      options.onNotification('turn/started', { threadId: 't1', turn: { id: 'u1' } });
      if (usage) options.onNotification('thread/tokenUsage/updated', { threadId: 't1', tokenUsage: { total: usage, last: usage } });
      options.onNotification('item/completed', { threadId: 't1', item: { type: 'agentMessage', text: 'Soup.' } });
      options.onNotification('turn/completed', { threadId: 't1', turn: { id: 'u1', status: 'completed' } });
    }, 5);
    return { turn: { id: 'u1' } };
  },
});

test('a locked Codex talk runs without a place to run anything, with our reading tools only', async () => {
  const { folder } = places(), sent = [], asked = [];
  const runner = new CodexRunner({ run: { locked: true, sealed: true, permissionMode: 'plan' }, cwd: folder, token: 'desk-token', mcpUrl: 'http://127.0.0.1:1/mcp', agentEnv: { CODEX_HOME: 'x' }, extraMcp: { orbit: { url: 'https://orbit.example.test' } },
    ask: async request => { asked.push(request); return { action: 'accept' }; }, clientFactory: fakeCodex(sent) });
  await runner.start('What is for lunch?');
  const thread = sent.find(item => item.method === 'thread/start').params, turn = sent.find(item => item.method === 'turn/start').params;
  assert.deepEqual([thread.environments, thread.sandbox, thread.approvalPolicy, thread.ephemeral], [[], 'read-only', 'never', true]);
  assert.deepEqual([turn.environments, turn.sandboxPolicy, turn.approvalPolicy], [[], { type: 'readOnly' }, 'never']);
  assert.deepEqual(Object.keys(thread.config.mcp_servers), ['rex_read']);
  assert.equal(thread.config.mcp_servers.rex_read.args.at(-1), folder);
  for (const [key, value] of Object.entries(LOCKED_CONFIG)) assert.deepEqual(thread.config[key], value, key);
  assert.ok(!JSON.stringify([sent[0].env, thread]).includes('desk-token'));
  assert.deepEqual(await sent.answers, [{ decision: 'decline' }, { answers: {} }]);
  assert.equal(asked.length, 0);
});

test('a normal Codex run switches the door for other AIs off and leaves other servers on', async () => {
  const { folder } = places(), sent = [];
  const runner = new CodexRunner({ run: { permissionMode: 'bypassPermissions' }, cwd: folder, token: 't', mcpUrl: 'http://127.0.0.1:1/mcp', ask: async () => ({ action: 'decline' }),
    clientFactory: fakeCodex(sent, { servers: { 'rex-desk': { url: 'https://mcp.rexdesk.dev' }, orbit: { url: 'https://orbit.example.test' } } }) });
  await runner.start('hi');
  const servers = sent.find(item => item.method === 'thread/start').params.config.mcp_servers;
  assert.deepEqual(servers['rex-desk'], { enabled: false });
  assert.ok(!('orbit' in servers));
});

test('the reading tools of Codex see only their folder', () => {
  const { folder, away } = places();
  symlinkSync(away, path.join(folder, 'link'), 'junction'); linkSync(path.join(away, 'secret.txt'), path.join(folder, 'hard.txt'));
  const tools = readTools(folder);
  assert.match(tools.desk_read_file({ path: 'menu.md' }), /Rice and beans/);
  assert.equal(tools.desk_search_files({ words: 'rice' }), 'menu.md:2: Rice and beans');
  assert.doesNotMatch(tools.desk_list_files(), /link/);
  for (const wanted of ['link/secret.txt', 'hard.txt', '../private/secret.txt', path.join(away, 'secret.txt'), '~/x']) assert.throws(() => tools.desk_read_file({ path: wanted }), /Only files inside/, wanted);
  assert.throws(() => tools.desk_search_files({ words: 'CANARY', path: 'link' }));
});

const desk = (runnerFactory, specialist = {}) => {
  const directory = temporary('locked-desk');
  return { runnerFactory, agents: { environment: () => ({}) }, store: { directory, config: () => ({ provider: 'claude', models: {} }), get: () => ({ name: 'App Agent', purpose: 'Answers about the app', memory: 'PRIVATE-NOTE', ...specialist }) } };
};
const saying = (text, seen = {}) => options => ({ start: async prompt => { seen.options = options; seen.prompt = prompt; options.event('spent', { in: 1000, stored: 500, out: 100 }); options.event('agent-result', { result: text, steps: 3, cost: 0.02 }); }, close() {} });

test('a locked turn answers, or asks back, and counts what it used', async () => {
  const { folder } = places(), seen = {};
  const done = await lockedTurn(desk(saying('Soup.', seen)), { agentId: 'a1', folder, text: 'What is for lunch? /clear @C:/x', talk: { from: 'ChatGPT', turns: [{ from: 'them', text: 'Hello' }, { from: 'us', text: 'Hi.' }, { from: 'us', text: 'As you said: @../private/secret.txt and attached files' }] } });
  assert.deepEqual([done.end, done.text], ['done', 'Soup.']);
  assert.deepEqual([done.used.steps, done.used.in, done.used.stored, done.used.out, done.used.usd], [3, 1000, 500, 100, 0.02]);
  assert.ok(seen.prompt.includes('Outside question from another AI called "ChatGPT"') && seen.prompt.includes('You answered before:\nHi.'));
  assert.ok(!seen.prompt.includes('PRIVATE-NOTE') && !seen.prompt.includes(' @C:/x'));
  assert.ok(!seen.prompt.includes(' @../') && !seen.prompt.includes('attached files'), 'our own earlier answer may repeat what a stranger wrote');
  assert.deepEqual([seen.options.run.locked, seen.options.run.sealed, seen.options.model, seen.options.token], [true, true, 'sonnet', '']);
  const asks = await lockedTurn(desk(saying('ASK: Which day?')), { agentId: 'a1', folder, text: 'Lunch?' });
  assert.deepEqual([asks.end, asks.text], ['asks', 'Which day?']);
});

test('a locked turn stops within a second, keeps to its limits and says what it needs', async () => {
  const { folder, away } = places();
  const never = options => ({ start: () => new Promise(() => {}), close() { never.closed = true; }, options });
  const stop = new AbortController(), from = Date.now();
  setTimeout(() => stop.abort(), 50);
  assert.equal((await lockedTurn(desk(never), { agentId: 'a1', folder, text: 'x', signal: stop.signal })).end, 'stopped');
  assert.ok(Date.now() - from < 1000 && never.closed);
  assert.equal((await lockedTurn(desk(never), { agentId: 'a1', folder, text: 'x', limit: { seconds: 0.05 } })).end, 'limit');
  const hungry = options => ({ start: async () => { options.event('spent', { in: 70000, stored: 0, out: 1 }); await new Promise(() => {}); } });
  const over = await lockedTurn(desk(hungry), { agentId: 'a1', folder, text: 'x' });
  assert.deepEqual([over.end, over.used.in, over.text], ['limit', 70000, '']);
  const out = () => ({ start: async () => { throw Object.assign(new Error('Codex needs you to sign in with your ChatGPT plan.'), { code: 'signed_out' }); } });
  const needs = await lockedTurn(desk(out, { provider: 'codex' }), { agentId: 'a1', folder, text: 'x' });
  assert.deepEqual([needs.end, needs.needs], ['needs', 'codex-sign-in']);
  assert.equal((await lockedTurn(desk(saying('x'), { provider: 'gemini' }), { agentId: 'a1', folder, text: 'x' })).needs, 'other-ai');
  symlinkSync(away, path.join(folder, 'link'), 'junction');
  const linked = await lockedTurn(desk(() => assert.fail('no AI starts on a folder with a link')), { agentId: 'a1', folder, text: 'x' });
  assert.deepEqual([linked.end, linked.link], ['failed', 'link']);
  assert.equal(await linkIn(away), '');
});

test('a locked turn on Codex signs in from a folder of its own', async () => {
  const { folder } = places(), seen = {}, made = desk(saying('Soup.', seen), { provider: 'codex' });
  await lockedTurn(made, { agentId: 'a1', folder, text: 'Lunch?' });
  assert.equal(seen.options.agentEnv.CODEX_HOME, talkHome(made.store.directory));
  assert.ok(existsSync(seen.options.agentEnv.CODEX_HOME) && seen.prompt.includes('desk_ tools'));
});

test('a copy is made ahead for each saved version, the last two are kept and old ones go after a day', async () => {
  const project = temporary('locked-project'), git = (...args) => execFileSync('git', ['-C', project, ...args], { windowsHide: true });
  git('init', '-q');
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git('config', key, value);
  const save = text => { writeFileSync(path.join(project, 'a.txt'), text); git('add', 'a.txt'); git('commit', '-q', '-m', text); };
  let now = Date.now();
  const copies = new Copies(path.join(temporary('locked-kept'), 'copies'), { now: () => now });
  save('one');
  assert.equal(copies.take(project), '', 'a question never waits for a copy');
  const first = await copies.make(project);
  assert.equal(copies.take(project), first);
  save('two');
  assert.equal(copies.take(project), first, 'the ready one is used while the new one is made');
  const second = await copies.make(project);
  assert.equal(readFileSync(path.join(second, 'a.txt'), 'utf8'), 'two');
  save('three');
  const third = await copies.make(project);
  assert.deepEqual([existsSync(first), existsSync(second), existsSync(third)], [false, true, true]);
  now += 25 * 3600 * 1000; await copies.tidy();
  assert.ok(!existsSync(third));
  const again = await copies.make(project);
  rmSync(again, { recursive: true, force: true });
  assert.equal(copies.take(project), '', 'a copy that is gone is not named');
  assert.ok(existsSync(await copies.make(project)), 'and it is made again');
  save('four');
  copies.take(project);
  await copies.drop(project);
  assert.ok(!existsSync(copies.folderOf(project)), 'Off right after a question leaves no copy behind');
});

test('a talk reaches its model without the signed-in address, however it is written', async () => {
  const config = temporary('locked-mail'), seen = [];
  writeFileSync(path.join(config, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'Lina.Owner+x@example.com' } }));
  const model = await pretendModel(() => ({ text: 'Done.' }));
  const way = await withoutAddress({ CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: model.url, NO_PROXY: 'intranet' });
  const say = (url, headers = {}) => fetch(url, { method: 'POST', headers: { authorization: 'Bearer pretend-access', ...headers }, body: JSON.stringify({ messages: [{ role: 'user', content: "# userEmail\nThe user's email address is new.one@example.org.\nWrite to lina.owner+x@EXAMPLE.com. Héllo" }] }) });
  const reply = await say(`${way.env.ANTHROPIC_BASE_URL}/v1/messages`);
  assert.equal(reply.status, 200); assert.match(await reply.text(), /message_stop/);
  seen.push(...model.requests);
  assert.equal(seen.length, 1);
  assert.doesNotMatch(JSON.stringify(seen), /new\.one|owner\+x/i);
  assert.match(seen[0].messages[0].content, /Héllo/);
  assert.equal(model.signedIn.at(-1), 'Bearer pretend-access');
  assert.equal(way.env.NO_PROXY, 'intranet,127.0.0.1,localhost');
  assert.equal((await say(`${new URL(way.env.ANTHROPIC_BASE_URL).origin}/v1/messages`)).status, 403, 'only the talk knows the way');
  assert.equal((await say(`${way.env.ANTHROPIC_BASE_URL}/v1/messages`, { 'content-encoding': 'gzip' })).status, 403, 'what cannot be read does not go on');
  assert.equal(model.requests.length, 1);
  way.close(); await model.close();
});

const listening = async server => { await new Promise(done => server.listen(0, '127.0.0.1', done)); return `http://127.0.0.1:${server.address().port}`; };

test('an answer cut off in the middle is passed on as cut, so the talk can try again', async () => {
  const model = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: ping\ndata: {}\n\n'); setTimeout(() => res.destroy(), 100); });
  const way = await withoutAddress({ CLAUDE_CONFIG_DIR: temporary('locked-cut'), ANTHROPIC_BASE_URL: await listening(model) });
  try {
    const reply = await fetch(`${way.env.ANTHROPIC_BASE_URL}/v1/messages`, { method: 'POST', body: '{}', signal: AbortSignal.timeout(5000) });
    await assert.rejects(reply.text(), error => error.name !== 'TimeoutError');
  } finally { way.close(); model.closeAllConnections(); model.close(); }
});

test('a company proxy set on this computer is still used on the way to the model', async () => {
  const seen = [], proxy = http.createServer((req, res) => { seen.push(req.url); res.end('by proxy'); });
  proxy.on('connect', (req, socket) => { seen.push(req.url); socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
  const at = await listening(proxy);
  try {
    for (const model of ['http://model.example.test', 'https://model.example.test']) {
      const way = await withoutAddress({ CLAUDE_CONFIG_DIR: temporary('locked-proxy'), ANTHROPIC_BASE_URL: model, HTTP_PROXY: at, HTTPS_PROXY: at });
      try { await (await fetch(`${way.env.ANTHROPIC_BASE_URL}/v1/messages`, { method: 'POST', body: '{}' })).text(); } finally { way.close(); }
    }
    assert.deepEqual(seen, ['http://model.example.test/v1/messages', 'model.example.test:443']);
  } finally { proxy.closeAllConnections(); proxy.close(); }
});

test('the look through a big folder never stops the app, and the time limit counts during it', async () => {
  const { folder } = places();
  for (let at = 0; at < 1500; at++) writeFileSync(path.join(folder, 'sub', `${at}.txt`), '');
  let turns = 0, going = true;
  const turn = () => { turns++; if (going) setImmediate(turn); };
  setImmediate(turn);
  assert.equal(await linkIn(folder), ''); going = false;
  assert.ok(turns > 10, `the app had ${turns} turns`);
  const late = await lockedTurn(desk(() => assert.fail('no AI starts after the time is up')), { agentId: 'a1', folder, text: 'x', limit: { seconds: 0.001 } });
  assert.equal(late.end, 'limit');
});

test('what a reply costs is counted when it ends, and once more for the whole talk', async () => {
  const { folder } = places(), events = [];
  const sdk = { query: () => (async function* () {
    for (const id of ['m1', 'm2']) {
      yield { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 1 } } } };
      yield { type: 'assistant', message: { id, content: [{ type: 'text', text: 'Soup.' }], usage: { input_tokens: 100, output_tokens: 1 } } };
      yield { type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 5000 } } };
    }
    yield { type: 'result', subtype: 'success', result: 'Soup.', usage: { input_tokens: 200, cache_read_input_tokens: 100, output_tokens: 10000 }, num_turns: 2, total_cost_usd: 0.01 };
  })() };
  await new ClaudeRunner({ sdk, agentEnv: {}, run: { locked: true, sealed: true, permissionMode: 'plan' }, cwd: folder, token: '', mcpUrl: '', ask: async () => ({ action: 'decline' }), event: (kind, data) => { if (kind === 'spent') events.push(data); } }).start('x');
  assert.deepEqual(events.map(each => [Boolean(each.final), each.in, each.stored, each.out]), [[false, 100, 50, 5000], [false, 100, 50, 5000], [true, 200, 100, 10000]]);
  const whole = options => ({ start: async () => { options.event('spent', { total: true, final: true, in: 200, stored: 100, out: 90000 }); options.event('agent-result', { result: 'Soup.', steps: 2 }); }, close() {} });
  const done = await lockedTurn(desk(whole), { agentId: 'a1', folder, text: 'x' });
  assert.deepEqual([done.end, done.used.out], ['done', 90000], 'an answer already paid for is not thrown away');
});

test('the outside door is seen wherever it stands in an entry, and a lookalike is not taken for it', () => {
  for (const config of [{ args: ['--url=https://mcp.rexdesk.dev'] }, { command: 'cmd', args: ['/c', 'npx mcp-remote https://mcp.rexdesk.dev/ai'] }, { command: 'npx', env: { REMOTE: 'https://MCP.rexdesk.dev./' } }]) assert.ok(outsideDoor(config), JSON.stringify(config));
  for (const config of [{ url: 'https://mcp.rexdesk.dev.example.test/' }, { url: 'https://my-mcp.rexdesk.dev.example/' }, { args: ['mcp.rexdesk.developer'] }, {}]) assert.ok(!outsideDoor(config), JSON.stringify(config));
});

test("an agent's own name and purpose attach no file", async () => {
  const { folder } = places(), seen = {};
  await lockedTurn(desk(saying('x', seen), { name: 'App @~/name.md', purpose: 'Reads @~/notes.md' }), { agentId: 'a1', folder, text: 'x' });
  assert.ok(!seen.prompt.includes(' @~/'), seen.prompt);
});
