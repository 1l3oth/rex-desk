// No console window may appear on Windows unless the person asked for one. Measured on Windows 11: a console program
// started by a process that has no console (anything started with detached: true) opens a new window unless it is started
// with windowsHide: true, so every start in src/ says so, and every detached: true has a written reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'acorn';
import { Anywhere } from '../src/anywhere.js';
import { repairAutostart, setAutostart } from '../src/autostart.js';
import { headless } from '../src/headless.js';

const src = new URL('../src/', import.meta.url);
const STARTERS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
const HELD = ['spawner', 'spawnHidden', 'spawnProcess'];

// Starts that need no windowsHide: [file, text found in the call, why].
const NO_FLAG = [
  ['agents.js', "spawn('osascript'", 'macOS only: the sign-in terminal the person asked for'],
  ['agents.js', "spawn('x-terminal-emulator'", 'Linux only: the sign-in terminal the person asked for'],
  ['coordinator.js', "spawn('osascript'", 'macOS only: the terminal the person asked for'],
  ['coordinator.js', "spawn('x-terminal-emulator'", 'Linux only: the terminal the person asked for'],
  ['computer.js', "spawn('say'", 'macOS only'],
  ['notify.js', "execFile('osascript'", 'macOS only'],
  ['keychain.js', 'run(command, args, { timeout: 20000 })', 'macOS only: /usr/bin/security'],
  ['monitor.js', "exec('ps'", 'macOS and Linux only'],
  ['server.js', "spawn(process.platform === 'win32' ? 'explorer.exe'", 'Explorer, a window the person asked for'],
  ['server.js', "spawn(process.execPath, ['src/server.js']", 'macOS and Linux only: Windows returns before it'],
  ['updates.js', "'/bin/sh'", 'macOS and Linux only'],
  ['updates.js', '(this.spawner || spawn)(command, args', 'Explorer or Finder, a window the person asked for'],
];
// The windows the person asked for: [file, text found in the call, why].
const SHOWN = [
  ['agents.js', "'Rex Desk sign-in'", 'the sign-in terminal'],
  ['agents.js', "'Rex Desk sign-out'", 'the sign-out terminal'],
  ['coordinator.js', "'Rex Desk sign-in'", 'the sign-in or run terminal'],
  ['updates.js', '(this.spawner || spawn)(this.file', 'the installer and its progress bar'],
];
// Detached on Windows: the program gets no console, so it must start nothing that would open one: [file, text, why].
const DETACHED = [
  ['agents.js', "'Rex Desk sign-in'", 'opens the sign-in terminal on purpose'],
  ['agents.js', "'Rex Desk sign-out'", 'opens the sign-out terminal on purpose'],
  ['agents.js', "spawn('osascript'", 'macOS only'],
  ['agents.js', "spawn('x-terminal-emulator'", 'Linux only'],
  ['coordinator.js', "'Rex Desk sign-in'", 'opens a terminal on purpose'],
  ['coordinator.js', "spawn('osascript'", 'macOS only'],
  ['coordinator.js', "spawn('x-terminal-emulator'", 'Linux only'],
  ['anywhere.js', "headless('powershell.exe'", 'cmd only runs "start", which gives the helper a hidden console'],
  ['local-ai.js', 'spawn(command, args, { cwd: os.homedir()', 'on Windows cmd only runs "start", which gives Ollama a hidden console'],
  ['computer.js', "spawn('say'", 'macOS only'],
  ['files.js', 'spawn(command, args', 'Explorer showing the file the person picked in its folder'],
  ['storage.js', 'spawn(command, args', 'Explorer'],
  ['github.js', "'start', '', current.url", 'cmd only opens the browser'],
  ['server.js', "spawn(process.platform === 'win32' ? 'explorer.exe'", 'Explorer'],
  ['open-default.js', 'spawner(command, args, { detached: true', 'Explorer, or the link handler, opening the file or page the person picked; never cmd'],
  ['server.js', "spawn(process.execPath, ['src/server.js']", 'macOS and Linux only'],
  ['hosts.js', 'this.spawner(this.node', 'the agent process: it outlives the server, and every start in src/ it runs says windowsHide (this test)'],
  ['updates.js', "'/bin/sh'", 'macOS and Linux only'],
  ['updates.js', '(this.spawner || spawn)(command, args', 'Explorer or Finder'],
  ['updates.js', '(this.spawner || spawn)(this.file', 'the installer, a window program'],
];

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') walk(child, visit);
}
const property = (object, name) => object.properties.find(item => item.type === 'Property' && (item.key.name || item.key.value) === name);

// Every place in a file that starts a process, with whether it hides the window and whether it is detached.
export function processStarts(source) {
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const names = new Set(), whole = new Set(), objects = new Map();
  for (const node of tree.body) if (node.type === 'ImportDeclaration' && /^(node:)?child_process$/.test(node.source.value))
    for (const item of node.specifiers) if (item.type === 'ImportSpecifier') names.add(item.local.name); else whole.add(item.local.name);
  const starter = node => Boolean(node) && (
    (node.type === 'Identifier' && names.has(node.name))
    || (node.type === 'MemberExpression' && ((whole.has(node.object.name) && STARTERS.includes(node.property.name)) || HELD.includes(node.property.name)))
    || (node.type === 'LogicalExpression' && (starter(node.left) || starter(node.right)))
    || (node.type === 'CallExpression' && node.callee.name === 'promisify' && starter(node.arguments[0])));
  // Other names for them: const exec = promisify(execFile), and defaults such as { spawner = spawn } or { run = exec }.
  for (let round = 0; round < 3; round++) walk(tree, node => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && starter(node.init)) names.add(node.id.name);
    if (node.type === 'AssignmentPattern' && node.left.type === 'Identifier' && starter(node.right)) names.add(node.left.name);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init?.type === 'ObjectExpression') objects.set(node.id.name, node.init);
  });
  const hides = node => {
    if (node?.type === 'Identifier') return hides(objects.get(node.name));
    if (node?.type !== 'ObjectExpression') return false;
    const own = property(node, 'windowsHide');
    return own ? own.value.value === true : node.properties.some(item => item.type === 'SpreadElement' && hides(item.argument));
  };
  const found = [];
  walk(tree, node => {
    if (node.type !== 'CallExpression' || !starter(node.callee)) return;
    const detached = node.arguments.some(item => item.type === 'ObjectExpression' && property(item, 'detached')?.value.value === true);
    found.push({ text: source.slice(node.start, node.end), line: source.slice(0, node.start).split('\n').length, hidden: node.arguments.some(hides), detached });
  });
  return found;
}

const all = () => readdirSync(src).filter(name => name.endsWith('.js')).flatMap(file => processStarts(readFileSync(new URL(file, src), 'utf8')).map(item => ({ ...item, file })));
const listed = (list, item) => list.find(([file, text]) => file === item.file && item.text.includes(text));
const where = items => items.map(item => `src/${item.file}:${item.line} ${item.text.slice(0, 90)}`).join('\n');

test('the check itself finds a start that would open a window, however it is written', () => {
  const sample = `import { spawn, execFile } from 'node:child_process';
    const exec = promisify(execFile), options = { windowsHide: true };
    spawn('git', []); exec('git', [], { timeout: 1 }); this.spawner('node', [], { stdio: 'ignore' }); (this.spawner || spawn)('a', [], { windowsHide: false });
    promisify(execFile)('b'); function f({ run = exec } = {}) { run('c'); }
    exec('git', [], options); exec('git', [], { ...options, cwd: 'x' }); spawn('d', [], { windowsHide: true }); /x/.exec('y'); db.exec('z');`;
  const found = processStarts(sample);
  assert.equal(found.filter(item => !item.hidden).length, 6);
  assert.equal(found.filter(item => item.hidden).length, 3);
});

test('every process started in src/ hides its console window on Windows, except the windows the person asked for', () => {
  const starts = all();
  assert.ok(starts.length > 50, `only ${starts.length} starts found: the check no longer reads the code`);
  const bad = starts.filter(item => !item.hidden && !listed(NO_FLAG, item) && !listed(SHOWN, item));
  assert.equal(bad.length, 0, `Add windowsHide: true:\n${where(bad)}`);
});

test('every detached start in src/ has a reason: what it starts would otherwise open windows of its own', () => {
  const bad = all().filter(item => item.detached && !listed(DETACHED, item));
  assert.equal(bad.length, 0, `detached: true gives no console on Windows (see src/headless.js):\n${where(bad)}`);
});

test('the lists of exceptions hold nothing that is gone', () => {
  const starts = all();
  for (const list of [NO_FLAG, SHOWN, DETACHED]) for (const [file, text] of list) assert.ok(starts.some(item => item.file === file && item.text.includes(text)), `${file}: ${text}`);
});

test('a helper that outlives Rex Desk gets a console that is never shown', () => {
  assert.deepEqual(headless('tool.exe', ['a']), ['cmd.exe', ['/d', '/c', 'start', '""', 'conhost.exe', '--headless', 'tool.exe', 'a']]);
});

test('agy started by Rex Desk does not run its updater, which opens a terminal window on Windows', { skip: process.platform !== 'win32' }, () => {
  const read = own => {
    const env = { ...process.env, ...own };
    if (!own.AGY_CLI_DISABLE_AUTO_UPDATE) delete env.AGY_CLI_DISABLE_AUTO_UPDATE;
    return execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('antigravity.js', src).href)}); process.stdout.write(process.env.AGY_CLI_DISABLE_AUTO_UPDATE || '')`], { env, windowsHide: true, encoding: 'utf8' });
  };
  assert.equal(read({}), 'true');
  assert.equal(read({ AGY_CLI_DISABLE_AUTO_UPDATE: 'false' }), 'false', 'the person decides');
});

test('the server that takes over after a restart is created with a hidden window', () => {
  for (const file of [new URL('server.js', src), new URL('../Start-RexDesk.ps1', src)]) {
    const text = readFileSync(file, 'utf8');
    assert.match(text, /Win32_ProcessStartup -ClientOnly -Property @\{ ShowWindow = \[uint16\]0 \}/);
    assert.match(text, /MethodName Create[^\n]*ProcessStartupInformation/);
  }
});

test('Jev anywhere starts hidden at sign-in, and an older entry that showed a window is rewritten', async () => {
  const script = path.join('D:/rex', 'scripts', 'jev-anywhere.ps1');
  const entry = value => ({ ok: true, stdout: `    Rex Desk Jev    REG_SZ    ${value}\r\n` });
  const make = saved => { const calls = []; return { calls, jev: new Anywhere({ root: 'D:/rex', dataRoot: 'Z:/nowhere', platform: 'win32', runner: async (command, args) => { calls.push(args); return args[0] === 'query' ? entry(saved) : { ok: true, stdout: '' }; } }) }; };
  const old = make(`powershell.exe -WindowStyle Hidden -File "${script}"`);
  assert.match(old.jev.windowsCommand(), /^conhost\.exe --headless powershell\.exe /);
  assert.equal(await old.jev.repair({ installed: false }), true);
  assert.match(old.calls[1][old.calls[1].indexOf('/d') + 1], /^conhost\.exe --headless/);
  const other = make('powershell.exe -WindowStyle Hidden -File "E:/other/scripts/jev-anywhere.ps1"');
  assert.equal(await other.jev.repair({ installed: false }), false, 'a checkout leaves another folder alone');
  assert.equal(await other.jev.repair({ installed: true }), true, 'the installed app takes it over');
  assert.equal(await make(old.jev.windowsCommand()).jev.repair({ installed: true }), false);
});

test('the sign-in shortcut is left alone by a copy that did not make it, and an old one is rewritten hidden', async () => {
  const before = { APPDATA: process.env.APPDATA, REX_DESK_EXE: process.env.REX_DESK_EXE, platform: Object.getOwnPropertyDescriptor(process, 'platform') };
  const home = mkdtempSync(path.join(os.tmpdir(), 'rex-start-'));
  process.env.APPDATA = home; delete process.env.REX_DESK_EXE; Object.defineProperty(process, 'platform', { value: 'win32' });
  try {
    const folder = path.join(home, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'), file = path.join(folder, 'Rex Desk server.lnk');
    mkdirSync(folder, { recursive: true });
    const root = path.join(home, 'checkout'), writes = [];
    const run = async (command, args, options) => { writes.push({ script: args.at(-1), options }); };
    const old = Buffer.from(`C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -WindowStyle Hidden -File "${path.join(root, 'Start-RexDesk.ps1')}"`, 'utf16le');
    writeFileSync(file, old);
    await setAutostart(true, path.join(home, 'another-copy'), { run });
    assert.equal(writes.length, 0, 'saving Settings in another copy must not repoint the sign-in entry');
    assert.equal(await repairAutostart(path.join(home, 'another-copy'), { run }), false);
    assert.equal(await repairAutostart(root, { run }), true);
    assert.match(writes[0].script, /conhost\.exe/);
    assert.match(writes[0].script, /--headless powershell\.exe/);
    assert.equal(writes[0].options.windowsHide, true);
    writeFileSync(file, Buffer.from('conhost.exe --headless powershell.exe', 'utf16le'));
    assert.equal(await repairAutostart(root, { run }), false);
    writeFileSync(file, old);
    process.env.REX_DESK_EXE = 'C:\\Rex Desk\\rex-desk.exe';
    assert.equal(await repairAutostart(path.join(home, 'payload'), { run }), true, 'the installed app takes it over');
    assert.equal(writes.at(-1).options.env.REX_EXE, process.env.REX_DESK_EXE);
  } finally {
    Object.defineProperty(process, 'platform', before.platform);
    for (const name of ['APPDATA', 'REX_DESK_EXE']) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
  }
});
