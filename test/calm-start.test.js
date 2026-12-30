// Rex Desk starts PowerShell, reg, tasklist and the like only for something the person or an agent asked for, never by itself at its start or
// on a timer. The installed app asks its own program instead, and then none of them starts at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { temporary } from './helpers.js';

// The counter goes through the chats of every AI on the computer: like the loud ones it starts only for somebody who looks.
const counted = [];
const LOUD = /(?:^|[\\/\s"'])(reg|powershell|pwsh|taskkill|tasklist|wmic|wscript|cscript|schtasks)(?:\.exe)?(?=$|["'\s])/i, loud = [], timers = [], real = { ...child }, home = temporary('calm-home');
Object.assign(process.env, { APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') });
// A loud program is written down and never started.
const refused = () => Object.assign(new Error('not started in this test'), { code: 'ENOENT' });
const isLoud = (command, args) => {
  if (Array.isArray(args) && args.some(arg => /ai-usage[\\/]child\.js$/.test(arg))) counted.push(1);
  const line = [command, ...(/cmd(\.exe)?$/i.test(command) && Array.isArray(args) ? args : [])].join(' ');
  if (!LOUD.test(line)) return false;
  loud.push(line); return true;
};
// Stands in for the installed app's own program: writes down what it was asked and answers as that one does.
const OWN = path.join(home, 'rex-desk.exe'), asked = [];
const ANSWERS = { '--rex-programs': 'programs\nPID\t4\t1767000000000\t1500\t73400320\tother.exe\tother.exe --now\n', '--rex-folder': 'D:\\Picked' };
const ANSWER = `const [what, pid] = process.argv.slice(1); process.stdout.write((${JSON.stringify(ANSWERS)}[what] || 'done').replace('PID', pid || 41))`;
const instead = (command, args) => {
  if (command !== OWN) return [command, args];
  asked.push(args.join(' ')); return [process.execPath, ['-e', ANSWER, '--', ...args]];
};
for (const name of ['spawn', 'execFile', 'exec']) child[name] = (command, args, ...rest) => {
  if (!isLoud(command, args)) return real[name](...instead(command, args), ...rest);
  const none = real.spawn(process.execPath, ['-e', ''], { stdio: 'pipe', windowsHide: true }), back = [args, ...rest].find(item => typeof item === 'function');
  if (back) setImmediate(back, refused(), '', '');
  return none;
};
for (const name of ['spawnSync', 'execFileSync', 'execSync']) child[name] = (command, ...rest) => { if (isLoud(command, rest[0])) throw refused(); return real[name](command, ...rest); };
for (const name of ['execFile', 'exec']) child[name][promisify.custom] = (command, ...rest) => isLoud(command, rest[0]) ? Promise.reject(refused())
  : promisify(real[name])(...instead(command, rest[0]), ...rest.slice(1));
const every = globalThis.setInterval;
globalThis.setInterval = (work, ms, ...rest) => { timers.push({ work, ms }); return every(work, ms, ...rest); };
const later = globalThis.setTimeout, once = [];
globalThis.setTimeout = (work, ms, ...rest) => { if (ms >= 20000 && !work.length) once.push({ work, ms }); return later(work, ms, ...rest); };
// Memory is always low here.
os.totalmem = () => 2 ** 60;
syncBuiltinESMExports();

test('this test sees a loud program, however it is started', async () => {
  const names = await import('node:child_process');
  await assert.rejects(promisify(names.execFile)('powershell', ['-Command', 'x']));
  assert.throws(() => names.execFileSync('C:\\Windows\\System32\\reg.exe', ['query']));
  names.spawn('taskkill', ['/PID', '1']); names.spawn('cmd.exe', ['/c', 'start', 'powershell.exe']);
  assert.equal(loud.splice(0).length, 4);
});

const windowsOnly = timeout => ({ skip: process.platform !== 'win32', timeout });
const KINDS = [['a source checkout', false], ['the installed app', true]];
for (const [who, installed] of KINDS) test(`the start of ${who} and its timers start no reg, PowerShell, tasklist or taskkill`, windowsOnly(180000), async t => {
  if (installed) { writeFileSync(OWN, ''); process.env.REX_DESK_EXE = OWN; } else delete process.env.REX_DESK_EXE;
  t.after(() => { delete process.env.REX_DESK_EXE; timers.length = 0; });
  const { createApp, startChores } = await import('../src/server.js');
  const data = path.join(home, installed ? 'data-installed' : 'data'); mkdirSync(data, { recursive: true });
  await startChores(data); await startChores(data);
  assert.deepEqual(asked.splice(0), installed ? ['--rex-forget-jev'] : [], 'an old data folder is looked after once');
  const app = await createApp({ dataDirectory: data, port: 0, fetcher: async () => { throw new Error('no network'); } });
  try {
    assert.ok(app.desk, 'the desk is open'); app.desk.usage.roots = []; app.desk.usage.book.due = () => false;
    const own = timers.filter(item => item.ms >= 1000), slow = own.find(item => item.ms === 15000); assert.ok(slow, 'the 15 second timer');
    let looked = 0; const { monitor } = app.desk, tick = monitor.tick.bind(monitor); monitor.tick = () => { looked++; return tick(); };
    // What waits for a first time after the start, then an hour of the 15 second timer, and each other timer a few times.
    for (const item of once.splice(0)) item.work();
    for (let at = 0; at < 240; at++) {
      slow.work(); if (at % 60 === 0) for (const item of own) if (item !== slow) item.work();
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.ok(looked >= 20, 'memory was looked at'); assert.deepEqual(loud, []); assert.equal(counted.length, 0, 'nobody looked at the tokens');
    assert.equal((await fetch(`${app.address}/api/ai-usage`)).status, 200); await app.desk.usage.running; assert.equal(counted.splice(0).length, 1, 'somebody looks');
  } finally { await app.close(); }
});

test('low memory ends what Rex Desk started for a run that is over, and only that', async () => {
  const { Monitor } = await import('../src/monitor.js'), ended = [], runs = { over: { title: 'Over' }, live: { title: 'Live' } };
  const evidence = { previews: new Map([['over', {}], ['live', {}]]), sessions: new Map([['over', {}]]), stopPreview: id => ended.push(`preview ${id}`), close: async id => { ended.push(`browser ${id}`); } };
  const monitor = new Monitor({ live: new Map([['live', {}]]), store: { config: () => ({}), get: (_kind, id) => runs[id] }, evidence });
  await monitor.tick();
  assert.deepEqual(ended, ['preview over', 'browser over']); assert.equal(monitor.cleaned[0].reason, 'memory was low'); assert.deepEqual(loud, []);
});

test('the installed app asks its own program for what PowerShell, reg and tasklist did', windowsOnly(60000), async t => {
  writeFileSync(OWN, ''); process.env.REX_DESK_EXE = OWN; asked.length = 0; t.after(() => { delete process.env.REX_DESK_EXE; });
  const { Notifier } = await import('../src/notify.js'), { processList } = await import('../src/monitor.js'), { isOther } = await import('../src/one-desk.js');
  const { setAutostart } = await import('../src/autostart.js'), { pickFolder } = await import('../src/repositories.js');
  new Notifier(null).show('Title', 'Text');
  assert.deepEqual(await processList(), [{ pid: 41, ppid: 4, started: new Date(1767000000000).toISOString(), cpu: 1.5, mb: 70, name: 'other.exe', cmd: 'other.exe --now' }]);
  assert.equal(await isOther(77, Date.now()), true, 'another program has the number in the lock');
  await setAutostart(true, home);
  assert.deepEqual(await pickFolder('Pick one'), { path: 'D:\\Picked' });
  assert.deepEqual(asked.map(line => line.replace(/ .*Rex Desk server\.lnk$/, '')), ['--rex-toast', '--rex-programs', '--rex-programs 77', '--rex-autostart', '--rex-folder Pick one']);
  assert.deepEqual(loud, []);
});
