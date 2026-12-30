// Claude Code and Codex from Rex Desk, with a stand-in for both programs: no real one is started and nothing leaves this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, linkSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { hiddenTerminal } from '../src/hidden-terminal.js';
import { Programs, inTerminal, personEnvironment } from '../src/outside/programs.js';

const hex = letter => letter.repeat(24);
const ADDRESS = `https://mcp.rexdesk.dev/cn_${hex('a')}`, OLD = `https://mcp.rexdesk.dev/cn_${hex('b')}`;
const tick = () => new Promise(resolve => setImmediate(resolve));
const until = async check => { for (let i = 0; i < 500; i++) { if (check()) return; await tick(); } assert.fail('it never happened'); };

// Plays `claude` and `codex`: keeps the entries they would keep and writes down every start. A sign-in waits until the test ends it.
function standIn({ platform = 'win32', claude = {}, local = {}, codex = {}, fail = [], signedIn = false, limit, commandLimit, find, now } = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const world = { home, calls: [], stopped: [], waiting: [], codex: { ...codex }, fail: new Set(fail) };
  const file = path.join(home, '.claude.json');
  const servers = entries => Object.fromEntries(Object.entries(entries).map(([name, url]) => [name, { type: 'http', url }]));
  writeFileSync(file, JSON.stringify({ mcpServers: servers(claude), projects: Object.fromEntries(Object.entries(local).map(([folder, entries]) => [folder, { mcpServers: servers(entries) }])) }));
  const toml = () => writeFileSync(path.join(home, 'codex', 'config.toml'), Object.entries(world.codex).map(([name, url]) => `[mcp_servers.${name}]\nurl = "${url}"\n`).join(''));
  mkdirSync(path.join(home, 'codex'));
  toml();
  world.claude = () => Object.fromEntries(Object.entries(JSON.parse(readFileSync(file, 'utf8')).mcpServers).map(([name, server]) => [name, server.url]));
  world.local = folder => Object.keys(JSON.parse(readFileSync(file, 'utf8')).projects[folder].mcpServers);
  const change = work => { const data = JSON.parse(readFileSync(file, 'utf8')); work(data); writeFileSync(file, JSON.stringify(data)); };
  const auth = new Map();

  const fake = (command, args, options) => {
    const child = Object.assign(new EventEmitter(), { pid: 1000 + world.calls.length, exitCode: null, signalCode: null, stdout: options.stdio[1] === 'pipe' ? new PassThrough() : null, stdin: null });
    const end = (code, out = '') => {
      if (child.exitCode !== null) return;
      child.exitCode = code;
      if (out) child.stdout.write(out);
      child.emit('exit', code); setImmediate(() => child.emit('close', code));
    };
    child.kill = () => end(1);
    const terminal = /powershell|script$/i.test(command);
    const words = terminal ? ['mcp', 'login'] : args.slice(args.indexOf('mcp'));
    world.calls.push({ command, args, options, words, pid: child.pid, child });
    setImmediate(() => {
      const [, verb] = words;
      if (world.fail.has(verb)) return end(1);
      if (verb === 'list') return end(0, JSON.stringify(Object.entries(world.codex).map(([name, url]) => ({ name, transport: { url }, auth_status: auth.get(name) || 'unknown' }))));
      if (verb === 'logout') return end(0);
      if (verb === 'remove') {
        const name = words.at(-1);
        if (command.includes('codex')) delete world.codex[name];
        else change(data => { delete (words.includes('local') ? data.projects[options.cwd] : data).mcpServers[name]; });
        toml(); return end(0);
      }
      if (verb === 'add' && !command.includes('codex')) { change(data => { data.mcpServers[words.at(-2)] = { type: 'http', url: words.at(-1) }; }); return end(0); }
      if (verb === 'add') { world.codex[words[2]] = words[4]; auth.set(words[2], signedIn ? 'o_auth' : 'not_logged_in'); toml(); if (!signedIn) return end(0); }
      world.waiting.push({ end, verb });
    });
    return child;
  };

  // The terminal nobody sees, on Windows.
  const unseen = (command, args, options) => {
    const child = fake(command, args, { ...options, stdio: [], hidden: true });
    return Object.assign(child, { stop: () => { world.stopped.push(child.pid); child.kill(); } });
  };
  world.programs = new Programs({
    spawn: fake, terminal: unseen, platform, home, env: { PATH: 'x', CODEX_HOME: path.join(home, 'codex') },
    ...(limit ? { limit } : {}), ...(commandLimit ? { commandLimit } : {}), ...(now ? { now } : {}),
    find: find || (name => ({ command: `/bin/${name}`, args: [] })),
    stopProcessTree: child => { world.stopped.push(child.pid); child.kill(); },
  });
  // What the desk calls its own: these two addresses. Any other at our host is another account's or another Rex Desk's.
  world.programs.own = cn => [`cn_${hex('a')}`, `cn_${hex('b')}`].includes(cn);
  // A program's Allow or No.
  world.answer = async (code = 0) => { await until(() => world.waiting.length); world.waiting.shift().end(code); };
  world.verbs = () => world.calls.map(call => call.words[1] + (call.words[1] === 'remove' || call.words[1] === 'logout' ? ` ${call.words.at(-1)}` : ''));
  return world;
}

test('has() looks once a minute and never starts the program', () => {
  let looks = 0, at = 1000000, there = false;
  const world = standIn({ now: () => at, find: name => { looks++; return there ? { command: name, args: [] } : null; } });
  assert.equal(world.programs.has('claude-code'), false);
  there = true;
  at += 59000;
  assert.equal(world.programs.has('claude-code'), false);
  at += 2000;
  assert.equal(world.programs.has('claude-code'), true);
  assert.equal(looks, 2);
  assert.equal(world.programs.has('toString'), false);
  assert.equal(world.calls.length, 0);
});

test('Claude Code: the entry goes in for the whole user, then it signs in in a hidden terminal', async () => {
  const world = standIn();
  const going = world.programs.start('claude-code', ADDRESS);
  assert.equal(world.programs.state('claude-code'), 'busy');
  await world.answer(0);
  await going;
  assert.equal(world.programs.state('claude-code'), '');
  const [add, login] = world.calls;
  assert.deepEqual(add.args, ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'rexdesk', ADDRESS]);
  assert.deepEqual([login.command, login.args, login.options.hidden], ['/bin/claude', ['mcp', 'login', 'rexdesk'], true], 'itself, with no shell around it');
  assert.equal(add.options.windowsHide, true);
  assert.equal(world.calls.length, 2);
});

test('Claude Code: a sign-in that was refused is failed, and nothing was thrown', async () => {
  const world = standIn();
  const going = world.programs.start('claude-code', ADDRESS);
  await world.answer(1);
  await going;
  assert.equal(world.programs.state('claude-code'), 'failed');
});

test('Codex: adding signs in by itself; a second sign-in only when it did not', async () => {
  const one = standIn({ signedIn: true });
  const first = one.programs.start('codex', ADDRESS);
  await one.answer(0);
  await first;
  assert.equal(one.programs.state('codex'), '');
  assert.deepEqual(one.verbs(), ['list', 'add', 'list']);
  assert.deepEqual(one.calls[1].args, ['mcp', 'add', 'rexdesk', '--url', ADDRESS]);

  const two = standIn();
  const second = two.programs.start('codex', ADDRESS);
  await two.answer(0);
  await second;
  assert.equal(two.programs.state('codex'), '');
  assert.deepEqual(two.verbs(), ['list', 'add', 'list', 'login']);
});

test('our old entry is taken out, whatever its name, path or folder; Codex also signs it out first', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'project-'));
  const claude = standIn({ claude: { 'rex-desk': OLD, other: 'https://example.com/mcp' }, local: { [folder]: { mine: ADDRESS } } });
  const going = claude.programs.start('claude-code', ADDRESS);
  await claude.answer(0);
  await going;
  assert.deepEqual(claude.claude(), { other: 'https://example.com/mcp', rexdesk: ADDRESS });
  assert.deepEqual(claude.local(folder), []);
  const removes = claude.calls.filter(call => call.words[1] === 'remove');
  assert.deepEqual(removes.map(call => [call.words.slice(2).join(' '), call.options.cwd]), [['--scope user rex-desk', claude.home], ['--scope local mine', folder]]);
  assert.equal(claude.verbs().some(verb => verb.startsWith('logout')), false);

  const codex = standIn({ codex: { rexdesk: OLD }, signedIn: true });
  const next = codex.programs.start('codex', ADDRESS);
  await codex.answer(0);
  await next;
  assert.deepEqual(codex.verbs(), ['list', 'logout rexdesk', 'remove rexdesk', 'add', 'list']);
  assert.deepEqual(codex.codex, { rexdesk: ADDRESS });
});

test('lock: an entry of another account or another Rex Desk on this computer stays', async () => {
  const theirs = `https://mcp.rexdesk.dev/cn_${hex('c')}`;
  for (const app of ['claude-code', 'codex']) {
    const world = standIn({ claude: { rexdesk: theirs, mine: OLD }, codex: { rexdesk: theirs, mine: OLD }, signedIn: true });
    const going = world.programs.start(app, ADDRESS);
    await world.answer(0);
    await going;
    assert.deepEqual(app === 'codex' ? world.codex : world.claude(), { rexdesk: theirs, 'rexdesk-2': ADDRESS });
    await world.programs.remove(app, ADDRESS);
    assert.deepEqual(app === 'codex' ? world.codex : world.claude(), { rexdesk: theirs });
    assert.equal(world.calls.some(call => ['remove', 'logout'].includes(call.words[1]) && call.words.at(-1) === 'rexdesk'), false);
  }
});

test('lock: a person\'s own rexdesk that points elsewhere is never touched, ours is rexdesk-2', async () => {
  const theirs = { rexdesk: 'https://example.com/mcp', 'rexdesk-2': 'https://mcp.rexdesk.dev.example.com/x' };
  for (const app of ['claude-code', 'codex']) {
    const world = standIn({ claude: theirs, codex: theirs, signedIn: true });
    const going = world.programs.start(app, ADDRESS);
    await world.answer(0);
    await going;
    assert.deepEqual(app === 'codex' ? world.codex : world.claude(), { ...theirs, 'rexdesk-3': ADDRESS });
    assert.equal(world.calls.some(call => ['remove', 'logout'].includes(call.words[1])), false);
    assert.match(world.programs.lines(app, ADDRESS)[1], / login rexdesk-3$/);
  }
});

test('nothing is changed when the settings cannot be read', async () => {
  const codex = standIn({ codex: { rexdesk: 'https://example.com/mcp' }, fail: ['list'] });
  await codex.programs.start('codex', ADDRESS);
  assert.equal(codex.programs.state('codex'), 'failed');
  assert.deepEqual(codex.verbs(), ['list']);

  const claude = standIn();
  writeFileSync(path.join(claude.home, '.claude.json'), '{ half');
  await claude.programs.start('claude-code', ADDRESS);
  assert.equal(claude.programs.state('claude-code'), 'failed');
  assert.equal(claude.calls.length, 0);
});

test('lock: only an address of ours, whole and alone, ever reaches a command', async () => {
  const bad = [`${ADDRESS}x`, `${ADDRESS}/`, `${ADDRESS}\n`, `${ADDRESS} --scope project`, `${ADDRESS}&calc`, `http://mcp.rexdesk.dev/cn_${hex('a')}`, `https://mcp.rexdesk.dev.evil.com/cn_${hex('a')}`,
    `https://mcp.rexdesk.dev/cn_${hex('A')}`, `https://mcp.rexdesk.dev/x/cn_${hex('a')}`, 'https://mcp.rexdesk.dev/cn_123', '', undefined, { toString: () => ADDRESS }];
  const world = standIn({ claude: { mine: OLD } });
  for (const address of bad) {
    for (const app of ['claude-code', 'codex']) {
      const going = world.programs.start(app, address);
      // At once, not after trying: nothing was begun.
      assert.equal(world.programs.state(app), 'failed');
      await going;
      assert.equal(await world.programs.remove(app, address), false);
      assert.deepEqual(world.programs.lines(app, address), ['', '']);
    }
  }
  assert.equal(world.calls.length, 0);
});

test('the two lines to paste', () => {
  const world = standIn({ codex: { rexdesk: OLD } });
  assert.deepEqual(world.programs.lines('claude-code', ADDRESS), [`claude mcp add --transport http --scope user rexdesk ${ADDRESS}`, 'claude mcp login rexdesk']);
  assert.deepEqual(world.programs.lines('codex', ADDRESS), [`codex mcp add rexdesk --url ${ADDRESS}`, 'codex mcp login rexdesk']);
});

test('lock: Off removes only an entry with exactly this address', async () => {
  const entries = { rexdesk: ADDRESS, older: OLD, other: 'https://example.com/mcp' };
  for (const app of ['claude-code', 'codex']) {
    const world = standIn({ claude: entries, codex: entries });
    assert.equal(await world.programs.remove(app, ADDRESS), true);
    assert.deepEqual(app === 'codex' ? world.codex : world.claude(), { older: OLD, other: 'https://example.com/mcp' });
    assert.equal(await world.programs.remove(app, ADDRESS), true);
    assert.equal(world.verbs().filter(verb => verb.startsWith('remove')).length, 1);
  }
});

test('stop ends the sign-in that waits, by its own process only, and leaves no failure', async () => {
  const world = standIn();
  const going = world.programs.start('claude-code', ADDRESS);
  await until(() => world.waiting.length);
  const login = world.calls.at(-1);
  world.programs.stop('claude-code');
  assert.equal(world.programs.state('claude-code'), '');
  await going;
  assert.equal(world.programs.state('claude-code'), '');
  assert.deepEqual(world.stopped, [login.pid]);
});

test('lock: a program that already ended is not ended again, and no other one is', async () => {
  const world = standIn({ platform: 'darwin' });
  const going = world.programs.start('claude-code', ADDRESS);
  await until(() => world.waiting.length);
  // It has ended but says so only now: its number may belong to someone else.
  const login = world.calls.at(-1);
  login.child.exitCode = 0;
  world.programs.stop('claude-code');
  login.child.emit('exit', 0);
  await going;
  assert.deepEqual(world.stopped, []);
});

test('the sign-in ends by itself after its time and is failed', async () => {
  const world = standIn({ limit: 1500 });
  // The timer does not keep Node running, so the test does.
  const awake = setInterval(() => {}, 50);
  await world.programs.start('claude-code', ADDRESS);
  clearInterval(awake);
  assert.equal(world.programs.state('claude-code'), 'failed');
  assert.deepEqual(world.stopped, [world.calls.at(-1).pid]);
});

test('a command that hangs is ended by its own number', async () => {
  const world = standIn({ commandLimit: 20, fail: [] });
  const programs = world.programs, spawned = [];
  programs.spawn = () => { const child = Object.assign(new EventEmitter(), { pid: 7, exitCode: null, signalCode: null, stdout: new PassThrough(), stdin: null }); child.kill = () => child.emit('close', 1); spawned.push(child); return child; };
  // The timer of a command does not keep Node running, so the test does.
  const awake = setInterval(() => {}, 50);
  await programs.start('codex', ADDRESS);
  clearInterval(awake);
  assert.equal(programs.state('codex'), 'failed');
  assert.deepEqual(world.stopped, [7]);
});

test('a second start ends the first', async () => {
  const world = standIn();
  const first = world.programs.start('claude-code', OLD);
  await until(() => world.waiting.length);
  const login = world.calls.at(-1);
  world.waiting.length = 0;
  const second = world.programs.start('claude-code', ADDRESS);
  await first;
  assert.equal(world.programs.state('claude-code'), 'busy');
  await world.answer(0);
  await second;
  assert.equal(world.programs.state('claude-code'), '');
  assert.deepEqual(world.stopped, [login.pid]);
  assert.deepEqual(world.claude(), { rexdesk: ADDRESS });
});

test('a waiting sign-in does not hold up Off for another address', async () => {
  const world = standIn();
  const going = world.programs.start('claude-code', ADDRESS);
  await until(() => world.waiting.length);
  assert.equal(await world.programs.remove('claude-code', OLD), true);
  assert.equal(world.programs.state('claude-code'), 'busy');
  assert.deepEqual(world.stopped, []);
  // Off for the address that waits ends the wait first.
  assert.equal(await world.programs.remove('claude-code', ADDRESS), true);
  await going;
  assert.equal(world.programs.state('claude-code'), '');
  assert.equal(world.stopped.length, 1);
  assert.deepEqual(world.claude(), {});
});

test('close ends every waiting sign-in and nothing starts after it', async () => {
  const world = standIn();
  const going = [world.programs.start('claude-code', ADDRESS), world.programs.start('codex', ADDRESS)];
  await until(() => world.waiting.length === 2);
  world.programs.close();
  await Promise.all(going);
  assert.equal(world.stopped.length, 2);
  const after = world.calls.length;
  await world.programs.start('claude-code', ADDRESS);
  assert.equal(world.calls.length, after);
});

test('lock: nothing secret comes back in an error, a state or a log', async t => {
  const said = [];
  for (const name of ['log', 'warn', 'error', 'info']) t.mock.method(console, name, (...args) => said.push(args.join(' ')));
  const thrown = () => { throw new Error(`spawn failed for ${ADDRESS}`); };
  const world = standIn({ claude: { rexdesk: ADDRESS } });
  world.programs.spawn = thrown;
  await world.programs.start('claude-code', ADDRESS);
  await world.programs.start('codex', ADDRESS);
  assert.equal(world.programs.state('claude-code'), 'failed');
  assert.equal(await world.programs.remove('codex', ADDRESS), false);
  world.programs.find = thrown;
  world.programs.found.clear();
  assert.equal(world.programs.has('codex'), false);
  // Only what a program says in a list is read; nothing else it prints is taken in at all.
  const quiet = standIn();
  const going = quiet.programs.start('codex', ADDRESS);
  await quiet.answer(1);
  await going;
  for (const call of quiet.calls) assert.deepEqual([call.options.stdio[1], call.options.stdio[2]], [call.words[1] === 'list' ? 'pipe' : 'ignore', 'ignore']);
  assert.deepEqual(said, []);
});

test('the programs get the person\'s settings, never what only our agents get', () => {
  const env = { PATH: 'p', CLAUDE_CONFIG_DIR: 'mine', CODEX_HOME: 'also mine', BROWSER: 'b', HTTPS_PROXY: 'proxy' };
  assert.deepEqual(personEnvironment({ ...env, REX_DATA_DIR: 'd', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', ANTHROPIC_API_KEY: 'k', CI: '1' }), env);
  // Rex Desk started from inside an agent has that agent's settings folders too.
  assert.deepEqual(personEnvironment({ ...env, REX_AI_PROVIDER: 'claude', REX_AGENT_TOKEN: 't' }), { PATH: 'p', BROWSER: 'b', HTTPS_PROXY: 'proxy' });
  const world = standIn();
  assert.deepEqual(new Programs({ env: { ...env, REX_DESK_TOKEN: 't' }, home: world.home }).env, env);
});

test('Mac and Linux get their terminal from script, with every argument apart', () => {
  assert.deepEqual(inTerminal('darwin', '/a b/claude', ['mcp', 'login', 'rexdesk']), ['/usr/bin/script', ['-q', '/dev/null', '/a b/claude', 'mcp', 'login', 'rexdesk']]);
  assert.deepEqual(inTerminal('linux', "/o'dd/claude", ['mcp', '$(x)']), ['script', ['-q', '-e', '-c', "'/o'\\''dd/claude' 'mcp' '$(x)'", '/dev/null']]);
});

const there = await import('node-pty').then(() => true, () => false);
const REAL = { skip: process.platform !== 'win32' ? 'Windows only' : !there && !process.env.CI && 'node-pty is not installed here' };
test('Windows: the hidden terminal keeps odd paths and arguments as they are, and the exit code', REAL, async () => {
  const folder = path.join(mkdtempSync(path.join(os.tmpdir(), 'odd-')), "a b 'c' ’d‘ ឃ $(x) %PATH% & ^");
  mkdirSync(folder);
  const program = path.join(folder, 'node ខ្មែរ.exe'), script = path.join(folder, 'say it.cjs'), out = path.join(folder, 'got.json');
  try { linkSync(process.execPath, program); } catch { copyFileSync(process.execPath, program); }
  writeFileSync(script, "require('node:fs').writeFileSync(process.argv[2], JSON.stringify({ tty: Boolean(process.stdin.isTTY && process.stdout.isTTY), args: process.argv.slice(3) })); process.exit(3);");
  const args = ['two words', 'a"quote', "it's", '‘curly’', 'ខ្មែរ', '%PATH%', '$(exit 9)', '`n', 'a&b|c^d>e', 'back\\', 'end\\"', ''];
  const child = hiddenTerminal(program, [script, out, ...args], { cwd: folder, env: personEnvironment(process.env) });
  const code = await new Promise(resolve => child.on('exit', resolve));
  assert.equal(code, 3);
  assert.equal(existsSync(out), true);
  const got = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(got.args, args);
  assert.equal(got.tty, true, 'it is a real terminal');
});

test('Windows: stop ends what runs in the hidden terminal, and a program that is not there says so', REAL, async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'hidden-')), out = path.join(folder, 'pid.txt'), script = path.join(folder, 'stay.cjs');
  const env = personEnvironment(process.env);
  writeFileSync(script, "require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);");
  const child = hiddenTerminal(process.execPath, [script, out], { cwd: folder, env }), ended = new Promise(resolve => child.on('exit', resolve));
  for (const end = Date.now() + 60000; !existsSync(out) && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 100));
  const pid = Number(readFileSync(out, 'utf8')); child.stop(); await ended;
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(await new Promise(resolve => hiddenTerminal(path.join(folder, 'gone.exe'), [], { cwd: folder, env }).on('exit', resolve)), -1);
});
