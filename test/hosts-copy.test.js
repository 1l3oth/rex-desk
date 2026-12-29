// A missing or damaged private copy: no crash, the message is answered once from the installed files, and the copy is left alone until the next install. Made-up agents only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { copyFile, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { HostRunner, makeRuntime, OWN_PROGRAMS, prepareRuntime } from '../src/hosts.js';
import { AiUsage } from '../src/ai-usage/desk.js';
import { WindowsWorker } from '../src/computer.js';
import { Storage } from '../src/storage.js';
import { temporary } from './helpers.js';

const root = fileURLToPath(new URL('..', import.meta.url)), sdkModule = fileURLToPath(new URL('./fixtures/fake-sdk.mjs', import.meta.url));
const until = async (check, what, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = check(); if (value) return value; await new Promise(done => setTimeout(done, 30)); } throw new Error(`Timed out waiting for ${what}`); };
const put = (file, text = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
// Tests may run while others use a lot of the drive: a hard link is the same program without its 80 MB.
const program = file => { mkdirSync(path.dirname(file), { recursive: true }); try { linkSync(process.execPath, file); } catch { copyFileSync(process.execPath, file); } };
const NODE = path.basename(process.execPath);

// A copy whose agent program is the real one, reached through one line.
function copyOf(directory, { host = `await import(${JSON.stringify(new URL('../src/agent-host.js', import.meta.url).href)});` } = {}) {
  const copy = { node: path.join(directory, 'node', NODE), script: path.join(directory, 'app', 'src', 'agent-host.js'), cwd: path.join(directory, 'app') };
  program(copy.node); put(path.join(copy.cwd, 'package.json'), '{"type":"module"}'); put(copy.script, host); return copy;
}
function open(t, copy) {
  const directory = path.join(temporary('copy-desk'), 'data'), store = new Store(directory), desk = new Desk(store, { root, memoryDirectory: temporary('copy-memory') }), mended = [], notices = [];
  desk.hostOptions = { sdkModule, pollMs: 50 }; desk.agents.ensureSignedIn = async () => {}; desk.mcpUrl = 'http://127.0.0.1:9/mcp';
  desk.runtime = copy; desk.prepareCopy = async more => { mended.push(more); }; desk.notifier.notify = note => { notices.push(note); };
  t.after(async () => { await desk.shutdown(); store.close(); });
  const release = path.join(path.dirname(directory), 'release'); writeFileSync(release, 'go');
  const said = id => store.events(id, { visible: true }).filter(event => event.kind === 'agent-text').map(event => event.text);
  return { store, desk, mended, notices, said, ask: async () => { const run = await desk.startMain({ prompt: `compare prices release=${release}` }); await until(() => ['finished', 'failed'].includes(store.get('run', run.id).state), 'the turn to end'); return store.get('run', run.id); } };
}

for (const [what, damage] of [
  ['the program is gone', copy => rmSync(copy.node)],
  ['the agent file is gone', copy => rmSync(copy.script)],
  ['a part of the agent is gone', copy => writeFileSync(copy.script, readFileSync(new URL('../src/agent-host.js', import.meta.url)))],
]) test(`${what} in the private copy: the message is answered once from the installed files, and the copy is left alone`, { timeout: 60000 }, async t => {
  const copy = copyOf(temporary('copy')); damage(copy);
  const app = open(t, copy), run = await app.ask();
  assert.equal(run.state, 'finished', run.error); assert.deepEqual(app.said(run.id).filter(text => text.startsWith('step')), ['step one', 'step two']);
  assert.equal(app.store.events(run.id, { visible: true }).filter(event => event.kind === 'error').length, 0);
  assert.equal(app.desk.runtime, null); assert.deepEqual(app.mended, []); assert.equal(app.notices.length, 1, 'the person is told once');
  assert.equal((await app.ask()).state, 'finished'); assert.equal(app.notices.length, 1);
  assert.deepEqual(readdirSync(app.desk.workFolderOf('') + '/runs'), [], 'nothing of the first try is left, its message neither');
});

test('a message that came while a damaged program was starting is not lost', { timeout: 30000 }, async () => {
  const copy = copyOf(temporary('copy')), src = path.join(copy.cwd, 'src'), back = [];
  // It hears messages, and only then finds that a part of it is missing.
  writeFileSync(copy.script, readFileSync(new URL('../src/agent-host.js', import.meta.url))); put(path.join(src, 'runners.js'), 'await new Promise(done => setTimeout(done, 1500)); await import("./gone.js");');
  const own = path.join(temporary('own'), 'agent-host.js'); put(own, "import { appendFileSync, readFileSync } from 'node:fs'; const spec = JSON.parse(readFileSync(process.argv[2], 'utf8')); appendFileSync(spec.journal, JSON.stringify({ type: 'done' }) + '\\n');");
  let news = 'and the phone too'; const made = new HostRunner({ run: { id: 'r' }, event() {}, requeue: text => back.push(text), inbox: () => { const text = news; news = ''; return text; } }, { directory: temporary('copy-runs'), pollMs: 20, runtime: copy, onDamaged() {}, script: own });
  await made.start('Go'); assert.deepEqual(back, ['and the phone too']);
});

test('a whole copy is used, and nothing is mended', { timeout: 60000 }, async t => {
  const app = open(t, copyOf(temporary('copy'))), run = await app.ask();
  assert.equal(run.state, 'finished', run.error); assert.ok(app.desk.runtime); assert.deepEqual([app.mended, app.notices], [[], []]);
});

const runner = (place, more = {}) => new HostRunner({ run: { id: 'r' }, event() {}, requeue() {} }, { directory: temporary('copy-runs'), pollMs: 20, ...place, ...more });
test('a program that vanishes at the start is no crash: once more from the installed files, then a plain error', { timeout: 30000 }, async () => {
  const none = path.join(temporary('none'), NODE), starts = [], damaged = [], script = path.join(root, 'src', 'agent-host.js');
  // Whole when looked at, gone when started.
  const copy = copyOf(temporary('copy')), start = (node, args, options) => { starts.push(node); return spawn(none, args, options); };
  await assert.rejects(runner({ runtime: copy, onDamaged: files => damaged.push(files), spawner: start, script }).start('Go'), /could not start the agent \(ENOENT\)\. A protection program/);
  assert.deepEqual(starts, [copy.node, process.execPath]); assert.deepEqual(damaged, [[]]);
  const refused = () => { throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' }); };
  await assert.rejects(runner({ spawner: refused }).start('Go'), /could not start the agent \(UNKNOWN\)/);
});

test('without a copy the missing file is named, and what may have removed it', async () => {
  const folder = temporary('payload'), script = path.join(folder, 'agent-host.js');
  await assert.rejects(runner({ script }).start('Go'), error => error.message.includes(`${script} is missing`) && /protection program \(antivirus\).*install Rex Desk again/.test(error.message));
  const node = path.join(folder, NODE); await assert.rejects(runner({ node }).start('Go'), error => error.message.includes(`${node} is missing`));
});

test('a program that had begun is never started again', { timeout: 30000 }, async () => {
  const copy = copyOf(temporary('copy'), { host: "import { readFileSync, writeFileSync } from 'node:fs'; const spec = JSON.parse(readFileSync(process.argv[2], 'utf8')); writeFileSync(spec.stateFile, '{}');" }), starts = [];
  await assert.rejects(runner({ runtime: copy, onDamaged() {}, spawner: (node, ...rest) => { starts.push(node); return spawn(node, ...rest); } }).start('Go'), /ended without finishing/);
  assert.deepEqual(starts, [copy.node]);
});

function installed() {
  const folder = temporary('copy-install'), app = path.join(folder, 'app'), runtime = path.join(temporary('copy-data'), 'runtime');
  put(path.join(folder, 'node', 'node.exe'), 'node'); put(path.join(app, 'src', 'agent-host.js'), 'host'); put(path.join(app, 'src', 'runners.js'), 'runners'); put(path.join(app, 'package.json'), '{}');
  const mark = path.join(folder, '.rex-desk-complete'); put(mark, 'complete');
  const told = [], make = (more = {}) => prepareRuntime(runtime, { execPath: path.join(folder, 'node', 'node.exe'), appRoot: app, platform: 'win32', version: '1.0.0', free: () => Infinity, onMissing: files => told.push(...files), onLost: files => told.push(...files), ...more });
  return { folder, app, runtime, mark, told, make, reinstall: () => { const at = new Date(Date.now() + 60000); utimesSync(mark, at, at); } };
}

for (const name of ['node/node.exe', 'app/src/agent-host.js']) test(`a copy that says "ready" but lacks ${name} is left as it is until the next install`, async () => {
  const place = installed(), copy = await place.make(), file = path.join(place.runtime, '1.0.0', name); assert.ok(copy); rmSync(file);
  for (const more of [{}, { check: true }]) assert.equal(await place.make(more), null);
  assert.ok(!existsSync(file)); assert.equal(place.told[0], file.split('/').join(path.sep));
  place.reinstall(); assert.deepEqual(await place.make(), copy); assert.ok(existsSync(file));
});

test('any other part that was taken from the copy is not put back either', async () => {
  const place = installed(), copy = await place.make(), part = path.join(copy.cwd, 'src', 'runners.js'); rmSync(part);
  assert.equal(await place.make({ check: true }), null); assert.ok(!existsSync(part)); assert.deepEqual(place.told, [part]);
});

test('a new install of the same version checks the whole copy; so does a start that failed', async () => {
  const place = installed(), copy = await place.make(), part = path.join(copy.cwd, 'src', 'runners.js');
  rmSync(part); assert.ok(await place.make()); assert.ok(!existsSync(part), 'an ordinary start looks at two files only');
  place.reinstall(); assert.ok(await place.make()); assert.equal(readFileSync(part, 'utf8'), 'runners');
  writeFileSync(part, 'cut'); assert.ok(await place.make({ check: true })); assert.equal(readFileSync(part, 'utf8'), 'runners');
  put(path.join(place.app, 'src', 'runners.js'), 'RUNNERS'); const later = new Date(Date.now() + 90000); utimesSync(path.join(place.app, 'src', 'runners.js'), later, later);
  place.reinstall(); assert.ok(await place.make({ check: true })); assert.equal(readFileSync(part, 'utf8'), 'RUNNERS', 'also a changed file of the same size');
  assert.deepEqual(readdirSync(path.join(copy.cwd, 'src')).sort(), ['agent-host.js', 'runners.js']);
});

test('a first copy never gives a file a second name; one that agents may be using does', async () => {
  const place = installed(), target = path.join(place.runtime, '1.0.0'), names = [];
  const job = { directory: place.runtime, version: '1.0.0', execPath: path.join(place.folder, 'node', 'node.exe'), appRoot: place.app, left: 1e12, reserve: 0,
    copy: async (from, to) => { names.push(path.basename(to)); await asWindows(from, to); } };
  assert.ok((await makeRuntime(job)).ok); assert.deepEqual(names.sort((left, right) => left.localeCompare(right)), ['agent-host.js', 'node.exe', 'package.json', 'runners.js']);
  names.length = 0; writeFileSync(path.join(target, 'app', 'src', 'runners.js'), 'cut');
  assert.ok((await makeRuntime(job)).ok); assert.deepEqual(names, [`runners.js.new-${process.pid}`]);
  assert.equal(readFileSync(path.join(target, 'app', 'src', 'runners.js'), 'utf8'), 'runners');
  // Cut off in the middle, by a power cut or by a protection program: what is there half is written once more, still under its own name.
  names.length = 0; rmSync(path.join(target, 'ready')); writeFileSync(path.join(target, 'app', 'src', 'runners.js'), 'cu');
  assert.ok((await makeRuntime(job)).ok); assert.deepEqual(names, ['runners.js']); assert.ok(existsSync(path.join(target, 'ready')));
  await assert.rejects(makeRuntime({ ...job, version: '1.0.1', copy: async (from, to) => { writeFileSync(to, ''); } }), /was not copied whole/);
  assert.ok(!existsSync(path.join(place.runtime, '1.0.1', 'ready')));
});

// Like Windows copies: the time of the original comes with it, on every system the test runs on.
const asWindows = async (from, to) => { await copyFile(from, to); const { atime, mtime } = statSync(from); await utimes(to, atime, mtime); };
const jobOf = (place, names) => ({
  directory: place.runtime, version: '1.0.0', execPath: path.join(place.folder, 'node', 'node.exe'), appRoot: place.app, left: 1e12, reserve: 0,
  copy: async (from, to) => { names.push(path.basename(to)); await asWindows(from, to); },
});

test('a first copy that was cut off: a file with its whole size and nothing in it yet is written once more', async () => {
  const place = installed(), names = [], job = jobOf(place, names), target = path.join(place.runtime, '1.0.0'), part = path.join(target, 'app', 'src', 'runners.js');
  const before = new Date(Date.now() - 3600000); for (const name of ['agent-host.js', 'runners.js']) utimesSync(path.join(place.app, 'src', name), before, before);
  assert.ok((await makeRuntime(job)).ok); rmSync(path.join(target, 'ready')); writeFileSync(part, '\0'.repeat('runners'.length)); names.length = 0;
  assert.ok((await makeRuntime(job)).ok); assert.deepEqual(names, ['runners.js'], 'only that one'); assert.equal(readFileSync(part, 'utf8'), 'runners');
});

test('a mending that was cut off goes on with second names: agents may still work from that copy', async () => {
  const place = installed(), names = [], job = jobOf(place, names), target = path.join(place.runtime, '1.0.0'), part = path.join(target, 'app', 'src', 'runners.js');
  assert.ok((await makeRuntime(job)).ok); writeFileSync(part, 'old');
  await assert.rejects(makeRuntime({ ...job, copy: async () => { throw new Error('cut'); } }), /cut/);
  assert.ok(!existsSync(path.join(target, 'ready'))); assert.equal(readFileSync(part, 'utf8'), 'old', 'what they work from is still there');
  names.length = 0; assert.ok((await makeRuntime(job)).ok); assert.deepEqual(names, [`runners.js.new-${process.pid}`]); assert.equal(readFileSync(part, 'utf8'), 'runners');
  assert.deepEqual(readdirSync(target).sort((left, right) => left.localeCompare(right)), ['app', 'node', 'ready']);
});

test('installed files that are damaged make no copy, and a whole copy stays in use', async () => {
  const place = installed(), file = path.join(place.app, 'src', 'agent-host.js'); rmSync(file);
  assert.equal(await place.make(), null); assert.deepEqual(place.told, [file]); assert.ok(!existsSync(path.join(place.runtime, '1.0.0')));
  put(file, 'host'); const copy = await place.make(); rmSync(file); place.reinstall(); assert.deepEqual(await place.make(), copy);
});

test('a copy made while node.exe was away is not used, not then and not when it is back', async () => {
  const place = installed(), file = path.join(place.folder, 'node', 'node.exe'), target = path.join(place.runtime, '1.0.0'), job = { directory: place.runtime, version: '1.0.0', execPath: file, appRoot: place.app, left: 1e12, reserve: 0 };
  rmSync(file); const made = await makeRuntime(job); assert.ok(!existsSync(path.join(target, 'ready')), 'an empty copy never says "ready"'); assert.ok(!made.ok);
  // What such a computer has today.
  mkdirSync(path.join(target, 'node'), { recursive: true }); put(path.join(target, 'app', 'src', 'agent-host.js'), 'host'); put(path.join(target, 'ready'), `${new Date().toISOString()} 1`);
  put(file, 'node'); const copy = await place.make(); assert.equal(readFileSync(copy.node, 'utf8'), 'node');
});

for (const first of ['node/node.exe', 'app/src/agent-host.js', 'app/src/runners.js']) test(`${first} vanishes from a good copy: it is not made anew before the next install, and the person is told once`, { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
  const place = installed(), app = open(t, null), { desk, notices, store } = app, file = path.join(place.runtime, '1.0.0', ...first.split('/'));
  const real = Object.getPrototypeOf(desk).prepareCopy, made = [], from = { execPath: path.join(place.folder, 'node', 'node.exe'), appRoot: place.app, platform: 'win32', version: '1.0.0', free: () => Infinity };
  desk.runtimeAt = place.runtime; desk.prepareCopy = more => { made.push(more); return real.call(desk, { ...from, ...more }); };
  await desk.prepareCopy(); assert.ok(desk.runtime); rmSync(file);
  const { onDamaged } = desk.copyPlace(); onDamaged([file]); assert.equal(desk.runtime, null, 'the installed files at once');
  onDamaged([file]); assert.ok(!existsSync(file)); assert.equal(made.length, 1); assert.equal(notices.length, 1); assert.ok(notices[0].body.includes(file) && /protection program/.test(notices[0].body));
  // Also after Rex Desk opened again.
  await desk.prepareCopy(); assert.equal(desk.runtime, null); assert.ok(!existsSync(file)); assert.equal(notices.length, 1);
  store.put('meta', 'copy-lost', { ...store.get('meta', 'copy-lost'), key: 'the install before' }); place.reinstall(); await desk.prepareCopy(); assert.ok(desk.runtime && existsSync(file), 'a new install tries again');
});

test('a start that failed though nothing is gone is no loss: the copy is looked at again later', async t => {
  const app = open(t, copyOf(temporary('copy'))), { desk } = app; desk.copyMadeAt = Date.now();
  for (let at = 0; at < 3; at++) desk.copyDamaged([]);
  assert.deepEqual([app.mended, app.notices, desk.store.get('meta', 'copy-lost') || null], [[], [], null]); assert.ok(desk.copyTimer); clearTimeout(desk.copyTimer);
  desk.copyMadeAt = 0; desk.copyDamaged([]); assert.deepEqual(app.mended, [{ check: true }]);
});

test('a part that is gone in the middle of an answer ends it with a plain error, and no second program begins', { timeout: 30000 }, async () => {
  const copy = copyOf(temporary('copy'), { host: "import { appendFileSync, readFileSync } from 'node:fs'; const spec = JSON.parse(readFileSync(process.argv[2], 'utf8')); for (const line of [{ type: 'event', kind: 'agent-text', data: {} }, { type: 'error', missing: true, message: \"Cannot find module 'C:/x/later.js' imported from y\" }]) appendFileSync(spec.journal, JSON.stringify(line) + '\\n');" }), starts = [], damaged = [];
  await assert.rejects(runner({ runtime: copy, onDamaged: files => damaged.push(files), spawner: (node, ...rest) => { starts.push(node); return spawn(node, ...rest); } }).start('Go'), /agents' copy of Rex Desk is gone: C:\/x\/later\.js.*protection program.*Send your message again/);
  assert.deepEqual([starts, damaged], [[copy.node], [['C:/x/later.js']]]);
});

test('no end without a word: an error nobody caught, and a file it only reads', { timeout: 60000 }, async () => {
  const host = readFileSync(new URL('../src/agent-host.js', import.meta.url)), made = async runners => {
    const copy = copyOf(temporary('copy'), { host }), src = path.join(copy.cwd, 'src'); put(path.join(src, 'codex.js'), 'export class CodexRunner {}'); put(path.join(src, 'antigravity.js'), 'export class AntigravityRunner {}'); put(path.join(src, 'runners.js'), runners);
    return runner({ node: copy.node, script: copy.script }).start('Go');
  };
  await assert.rejects(made("export class ClaudeRunner { start() { setTimeout(() => { throw new Error('it broke apart'); }, 100); return new Promise(() => {}); } }"), /it broke apart/);
  await assert.rejects(made("import { readFileSync } from 'node:fs'; export class ClaudeRunner { async start() { readFileSync(new URL('../words.json', import.meta.url)); } }"), /words\.json is missing\. A protection program/);
});

test('every file of ours that is started as a program is on the list that is looked at', () => {
  const found = new Set(), walk = folder => { for (const entry of readdirSync(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.isDirectory()) walk(file); else if (entry.name.endsWith('.js')) read(file); } };
  const read = file => { const text = readFileSync(file, 'utf8');
    for (const [, name] of text.matchAll(/new URL\('(\.\.?\/[^']+\.(?:js|mjs|cjs|ps1))', import\.meta\.url\)/g)) found.add(path.relative(root, path.resolve(path.dirname(file), name)));
    for (const [, names] of text.matchAll(/path\.join\((?:packageRoot|root|SKILLS), ((?:'[^']+', )*'[^']+\.(?:js|mjs|cjs|ps1)')\)/g)) { const parts = names.split(', ').map(part => part.slice(1, -1)); found.add(path.join(...(text.includes(`SKILLS, ${names}`) ? ['skills'] : []), ...parts)); } };
  walk(path.join(root, 'src')); const list = OWN_PROGRAMS.map(name => path.normalize(name));
  // A file for the page, and one only for a start from the source folder.
  const apart = [path.join('public', 'sw.js'), 'Start-RexDesk.ps1', ...(process.platform === 'win32' ? [] : [path.join('scripts', 'computer-windows.ps1'), path.join('scripts', 'start-flow-tomcat.ps1')])];
  assert.ok(found.size > 7, [...found].join()); assert.deepEqual([...found].filter(name => !list.includes(name) && !apart.includes(name)), []);
  for (const name of list) assert.ok(existsSync(path.join(root, name)), name);
});

test('without the program that counts the tokens nothing ends: it is said once, and the rest goes on', { timeout: 60000 }, async t => {
  const { store } = open(t, null), told = [], gone = path.join(temporary('no-child'), 'child.js'), desk = { store, tellMissing: files => told.push(...files) }, more = { roots: {}, accounts: async () => [], fetcher: async () => { throw new Error('none'); } };
  const usage = new AiUsage(desk, { ...more, script: gone }); await usage.count(); usage.close(); assert.deepEqual(told, [gone]); assert.equal(usage.state.running, false);
  // Gone between the look and the start, and a start that Windows refuses.
  for (const start of [() => spawn(process.execPath, [gone], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true }), () => spawn(path.join(path.dirname(gone), NODE), [gone], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true }), () => { throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' }); }]) {
    const other = new AiUsage(desk, { ...more, start }); await other.count(); await new Promise(done => setTimeout(done, 200)); other.close(); assert.equal(other.state.running, false);
  }
});

test('without the program that counts the storage it is counted all the same', async t => {
  const { desk } = open(t, null), storage = new Storage(desk); storage.workerFile = path.join(temporary('no-worker'), 'storage-worker.js');
  assert.ok(await storage.run('usage')); assert.equal(storage.noWorker, true); assert.ok(await storage.run('usage'));
});

test('without the program that controls the computer each step says so, and Rex Desk goes on', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const worker = new WindowsWorker(path.join(temporary('no-control'), 'computer-windows.ps1'));
  await assert.rejects(Promise.all([worker.call('x', { text: 'y'.repeat(300000) }), worker.call('x')]), /Windows control stopped/); await new Promise(done => setTimeout(done, 300)); worker.stop();
});

test('a Codex agent also needs the file it connects with: from the installed files when the copy lacks it, else named', { timeout: 30000 }, async () => {
  const copy = copyOf(temporary('copy')), damaged = [], codex = { run: { id: 'r', provider: 'codex' }, event() {}, requeue() {} }, starts = [], done = path.join(temporary('own'), 'agent-host.js');
  put(done, "import { appendFileSync, readFileSync } from 'node:fs'; const spec = JSON.parse(readFileSync(process.argv[2], 'utf8')); appendFileSync(spec.journal, JSON.stringify({ type: 'done' }) + '\\n');");
  const make = () => new HostRunner(codex, { directory: temporary('copy-runs'), pollMs: 20, runtime: copy, script: done, onDamaged: files => damaged.push(...files), spawner: (node, args, options) => { starts.push(args[0]); return spawn(node, args, options); } }), beside = path.join(path.dirname(done), 'stdio.js');
  await assert.rejects(make().start('Go'), error => error.unread && error.message.includes(`${beside} is missing`)); assert.deepEqual(starts, []);
  put(beside); put(path.join(path.dirname(done), 'outside', 'read-tools.js')); await make().start('Go'); assert.deepEqual(starts, [done]); assert.ok(damaged.includes(path.join(path.dirname(copy.script), 'stdio.js')));
});

test('no copy is made while the installer works, and none of two installs', async () => {
  const place = installed(), base = temporary('copy-swap'), app = path.join(base, 'payload', 'app'), mark = path.join(base, 'payload', '.rex-desk-complete'), pending = path.join(base, 'payload.pending'), file = path.join(base, 'payload', 'node', 'node.exe');
  const job = { directory: place.runtime, version: '2.0.0', execPath: file, appRoot: app, left: 1e12, reserve: 0 }, ready = path.join(place.runtime, '2.0.0', 'ready');
  put(file, 'node'); put(path.join(app, 'src', 'agent-host.js'), 'host'); for (let at = 0; at < 300; at++) put(path.join(app, 'src', `part-${at}.js`)); put(path.join(app, 'package.json'), '{}');
  // The installer has put back only these files so far.
  put(pending, 'installing'); assert.ok(!(await makeRuntime(job)).ok); assert.ok(!existsSync(ready));
  put(mark, 'complete'); rmSync(pending);
  // It starts in the middle of a copy: the finished mark is gone with the old folder.
  const making = makeRuntime(job); await until(() => existsSync(path.join(place.runtime, '2.0.0', 'node', 'node.exe')), 'the copy to begin'); put(pending, 'installing'); rmSync(mark);
  assert.ok(!(await making).ok); assert.ok(!existsSync(ready)); put(mark, 'complete'); rmSync(pending); assert.ok((await makeRuntime(job)).ok); assert.ok(existsSync(ready));
});

test('after an update an older copy stays whole while an agent works in it, and goes when it has ended', { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
  const place = installed(), old = copyOf(path.join(place.runtime, '0.9.0'), { host: 'setInterval(() => {}, 1000);' }); put(path.join(place.runtime, '0.9.0', 'ready'), 'x'); put(path.join(old.cwd, 'node_modules', 'later.js'));
  const agent = spawn(old.node, [old.script], { cwd: old.cwd, stdio: 'ignore', windowsHide: true }); t.after(() => agent.kill()); await new Promise(done => agent.once('spawn', done)); await new Promise(done => setTimeout(done, 500));
  assert.ok(await place.make()); for (const file of [old.node, old.script, path.join(old.cwd, 'node_modules', 'later.js'), path.join(place.runtime, '0.9.0', 'ready')]) assert.ok(existsSync(file), `${file} is still there`);
  const ended = new Promise(done => agent.once('exit', done)); agent.kill(); await ended; await new Promise(done => setTimeout(done, 300));
  assert.ok(await place.make()); assert.deepEqual(readdirSync(place.runtime), ['1.0.0']);
});

test('the copy left in the data folder stays whole while anybody works in it, also somebody this Rex Desk does not know', { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
  const app = open(t, null), folder = path.join(app.store.directory, 'runtime'), old = copyOf(path.join(folder, '0.9.0'), { host: 'setInterval(() => {}, 1000);' }); put(path.join(folder, '0.9.0', 'ready'));
  app.desk.runtimeAt = path.join(temporary('copy-elsewhere'), 'runtime'); app.desk.runtime = copyOf(path.join(app.desk.runtimeAt, '1.0.0'));
  const agent = spawn(old.node, [old.script], { cwd: old.cwd, stdio: 'ignore', windowsHide: true }); t.after(() => agent.kill()); await new Promise(done => agent.once('spawn', done)); await new Promise(done => setTimeout(done, 500));
  assert.equal(app.desk.dropOldRuntime(), false); assert.ok(existsSync(old.script)); assert.ok(existsSync(path.join(old.cwd, 'package.json')));
  const ended = new Promise(done => agent.once('exit', done)); agent.kill(); await ended; await new Promise(done => setTimeout(done, 300));
  assert.equal(app.desk.dropOldRuntime(), true); assert.deepEqual(readdirSync(app.store.directory).filter(name => name.startsWith('runtime')), []);
});
