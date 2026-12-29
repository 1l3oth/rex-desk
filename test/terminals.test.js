import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { temporary } from './helpers.js';
import { pretend, terminalDesk as desk, until } from './pretend-terminals.js';
import { classify } from '../src/monitor.js';
import { personEnvironment, withSettings } from '../src/person-env.js';
import { runningIn, settingsHere, shellsHere, Terminals } from '../src/terminals.js';

test('a terminal opens in a folder of this computer, what it prints reaches the window in order, and typing reaches it', async () => {
  const { app, hosts, places, door, look, list } = await desk();
  try {
    const where = (await door('folders')).body;
    assert.deepEqual(where.folders.map(item => item.id), ['project:notes', 'project:shop', 'home'], 'a project that is not on this computer is left out');
    assert.deepEqual(where.shells, [{ id: 'one', name: 'Shell One' }, { id: 'two', name: 'Shell Two' }], 'where a program is stays on the server');
    const page = await look(), { status, body: { id } } = await door('open', { folder: 'project:notes', cols: 90, rows: 30 });
    assert.equal(status, 200); const [host] = hosts;
    assert.deepEqual(host.told, [{ do: 'open', id, file: '/shell/one', args: ['-x'], cwd: places[0].path, env: { HOME: '/home' }, cols: 90, rows: 30 }]);
    host.says({ id, pid: 77 }); for (const text of ['PS D:\\', 'notes> ', '\x1b[32mready\x1b[0m']) host.says({ id, text });
    await until(() => page.got.filter(item => item.text).map(item => item.text).join('') === 'PS D:\\notes> \x1b[32mready\x1b[0m', 'the text');
    assert.deepEqual(list(page).map(({ name, path: at, shell, running, state }) => ({ name, at, shell, running, state })), [{ name: 'Notes App', at: places[0].path, shell: 'Shell One', running: '', state: 'open' }]);
    await door('type', { id, text: 'npm test\r' }); await door('size', { id, cols: 5000, rows: -3 }); await door('stop', { id });
    assert.deepEqual(host.told.slice(1), [{ do: 'type', id, text: 'npm test\r' }, { do: 'size', id, cols: 500, rows: 5 }, { do: 'type', id, text: '\x03' }]);
    assert.equal((await door('open', { folder: 'home', shell: 'two' })).status, 200); assert.equal(hosts.length, 1, 'one process holds them all'); assert.equal(host.told.at(-1).file, '/shell/two');
  } finally { await app.close(); }
});

test('the window names a folder and a program by id, and nothing else counts', async () => {
  const { app, hosts, places, door } = await desk();
  try {
    for (const input of [{}, { folder: places[0].path }, { folder: 'project:gone' }, { folder: 'project:none' }, { folder: 'tree:none' }, { folder: '../..' }, { folder: 'project:notes', shell: '/bin/evil' }, { folder: ['project:notes'], shell: 'none' }])
      assert.equal((await door('open', input)).status, 400, JSON.stringify(input));
    assert.equal(hosts.length, 0);
    const { body: { id } } = await door('open', { folder: 'project:notes', path: 'C:\\elsewhere', cwd: 'C:\\elsewhere', file: 'evil.exe', args: ['/c'], env: { PATH: 'evil' } });
    assert.deepEqual([hosts[0].told[0].cwd, hosts[0].told[0].file, hosts[0].told[0].env], [places[0].path, '/shell/one', { HOME: '/home' }]);
    assert.equal((await door('type', { id: 'other', text: 'x' })).body.code, 'terminal_closed');
    assert.equal((await door('type', { id, text: 'x'.repeat(65 * 1024) })).body.code, 'terminal_text'); assert.equal(hosts[0].told.length, 1);
    for (let count = 1; count < 8; count += 1) assert.equal((await door('open', { folder: 'project:shop' })).status, 200);
    const ninth = await door('open', { folder: 'project:shop' }); assert.equal(ninth.status, 409); assert.equal(ninth.body.error, '8 terminals are open. Close one first.');
  } finally { await app.close(); }
});

test('the sign-in and the sign-out of one account are two terminals, and with eight open nothing is prepared for a ninth', async () => {
  const { app, door } = await desk(); let made = 0, go; const ready = new Promise(done => { go = done; });
  try {
    app.desk.agents.terminalJob = async ({ provider, act }) => { made += 1; if (provider === 'codex') await ready; return { about: { kind: `ai-${act}`, what: provider }, cwd: app.store.directory, env: {}, file: 'x', args: [] }; };
    const ai = (provider, act) => door('ai', { provider, profile: '', act }), out = await ai('gemini', 'out'), into = await ai('gemini', 'in');
    assert.notEqual(into.body.id, out.body.id); assert.equal((await ai('gemini', 'in')).body.id, into.body.id, 'pressed again'); assert.equal(made, 2);
    for (let count = 2; count < 7; count += 1) assert.equal((await door('open', { folder: 'home' })).status, 200);
    const last = ai('codex', 'in'); await until(() => made === 3, 'the eighth is on its way'); assert.equal((await door('open', { folder: 'home' })).status, 409, 'its place is taken'); go(); assert.equal((await last).status, 200);
    const ninth = await ai('claude', 'in'); assert.equal(ninth.status, 409); assert.equal(ninth.body.error, '8 terminals are open. Close one first.'); assert.equal(made, 3, 'its account is as it was');
  } finally { go(); await app.close(); }
});

test('a window that comes back gets the kept text first, then a mark, then only what is new', async () => {
  const { app, hosts, door, look, list } = await desk();
  try {
    const first = await look(), { body: { id } } = await door('open', { folder: 'project:notes' }), [host] = hosts;
    host.says({ id, text: 'old one\r\n' }); await until(() => first.got.some(item => item.text), 'the first text');
    const second = await look(); await until(() => first.over, 'the first window is let go'); await until(() => second.got.some(item => item.drawn), 'the mark');
    assert.deepEqual(second.got.slice(-2), [{ id, text: 'old one\r\n', old: true }, { drawn: true }]); assert.equal(list(second).length, 1);
    host.says({ id, text: 'new one' }); await until(() => second.got.at(-1).text === 'new one' && !second.got.at(-1).old, 'the new text');
    // In pieces that end in the middle of a line, as a program prints them.
    const long = Array.from({ length: 40 }, (_, line) => `${String(line).padStart(3, '0')}\x1b[31m${'x'.repeat(40_000)}\x1b[0m\r\n`).join(''); for (let at = 0; at < long.length; at += 7001) host.says({ id, text: long.slice(at, at + 7001) });
    const third = await look(); await until(() => third.got.some(item => item.drawn), 'the mark again');
    const { text } = third.got.find(item => item.old); assert.ok(text.length <= 1024 * 1024 && text.length > 900_000, `${text.length}`); assert.match(text, /^\d{3}\x1b\[31m/, 'from the start of a line'); assert.ok(text.endsWith('\r\n') && text.includes('039'));
  } finally { await app.close(); }
});

test('closing asks while something runs, and says what it is', async () => {
  const { app, hosts, below, door, ask, own, look, list } = await desk();
  try {
    const page = await look(), { body: { id } } = await door('open', { folder: 'project:notes' }), { body: { id: other } } = await door('open', { folder: 'project:shop' }), [host] = hosts;
    host.says({ id, pid: 77 }); host.says({ id: other, pid: 88 });
    below.list = [{ pid: 77, ppid: 1, name: 'pwsh.exe', cmd: 'pwsh' }, { pid: 88, ppid: 1, name: 'pwsh.exe', cmd: 'pwsh' }, { pid: 78, ppid: 77, name: 'node.exe', cmd: '"C:\\dev\\node.exe" npm-cli.js run dev' }];
    await door('type', { id, text: 'npm run dev\r' }); await until(() => list(page).find(item => item.id === id)?.running === 'preview', 'the preview');
    const update = await ask('/api/update/install', {}, own); assert.equal(update.status, 400); assert.equal(update.body.error, 'Your terminal is still working. Update when it finishes, or stop it first.');
    assert.deepEqual((await door('close', { id })).body, { asks: true }); assert.deepEqual((await door('close')).body, { asks: true }); assert.equal(list(page).length, 2);
    assert.deepEqual((await door('close', { id: other })).body, {}); assert.deepEqual(host.told.at(-1), { do: 'end', id: other, idle: true });
    below.list = below.list.slice(0, 2); await until(() => list(page)[0].running === '', 'it ended');
    below.list.push({ pid: 79, ppid: 77, name: 'git.exe', cmd: 'git log' });
    assert.deepEqual((await door('close', { id })).body, { asks: true }, 'asked again at this moment, not only what was seen before');
    assert.deepEqual((await door('close', { id, sure: true })).body, {}); assert.deepEqual(host.told.at(-1), { do: 'end', id, idle: false });
    await until(() => list(page).length === 0, 'none left'); assert.equal((await door('type', { id, text: 'x' })).status, 404);
  } finally { await app.close(); }
});

test('a terminal closes also when it cannot be looked up what runs in it, and a work folder stays then', async () => {
  const { app, hosts, below, places, door } = await desk();
  try {
    const { id } = (await door('open', { folder: 'project:notes' })).body; hosts[0].says({ id, pid: 77 });
    Object.defineProperty(below, 'list', { get() { throw new Error('No list now.'); } });
    assert.equal(await app.desk.terminals.leaves(places[0].path), false); assert.deepEqual((await door('close', { id })).body, {});
    assert.equal(await app.desk.terminals.leaves(places[0].path), true, 'nothing is open there any more');
  } finally { await app.close(); }
});

test('a program that starts between two looks, or long after Enter, is noticed too', async () => {
  const { app, hosts, below, door, look, list } = await desk();
  try {
    const page = await look(), { id } = (await door('open', { folder: 'project:notes' })).body; hosts[0].says({ id, pid: 77 });
    const shell = { pid: 77, ppid: 1, name: 'pwsh.exe', cmd: 'pwsh' }, program = { pid: 78, ppid: 77, name: 'node.exe', cmd: 'node server.js' }; let looks = 0;
    // The first look falls between "npm test" and "npm run dev".
    Object.defineProperty(below, 'list', { configurable: true, get: () => (looks += 1) > 1 ? [shell, program] : [shell] });
    await door('type', { id, text: 'npm test; npm run dev\r' }); await until(() => list(page)[0].running, 'the second of two programs');
    Object.defineProperty(below, 'list', { configurable: true, writable: true, value: [shell] }); await until(() => list(page)[0].running === '', 'it ended');
    await new Promise(done => setTimeout(done, 200)); below.list = [shell, program]; await new Promise(done => setTimeout(done, 100));
    assert.equal(list(page)[0].running, '', 'nothing is looked up while nothing happens');
    hosts[0].says({ id, text: 'ready\r\n' }); await until(() => list(page)[0].running, 'one that says something long after Enter');
    page.request.destroy();
  } finally { await app.close(); }
});

test('"exit" takes the tab away; a terminal that could not start stays and says why', async () => {
  const { app, hosts, door, look, list } = await desk();
  try {
    const page = await look(), { body: { id } } = await door('open', { folder: 'project:notes' }), { body: { id: broken } } = await door('open', { folder: 'project:shop' }), [host] = hosts;
    host.says({ id, ended: true, code: 0 }); host.says({ id: broken, ended: true, code: -1, failed: 'File not found' });
    await until(() => list(page).length === 1 && list(page)[0].state === 'ended', 'the broken one');
    assert.equal(list(page)[0].id, broken); assert.equal(list(page)[0].trouble, 'File not found'); assert.equal((await door('type', { id: broken, text: 'x' })).status, 404);
    await door('close', { id: broken }); await until(() => list(page).length === 0, 'closed');
  } finally { await app.close(); }
});

test('signing out ends them at once: nothing to see, nothing to type into, and the next account starts with none', async () => {
  const { app, hosts, door, ask, own, look } = await desk();
  try {
    const page = await look(), { body: { id } } = await door('open', { folder: 'project:notes' }), [host] = hosts;
    host.says({ id, text: 'secret' }); await until(() => page.got.some(item => item.text), 'the text');
    const out = ask('/api/auth/logout', {}, own); await until(() => page.over, 'the window is cut off'); await until(() => host.told.some(item => item.do === 'leave'), 'told to leave');
    host.says({ id, text: 'too late' }); assert.equal((await door('type', { id, text: 'rm' })).status, 403); assert.ok(!host.told.some(item => item.text === 'rm')); assert.ok(!JSON.stringify(page.got).includes('too late'));
    await out;
    const again = await ask('/api/auth/create', { email: 'second@example.com', passphrase: 'correct horse battery' }); own.cookie = again.cookies.join('; '); own['x-rex-door'] = app.door.key.page;
    const next = await look(); await until(() => next.got.some(item => item.drawn), 'the new window'); assert.deepEqual(next.got, [{ terminals: [] }, { drawn: true }]);
    // The older process ends only now: the terminals of the next account are not its own.
    const { body: { id: theirs } } = await door('open', { folder: 'home' }); assert.equal(hosts.length, 2);
    host.says({ id: theirs, ended: true, code: 0 }); host.ends(); assert.equal((await door('type', { id: theirs, text: 'x' })).status, 200);
  } finally { await app.close(); }
});

test('the app holds a line; when it quits or crashes the terminals end, and nobody else can hold one', async () => {
  const { app, hosts, door, own } = await desk();
  const line = headers => new Promise((resolve, reject) => { const request = http.request(`http://${own.host}/api/door/app`, { method: 'POST', headers: { 'x-rex-desk': '1', 'x-rex-door': app.door.key.app, ...headers } }, response => { response.resume(); response.on('error', () => {}); resolve({ status: response.statusCode, end: () => request.destroy() }); }); request.on('error', reject); request.end(); });
  try {
    for (const headers of [{ 'x-rex-door': own['x-rex-door'] }, { 'x-rex-door': '' }, { origin: own.origin }, { 'x-forwarded-for': '203.0.113.9' }, { 'x-rex-desk': '' }]) assert.equal((await line(headers)).status, 403, JSON.stringify(headers));
    assert.equal(app.door.held, false); const first = await line(), second = await line(); assert.equal(first.status, 200); assert.equal(app.door.held, true);
    await door('open', { folder: 'project:notes' }); first.end(); await new Promise(done => setTimeout(done, 400)); assert.ok(!hosts[0].told.some(item => item.do === 'leave'), 'the other line still holds');
    second.end(); await until(() => !app.door.held, 'the line is gone'); const third = await line(); await new Promise(done => setTimeout(done, 400)); assert.ok(!hosts[0].told.some(item => item.do === 'leave'), 'a line that comes back in time holds them');
    third.end(); await until(() => hosts[0].told.some(item => item.do === 'leave'), 'they end');
    assert.equal((await door('folders')).status, 200, 'the door itself stays open');
  } finally { await app.close(); }
});

test('without the app\'s line a terminal does not stay for long', async () => {
  const { app, hosts, door } = await desk({ neverAfter: 300 });
  try { await door('open', { folder: 'project:notes' }); await until(() => hosts[0].told.some(item => item.do === 'leave'), 'it ends'); } finally { await app.close(); }
});

test('when the process that holds them is gone, the window says so and a new terminal can be opened', async () => {
  const { app, hosts, door, look } = await desk();
  try {
    const page = await look(); await door('open', { folder: 'project:notes' }); hosts[0].ends('It stopped.');
    await until(() => page.got.some(item => item.stopped), 'the word that they stopped'); assert.deepEqual(page.got.at(-1), { terminals: [], stopped: true });
    const later = await look(); await until(() => later.got.some(item => item.drawn), 'the window again'); assert.deepEqual(later.got, [{ terminals: [] }, { drawn: true }]);
    assert.equal((await door('open', { folder: 'project:notes' })).status, 200); assert.equal(hosts.length, 2); assert.equal(hosts[1].told[0].do, 'open');
  } finally { await app.close(); }
});

test('nobody else hears of them: not the page\'s data, not Monitor, and agents have no tool', async () => {
  const { app, hosts, door, ask, own } = await desk();
  try {
    const { body: { id } } = await door('open', { folder: 'project:notes' }); hosts[0].says({ id, text: 'only for me' });
    const state = await new Promise(resolve => http.get(`http://${own.host}/api/state`, { headers: own }, response => { let text = ''; response.on('data', chunk => { text += chunk; }); response.on('end', () => resolve(text)); }));
    assert.ok(state.length > 100); assert.ok(!state.includes(id)); assert.ok(!state.includes('only for me'));
    assert.deepEqual(Object.keys(app.desk.terminals), ['pid', 'running', 'leaves']); assert.equal((await ask('/api/door/look', {}, { ...own, 'x-rex-door': 'x' })).status, 403);
    const dev = [{ pid: 10, ppid: 1, name: 'node', cmd: 'server.js' }, { pid: 4000, ppid: 10, name: 'node', cmd: 'terminal-host.js' }, { pid: 11, ppid: 4000, name: 'zsh', cmd: '-zsh' }, { pid: 12, ppid: 11, name: 'node', cmd: 'vite' }, { pid: 13, ppid: 10, name: 'node', cmd: 'vite' }];
    assert.deepEqual(classify(dev, { selfPid: 10, personal: 4000 }).previews.map(item => item.pid), [13]);
  } finally { await app.close(); }
});

test('a window that does not keep up makes the programs wait, and one that never comes back is let go', async () => {
  const { hosts, make } = pretend(), listeners = {}, wrote = []; let full = false, over = false;
  const door = { held: true, on: (name, run) => { door[name] = run; }, onShut() {}, onApp() {} };
  const terminals = new Terminals({ folders: () => [{ id: 'home', name: '', path: process.cwd() }], shells: () => [{ id: 'one', file: '/one', args: [] }], settings: async () => ({}), programs: async () => [], host: make, behindFor: 60 }); terminals.attach(door);
  const stream = () => ({ write: text => { wrote.push(text); return !full; }, end: () => { over = true; }, on: (name, run) => { listeners[name] = run; } });
  door.look({}, { stream }); const { id } = await door.open({ folder: 'home' }), [host] = hosts, flows = () => host.told.filter(item => item.do === 'flow').map(item => item.go);
  full = true; host.says({ id, text: 'a lot' }); await until(() => flows().length, 'wait'); assert.deepEqual(flows(), [false]);
  full = false; listeners.drain(); assert.deepEqual(flows(), [false, true]); assert.equal(over, false);
  full = true; host.says({ id, text: 'more' }); await until(() => over, 'let go'); assert.deepEqual(flows(), [false, true, false, true], 'the programs go on without it');
  assert.equal(terminals.all.size, 1, 'and the terminal stays'); await terminals.leave(); assert.deepEqual(host.told.at(-1), { do: 'leave', idle: [id] });
});

test('a chat\'s worktree is a folder too, with its branch, as long as it is there', async () => {
  const { app, hosts, places, door, look, list } = await desk();
  try {
    app.store.put('worktree', 'w1', { id: 'w1', path: places[1].path, project: 'Shop', branch: 'temp/blue', state: 'open' }); app.store.put('worktree', 'w2', { id: 'w2', path: places[0].path, project: 'Notes App', state: 'gone' });
    const { folders } = (await door('folders', { trees: ['w1', 'w2', 'w3'] })).body; assert.deepEqual(folders.filter(item => item.id.startsWith('tree:')), [{ id: 'tree:w1', name: 'Shop', branch: 'temp/blue', path: places[1].path }]);
    const page = await look(); assert.equal((await door('open', { folder: 'tree:w2' })).status, 400); assert.equal((await door('open', { folder: 'tree:w1' })).status, 200);
    assert.equal(hosts[0].told[0].cwd, places[1].path); await until(() => list(page).length, 'the terminal'); assert.equal(list(page)[0].branch, 'temp/blue');
  } finally { await app.close(); }
});

test('an agent whose project is not in the list has its folder too, once', async () => {
  const { app, places, door } = await desk(), folder = temporary('agents-own'); mkdirSync(folder, { recursive: true });
  try {
    for (const [id, projectPath] of [['a1', folder], ['a2', folder], ['a3', places[0].path], ['a4', path.join(folder, 'not-here')], ['a5', '']]) app.store.put('specialist', id, { id, name: id, projectSlug: 'garden', projectPath });
    assert.deepEqual((await door('folders')).body.folders.map(item => [item.id, item.name]).slice(2), [['agent:a1', 'garden'], ['home', '']]);
    assert.equal((await door('open', { folder: 'agent:a1' })).status, 200);
  } finally { await app.close(); }
});

test('while an agent uses the mouse and keyboard, terminals can be seen but not used', async () => {
  const { app, hosts, door, look } = await desk();
  try {
    const { body: { id } } = await door('open', { folder: 'project:notes' }), told = hosts[0].told.length; app.desk.question.agentAtWork = () => true;
    for (const [name, data] of [['open', { folder: 'home' }], ['type', { id, text: 'x' }], ['stop', { id }], ['close', { id, sure: true }]]) assert.equal((await door(name, data)).body.code, 'agent_hands', name);
    assert.equal(hosts[0].told.length, told); const page = await look(); await until(() => page.got.some(item => item.drawn), 'it is drawn'); assert.equal((await door('folders')).status, 200); assert.equal((await door('size', { id, cols: 80, rows: 24 })).status, 200);
  } finally { await app.close(); }
});

test('signed out while a terminal opens: it never starts. A process that does not leave is ended', async context => {
  const { hosts, make } = pretend(), stream = () => ({ write: () => true, end: () => { over += 1; }, on() {} }); let ready, over = 0, asked = 0;
  const door = { held: true, on: (name, run) => { door[name] = run; }, onShut() {}, onApp() {} };
  const terminals = new Terminals({ folders: trees => { asked = trees.length; return [{ id: 'home', name: '', path: process.cwd() }]; }, shells: () => [{ id: 'one', file: '/one', args: [] }], settings: () => new Promise(done => { ready = done; }), programs: async () => [], host: options => Object.assign(make(options), { say() {} }) }); terminals.attach(door);
  const opening = door.open({ folder: 'home' }); await terminals.leave(); ready({}); await assert.rejects(opening, { code: 'terminal_closed' }); assert.equal(hosts.length, 0);
  door.look({}, { stream }); const second = door.open({ folder: 'home' }); ready({}); await second; assert.equal(hosts.length, 1);
  context.mock.timers.enable({ apis: ['setTimeout'] }); const left = terminals.leave(); assert.equal(over, 1, 'nothing more is drawn');
  context.mock.timers.tick(8000); assert.equal(hosts[0].killed, false); context.mock.timers.tick(1500); assert.equal(hosts[0].killed, true); await left;
  door.folders({ trees: Array.from({ length: 500 }, (_, at) => `t${at}`) }); assert.equal(asked, 50);
});

test('what runs in a terminal, in the words of its questions', () => {
  const shell = { pid: 1, ppid: 0, name: 'powershell.exe', cmd: 'powershell -NoLogo' }, runs = (...lines) => runningIn([shell, ...lines.map((cmd, at) => ({ pid: at + 2, ppid: at + 1, name: `${/[\w-]+/.exec(cmd)[0]}.exe`, cmd }))], 1);
  assert.equal(runs(), ''); assert.equal(runs('conhost 0x4'), ''); assert.equal(runs('gitstatusd-linux -s'), '');
  assert.equal(runs('node "C:\\dev\\npm-cli.js" run dev', 'cmd /d /s /c vite', 'node vite.js'), 'preview'); assert.equal(runs('npm start'), 'preview'); assert.equal(runs('npm run dev:ui'), 'preview');
  assert.equal(runs('node C:\\dev\\npm-cli.js test', 'node --test'), 'tests'); assert.equal(runs('node vitest.mjs'), 'tests');
  assert.equal(runs('git log'), 'command'); assert.equal(runs('node C:\\dev\\products\\start\\build.js'), 'command', 'a folder with such a name is no preview');
  const at = (pid, ppid, started) => ({ pid, ppid, name: 'node.exe', cmd: 'node work.js', started }), since = { ...shell, started: '2026-12-29T09:00:05.000Z' };
  assert.equal(runningIn([since, at(2, 1, '2026-12-29T09:00:01.000Z')], 1), '', 'Windows gives numbers out again: older than the shell is a program of somebody else');
  assert.equal(runningIn([since, at(2, 1, '2026-12-29T09:00:05.000Z')], 1), 'command'); assert.equal(runningIn([since, at(2, 1, '')], 1), 'command');
  const bash = [{ pid: 1, ppid: 0, name: 'bash.exe', cmd: 'bash --login -i' }, { pid: 2, ppid: 1, name: 'bash.exe', cmd: 'bash --login -i' }]; assert.equal(runningIn(bash, 1), '', 'Git Bash is two programs'); assert.equal(runningIn([...bash, { pid: 3, ppid: 2, name: 'git.exe', cmd: 'git log' }], 1), 'command');
});

test('a terminal gets the person\'s own settings, none of Rex Desk\'s or an agent\'s, and on Windows what is installed by now', async () => {
  const env = { PATH: 'C:\\old', Home: 'me', PORT: '4000', REX_AGENT_TOKEN: 'a', NODE_TEST_CONTEXT: 'child', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: 'x', CODEX_HOME: 'y', CI: 'true', PORTAL: 'mine' };
  assert.deepEqual(personEnvironment(env), { PATH: 'C:\\old', Home: 'me', PORTAL: 'mine' }); assert.deepEqual(withSettings({ PATH: 'a', B: '1' }, { Path: 'b' }), { B: '1', Path: 'b' });
  const windows = await settingsHere({ platform: 'win32', env, program: 'rex-desk.exe', read: async (program, args) => { assert.deepEqual([program, args], ['rex-desk.exe', ['--rex-environment']]); return Buffer.from('Path=C:\\old;C:\\new\0=C:=C:\\\0EMPTY=\0CODEX_HOME=mine\0'); } });
  assert.equal(windows.Path, 'C:\\old;C:\\new'); assert.equal(windows.PATH, undefined); assert.equal(windows.PORT, undefined); assert.equal(windows.CODEX_HOME, 'mine', 'what the person set for the whole computer is theirs'); assert.equal(windows.EMPTY, '');
  assert.equal((await settingsHere({ platform: 'win32', env, program: 'x', read: async () => { throw new Error('no'); } })).PATH, 'C:\\old');
  assert.equal((await settingsHere({ platform: 'darwin', env })).LANG, 'en_US.UTF-8'); assert.equal((await settingsHere({ platform: 'linux', env: { LC_ALL: 'km_KH.UTF-8' } })).LANG, undefined);
});

test('the shells of each system, only those that are there, the usual one first', () => {
  const env = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Me' }, on = (...parts) => shellsHere({ platform: 'win32', env, exists: file => parts.some(part => file.includes(part)) }).map(item => item.id);
  assert.deepEqual(on('powershell.exe', 'cmd.exe'), ['powershell', 'cmd']); assert.deepEqual(on('pwsh.exe', 'powershell.exe', 'cmd.exe', 'bash.exe'), ['pwsh', 'powershell', 'cmd', 'git-bash']); assert.deepEqual(on('C:\\Me\\Programs\\Git'), ['git-bash']);
  assert.deepEqual(shellsHere({ platform: 'darwin', env: {}, exists: () => true, login: () => '/bin/zsh' }), [{ id: 'login', name: 'zsh', file: '/bin/zsh', args: ['-l'] }]);
  assert.equal(shellsHere({ platform: 'linux', env: { SHELL: '/usr/bin/fish' }, exists: file => file !== '/gone', login: () => '/gone' })[0].file, '/usr/bin/fish');
  assert.equal(shellsHere({ platform: 'linux', env: {}, exists: file => file === '/bin/sh', login: () => { throw new Error('no user'); } })[0].file, '/bin/sh');
});
