import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEngine } from '../desktop/engine.mjs';
import { packCode, packPages, packTerminal, pageFiles } from '../desktop/pack.mjs';
import { ENGINE } from '../src/engine.js';
import { OWN_PROGRAMS } from '../src/hosts.js';
import { PAGES_FILE, pagesOf } from '../src/pages.js';
import { READY_IDS } from '../src/ready-widgets.js';
import { becomes } from './becomes.js';
import { temporary } from './helpers.js';

// What an installer carries of the app, made once for all tests of this file, in the place where Windows has it.
const project = fileURLToPath(new URL('..', import.meta.url)), install = temporary('packed'), version = path.join(install, 'versions', '0.3.0'), app = path.join(version, 'app');
const program = path.join(install, 'rex-desk.exe');
mkdirSync(app, { recursive: true });
const windows = process.platform === 'win32', node = windows ? path.join(version, ENGINE) : process.execPath;
if (windows) await makeEngine({ project, to: node });
await packCode({ project, app });
packPages({ project, file: path.join(app, PAGES_FILE) });
const native = packTerminal({ project, app });
const inApp = file => path.relative(app, file).replaceAll('\\', '/');
const files = () => readdirSync(app, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => inApp(path.join(entry.parentPath, entry.name))).sort();

// A home of its own and none of the AI programs of this computer.
function surroundings(home) {
  mkdirSync(home, { recursive: true });
  const system = process.env.SystemRoot || 'C:\\Windows', settled = { REX_DESK_API: 'http://127.0.0.1:9', REX_NO_AUTO_PULL: '1', NODE_TEST_CONTEXT: 'child', NODE_OPTIONS: '' };
  const programs = windows ? [path.join(system, 'System32'), system] : ['/usr/bin', '/bin'];
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), REX_DESK_MEMORY: path.join(home, 'memory') };
  for (const name of Object.keys(env)) if (name.toLowerCase() === 'path') delete env[name];
  return { ...env, ...settled, PATH: programs.join(path.delimiter) };
}
function start(args, home, more = {}) {
  const child = spawn(node, args, { cwd: home, env: { ...surroundings(home), ...more }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), said = { out: '', wrong: '' };
  child.stdout.on('data', part => { said.out += part; }); child.stderr.on('data', part => { said.wrong += part; });
  return { child, said, gone: new Promise(done => { child.once('exit', done); }) };
}
const LOST = /cannot find|not found|ENOENT|MODULE_NOT_FOUND|is not defined|chat reader:|database log:|Unhandled/i;

test('few files go out, each program of the app is one of them, and none is a program of its own but the terminal\'s', () => {
  const list = files();
  assert.ok(list.length < 98, `${list.length} files:\n${list.join('\n')}`);
  for (const name of OWN_PROGRAMS) assert.ok(list.includes(name), `${name} is in the app`);
  assert.deepEqual(list.filter(name => /\.(?:exe|bat|cmd|vbs)$/i.test(name)), []);
  assert.deepEqual(list.filter(name => /\.(?:node|dll)$/i.test(name)), native.map(inApp).filter(name => /\.(?:node|dll)$/i.test(name)).sort());
  assert.ok(!list.some(name => name.startsWith('public/')), 'the pages are in their one file');
});

test('every page file comes out of the one file as it went in', () => {
  const packed = pagesOf(app), wanted = pageFiles(project);
  assert.ok(wanted.size > 100, `${wanted.size} page files`);
  for (const [name, from] of wanted) {
    const text = packed.text(name); assert.equal(text === readFileSync(from, 'utf8'), true, name);
  }
  for (const name of ['public/../src/server.js', 'package.json', 'public', 'public/no-such-file.js', '__proto__/a', 'public/constructor']) assert.equal(packed.has(name), false, name);
});

test('the packed app does what the app does: page, chat, widgets, banner, terminal, tokens, Codex, explainer', { timeout: 240_000 }, async () => {
  const before = files().map(name => [name, statSync(path.join(app, name)).size]), home = path.join(temporary('packed-home'), 'home');
  const { said, gone } = start([fileURLToPath(new URL('./fixtures/packed-drive.mjs', import.meta.url)), app, home], home, { REX_DESK_EXE: program }), code = await gone;
  assert.equal(code, 0, `${said.out}\n${said.wrong}`);
  assert.doesNotMatch(said.wrong, LOST);
  const seen = JSON.parse(readFileSync(path.join(home, 'seen.json'), 'utf8'));
  assert.equal(seen.page.status, 200); assert.ok(seen.page.own > 0, 'the page names files of its own');
  assert.deepEqual(seen.page.bad, []); assert.deepEqual(seen.page.part, [206, 8]); assert.deepEqual(seen.page.away, [404, 404, 404]);
  // The agent starts straight from the folder of its version, so on Windows an update leaves it working.
  assert.deepEqual(seen.agent, { program: node, script: path.join(app, 'src', 'agent-host.js'), ...(windows ? { lasts: true } : {}) });
  assert.deepEqual(seen.chat, ['step one', 'step two']); assert.deepEqual(seen.widget, [200, true]); assert.equal(seen.terminal, true); assert.deepEqual(seen.tokens, [1500]);
  assert.deepEqual(seen.ready, { shown: READY_IDS.map(() => true), taken: true }); assert.deepEqual(seen.banner, { status: 200, words: true, runs: true });
  assert.ok(seen.codex.includes('desk_message'), seen.codex.join(', ')); assert.ok(seen.locked.length >= 3, seen.locked.join(', '));
  assert.deepEqual([seen.log, seen.warm, seen.startCopy, seen.storage, seen.prettier, seen.explainer], [true, true, false, true, 'a = 1;\n', true]);
  assert.deepEqual(files().map(name => [name, statSync(path.join(app, name)).size]), before, 'nothing is written into the app folder');
});

test('the packed server starts as the program it is, and says so to the window that would else go back to the version before', { timeout: 120_000 }, async () => {
  writeFileSync(path.join(install, 'versions', 'current'), '0.3.0');
  const home = path.join(temporary('packed-start'), 'home'), installed = { REX_DESK_VERSION: '0.3.0', REX_DESK_EXE: program };
  const { child, said, gone } = start([path.join(app, 'src', 'server.js')], home, { PORT: '0', REX_DATA_DIR: path.join(home, 'data'), ...installed });
  try {
    const address = await new Promise((resolve, reject) => {
      child.stdout.on('data', () => { const found = /Rex Desk: (http:\/\/\S+)/.exec(said.out); if (found) resolve(found[1]); });
      void gone.then(code => reject(new Error(`It ended with ${code}: ${said.wrong}`)));
    });
    assert.equal((await fetch(address)).status, 200); assert.doesNotMatch(said.wrong, LOST);
    if (windows) await becomes(() => existsSync(path.join(version, '.rex-desk-answered')), true, 'it says that it answered');
  } finally { child.kill(); await gone; }
});
