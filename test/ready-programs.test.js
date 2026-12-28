import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temporary } from './helpers.js';

// A home of its own, so nothing of the person's Claude Code is read.
const home = temporary('ready-home'); process.env.USERPROFILE = home; process.env.HOME = home;
const config = path.join(home, '.claude'); mkdirSync(config); process.env.CLAUDE_CONFIG_DIR = config;
const { Store } = await import('../src/store.js');
const { Desk } = await import('../src/coordinator.js');
const { deliverWaitingA2a, taskView } = await import('../src/a2a.js');
const { HostRunner, hostAlive } = await import('../src/hosts.js');
const { changed, keyOf, onlyHello, readyPlaces, ReadyPrograms } = await import('../src/ready-programs.js');
const { pretendMemory } = await import('../src/free-memory.js');
const GB = 2 ** 30, sdkModule = fileURLToPath(new URL('./fixtures/fake-sdk-ready.mjs', import.meta.url));
const until = async (check, what, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 40)); } throw new Error(`Timed out waiting for ${what}`); };

async function open(t, { warmMs = 0 } = {}) {
  const base = temporary('ready'), directory = path.join(base, 'data'), starts = path.join(base, 'starts.jsonl');
  writeFileSync(starts, '');
  const store = new Store(directory), desk = new Desk(store, { root: base });
  desk.hostOptions = { sdkModule, pollMs: 40 }; desk.agents.ensureSignedIn = async () => {}; desk.mcpUrl = 'http://127.0.0.1:9/mcp';
  const account = { env: { CLAUDE_CONFIG_DIR: config, FAKE_STARTS: starts, FAKE_WARM_MS: String(warmMs) } }, real = desk.agents.environmentOn.bind(desk.agents);
  desk.agents.environmentOn = (...input) => ({ ...real(...input), ...account.env });
  desk.readyPrograms.free = () => 4 * GB;
  let closed = false; const close = async () => { if (closed) return; closed = true; await desk.shutdown(); store.close(); };
  t.after(close);
  const lines = () => readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const run = await desk.startMain({ prompt: 'first' }), id = run.id;
  desk.readyPrograms.wrote(id);
  const idle = () => store.get('run', id).state === 'finished' && !desk.live.has(id);
  const ready = () => until(() => { const item = desk.readyPrograms.items.get(id); return item?.ready && item; }, 'a ready program');
  const said = () => store.events(id, { visible: true }).filter(event => event.kind === 'agent-text').map(event => event.text);
  await until(idle, 'the first answer');
  return { store, desk, id, lines, idle, ready, said, close, account, directory, base };
}
const send = (app, text, picked = {}) => { app.desk.readyPrograms.wrote(app.id); return app.desk.say(app.id, text, picked); };

test('the second message goes into the program that waited, and that program wrote nothing into the chat before', async t => {
  const app = await open(t), before = app.store.events(app.id, {}).length, item = await app.ready();
  assert.equal(app.store.events(app.id, {}).length, before, 'the chat has nothing new');
  assert.equal(app.store.get('run', app.id).host, undefined); assert.equal(app.store.get('run', app.id).state, 'finished');
  await send(app, 'second'); await until(() => app.said().length === 2 && app.idle(), 'the second answer');
  assert.deepEqual(app.said(), ['reply from new', 'reply from ready']);
  const message = app.lines().filter(line => line.kind === 'message')[1];
  assert.equal(message.pid, item.state.pid); assert.match(message.prompt, /second/);
  const next = await app.ready(); assert.notEqual(next.state.pid, item.state.pid, 'each answer has a program of its own');
  await until(() => !hostAlive(item.state.pid), 'the used program to end');
});

test('a message that comes while the program is still starting waits for that one, not for a new one', async t => {
  const app = await open(t, { warmMs: 1500 });
  await until(() => app.desk.readyPrograms.items.get(app.id), 'a program that starts');
  await send(app, 'second'); await until(() => app.said().length === 2 && app.idle(), 'the answer');
  assert.equal(app.said()[1], 'reply from ready'); assert.equal(app.lines().filter(line => line.kind === 'start' && line.how === 'new').length, 1);
});

for (const [name, why, change] of [
  ['another model', /changed: .*model/, app => app.store.put('run', app.id, { ...app.store.get('run', app.id), model: 'claude-other-model' })],
  ['another way of working', /changed: .*permissionMode/, app => app.store.put('run', app.id, { ...app.store.get('run', app.id), permissionMode: 'manual' })],
  ['another account', /changed: .*agentEnv|the talk has changed/, app => { const other = path.join(app.base, 'other'); mkdirSync(other); app.account.env = { ...app.account.env, CLAUDE_CONFIG_DIR: other }; }],
  ['another folder', /changed: .*cwd/, app => { const other = path.join(app.base, 'folder'); mkdirSync(other); app.store.put('run', app.id, { ...app.store.get('run', app.id), cwd: other }); }],
  ['other settings of Claude Code', /changed: files$/, app => writeFileSync(path.join(app.account.env.CLAUDE_CONFIG_DIR, 'settings.json'), '{"language":"Khmer"}')],
  ['a talk that went on somewhere else', /the talk has changed/, async app => appendFileSync((await app.ready()).log, '{"more":true}\n')],
]) test(`${name}: the ready program never gets the message`, async t => {
  const app = await open(t), item = await app.ready();
  await change(app); await send(app, 'second'); await until(() => app.said().length === 2 && app.idle(), 'the answer');
  assert.equal(app.said()[1], 'reply from new');
  assert.ok(!app.lines().some(line => line.kind === 'message' && line.pid === item.state.pid));
  assert.match(app.store.events('', {}).filter(event => event.kind === 'ready-program' && /not used/.test(event.text)).at(0).text, why);
  await until(() => !hostAlive(item.state.pid), 'the program that no longer fits to end');
  assert.equal(app.desk.scope(item.token), null); assert.equal(app.desk.readyScope(item.token), null);
});

test('every part a program was started with counts, and only the token does not', async () => {
  const cwd = temporary('ready-key'), folder = temporary('ready-config');
  const base = { run: { id: 'r', provider: 'claude', sessionId: 's', permissionMode: 'default', effort: 'high' }, cwd, model: 'm', token: 'one', gateway: true, guard: { data: 'x' }, mcpOff: ['a'], teamHooks: { Stop: [] }, agentEnv: { CLAUDE_CONFIG_DIR: folder, KEY: '1' }, extraMcp: { shop: { url: 'http://a', headers: { Authorization: 'one' } } } };
  const key = await keyOf(base);
  assert.deepEqual(await keyOf({ ...base, token: 'two', extraMcp: { shop: { url: 'http://a', headers: { Authorization: 'two' } } }, run: { ...base.run, followUp: 'words', state: 'queued' } }), key);
  for (const [name, other] of Object.entries({ session: { run: { ...base.run, sessionId: 't' } }, effort: { run: { ...base.run, effort: 'low' } }, mode: { run: { ...base.run, permissionMode: 'plan' } }, model: { model: 'n' }, folder: { cwd: folder }, off: { mcpOff: [] }, hooks: { teamHooks: {} }, guard: { guard: {} }, gateway: { gateway: false }, env: { agentEnv: { ...base.agentEnv, KEY: '2' } }, server: { extraMcp: { shop: { url: 'http://b' } } }, servers: { extraMcp: {} } })) assert.equal(changed(key, await keyOf({ ...base, ...other })).length, 1, name);
  const night = Date.now() + 24 * 3600000, real = Date;
  globalThis.Date = class extends real { constructor(...input) { super(...(input.length ? input : [night])); } }; try { assert.deepEqual(changed(key, await keyOf(base)), ['day']); } finally { globalThis.Date = real; }
  for (const file of ['CLAUDE.md', '.mcp.json']) { const was = await keyOf(base); writeFileSync(path.join(cwd, file), '{}'); assert.deepEqual(changed(was, await keyOf(base)), ['files'], file); }
});

test('a rule, skill, helper, command or taken-in file that is changed in its place counts, and nothing else in a skill does', async () => {
  const cwd = temporary('ready-files'), folder = temporary('ready-config'), other = temporary('ready-elsewhere');
  const base = { run: { id: 'r', provider: 'claude', sessionId: 's' }, cwd, agentEnv: { CLAUDE_CONFIG_DIR: folder } };
  const put = (name, text) => { mkdirSync(path.dirname(name), { recursive: true }); writeFileSync(name, text); };
  put(path.join(folder, 'CLAUDE.md'), `Base.\n@extra.md and @${other}/far.md\n- @~/of-home.md\n`); put(path.join(folder, 'skills', 'x', 'notes.md'), 'one');
  const files = [...['rules/a.md', 'rules/deep/er/b.md', 'skills/x/SKILL.md', 'skills/group/y/SKILL.md', 'agents/h.md', 'agents/team/i.md', 'commands/c.md', 'commands/d/e.md', 'extra.md', 'inner/second.md', 'inner/by-rule.md'].map(name => path.join(folder, name)), ...['.claude/rules/p.md', '.claude/skills/z/SKILL.md', 'CLAUDE.local.md'].map(name => path.join(cwd, name)), path.join(other, 'far.md'), path.join(home, 'of-home.md')];
  for (const name of files) put(name, 'one');
  put(path.join(folder, 'extra.md'), 'See @inner/second.md'); put(path.join(folder, 'inner', 'second.md'), 'Back to @../extra.md'); put(path.join(folder, 'rules', 'a.md'), '@../inner/by-rule.md');
  const missed = [];
  for (const name of files) { const was = await keyOf(base); appendFileSync(name, ' two'); if (changed(was, await keyOf(base)).join() !== 'files') missed.push(name); }
  assert.deepEqual(missed, []);
  const was = await keyOf(base); appendFileSync(path.join(folder, 'skills', 'x', 'notes.md'), 'two'); assert.deepEqual(changed(was, await keyOf(base)), []);
  put(path.join(folder, 'rules', 'deep', 'new.md'), 'new'); assert.deepEqual(changed(was, await keyOf(base)), ['files'], 'a new file');
});

for (const how of ['ready', 'new']) test(`a long message in Khmer and Korean arrives letter by letter (${how} program)`, async t => {
  const app = await open(t), long = 'សួស្តី 안녕하세요 '.repeat(12000); await app.ready();
  if (how === 'new') { app.desk.readyPrograms.pausedUntil = Date.now() + 60000; app.desk.readyPrograms.dropAll('test'); }
  await send(app, long); await until(() => app.said().length === 2 && app.idle(), 'the answer');
  const got = app.lines().filter(line => line.kind === 'message')[1];
  assert.equal(got.how, how); assert.ok(!got.prompt.includes('\uFFFD')); assert.ok(got.prompt.includes(long.trim()));
});

test('a message, an added message and an answer keep their letters on the way into a running program', async t => {
  const directory = temporary('ready-letters'), starts = path.join(directory, 'starts.jsonl'), long = '안녕ស្តី'.repeat(20000);
  const host = new HostRunner({ run: { id: 'r', provider: 'claude' }, cwd: directory, token: 't', mcpUrl: 'http://127.0.0.1:9/mcp', agentEnv: { ...process.env, CLAUDE_CONFIG_DIR: directory, FAKE_STARTS: starts }, extraMcp: {} }, { directory: path.join(directory, 'runs'), sdkModule });
  const state = host.prepare({ limitMs: 60000, serverPid: process.pid }); await until(() => host.readyAt(), 'it to be ready');
  t.after(async () => { try { process.kill(state.pid); } catch { /* it has ended */ } await until(() => !hostAlive(state.pid), 'it to end'); });
  await host.post('/inbox', { text: long }); await host.post('/go', { id: 'r', prompt: 'hello', options: {} });
  const unread = await until(() => existsSync(state.journal) && readFileSync(state.journal, 'utf8').split('\n').find(line => line.includes('"unread"') && line.endsWith('}')), 'what was not read');
  assert.equal(JSON.parse(unread).text, long);
});

test('before its turn the token of a ready program does nothing, and after it was thrown away never again', async t => {
  const app = await open(t), item = await app.ready();
  assert.equal(app.desk.scope(item.token), null); assert.equal(app.desk.readyScope(item.token).runId, app.id);
  for (const method of ['initialize', 'notifications/initialized', 'tools/list', 'ping']) assert.ok(onlyHello('POST', { method }), method);
  for (const body of [{ method: 'tools/call' }, { method: 'resources/read' }, { method: 'prompts/get' }, [{ method: 'ping' }, { method: 'tools/call' }], {}, undefined]) assert.ok(!onlyHello('POST', body), JSON.stringify(body));
  app.desk.readyPrograms.drop(app.id, 'test');
  assert.equal(app.desk.readyScope(item.token), null); assert.equal(app.desk.scope(item.token), null);
  await until(() => !hostAlive(item.state.pid), 'the program to end');
});

test('over the wire a ready program can say hello and list tools, and is refused every step', async t => {
  const { createApp } = await import('../src/server.js');
  const app = await createApp({ dataDirectory: temporary('ready-wire'), port: 0, runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) }); t.after(() => app.close());
  app.store.put('run', 'chat', { id: 'chat', role: 'coordinator', main: true, state: 'finished', createdAt: new Date().toISOString() });
  app.desk.readyPrograms.tokens.set('ready-token', 'chat');
  let session = '';
  const post = async body => { const response = await fetch(`${app.address}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer ready-token', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) }); session ||= response.headers.get('mcp-session-id') || ''; return { status: response.status, text: await response.text() }; };
  assert.equal((await post({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).status, 200);
  await post({ method: 'notifications/initialized' });
  assert.match((await post({ id: 2, method: 'tools/list' })).text, /desk_message/);
  const call = { id: 3, method: 'tools/call', params: { name: 'desk_message', arguments: { text: 'hello' } } };
  assert.equal((await post(call)).status, 401); assert.equal(app.store.events('chat', { visible: true }).length, 0);
  assert.equal((await fetch(`${app.address}/mcp-step`, { method: 'POST', headers: { Authorization: 'Bearer ready-token', 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  app.desk.readyPrograms.tokens.delete('ready-token'); app.desk.keepToken('ready-token', 'chat');
  assert.equal((await post(call)).status, 200, 'the same connection works once the turn has begun');
});

test('Stop in the first second ends the turn, and no other program starts for it', async t => {
  const app = await open(t), item = await app.ready();
  await send(app, `wait release=${path.join(app.base, 'never')}`);
  await until(() => app.desk.live.get(app.id)?.runner, 'the turn'); await app.desk.stop(app.id);
  await until(() => !app.desk.live.has(app.id), 'the turn to end');
  assert.equal(app.store.get('run', app.id).state, 'stopped');
  await until(() => !hostAlive(item.state.pid), 'the program to end');
  assert.equal(app.lines().filter(line => line.kind === 'start' && line.how === 'new').length, 1);
});

test('two messages at once: one turn starts, and both are read', async t => {
  const app = await open(t); await app.ready();
  await Promise.all([send(app, 'second'), send(app, 'third')]);
  await until(() => { const words = app.lines().filter(line => line.kind === 'message').map(line => line.prompt).join('\n'); return /second/.test(words) && /third/.test(words) && app.idle(); }, 'both to be read');
  const messages = app.lines().filter(line => line.kind === 'message').slice(1);
  for (const word of ['second', 'third']) assert.equal(messages.filter(line => line.prompt.includes(word)).length, 1, `${word} is read once`);
  assert.equal(new Set(messages.map(line => line.pid)).size, messages.length, 'no program got two turns');
});

test('a ready program that has died does not cost the answer', async t => {
  const app = await open(t), item = await app.ready();
  process.kill(item.state.pid, 'SIGKILL'); await until(() => !hostAlive(item.state.pid), 'it to die');
  await send(app, 'second'); await until(() => app.said().length === 2 && app.idle(), 'the answer');
  assert.equal(app.said()[1], 'reply from new');
});

test('closing Rex Desk leaves no ready program and no file of it', async t => {
  const app = await open(t), item = await app.ready();
  await app.close();
  assert.ok(!hostAlive(item.state.pid)); assert.ok(!existsSync(item.state.journal)); assert.ok(!existsSync(item.state.stateFile));
});

test('a ready program ends by itself: after its time, and when Rex Desk is gone without a word', async () => {
  const directory = temporary('ready-alone'), starts = path.join(directory, 'starts.jsonl');
  const make = more => { const host = new HostRunner({ run: { id: 'r', provider: 'claude' }, cwd: directory, token: 't', mcpUrl: 'http://127.0.0.1:9/mcp', agentEnv: { ...process.env, CLAUDE_CONFIG_DIR: directory, FAKE_STARTS: starts }, extraMcp: {} }, { directory: path.join(directory, 'runs'), sdkModule }); return host.prepare({ limitMs: 60000, serverPid: process.pid, ...more }); };
  const desk = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const late = make({ limitMs: 1500 }), left = make({ serverPid: desk.pid }), stays = new HostRunner({ run: { id: 's', provider: 'claude' }, cwd: directory, token: 't', mcpUrl: 'http://127.0.0.1:9/mcp', agentEnv: { ...process.env, CLAUDE_CONFIG_DIR: directory, FAKE_STARTS: starts }, extraMcp: {} }, { directory: path.join(directory, 'runs'), sdkModule });
  stays.prepare({ limitMs: 60000, serverPid: process.pid }); await until(() => stays.readyAt(), 'the third to be ready');
  desk.kill('SIGKILL');
  await until(() => !hostAlive(late.pid) && !hostAlive(left.pid), 'both to end');
  assert.ok(hostAlive(stays.state.pid), 'one that is still wanted stays');
  await stays.post('/stop'); await until(() => !hostAlive(stays.state.pid), 'the last to end');
  assert.deepEqual(readdirSync(path.join(directory, 'runs')), []);
});

test('none for a clone, a room, a locked talk or another AI, and none when memory is short', async t => {
  const app = await open(t), run = app.store.get('run', app.id), programs = app.desk.readyPrograms;
  assert.ok(programs.allowed(run));
  for (const other of [{ provider: 'codex' }, { provider: 'gemini' }, { locked: true }, { sealed: true }, { roomAgent: 'a' }, { inApp: { on: true } }, { role: 'worker' }, { main: false }, { model: 'local:x/y' }]) assert.ok(!programs.allowed({ ...run, ...other }), JSON.stringify(other));
  const agent = app.desk.specialists.create({ name: 'Copy', purpose: 'Tests' }); app.store.put('specialist', agent.id, { ...app.store.get('specialist', agent.id), runId: 'c', shadowOf: 'x' });
  assert.ok(!programs.allowed({ id: 'c', role: 'specialist', specialistId: agent.id, provider: 'claude' }));
  assert.deepEqual([1, 2, 7].map(gb => readyPlaces(gb * GB)), [0, 1, 2]);
  const item = await app.ready(); programs.free = () => GB; await programs.tick();
  assert.equal(programs.items.size, 0); await until(() => !hostAlive(item.state.pid), 'it to end');
  await programs.make(app.id); assert.equal(programs.items.size, 0);
});

test('two ready programs become one when less than 6 GB are free, the older one ends, and one whose turn begins is left alone', async t => {
  const app = await open(t), item = await app.ready(), programs = app.desk.readyPrograms, dropped = [];
  const { quiet, allowed } = programs, get = app.store.get, drop = programs.drop;
  Object.assign(programs, { quiet: () => true, allowed: () => true, drop(runId, reason) { dropped.push([runId, reason]); this.items.delete(runId); } });
  app.store.get = function (kind, id) { return get.call(this, kind, id === 'newer' ? app.id : id); };
  try {
    programs.items.set('newer', item); programs.free = () => 7 * GB; await programs.tick(); assert.deepEqual(dropped, []);
    programs.free = () => 2 * GB; await programs.tick(); assert.deepEqual(dropped, [[app.id, 'memory is short']]); assert.deepEqual([...programs.items.keys()], ['newer']);
    dropped.length = 0; programs.items.clear(); programs.items.set(app.id, item); programs.quiet = () => false;
    app.desk.live.set(app.id, {}); await programs.tick(); assert.deepEqual(dropped, [], 'its turn is beginning');
    app.desk.live.delete(app.id); await programs.tick(); assert.deepEqual(dropped, [[app.id, 'the chat has changed']]);
  } finally { app.desk.live.delete(app.id); Object.assign(programs, { quiet, allowed, drop }); app.store.get = get; programs.items.clear(); programs.items.set(app.id, item); }
});

test('a Mac that keeps 300 MB empty and can give 6 GB makes the next answer ready, a full one and a Windows computer with 300 MB do not', async t => {
  const app = await open(t), programs = app.desk.readyPrograms, own = new ReadyPrograms(app.desk), low = 300 * 2 ** 20; clearInterval(own.timer); t.after(() => pretendMemory());
  await app.ready(); programs.free = own.free;
  for (const computer of [{ platform: 'darwin', empty: low, giveable: 400 * 2 ** 20 }, { platform: 'win32', empty: low, giveable: 6 * GB }]) {
    pretendMemory(computer); await programs.tick(); assert.equal(programs.items.size, 0, 'the one that waits ends'); await programs.make(app.id); assert.equal(programs.items.size, 0, computer.platform);
    pretendMemory({ platform: 'darwin', empty: low, giveable: 6 * GB }); await programs.make(app.id); await app.ready(); await programs.tick(); assert.equal(programs.items.size, 1, 'it stays');
  }
});

test('an account whose sign-in has ended gets no ready program, and the one that waited is thrown away', async t => {
  const app = await open(t), item = await app.ready(), programs = app.desk.readyPrograms, folder = app.account.env.CLAUDE_CONFIG_DIR;
  app.desk.agents.markEnded('claude', folder); programs.signInEnded();
  assert.equal(programs.items.size, 0); await until(() => !hostAlive(item.state.pid), 'it to end');
  await programs.make(app.id); assert.equal(programs.items.size, 0); assert.equal(app.lines().filter(line => line.how === 'ready').length, 1, 'none is started on it');
  app.desk.agents.clearEnded('claude', folder); await programs.make(app.id); const next = await app.ready(); assert.notEqual(next.state.pid, item.state.pid, 'after a new sign-in there is one again');
  // Another chat finds out while this one's program waits: also the turn itself never takes it.
  app.desk.agents.markEnded('claude', folder); assert.equal(await programs.take(app.id, next.host.options), null); await until(() => !hostAlive(next.state.pid), 'that one to end');
});

test('after midnight the program of yesterday ends and a new one is made', async t => {
  const app = await open(t), item = await app.ready();
  item.key = { ...item.key, day: 'yesterday' }; await app.desk.readyPrograms.tick();
  const next = await until(() => { const now = app.desk.readyPrograms.items.get(app.id); return now !== item && now?.ready && now; }, 'the one of today');
  assert.notEqual(next.state.pid, item.state.pid); await until(() => !hostAlive(item.state.pid), 'the old one to end');
});

test('an update that waits for another working agent leaves the ready program alone', async t => {
  const app = await open(t), item = await app.ready();
  app.store.put('run', 'other', { id: 'other', role: 'worker', provider: 'claude', state: 'running', createdAt: new Date().toISOString() });
  app.desk.live.set('other', { controller: new AbortController() });
  try { assert.equal(app.desk.cliBusy('claude'), true); assert.equal(app.desk.readyPrograms.items.get(app.id), item); assert.equal(app.desk.readyPrograms.pausedUntil, 0); } finally { app.desk.live.delete('other'); }
});

test('the bridge refuses a key it does not know before it reads what was sent', async t => {
  const { createApp } = await import('../src/server.js');
  const app = await createApp({ dataDirectory: temporary('ready-bridge'), port: 0, runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) }); t.after(() => app.close());
  const { hostname, port } = new URL(app.address);
  const status = await new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, path: '/mcp-signed/shop', method: 'POST', headers: { Authorization: 'Bearer nobody', 'Content-Type': 'application/json', 'Content-Length': 1000000 } }, response => { resolve(response.statusCode); request.destroy(); });
    request.setTimeout(5000, () => { reject(new Error('It waits for the whole message first.')); request.destroy(); }); request.on('error', reject); request.write('{');
  });
  assert.equal(status, 401);
});

test('an update of Claude Code waits until the ready program is gone', async t => {
  const app = await open(t), item = await app.ready();
  assert.equal(app.desk.cliBusy('claude'), true); await until(() => !hostAlive(item.state.pid), 'it to end');
  await until(() => !app.desk.readyPrograms.ending.size, 'the end to be noted');
  assert.equal(app.desk.cliBusy('claude'), false); await app.desk.readyPrograms.make(app.id); assert.equal(app.desk.readyPrograms.items.size, 0, 'and none is made meanwhile');
});

// Opens the same data again, as the Rex Desk that starts after this one is gone.
async function again(t, app, id = app.id) {
  const directory = path.join(app.base, 'again'); cpSync(app.directory, directory, { recursive: true });
  const store = new Store(directory), desk = new Desk(store, { root: app.base });
  desk.hostOptions = { sdkModule, pollMs: 40 }; desk.agents.ensureSignedIn = async () => {}; desk.mcpUrl = 'http://127.0.0.1:9/mcp';
  const real = desk.agents.environmentOn.bind(desk.agents); desk.agents.environmentOn = (...input) => ({ ...real(...input), ...app.account.env });
  t.after(async () => { await desk.shutdown(); store.close(); });
  desk.reattachHosts(); await desk.resumeInterrupted();
  await until(() => !desk.live.has(id) && store.get('run', id).state === 'finished', 'the answer after the start');
  return { store, desk };
}
const ASK = 'PLEASE-ANSWER-THIS', asked = app => app.lines().filter(line => line.kind === 'message' && line.prompt.includes(ASK));
const nudged = app => app.lines().some(line => line.kind === 'message' && /restarted while you were working/.test(line.prompt));
// Holds every call to a program back, as when Rex Desk ends before it is made.
function holdCalls(t) { const real = HostRunner.prototype.port, held = { calls: 0, free() { HostRunner.prototype.port = real; } }; HostRunner.prototype.port = function () { held.calls++; return new Promise(() => {}); }; t.after(held.free); return held; }

for (const how of ['ready', 'new']) test(`Rex Desk is gone before the message reached the program (${how}): it is worked on once after the start`, async t => {
  const app = await open(t, { warmMs: 300 });
  if (how === 'new') { app.desk.readyPrograms.pausedUntil = Date.now() + 1e6; app.desk.readyPrograms.dropAll('test'); } else await until(() => app.desk.readyPrograms.items.get(app.id), 'a program that starts');
  const held = holdCalls(t); app.store.put('delivery', 'd1', { id: 'd1', agentId: 'main', text: ASK, state: 'waiting', runId: '' });
  await send(app, ASK); await until(() => how === 'new' ? app.store.get('run', app.id).host?.pid : held.calls, 'the moment');
  const { pid, message } = app.store.get('run', app.id).host; held.free();
  if (how === 'ready') { process.kill(pid, 'SIGKILL'); await until(() => !hostAlive(pid), 'the program to end'); }
  // The first Rex Desk is gone: it follows nothing any more, and clears nothing.
  else app.desk.live.get(app.id).runner.detach();
  const next = await again(t, app);
  assert.equal(asked(app).length, 1, 'read once'); assert.ok(!nudged(app)); assert.notEqual(next.store.get('delivery', 'd1')?.state, 'lost', 'what sent it does not send it again');
  if (how === 'ready') assert.ok(!existsSync(message), 'nothing is left beside the program');
});

// Rex Desk ended because the agent's program was not there: nobody has read the message, and only its file is left.
for (const who of ['the person', 'another agent', 'an outside agent', 'the person, as the first message']) test(`the program of the agent was not there and Rex Desk ended: a message from ${who} is given once after the start`, { timeout: 60000 }, async t => {
  const app = await open(t), { desk, store } = app, first = who.endsWith('first message'); desk.readyPrograms.pausedUntil = Date.now() + 1e6; desk.readyPrograms.dropAll('test');
  const worker = desk.specialists.create({ name: 'Dev', purpose: 'Builds' }), workerRun = () => store.get('specialist', worker.id).runId;
  if (who === 'another agent') { await desk.specialistTurn(worker.id, { prompt: 'hello' }); await until(() => store.get('run', workerRun())?.state === 'finished' && !desk.live.has(workerRun()), 'its first answer'); }
  desk.hostOptions.spawner = () => ({ on() {}, unref() {} });
  if (who === 'the person') await send(app, ASK);
  else if (first) await desk.specialistTurn(worker.id, { prompt: ASK });
  else if (who === 'another agent') await desk.team.delegate(app.id, { agent: 'Dev', task: ASK, title: 'Shop' });
  else { store.put('a2a-task', 'a1', { id: 'a1', contextId: 'c', agentId: 'main', agentName: 'Rex Agent', from: 'Design', text: ASK, waiting: true, createdAt: new Date().toISOString() }); await deliverWaitingA2a(desk); }
  const runId = first || who === 'another agent' ? workerRun() : app.id, { journal } = await until(() => store.get('run', runId).host, 'the start');
  assert.equal(asked(app).length, 0);
  const next = await again(t, app, runId); if (who === 'an outside agent') { await until(() => asked(app).length, 'its own turn'); await until(() => !next.desk.live.has(runId), 'its end'); }
  assert.equal(asked(app).length, 1, 'read once'); if (!first && who !== 'an outside agent') assert.ok(!nudged(app), 'and not only told to go on');
  if (who === 'another agent') assert.deepEqual(next.store.list('team-task').map(item => [item.state, item.answer]), [['done', 'reply from new']], 'who gave the work gets the answer');
  if (who === 'an outside agent') assert.equal(taskView(next.desk, next.store.get('a2a-task', 'a1')).status.state, 'completed');
  assert.deepEqual(readdirSync(path.dirname(journal)).filter(name => name.startsWith(path.basename(journal, '.jsonl'))), [], 'nothing of the first try is left');
});

test('no agent can start: the message of the person stays and is given with the next one, and an agent that sent work is told', { timeout: 60000 }, async t => {
  const app = await open(t), { desk, store } = app, gone = path.join(app.base, 'agent-host.js'); desk.readyPrograms.pausedUntil = Date.now() + 1e6; desk.readyPrograms.dropAll('test');
  const worker = desk.specialists.create({ name: 'Dev', purpose: 'Builds' }), workerRun = () => store.get('run', store.get('specialist', worker.id).runId), rest = id => !desk.live.has(id) && ['finished', 'failed'].includes(store.get('run', id).state);
  await desk.specialistTurn(worker.id, { prompt: 'hello' }); await until(() => workerRun() && rest(workerRun().id), 'its first answer');
  desk.hostOptions.script = gone; await send(app, ASK); await until(() => store.get('run', app.id).state === 'failed' && !desk.live.has(app.id), 'the failure');
  const errors = id => store.events(id, { visible: true }).filter(event => event.kind === 'error').map(event => event.message);
  assert.equal(errors(app.id).length, 1, 'told once'); assert.match(errors(app.id)[0], /agent-host\.js is missing.*Your message is kept/); assert.deepEqual(store.get('run', app.id).queued, [ASK]);
  await desk.team.delegate(app.id, { agent: 'Dev', task: 'Fix the shop', title: 'Shop' }); await until(() => store.list('team-task')[0]?.state === 'failed', 'the sender to hear of it');
  assert.match(store.list('team-task')[0].answer, /agent-host\.js is missing.*did not read the message/); assert.ok(!workerRun().queued?.length, 'it is not done later behind its back');
  delete desk.hostOptions.script; await until(() => rest(app.id), 'a free chat'); await send(app, 'and this too');
  await until(() => asked(app).length && app.lines().some(line => line.kind === 'message' && line.prompt.includes('and this too')) && rest(app.id), 'both to be read'); assert.equal(asked(app).length, 1); assert.ok(!store.get('run', app.id).queued?.length);
});

// A program that starts, and ends its turn with this error.
const failing = (app, message) => { const file = path.join(app.base, 'failing.cjs'); writeFileSync(file, `const fs = require('fs'), spec = JSON.parse(fs.readFileSync(process.argv[2])); fs.unlinkSync(process.argv[2]); fs.writeFileSync(spec.stateFile, JSON.stringify({ pid: process.pid, port: 1 })); fs.appendFileSync(spec.journal, JSON.stringify({ seq: 1, type: 'error', message: ${JSON.stringify(message)} }) + '\\n');`); return file; };
const outage = async t => {
  const app = await open(t), { desk, store } = app; desk.readyPrograms.pausedUntil = Date.now() + 1e6; desk.readyPrograms.dropAll('test');
  const errors = () => store.events(app.id, { visible: true }).filter(event => event.kind === 'error').map(event => event.message), over = () => until(() => !desk.live.has(app.id) && ['finished', 'failed'].includes(store.get('run', app.id).state), 'the end of the turn');
  const missing = async text => { const before = errors().length; desk.hostOptions.script = path.join(app.base, 'agent-host.js'); await send(app, text); await until(() => errors().length > before, 'the failure'); await over(); assert.match(errors().at(-1), /agent-host\.js is missing.*Your message is kept/); };
  // The words in the order they were read, after the program is back.
  const read = async (last, words) => { delete desk.hostOptions.script; await send(app, last); const found = () => app.lines().filter(line => line.kind === 'message').flatMap(line => line.prompt.match(new RegExp(words.join('|'), 'g')) || []); await until(() => words.every(word => found().includes(word)), `all of ${words}, read: ${found()}`); await over(); return found(); };
  return { ...app, errors, over, missing, read, kept: () => store.get('run', app.id).queued };
};

test('a message written while the program is missing is kept, also when a queued one failed twice before it', { timeout: 60000 }, async t => {
  const app = await outage(t); app.desk.hostOptions.script = failing(app, 'the network broke');
  app.desk.wake(app.id, 'OLD-ONE'); await until(() => app.errors().length === 2, 'both failures'); await app.over();
  await app.missing('NEW-ONE'); assert.deepEqual(app.kept(), ['NEW-ONE']);
  assert.deepEqual(await app.read('LAST-ONE', ['NEW-ONE', 'LAST-ONE']), ['NEW-ONE', 'LAST-ONE'], 'each once, in the order written');
});

test('a message written while the program is missing is kept, also after a queued one met a usage limit', { timeout: 60000 }, async t => {
  const app = await outage(t); app.desk.hostOptions.script = failing(app, 'Claude AI usage limit reached|4102444800');
  app.desk.wake(app.id, 'OLD-ONE'); await until(() => app.store.get('run', app.id).resumeAt, 'the wait for the limit'); await app.over();
  await app.missing('NEW-ONE'); assert.deepEqual(app.kept(), ['NEW-ONE']);
  assert.deepEqual(await app.read('LAST-ONE', ['NEW-ONE', 'LAST-ONE']), ['NEW-ONE', 'LAST-ONE'], 'each once, in the order written');
});

test('several messages of one outage are read in the order they were written', { timeout: 60000 }, async t => {
  const app = await outage(t); for (const text of ['NO-1', 'NO-2', 'NO-3']) await app.missing(text);
  assert.deepEqual(app.kept(), ['NO-1', 'NO-2', 'NO-3']);
  assert.deepEqual(await app.read('LAST-ONE', ['NO-1', 'NO-2', 'NO-3', 'LAST-ONE']), ['NO-1', 'NO-2', 'NO-3', 'LAST-ONE'], 'each once, and the one that got through last');
  const said = app.store.events(app.id, { visible: true }).filter(event => event.kind === 'human-message').map(event => event.text); assert.equal(said.filter(text => text === 'LAST-ONE').length, 1, 'and it stands in the chat once');
});

test('a queued batch whose program is missing goes back whole, in front of what came later', { timeout: 60000 }, async t => {
  const app = await outage(t), { desk, store, id } = app; desk.hostOptions.script = path.join(app.base, 'agent-host.js');
  store.put('run', id, { ...store.get('run', id), queued: ['NO-1'] }); desk.wake(id, 'NO-2'); await until(() => app.errors().length, 'the failure'); await app.over();
  assert.deepEqual(app.kept(), ['NO-1', 'NO-2']); await app.missing('NO-3'); assert.deepEqual(app.kept(), ['NO-1', 'NO-2', 'NO-3']);
});

for (const how of ['ready', 'new']) test(`Rex Desk closes while the ready program is compared (${how}): the turn is written down and followed after the start`, async t => {
  const app = await open(t); await app.ready(); if (how === 'new') app.desk.readyPrograms.dropAll('test');
  await send(app, ASK); await until(() => app.desk.live.get(app.id)?.runner, 'the turn');
  app.desk.closed = true; await app.desk.shutdown();
  // On a quick computer the answer is there before Rex Desk has closed.
  const closed = app.store.get('run', app.id); assert.ok(closed.host?.pid || closed.state === 'finished', 'the program is written down');
  const next = await again(t, app);
  assert.equal(asked(app).length, 1, 'read once'); assert.ok(!nudged(app), 'and nobody is asked twice');
  assert.equal(next.store.events(app.id, { visible: true }).filter(event => event.kind === 'agent-text').length, 2);
});

test('Rex Desk ends in the middle of comparing, or cannot wait for it any longer: the message is still in the chat and is sent after the start', async t => {
  const app = await open(t); await app.ready(); app.desk.readyPrograms.take = () => new Promise(done => { setTimeout(() => done(null), 1500); });
  const wait = app.desk.startsWritten.bind(app.desk); app.desk.startsWritten = () => wait(200);
  await send(app, ASK); await until(() => app.desk.live.get(app.id)?.runner, 'the turn');
  await app.desk.shutdown(); assert.equal(app.store.get('run', app.id).host, undefined);
  await again(t, app); await new Promise(done => setTimeout(done, 1500));
  assert.equal(asked(app).length, 1, 'once, also when the old one gets its answer late'); assert.ok(!nudged(app));
});

test('a ready program whose Rex Desk is gone looks for a message before it ends, and works on it once', async t => {
  const directory = temporary('ready-alone'), starts = path.join(directory, 'starts.jsonl'), told = []; writeFileSync(starts, '');
  const desk = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); t.after(() => desk.kill());
  const make = () => new HostRunner({ run: { id: 'r', provider: 'claude' }, cwd: directory, token: 't', mcpUrl: 'http://127.0.0.1:9/mcp', agentEnv: { ...process.env, CLAUDE_CONFIG_DIR: directory, FAKE_STARTS: starts }, extraMcp: {}, event: (kind, data) => { if (kind === 'agent-text') told.push(data.text); } }, { directory: path.join(directory, 'runs'), sdkModule, pollMs: 40 });
  const waiting = make(), state = waiting.prepare({ limitMs: 60000, serverPid: desk.pid }); await until(() => waiting.readyAt(), 'it to be ready');
  const held = holdCalls(t), first = make(); let used = false; first.ready = { state, begin() {}, used() { used = true; }, failed() {} };
  void first.start(ASK); assert.ok(existsSync(state.message), 'the message is beside the program before the call'); first.detach(); desk.kill(); held.free();
  await make().attach(first.state);
  assert.deepEqual(told, ['reply from ready']); assert.equal(used, false);
  assert.equal(readFileSync(starts, 'utf8').split('\n').filter(line => line.includes('"message"')).length, 1);
  await until(() => !hostAlive(state.pid), 'it to end'); assert.deepEqual(readdirSync(path.join(directory, 'runs')), [], 'nothing is left');
});

test('a message that was stopped before it reached the program is not taken up again', async t => {
  const app = await open(t); await app.ready(); const held = holdCalls(t);
  await send(app, ASK); await until(() => held.calls, 'the call'); const { message } = app.store.get('run', app.id).host; assert.ok(existsSync(message));
  void app.desk.stop(app.id).catch(() => {}); await until(() => !existsSync(message), 'the message to be taken away'); held.free();
  assert.equal(asked(app).length, 0); process.kill(app.store.get('run', app.id).host.pid);
});
