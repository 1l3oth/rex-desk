// After a hard stop runtime.lock stays with the number of a process that is gone. Pretend programs and throwaway folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { ALREADY, isOther, takeFolder } from '../src/one-desk.js';
import { temporary } from './helpers.js';

const lockOf = folder => path.join(folder, 'runtime.lock');
// The lock as an older version writes it: the number only. minutes: how long ago.
const leave = (folder, pid, minutes = 0) => { writeFileSync(lockOf(folder), String(pid)); const at = Date.now() / 1000 - minutes * 60; utimesSync(lockOf(folder), at, at); };
const started = async (t, command, args, options = {}) => { const child = spawn(command, args, { stdio: 'ignore', windowsHide: true, ...options }); t.after(() => child.kill()); await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); return child; };
const otherProgram = t => process.platform === 'win32' ? started(t, 'ping.exe', ['-n', '120', '127.0.0.1']) : started(t, 'sleep', ['120']);
const node = (t, code) => started(t, process.execPath, ['-e', code]);
// A server that has begun but answers nowhere yet, started the way the window starts it.
const slowServer = t => { const app = temporary('one-desk-app'); mkdirSync(path.join(app, 'src')); writeFileSync(path.join(app, 'src', 'server.js'), 'setInterval(() => {}, 1000);'); return started(t, process.execPath, ['src/server.js'], { cwd: app }); };
const opens = async folder => { const app = await createApp({ dataDirectory: folder, port: 0 }); try { assert.equal(readFileSync(lockOf(folder), 'utf8'), String(process.pid)); assert.equal((await fetch(`${app.address}/api/boot`)).status, 200); } finally { await app.close(); } assert.equal(existsSync(lockOf(folder)), false); };

test('a lock with the number of another living program does not stop the start', async t => {
  const folder = temporary('one-desk'), child = await otherProgram(t); leave(folder, child.pid, 5); await opens(folder);
  assert.equal(child.exitCode, null, 'and that program goes on');
});

test('nor does one with the number of a Node program that runs something else and began later', async t => {
  const folder = temporary('one-desk'), child = await node(t, 'setInterval(() => {}, 1000)'); leave(folder, child.pid, 5); await opens(folder); assert.equal(child.exitCode, null);
});

test('nor one with the number this very server was given now', () => {
  const folder = temporary('one-desk'), file = path.join(temporary('one-desk-child'), 'own.mjs'), from = name => JSON.stringify(new URL(name, import.meta.url).href);
  writeFileSync(file, `import { writeFileSync } from 'node:fs'; import { createApp } from ${from('../src/server.js')};
    writeFileSync(${JSON.stringify(lockOf(folder))}, String(process.pid)); const app = await createApp({ dataDirectory: ${JSON.stringify(folder)}, port: 0, requireAccount: false }); console.log('opened'); await app.close(); process.exit(0);`);
  const { stdout, stderr } = spawnSync(process.execPath, [file], { encoding: 'utf8', windowsHide: true, timeout: 120000, env: { ...process.env, REX_DESK_API: 'http://127.0.0.1:9' } }); assert.match(stdout, /opened/, stderr);
});

test('a Rex Desk that runs, also one that is still starting, stops a second one', async t => {
  const folder = temporary('one-desk'), child = await slowServer(t);
  // Also when the clock was set back after it began.
  for (const minutes of [0, 5]) { leave(folder, child.pid, minutes); await assert.rejects(createApp({ dataDirectory: folder, port: 0 }), { message: ALREADY }); assert.equal(readFileSync(lockOf(folder), 'utf8'), String(child.pid), 'its lock stays'); }
  assert.equal(child.exitCode, null);
});

test('a Node program that was there before the lock can have written it, so it counts as Rex Desk', async t => {
  const folder = temporary('one-desk'), child = await node(t, 'setInterval(() => {}, 1000)'); leave(folder, child.pid, -1); await assert.rejects(takeFolder(folder), { message: ALREADY });
});

test('what cannot be found out counts as Rex Desk', async () => {
  const system = (name, more = {}) => ({ name: async () => name, more: async () => more }), now = Date.now(), later = now + 60000;
  assert.equal(await isOther(9, now, null), false, 'a system it does not know');
  assert.equal(await isOther(9, now, system('')), false); assert.equal(await isOther(9, now, system('node.exe')), false);
  assert.equal(await isOther(9, now, system('node', { command: '', started: later })), false); assert.equal(await isOther(9, now, system('node', { command: 'node other.js', started: NaN })), false);
  assert.equal(await isOther(9, now, system('node', { command: 'node src/server.js', started: later })), false); assert.equal(await isOther(9, now, system('node', { command: 'node other.js', started: now + 1000 })), false);
  assert.equal(await isOther(9, now, system('node', { command: 'node other.js', started: later })), true); assert.equal(await isOther(9, now, system('svchost.exe')), true);
  const ours = { command: '"C:/Rex Desk/rex-desk-engine.exe" src/server.js', started: later };
  assert.equal(await isOther(9, now, system('rex-desk-engine.exe', ours)), false, 'our own name for Node');
  assert.equal(await isOther(9, now, system('rex-desk.exe')), true, 'the window is no server');
});

test('after an update the new server waits for the old one to end, and refuses when it does not', async t => {
  const folder = temporary('one-desk'), old = await slowServer(t); leave(folder, old.pid); setTimeout(() => old.kill(), 700);
  const from = Date.now(), free = await takeFolder(folder, { restartAfter: old.pid }); assert.ok(Date.now() - from >= 400, 'it waited'); assert.equal(readFileSync(lockOf(folder), 'utf8'), String(process.pid));
  await assert.rejects(takeFolder(folder), { message: ALREADY }, 'one desk of this process on it already'); free(); assert.equal(existsSync(lockOf(folder)), false);
});

test('a start that takes the folder while the other one still asks keeps it', async t => {
  const folder = temporary('one-desk'), gone = await otherProgram(t), quicker = await slowServer(t); leave(folder, gone.pid, 5); let asked = 0;
  await assert.rejects(takeFolder(folder, { other: async pid => { asked += 1; if (pid === quicker.pid) return false; writeFileSync(lockOf(folder), String(quicker.pid)); return true; } }), { message: ALREADY });
  assert.equal(asked, 2); assert.equal(readFileSync(lockOf(folder), 'utf8'), String(quicker.pid));
});

test('an empty or broken lock, as a power cut leaves it, does not stop the start', async () => {
  for (const text of ['', '\0\0\0\0', 'x', '-4']) { const folder = temporary('one-desk'); writeFileSync(lockOf(folder), text); (await takeFolder(folder))(); }
});
