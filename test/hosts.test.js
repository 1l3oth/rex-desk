import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { appendFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { HostRunner, hostAlive } from '../src/hosts.js';
import { temporary } from './helpers.js';

test('on Windows, agents run from a private copy of the app, so an update installs while they work', async () => {
  const { prepareRuntime, HostRunner } = await import('../src/hosts.js');
  const { mkdirSync, readFileSync } = await import('node:fs');
  const install = temporary('install'), runtime = path.join(temporary('data'), 'runtime');
  mkdirSync(path.join(install, 'node')); writeFileSync(path.join(install, 'node', 'node.exe'), 'node');
  mkdirSync(path.join(install, 'app', 'src'), { recursive: true }); writeFileSync(path.join(install, 'app', 'src', 'agent-host.js'), 'host');
  mkdirSync(path.join(install, 'app', '.local')); writeFileSync(path.join(install, 'app', '.local', 'log.txt'), 'not copied');
  const where = { execPath: path.join(install, 'node', 'node.exe'), appRoot: path.join(install, 'app'), platform: 'win32', free: () => Infinity };
  assert.equal(await prepareRuntime(runtime, { ...where, version: '' }), null, 'a checkout (no installed version) runs as before');
  assert.equal(await prepareRuntime(runtime, { ...where, version: '1.0.0', platform: 'darwin' }), null, 'only Windows needs it');
  const first = await prepareRuntime(runtime, { ...where, version: '1.0.0' });
  assert.equal(readFileSync(first.node, 'utf8'), 'node'); assert.equal(readFileSync(first.script, 'utf8'), 'host');
  assert.ok(first.node.startsWith(runtime) && !existsSync(path.join(first.cwd, '.local')));
  const second = await prepareRuntime(runtime, { ...where, version: '1.0.1' });
  assert.deepEqual(readdirSync(runtime), ['1.0.1'], 'the older copy goes once no agent uses it');

  const spawned = [], saved = [];
  const runner = new HostRunner({ run: { id: 'r1' } }, { directory: temporary('hosts'), runtime: second, onState: state => saved.push(state), spawner: (node, args, options) => { spawned.push({ node, args, options }); return { pid: 4242, unref() {} }; } });
  runner.follow = () => Promise.resolve();
  await runner.start('Go');
  assert.equal(spawned[0].node, second.node); assert.equal(spawned[0].args[0], second.script); assert.equal(spawned[0].options.cwd, second.cwd);
  assert.equal(saved.at(-1).outside, true);
});

test('after an update the copy for agents is made by a separate process, so the server keeps answering while it copies', async () => {
  const { prepareRuntime } = await import('../src/hosts.js');
  const { mkdirSync, readFileSync } = await import('node:fs');
  const install = temporary('busy-install'), runtime = path.join(temporary('busy-data'), 'runtime');
  mkdirSync(path.join(install, 'node')); writeFileSync(path.join(install, 'node', 'node.exe'), 'node');
  for (let folder = 0; folder < 20; folder++) {
    mkdirSync(path.join(install, 'app', 'src', `part${folder}`), { recursive: true });
    for (let file = 0; file < 50; file++) writeFileSync(path.join(install, 'app', 'src', `part${folder}`, `f${file}.js`), 'x'.repeat(2000));
  }
  writeFileSync(path.join(install, 'app', 'src', 'agent-host.js'), 'host');
  let ticks = 0, longest = 0, last = performance.now();
  const ticker = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; ticks++; }, 5);
  const copy = await prepareRuntime(runtime, { execPath: path.join(install, 'node', 'node.exe'), appRoot: path.join(install, 'app'), platform: 'win32', version: '4.0.0', free: () => Infinity });
  clearInterval(ticker);
  assert.ok(existsSync(path.join(copy.cwd, 'src', 'part19', 'f49.js')), 'the copy is complete');
  const [, maker] = readFileSync(path.join(runtime, '4.0.0', 'ready'), 'utf8').split(' ');
  assert.ok(Number(maker) > 0 && Number(maker) !== process.pid, 'the server process did not do the copying itself');
  assert.ok(ticks > 0 && longest < 1000, `the server stayed free (longest pause ${Math.round(longest)} ms)`);
});

test('the runtime copy takes only what agents need from a dev checkout, never .git, worktrees or build output', async () => {
  const { prepareRuntime } = await import('../src/hosts.js');
  const { mkdirSync } = await import('node:fs');
  const install = temporary('dev-install'), runtime = path.join(temporary('dev-data'), 'runtime'), app = path.join(install, 'app'), node = path.join(install, 'node');
  const put = (file, text = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
  put(path.join(node, 'node.exe'), 'node'); put(path.join(node, 'node_modules', 'npm', 'index.js'));
  put(path.join(app, 'package.json'), JSON.stringify({ type: 'module', devDependencies: { acorn: '1' } }));
  put(path.join(app, 'src', 'agent-host.js'), 'host'); put(path.join(app, 'public', 'voice-phrases.js'));
  put(path.join(app, 'node_modules', 'zod', 'index.js')); put(path.join(app, 'node_modules', 'zod', 'dist', 'z.js'));
  put(path.join(app, 'node_modules', 'acorn', 'index.js')); put(path.join(app, 'node_modules', '.cache', 'big.bin'));
  for (const junk of ['.git/HEAD', 'worktrees/a/file.js', '.local/log.txt', 'desktop/target/app.exe', 'dist/app.zip', 'docs/readme.md', 'src/.git/x']) put(path.join(app, junk));
  const copy = await prepareRuntime(runtime, { execPath: path.join(node, 'node.exe'), appRoot: app, platform: 'win32', version: '2.0.0', free: () => Infinity });
  const has = relative => existsSync(path.join(copy.cwd, relative));
  for (const kept of ['package.json', 'src/agent-host.js', 'public/voice-phrases.js', 'node_modules/zod/index.js', 'node_modules/zod/dist/z.js']) assert.ok(has(kept), `${kept} is copied`);
  for (const left of ['.git', 'worktrees', '.local', 'desktop', 'dist', 'docs', 'src/.git', 'node_modules/acorn', 'node_modules/.cache']) assert.ok(!has(left), `${left} stays behind`);
  assert.ok(existsSync(copy.node)); assert.ok(!existsSync(path.join(path.dirname(copy.node), 'node_modules')), 'npm beside a system Node.js is not copied');
});

test('the runtime copy is skipped when it would leave under 5 GB free, and the person is told why', async () => {
  const { prepareRuntime } = await import('../src/hosts.js');
  const { mkdirSync } = await import('node:fs');
  const install = temporary('full-install'), runtime = path.join(temporary('full-data'), 'runtime');
  mkdirSync(path.join(install, 'node')); writeFileSync(path.join(install, 'node', 'node.exe'), 'node');
  mkdirSync(path.join(install, 'app', 'src'), { recursive: true }); writeFileSync(path.join(install, 'app', 'src', 'agent-host.js'), 'host');
  const where = { execPath: path.join(install, 'node', 'node.exe'), appRoot: path.join(install, 'app'), platform: 'win32', version: '3.0.0' }, told = [];
  assert.equal(await prepareRuntime(runtime, { ...where, free: () => 4.9 * 2 ** 30, onLowSpace: text => told.push(text) }), null, 'agents keep running from the app folder');
  assert.ok(!existsSync(path.join(runtime, '3.0.0')), 'nothing is copied');
  assert.match(told[0], /has only 4\.9 GB free/); assert.match(told[0], /Settings, Folders/);
  assert.ok(await prepareRuntime(runtime, { ...where, free: () => 6 * 2 ** 30, onLowSpace: text => told.push(text) }), 'with room the copy is made');
  assert.equal(told.length, 1);
});
const sdkModule = fileURLToPath(new URL('./fixtures/fake-sdk.mjs', import.meta.url));
const waitFor = async (check, what, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error(`Timed out waiting for ${what}`); };
const said = (store, runId) => store.events(runId, { visible: true }).filter(event => event.kind === 'agent-text').map(event => event.text);
function open(directory) {
  const store = new Store(directory), desk = new Desk(store, { root: path.dirname(directory) });
  desk.hostOptions = { sdkModule, pollMs: 50 }; desk.agents.ensureSignedIn = async () => {}; desk.mcpUrl = 'http://127.0.0.1:9/mcp';
  return { store, desk };
}

test('an agent in its own process keeps working through a Rex Desk restart, and its reply still arrives', async () => {
  const directory = path.join(temporary('host'), 'data'), release = path.join(path.dirname(directory), 'release');
  let { store, desk } = open(directory);
  const run = await desk.startMain({ prompt: `compare prices release=${release}` });
  await waitFor(() => said(store, run.id).includes('step one'), 'the first step');
  const pid = store.get('run', run.id).host.pid;
  assert.ok(hostAlive(pid), 'the agent runs in a process of its own');

  await desk.shutdown(); store.close();
  assert.ok(hostAlive(pid), 'closing Rex Desk leaves the agent working');
  ({ store, desk } = open(directory));
  assert.equal(store.get('run', run.id).reattach, 'host');
  desk.reattachHosts();
  writeFileSync(release, 'go');
  await waitFor(() => store.get('run', run.id).state === 'finished', 'the reply to finish');
  assert.deepEqual(said(store, run.id).filter(text => text.startsWith('step')), ['step one', 'step two']);
  assert.equal(store.get('run', run.id).host, undefined);
  await waitFor(() => !hostAlive(pid), 'the agent process to end');
  assert.deepEqual(readdirSync(path.join(directory, 'work', 'runs')), [], 'the journal (in the work folder, never C:) is cleaned up');
  await desk.shutdown(); store.close();
});

const HALF = '{"seq":99,"at":1,"type":"event","kind":"agent-text","data":{"text":"step tw', GONE = 'The agent process ended without finishing its reply.';
const diesWriting = async host => { process.kill(host.pid); await waitFor(() => !hostAlive(host.pid), 'the agent process to be gone'); appendFileSync(host.journal, HALF); };
test('an agent process that dies in the middle of a line ends the turn, and what it had written stays', async () => {
  const directory = path.join(temporary('host-half'), 'data'), { store, desk } = open(directory);
  const run = await desk.startMain({ prompt: `compare prices release=${path.join(path.dirname(directory), 'never')}` });
  await waitFor(() => said(store, run.id).includes('step one'), 'the first step');
  await diesWriting(store.get('run', run.id).host);
  await waitFor(() => store.get('run', run.id).state === 'failed', 'the turn to end');
  assert.equal(store.get('run', run.id).error, GONE); assert.deepEqual(said(store, run.id).filter(text => text.startsWith('step')), ['step one']);
  await desk.shutdown(); store.close();
});

test('the same when Rex Desk was closed in that moment: after the start the turn ends', async () => {
  const directory = path.join(temporary('host-half-restart'), 'data');
  let { store, desk } = open(directory);
  const run = await desk.startMain({ prompt: `compare prices release=${path.join(path.dirname(directory), 'never')}` });
  await waitFor(() => said(store, run.id).includes('step one'), 'the first step');
  const host = store.get('run', run.id).host; await desk.shutdown(); store.close();
  await diesWriting(host);
  ({ store, desk } = open(directory)); desk.reattachHosts();
  await waitFor(() => store.get('run', run.id).state === 'failed', 'the turn to end');
  assert.equal(store.get('run', run.id).error, GONE); assert.deepEqual(said(store, run.id).filter(text => text.startsWith('step')), ['step one']);
  await desk.shutdown(); store.close();
});

test('a half written line of a program that lives is waited for, and read once it is whole', async () => {
  const journal = path.join(temporary('host-slow'), 'journal.jsonl'), told = [];
  const line = text => `${JSON.stringify({ type: 'event', kind: 'agent-text', data: { text } })}\n`, late = Buffer.from(line('ខ្ញុំ')), cut = late.length - 8;
  writeFileSync(journal, Buffer.concat([Buffer.from(line('one')), late.subarray(0, cut)]));
  const runner = new HostRunner({ run: { id: 'slow' }, event: (kind, data) => told.push(data.text) }, { directory: path.dirname(journal), pollMs: 20 }); let ended = '';
  const turn = runner.attach({ pid: process.pid, journal, stateFile: `${journal}.state`, offset: 0 }); turn.then(() => { ended = 'done'; }, error => { ended = error.message; });
  await new Promise(resolve => setTimeout(resolve, 4000));
  assert.equal(ended, '', 'nothing ends too early'); assert.deepEqual(told, ['one']); assert.equal(runner.state.offset, statSync(journal).size - cut);
  appendFileSync(journal, late.subarray(cut)); await waitFor(() => told.length === 2, 'the rest of the line');
  appendFileSync(journal, '{"type":"done"}\n'); await turn; assert.deepEqual(told, ['one', 'ខ្ញុំ']);
});

test('a question the agent was waiting on is asked again after a restart, and the answer reaches it', async () => {
  const directory = path.join(temporary('host-ask'), 'data');
  let { store, desk } = open(directory);
  store.saveConfig({ ...store.publicConfig(), permissionMode: 'default' });
  const helper = desk.specialists.create({ name: 'Asker', purpose: 'Answers questions in tests' });
  const run = await desk.specialistTurn(helper.id, { prompt: 'please-ask-first' });
  await waitFor(() => store.list('interaction').find(item => item.runId === run.id && item.state === 'pending'), 'the question');
  await desk.shutdown(); store.close();
  ({ store, desk } = open(directory)); desk.reattachHosts();
  const again = await waitFor(() => store.list('interaction').find(item => item.runId === run.id && item.state === 'pending'), 'the question to be asked again');
  desk.answer(again.id, { action: 'accept', content: {} });
  await waitFor(() => store.get('run', run.id).state === 'finished', 'the reply to finish');
  assert.ok(said(store, run.id).includes('answer was allow'));
  await desk.shutdown(); store.close();
});

test('Stop ends an agent that runs in its own process', async () => {
  const directory = path.join(temporary('host-stop'), 'data'), release = path.join(path.dirname(directory), 'never');
  const { store, desk } = open(directory);
  const run = await desk.startMain({ prompt: `wait release=${release}` });
  await waitFor(() => said(store, run.id).includes('step one'), 'the first step');
  const pid = store.get('run', run.id).host.pid;
  await desk.stop(run.id);
  await waitFor(() => !hostAlive(pid), 'the agent process to end');
  assert.equal(store.get('run', run.id).state, 'stopped');
  await desk.shutdown(); store.close();
});

test('a message that arrives as the reply ends is not lost: it starts the next turn', async () => {
  const directory = path.join(temporary('host-late'), 'data'), release = path.join(path.dirname(directory), 'release');
  const { store, desk } = open(directory);
  const run = await desk.startMain({ prompt: `compare prices release=${release}` });
  await waitFor(() => said(store, run.id).includes('step one'), 'the first step');
  await desk.say(run.id, 'one more thing');
  await waitFor(() => store.events(run.id).some(event => event.kind === 'inbox-delivered'), 'the message to reach the agent process');
  writeFileSync(release, 'go');
  await waitFor(() => store.events(run.id).some(event => event.kind === 'inbox-returned'), 'the unread message to come back');
  await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'the next turn to start with it');
  await desk.shutdown(); store.close();
});

test('an agent in its own process gets every setting it needs, the toolbox switch among them', async () => {
  const { HostRunner } = await import('../src/hosts.js');
  const { readFileSync } = await import('node:fs');
  let spec = null;
  const runner = new HostRunner({ run: { id: 'r2' }, gateway: true, guard: { data: 'x' }, extraMcp: {} }, { directory: temporary('hosts-opts'), onState: () => {}, spawner: (node, args) => { spec = JSON.parse(readFileSync(args[1], 'utf8')); return { unref() {}, on() {}, pid: 1 }; } });
  const started = runner.start('hello').catch(() => {});
  for (let attempt = 0; attempt < 50 && !spec; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(spec.options.gateway, true, 'without it the agent loaded every MCP tool again');
  await runner.interrupt?.().catch(() => {}); void started;
});

test('every setting worked out for a turn is handed to the agent process', async () => {
  const { HostRunner } = await import('../src/hosts.js');
  const { readFileSync } = await import('node:fs');
  const directory = path.join(temporary('host-all'), 'data'), store = new Store(directory), turns = [];
  const desk = new Desk(store, { root: path.dirname(directory), runnerFactory: options => { turns.push(options); return { async start() {}, async interrupt() {}, close() {} }; } });
  desk.mcpUrl = 'http://127.0.0.1:9/mcp';
  try {
    const helper = desk.specialists.create({ name: 'Helper', purpose: 'Tests' });
    await desk.specialistTurn(helper.id, { prompt: 'hello' });
    await waitFor(() => turns.length, 'the turn');
    // The parts that work only inside the desk; the agent process has its own of each.
    const live = ['controller', 'signal'], given = Object.fromEntries(Object.entries(turns[0]).filter(([name, value]) => !live.includes(name) && typeof value !== 'function').map(([name, value]) => [name, value ?? 'set']));
    assert.ok('mcpOff' in given && 'teamHooks' in given, Object.keys(given).join(', '));
    let spec = null;
    const runner = new HostRunner(given, { directory: temporary('host-all-spec'), onState: () => {}, spawner: (node, args) => { spec = JSON.parse(readFileSync(args[1], 'utf8')); return { unref() {}, pid: 1 }; } });
    runner.follow = () => Promise.resolve();
    await runner.start('hello');
    assert.deepEqual(Object.keys(given).filter(name => !(name in spec.options)), [], 'worked out for the turn, but not handed on');
    assert.deepEqual(spec.options, JSON.parse(JSON.stringify(given)));
  } finally { await desk.shutdown(); store.close(); }
});

test("a team's hooks run in its agent's turn, and a locked talk gets none", async () => {
  const { HostRunner } = await import('../src/hosts.js');
  const teamHooks = { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] }, folder = temporary('host-hooks');
  const seen = async locked => {
    const texts = [], runner = new HostRunner({ run: { id: locked ? 'locked' : 'open', provider: 'claude', ...(locked ? { locked: true } : {}) }, cwd: folder, mcpUrl: 'http://127.0.0.1:9/mcp', token: 'made-up', agentEnv: { CLAUDE_CONFIG_DIR: folder }, teamHooks, event: (kind, data) => { if (kind === 'agent-text') texts.push(data.text); } }, { directory: folder, onState: () => {}, pollMs: 50, sdkModule });
    await runner.start('show-hooks');
    return texts.find(line => line.startsWith('hooks '));
  };
  assert.equal(await seen(false), `hooks ${JSON.stringify(teamHooks)}`);
  assert.equal(await seen(true), 'hooks null');
});

// Stands between Rex Desk and the agent's program: 'pass', 'deaf' (nothing arrives), 'mute' (it arrives, its "ok" is lost).
async function between(desk, runId) {
  const { runner } = desk.live.get(runId), to = await runner.port(), wire = { mode: 'pass', got: [] };
  const server = http.createServer((request, response) => {
    let text = ''; request.on('data', chunk => { text += chunk; }); request.on('end', async () => {
      wire.got.push(request.url); const { mode } = wire;
      if (mode === 'deaf') return request.socket.destroy();
      const answer = await fetch(`http://127.0.0.1:${to}${request.url}`, { method: 'POST', headers: { 'x-host-key': request.headers['x-host-key'] }, body: text }).catch(() => null);
      if (mode === 'mute' || !answer) { wire.mode = 'pass'; return request.socket.destroy(); }
      response.writeHead(answer.status, { 'Content-Type': 'application/json' }); response.end(await answer.text());
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  runner.save({ port: server.address().port }); wire.close = () => { server.closeAllConnections(); server.close(); };
  return wire;
}
// The whole server stands still once, just as this call leaves, and longer than the call may take. On a line that is open already the call is lost.
async function standStill(t, desk, runId, route) {
  await desk.live.get(runId).runner.post('/nothing').catch(() => {});
  const real = globalThis.fetch, seen = { done: false }; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = (url, options) => { const sent = real(url, options); if (!seen.done && String(url).endsWith(route)) { seen.done = true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5600); } return sent; };
  return seen;
}
const pending = (store, runId) => store.list('interaction').find(item => item.runId === runId && item.state === 'pending');
const count = (store, runId, kind) => store.events(runId).filter(event => event.kind === kind).length;
async function asking(name) {
  const directory = path.join(temporary(name), 'data'), { store, desk } = open(directory);
  store.saveConfig({ ...store.publicConfig(), permissionMode: 'default' });
  const helper = desk.specialists.create({ name: 'Asker', purpose: 'Answers questions in tests' }), run = await desk.specialistTurn(helper.id, { prompt: 'please-ask-first' });
  return { directory, store, desk, run, question: await waitFor(() => pending(store, run.id), 'the question') };
}
async function working(name) {
  const directory = path.join(temporary(name), 'data'), release = path.join(path.dirname(directory), 'release'), { store, desk } = open(directory);
  const run = await desk.startMain({ prompt: `compare prices release=${release}` });
  await waitFor(() => said(store, run.id).includes('step one'), 'the first step');
  return { directory, release, store, desk, run };
}
const YES = { action: 'accept', content: {} };

test('an answer reaches the agent also when Rex Desk stands still right after it', async t => {
  const { store, desk, run, question } = await asking('host-still-answer');
  await standStill(t, desk, run.id, '/answer'); desk.answer(question.id, YES);
  await waitFor(() => store.get('run', run.id).state === 'finished', 'the agent to go on with the answer');
  assert.ok(said(store, run.id).includes('answer was allow'));
  await desk.shutdown(); store.close();
});

test('a message reaches the agent also when Rex Desk stands still right after it', async t => {
  const { store, desk, run, release } = await working('host-still-message');
  const still = await standStill(t, desk, run.id, '/inbox');
  await desk.say(run.id, 'one more thing');
  await waitFor(() => still.done, 'the message to leave'); await new Promise(resolve => setTimeout(resolve, 2500));
  writeFileSync(release, 'go');
  await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'the next turn to start with it');
  assert.equal(count(store, run.id, 'inbox-returned'), 1);
  await desk.shutdown(); store.close();
});

test('an answer whose "ok" got lost is sent again, and the agent has it once', async () => {
  const { store, desk, run, question } = await asking('host-mute-answer'), wire = await between(desk, run.id);
  wire.mode = 'mute'; desk.answer(question.id, YES);
  await waitFor(() => store.get('run', run.id).state === 'finished', 'the reply to finish');
  assert.equal(said(store, run.id).filter(text => text === 'answer was allow').length, 1); assert.equal(store.list('interaction').length, 1);
  wire.close(); await desk.shutdown(); store.close();
});

test('an answer stays on the list until the program has it', async () => {
  const { store, desk, run, question } = await asking('host-deaf-answer'), wire = await between(desk, run.id);
  wire.mode = 'deaf'; desk.answer(question.id, YES);
  await waitFor(() => wire.got.length, 'the first try'); await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(store.get('run', run.id).host.asks.length, 1); wire.mode = 'pass';
  await waitFor(() => store.get('run', run.id).state === 'finished', 'the reply to finish'); assert.ok(said(store, run.id).includes('answer was allow'));
  wire.close(); await desk.shutdown(); store.close();
});

test('a message whose "ok" got lost is worked on once', async () => {
  const { store, desk, run, release } = await working('host-mute-message'), wire = await between(desk, run.id);
  wire.mode = 'mute'; await desk.say(run.id, 'one more thing');
  await waitFor(() => wire.got.includes('/inbox'), 'the message to leave'); await new Promise(resolve => setTimeout(resolve, 2500));
  assert.equal(count(store, run.id, 'inbox-returned'), 0, 'the program has it, so it does not come back'); assert.deepEqual(store.get('run', run.id).host.sending, []);
  writeFileSync(release, 'go');
  await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'the next turn to start with it');
  assert.equal(count(store, run.id, 'inbox-returned'), 1);
  wire.close(); await desk.shutdown(); store.close();
});

test('after a restart a given answer is sent again, and the person is not asked twice', async () => {
  let { directory, store, desk, run, question } = await asking('host-answer-restart'); const wire = await between(desk, run.id);
  wire.mode = 'deaf'; desk.answer(question.id, YES); await waitFor(() => wire.got.length, 'the first try');
  await desk.shutdown(); store.close(); wire.mode = 'pass';
  ({ store, desk } = open(directory)); desk.reattachHosts();
  await waitFor(() => store.get('run', run.id).state === 'finished', 'the reply to finish');
  assert.ok(said(store, run.id).includes('answer was allow')); assert.equal(store.list('interaction').length, 1);
  wire.close(); await desk.shutdown(); store.close();
});

test('after a restart a message on its way is sent again', async () => {
  let { directory, store, desk, run, release } = await working('host-message-restart'); const wire = await between(desk, run.id);
  wire.mode = 'deaf'; await desk.say(run.id, 'one more thing'); await waitFor(() => wire.got.includes('/inbox'), 'the first try');
  // Closed before the failed call is back: what counts is what is written down.
  await desk.shutdown(); store.close(); wire.mode = 'pass'; const before = wire.got.length;
  ({ store, desk } = open(directory)); desk.reattachHosts();
  await waitFor(() => wire.got.length > before, 'the message to be sent again'); writeFileSync(release, 'go');
  await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'the next turn to start with it');
  wire.close(); await desk.shutdown(); store.close();
});

const kill = async pid => { process.kill(pid); await waitFor(() => !hostAlive(pid), 'the agent process to be gone'); };
test('a message the program never got comes back when that program dies', async () => {
  const { store, desk, run } = await working('host-message-dies'), { runner } = desk.live.get(run.id), post = runner.post.bind(runner), { pid } = store.get('run', run.id).host; let tried = false;
  runner.post = (route, data) => { if (route !== '/inbox') return post(route, data); tried = true; return Promise.reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })); };
  await desk.say(run.id, 'one more thing'); await waitFor(() => tried, 'the message to leave'); await kill(pid);
  await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'a new turn to start with it');
  assert.equal(count(store, run.id, 'inbox-returned'), 1);
  await desk.shutdown(); store.close();
});

test('the same when it dies while Rex Desk is closed', async () => {
  let { directory, store, desk, run } = await working('host-message-dies-closed'); const wire = await between(desk, run.id), { pid } = store.get('run', run.id).host;
  wire.mode = 'deaf'; await desk.say(run.id, 'one more thing'); await waitFor(() => wire.got.includes('/inbox'), 'the first try');
  await desk.shutdown(); store.close(); await kill(pid);
  ({ store, desk } = open(directory)); desk.reattachHosts();
  await waitFor(() => ['failed', 'interrupted'].includes(store.get('run', run.id).state), 'the turn to end');
  assert.deepEqual(store.get('run', run.id).queued, ['one more thing']);
  wire.close(); await desk.shutdown(); store.close();
});

test('after a restart the messages that were kept are read before a new one, each once', async () => {
  for (const [kept, order] of [[{ queued: ['ONE'] }, 'ONE\nTWO'], [{ followUp: 'ZERO', queued: ['ONE'] }, 'ZERO\nONE\nTWO'], [{ followUp: 'ZERO' }, 'ZERO\nTWO'], [{ followUp: 'You were cut off by a usage limit. Continue exactly where you left off.' }, 'TWO']]) {
    const { store, desk, run, release } = await working('host-restart-order'), read = []; writeFileSync(release, 'go');
    await waitFor(() => store.get('run', run.id).state === 'finished' && !desk.live.has(run.id), 'the first turn');
    store.put('run', run.id, { ...store.get('run', run.id), state: 'interrupted', error: 'Server restarted. Resume this run to continue.', ...kept });
    const resume = desk.resume.bind(desk); desk.resume = (id, options = {}) => { read.push(options.prompt); return resume(id, options); };
    await desk.say(run.id, 'TWO'); assert.equal(read.at(-1), order);
    await waitFor(() => store.get('run', run.id).state === 'finished' && !desk.live.has(run.id), 'the next turn');
    assert.deepEqual(store.get('run', run.id).queued || [], []); assert.equal(store.get('run', run.id).followUp || '', '');
    await desk.shutdown(); store.close();
  }
});

// ONE is with the program. how: what the program does with it then ('' leaves it unread in its line).
async function took(name, how = '') {
  const made = await working(name), { release, store, desk, run } = made, host = () => store.get('run', run.id).host;
  await desk.say(run.id, 'ONE'); await waitFor(() => host().held?.length, 'the program to have the message');
  // All that the program wrote so far is read, so what is left of it after a restart is the same each time.
  const readAll = () => waitFor(() => host().offset === statSync(host().journal).size, 'the journal to be read');
  if (how) writeFileSync(`${release}-hand`, how);
  if (how === 'given') await waitFor(() => host().held[0]?.given, 'the AI to be given it');
  if (how === 'read') await waitFor(() => said(store, run.id).includes('read it') && !host().held.length, 'the AI to have read it');
  if (how !== 'crash') await readAll();
  return { ...made, host };
}
for (const how of ['', 'given']) {
  const name = how ? 'was given to the AI but not read' : 'the program had';
  test(`a message that ${name} comes back when that program dies`, async () => {
    const { store, desk, run, host } = await took('host-had-dies', how); await kill(host().pid);
    await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'a new turn to start with it');
    assert.equal(count(store, run.id, 'inbox-returned'), 1);
    await desk.shutdown(); store.close();
  });
  test(`a message that ${name} comes back when that program dies while Rex Desk is closed, before a newer one`, async () => {
    let { directory, store, desk, run, host } = await took('host-had-dies-closed', how); const { pid } = host();
    await desk.shutdown(); store.close(); await kill(pid);
    ({ store, desk } = open(directory)); desk.reattachHosts();
    await waitFor(() => ['failed', 'interrupted'].includes(store.get('run', run.id).state), 'the turn to end');
    assert.deepEqual(store.get('run', run.id).queued, ['ONE']);
    const read = [], resume = desk.resume.bind(desk); desk.resume = (id, options = {}) => { read.push(options.prompt); return resume(id, options); };
    await desk.say(run.id, 'TWO'); assert.equal(read.at(-1), 'ONE\nTWO'); assert.deepEqual(store.get('run', run.id).queued, []);
    await desk.shutdown(); store.close();
  });
}
test('a message comes back when only the AI program inside dies', async () => {
  const { store, desk, run } = await took('host-had-crash', 'crash');
  await waitFor(() => said(store, run.id).filter(text => text === 'step one').length === 2, 'a new turn to start with it');
  assert.equal(count(store, run.id, 'inbox-returned'), 1);
  await desk.shutdown(); store.close();
});
test('a message the AI has read does not come back when its program dies', async () => {
  const { store, desk, run, host } = await took('host-had-read', 'read'); await kill(host().pid);
  await waitFor(() => store.get('run', run.id).state === 'failed', 'the turn to end');
  assert.equal(count(store, run.id, 'inbox-returned'), 0); assert.deepEqual(store.get('run', run.id).queued || [], []);
  await desk.shutdown(); store.close();
});
test('a message the AI was given does not come back after a stop', async () => {
  const { store, desk, run } = await took('host-had-stop', 'given'); await desk.stop(run.id);
  await waitFor(() => !desk.live.has(run.id), 'the turn to end');
  assert.equal(count(store, run.id, 'inbox-returned'), 0); assert.deepEqual(store.get('run', run.id).queued || [], []);
  await desk.shutdown(); store.close();
});

test('the turn ends when the program dies with an answer on its way', async () => {
  const { store, desk, run, question } = await asking('host-answer-dies'), wire = await between(desk, run.id);
  wire.mode = 'deaf'; desk.answer(question.id, YES); await waitFor(() => wire.got.length, 'the first try');
  await kill(store.get('run', run.id).host.pid);
  await waitFor(() => store.get('run', run.id).state === 'failed', 'the turn to end');
  assert.equal(store.get('run', run.id).host, undefined); assert.equal(pending(store, run.id), undefined);
  wire.close(); await desk.shutdown(); store.close();
});

test('a program of an older version gets a message once', async () => {
  const directory = temporary('host-old'), journal = path.join(directory, 'journal.jsonl'), sent = []; let news = 'hello'; writeFileSync(journal, '');
  const runner = new HostRunner({ run: { id: 'old' }, event: () => {}, inbox: () => { const text = news; news = ''; return text; } }, { directory, pollMs: 20 });
  runner.post = (route, data) => { sent.push(data.text); return Promise.reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })); };
  const turn = runner.attach({ pid: process.pid, journal, stateFile: `${journal}.state`, offset: 0 });
  await new Promise(resolve => setTimeout(resolve, 2500)); appendFileSync(journal, '{"type":"done"}\n'); await turn;
  assert.deepEqual(sent, ['hello']);
});

for (const second of ['also reached the program', 'never arrived']) test(`messages written while an agent ends its reply are read in the order written (the second ${second})`, async () => {
  const { store, desk, run, release } = await working('host-order'), wire = await between(desk, run.id), read = [], resume = desk.resume.bind(desk);
  desk.resume = (id, options = {}) => { read.push(options.prompt); return resume(id, options); };
  const { runner } = desk.live.get(run.id), sent = count => waitFor(() => wire.got.filter(url => url === '/inbox').length >= count && (wire.mode === 'deaf' || !runner.state.sending?.length), 'the message to leave');
  await desk.say(run.id, 'ONE'); await sent(1); if (second === 'never arrived') wire.mode = 'deaf';
  await desk.say(run.id, 'TWO'); await sent(2); writeFileSync(release, 'go');
  await waitFor(() => read.length, 'the next turn'); assert.equal(read[0], 'ONE\nTWO');
  wire.close(); await desk.shutdown(); store.close();
});
