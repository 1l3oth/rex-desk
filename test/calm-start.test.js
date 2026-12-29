// Rex Desk starts reg, PowerShell and taskkill only for something the person or an agent asked for, never by itself at its start or on a timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { temporary } from './helpers.js';

const LOUD = /(?:^|[\\/\s"'])(reg|powershell|pwsh|taskkill)(?:\.exe)?(?=$|["'\s])/i, loud = [], timers = [], real = { ...child }, home = temporary('calm-home');
Object.assign(process.env, { APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') });
// A loud program is written down and never started.
const refused = () => Object.assign(new Error('not started in this test'), { code: 'ENOENT' });
const isLoud = (command, args) => {
  const line = [command, ...(/cmd(\.exe)?$/i.test(command) && Array.isArray(args) ? args : [])].join(' ');
  if (!LOUD.test(line)) return false;
  loud.push(line); return true;
};
for (const name of ['spawn', 'execFile', 'exec']) child[name] = (command, args, ...rest) => {
  if (!isLoud(command, args)) return real[name](command, args, ...rest);
  const none = real.spawn(process.execPath, ['-e', ''], { stdio: 'pipe', windowsHide: true }), back = [args, ...rest].find(item => typeof item === 'function');
  if (back) setImmediate(back, refused(), '', '');
  return none;
};
for (const name of ['spawnSync', 'execFileSync', 'execSync']) child[name] = (command, ...rest) => { if (isLoud(command, rest[0])) throw refused(); return real[name](command, ...rest); };
for (const name of ['execFile', 'exec']) child[name][promisify.custom] = (command, ...rest) => isLoud(command, rest[0]) ? Promise.reject(refused()) : promisify(real[name])(command, ...rest);
const every = globalThis.setInterval;
globalThis.setInterval = (work, ms, ...rest) => { timers.push({ work, ms }); return every(work, ms, ...rest); };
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

test('the start of Rex Desk and its timers start no reg, PowerShell or taskkill', { skip: process.platform !== 'win32', timeout: 180000 }, async () => {
  const { createApp, startChores } = await import('../src/server.js'), data = path.join(home, 'data'); mkdirSync(data, { recursive: true });
  await startChores(data); assert.ok(loud.splice(0).every(line => /^reg\.exe/.test(line)), 'the first start in a data folder may take the old entry away');
  await startChores(data);
  const app = await createApp({ dataDirectory: data, port: 0, fetcher: async () => { throw new Error('no network'); } });
  try {
    assert.ok(app.desk, 'the desk is open');
    const own = timers.filter(item => item.ms >= 1000), slow = own.find(item => item.ms === 15000); assert.ok(slow, 'the 15 second timer');
    let looked = 0; const { monitor } = app.desk, tick = monitor.tick.bind(monitor); monitor.tick = () => { looked++; return tick(); };
    // An hour of the 15 second timer, and each other timer a few times.
    for (let at = 0; at < 240; at++) {
      slow.work(); if (at % 60 === 0) for (const item of own) if (item !== slow) item.work();
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.ok(looked >= 20, 'memory was looked at'); assert.deepEqual(loud, []);
  } finally { await app.close(); }
});

test('low memory ends what Rex Desk started for a run that is over, and only that', async () => {
  const { Monitor } = await import('../src/monitor.js'), ended = [], runs = { over: { title: 'Over' }, live: { title: 'Live' } };
  const evidence = { previews: new Map([['over', {}], ['live', {}]]), sessions: new Map([['over', {}]]), stopPreview: id => ended.push(`preview ${id}`), close: async id => { ended.push(`browser ${id}`); } };
  const monitor = new Monitor({ live: new Map([['live', {}]]), store: { config: () => ({}), get: (_kind, id) => runs[id] }, evidence });
  await monitor.tick();
  assert.deepEqual(ended, ['preview over', 'browser over']); assert.equal(monitor.cleaned[0].reason, 'memory was low'); assert.deepEqual(loud, []);
});
