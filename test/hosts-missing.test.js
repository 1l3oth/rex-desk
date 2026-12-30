// A file of ours that is gone, or a start that Windows refuses: no crash, a plain word that names the file, and the message is kept. Made-up agents only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { HostRunner, OWN_PROGRAMS } from '../src/hosts.js';
import { AiUsage } from '../src/ai-usage/desk.js';
import { WindowsWorker } from '../src/computer.js';
import { Storage } from '../src/storage.js';
import { temporary } from './helpers.js';

const root = fileURLToPath(new URL('..', import.meta.url)), sdkModule = fileURLToPath(new URL('./fixtures/fake-sdk.mjs', import.meta.url));
const HOST = new URL('../src/agent-host.js', import.meta.url), NODE = path.basename(process.execPath);
const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const until = async (check, what, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(30)) { const value = check(); if (value) return value; }
  throw new Error(`Timed out waiting for ${what}`);
};
const put = (file, text = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
// Tests may run while others use a lot of the drive: a hard link is the same program without its 80 MB.
const program = file => {
  if (existsSync(file)) return;
  mkdirSync(path.dirname(file), { recursive: true }); try { linkSync(process.execPath, file); } catch { copyFileSync(process.execPath, file); }
};

// A version of Rex Desk whose agent program is the real one, reached through one line.
function versionOf(directory, host = `await import(${JSON.stringify(HOST.href)});`) {
  const src = path.join(directory, 'app', 'src'), place = { node: path.join(directory, NODE), script: path.join(src, 'agent-host.js') };
  program(place.node); put(path.join(directory, 'app', 'package.json'), '{"type":"module"}'); put(place.script, host);
  return { src, place };
}
function open(t, place = {}) {
  const directory = path.join(temporary('missing-desk'), 'data'), store = new Store(directory), desk = new Desk(store, { root, memoryDirectory: temporary('missing-memory') });
  desk.hostOptions = { sdkModule, pollMs: 50, ...place }; desk.agents.ensureSignedIn = async () => {}; desk.mcpUrl = 'http://127.0.0.1:9/mcp';
  t.after(async () => { await desk.shutdown(); store.close(); });
  const release = path.join(path.dirname(directory), 'release'); writeFileSync(release, 'go');
  const ask = async () => {
    const { id } = await desk.startMain({ prompt: `compare prices release=${release}` });
    return until(() => ['finished', 'failed'].includes(store.get('run', id).state) && store.get('run', id), 'the turn to end');
  };
  return { store, desk, ask };
}
const runner = (place = {}, options = {}) => new HostRunner({ run: { id: 'r' }, event() {}, requeue() {}, ...options }, { directory: temporary('missing-runs'), pollMs: 20, ...place });
const counted = starts => (node, args, options) => { starts.push([node, args[0]]); return spawn(node, args, options); };
// An agent program that ends at once with these lines in its journal.
const says = (...lines) => `import { appendFileSync, readFileSync } from 'node:fs'; const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const line of ${JSON.stringify(lines)}) appendFileSync(spec.journal, JSON.stringify(line) + '\\n');`;

for (const [what, damage] of [
  ['the program', ({ place }) => { rmSync(place.node); return place.node; }],
  ['the agent file', ({ place }) => { rmSync(place.script); return place.script; }],
  ['a part of the agent', ({ place, src }) => { writeFileSync(place.script, readFileSync(HOST)); return path.join(src, 'runners.js'); }],
]) test(`${what} is gone: the chat names the file, keeps the message, and works again when the file is back`, { timeout: 60000 }, async t => {
  const folder = temporary('version'), version = versionOf(folder), lost = damage(version), given = [];
  const spawner = (node, args, options) => { given.push(JSON.parse(readFileSync(args[1], 'utf8')).prompt); return spawn(node, args, options); };
  const { store, desk, ask } = open(t, { ...version.place, spawner }), run = await ask();
  assert.equal(run.state, 'failed');
  assert.ok(run.error.includes(lost), run.error); assert.match(run.error, /protection program \(antivirus\).*install Rex Desk again.*Your message is kept/);
  assert.ok(!existsSync(path.join(desk.workFolderOf(''), 'runs')) || readdirSync(path.join(desk.workFolderOf(''), 'runs')).length === 0, 'nothing of the try is left');
  versionOf(folder); await until(() => !desk.live.has(run.id), 'a free chat'); await desk.say(run.id, 'and now?');
  await until(() => store.get('run', run.id).state === 'finished', 'the answer');
  assert.match(given.at(-1), /compare prices[^]*and now\?/);
});

test('an agent works from the folder of its version, and nothing is copied', { timeout: 60000 }, async t => {
  const { place } = versionOf(temporary('version')), starts = [], { store, ask } = open(t, { ...place, spawner: counted(starts) }), run = await ask();
  assert.equal(run.state, 'finished', run.error); assert.deepEqual(starts, [[place.node, place.script]]);
  assert.ok(!existsSync(path.join(store.directory, 'runtime')));
});

test('a message that came while a damaged program was starting is not lost', { timeout: 30000 }, async () => {
  const { place, src } = versionOf(temporary('version'), readFileSync(HOST)), back = [];
  // It hears messages, and only then finds that a part of it is missing.
  put(path.join(src, 'runners.js'), 'await new Promise(done => setTimeout(done, 1500)); await import("./gone.js");');
  let news = 'and the phone too'; const inbox = () => { const text = news; news = ''; return text; };
  await assert.rejects(runner(place, { inbox, requeue: text => back.push(text) }).start('Go'), /gone\.js is missing/);
  assert.deepEqual(back, ['and the phone too']);
});

test('a program that vanishes at the start, or that Windows refuses, is no crash but a plain error', { timeout: 30000 }, async () => {
  const none = path.join(temporary('none'), NODE), starts = [];
  const vanished = (node, args, options) => { starts.push(node); return spawn(none, args, options); };
  await assert.rejects(runner({ spawner: vanished }).start('Go'), error => error.unread && /could not start the agent \(ENOENT\)\. A protection program/.test(error.message));
  assert.equal(starts.length, 1);
  const refused = () => { throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' }); };
  await assert.rejects(runner({ spawner: refused }).start('Go'), /could not start the agent \(UNKNOWN\)/);
});

test('a program that had begun is never started again', { timeout: 30000 }, async () => {
  const host = "import { readFileSync, writeFileSync } from 'node:fs'; writeFileSync(JSON.parse(readFileSync(process.argv[2], 'utf8')).stateFile, '{}');";
  const { place } = versionOf(temporary('version'), host), starts = [];
  await assert.rejects(runner({ ...place, spawner: counted(starts) }).start('Go'), error => !error.unread && /ended without finishing/.test(error.message));
  assert.equal(starts.length, 1);
});

test('a part that is gone in the middle of an answer ends it with a plain error, and the message counts as read', { timeout: 30000 }, async () => {
  const lines = [{ type: 'event', kind: 'agent-text', data: {} }, { type: 'error', missing: true, message: "Cannot find module 'C:/x/later.js' imported from y" }];
  const { place } = versionOf(temporary('version'), says(...lines)), starts = [];
  const plain = error => !error.unread && /C:\/x\/later\.js is missing\. A protection program/.test(error.message);
  await assert.rejects(runner({ ...place, spawner: counted(starts) }).start('Go'), plain); assert.equal(starts.length, 1);
});

test('no end without a word: an error nobody caught, and a file it only reads', { timeout: 60000 }, async () => {
  const made = async runners => {
    const { place, src } = versionOf(temporary('version'), readFileSync(HOST));
    put(path.join(src, 'codex.js'), 'export class CodexRunner {}'); put(path.join(src, 'antigravity.js'), 'export class AntigravityRunner {}'); put(path.join(src, 'runners.js'), runners);
    return runner(place).start('Go');
  };
  const breaks = "export class ClaudeRunner { start() { setTimeout(() => { throw new Error('it broke apart'); }, 100); return new Promise(() => {}); } }";
  const reads = "import { readFileSync } from 'node:fs'; export class ClaudeRunner { async start() { readFileSync(new URL('../words.json', import.meta.url)); } }";
  await assert.rejects(made(breaks), /it broke apart/); await assert.rejects(made(reads), /words\.json is missing\. A protection program/);
});

test('a Codex agent also needs the file it connects with, and that one is named too', { timeout: 30000 }, async () => {
  const { place, src } = versionOf(temporary('version'), says({ type: 'done' })), codex = { run: { id: 'r', provider: 'codex' } }, starts = [];
  const make = () => runner({ ...place, spawner: counted(starts) }, codex);
  await assert.rejects(make().start('Go'), error => error.unread && error.message.includes(`${path.join(src, 'stdio.js')} is missing`)); assert.deepEqual(starts, []);
  put(path.join(src, 'stdio.js')); put(path.join(src, 'outside', 'read-tools.js')); await make().start('Go'); assert.equal(starts.length, 1);
});

test('every file of ours that is started as a program is on the list that is looked at', () => {
  const found = new Set(), add = file => found.add(path.relative(root, file));
  const beside = /new URL\('(\.\.?\/[^']+\.(?:js|mjs|cjs|ps1))', import\.meta\.url\)/g, joined = /path\.join\((packageRoot|root|SKILLS), ((?:'[^']+', )*'[^']+\.(?:js|mjs|cjs|ps1)')\)/g;
  for (const entry of readdirSync(path.join(root, 'src'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
    for (const [, name] of text.matchAll(beside)) add(path.resolve(entry.parentPath, name));
    for (const [, from, names] of text.matchAll(joined)) add(path.join(root, from === 'SKILLS' ? 'skills' : '', ...names.split(', ').map(part => part.slice(1, -1))));
  }
  // A file for the page, and one only for a start from the source folder.
  const list = OWN_PROGRAMS.map(name => path.normalize(name)), apart = [path.join('public', 'sw.js'), 'Start-RexDesk.ps1'];
  if (process.platform !== 'win32') apart.push(path.join('scripts', 'computer-windows.ps1'), path.join('scripts', 'start-flow-tomcat.ps1'));
  assert.ok(found.size > 7, [...found].join()); assert.deepEqual([...found].filter(name => !list.includes(name) && !apart.includes(name)), []);
  for (const name of list) assert.ok(existsSync(path.join(root, name)), name);
});

test('without the program that counts the tokens nothing ends: it is said once, and the rest goes on', { timeout: 60000 }, async t => {
  const { store } = open(t), told = [], gone = path.join(temporary('no-child'), 'child.js'), desk = { store, tellMissing: files => told.push(...files) };
  const more = { roots: {}, accounts: async () => [], fetcher: async () => { throw new Error('none'); } };
  const usage = new AiUsage(desk, { ...more, script: gone }); await usage.count(); usage.close(); assert.deepEqual(told, [gone]); assert.equal(usage.state.running, false);
  const options = { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true };
  // Gone between the look and the start, and a start that Windows refuses.
  const refused = () => { throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' }); };
  for (const start of [() => spawn(process.execPath, [gone], options), () => spawn(path.join(path.dirname(gone), NODE), [gone], options), refused]) {
    const other = new AiUsage(desk, { ...more, start }); await other.count(); await pause(200); other.close(); assert.equal(other.state.running, false);
  }
});

test('without the program that counts the storage it is counted all the same', async t => {
  const { desk } = open(t), storage = new Storage(desk); storage.workerFile = path.join(temporary('no-worker'), 'storage-worker.js');
  assert.ok(await storage.run('usage')); assert.equal(storage.noWorker, true); assert.ok(await storage.run('usage'));
});

test('without the program that controls the computer each step says so, and Rex Desk goes on', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const worker = new WindowsWorker(path.join(temporary('no-control'), 'computer-windows.ps1'));
  await assert.rejects(Promise.all([worker.call('x', { text: 'y'.repeat(300000) }), worker.call('x')]), /Windows control stopped/); await pause(300); worker.stop();
});
