import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { temporary } from './helpers.js';
import { processList } from '../src/monitor.js';
import { personEnvironment } from '../src/person-env.js';
import { startHost, Terminals } from '../src/terminals.js';

const windows = process.platform === 'win32', there = await import('node-pty').then(() => true, () => false);
// Only a computer whose packages are older may leave this out, never the build machine.
const skip = !there && !process.env.CI && 'node-pty is not installed here';
const wait = ms => new Promise(done => setTimeout(done, ms)), lives = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (what, why, seconds = 60) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(50)) { const found = await what(); if (found) return found; } throw new Error(`Never came: ${typeof why === 'function' ? why() : why}`); };
const TICKS = 'setInterval(() => console.log("tick"), 200)';

// The real thing without the door: a real shell of this computer in a real terminal, in a folder with a Khmer name.
function real(more = {}) {
  const folder = path.join(realpathSync.native(temporary('shell')), 'កំណត់ត្រា'); mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, 'ticks.mjs'), TICKS);
  const door = { held: true, on: (name, run) => { door[name] = run; }, onShut() {}, onApp() {} }, seen = { text: '', list: [], stopped: false };
  const terminals = new Terminals({ folders: () => [{ id: 'here', name: 'Notes App', path: folder }], log: () => {}, ...more }); terminals.attach(door);
  const stream = () => ({ write: line => { const what = JSON.parse(line); if (what.terminals) seen.list = what.terminals; if (what.text) seen.text += what.text; if (what.stopped) seen.stopped = true; return true; }, end() {}, on() {} });
  door.look({}, { stream });
  // Marks are put together by the shell, so that what was typed never counts as the answer.
  const say = (mark, more = '') => windows ? `echo ("${mark.slice(0, 2)}" + "${mark.slice(2)}")${more}\r` : `printf '%s%s\\n' '${mark.slice(0, 2)}' '${mark.slice(2)}'${more}\r`;
  const open = async () => { const { id } = await door.open({ folder: 'here', cols: 100, rows: 30, ...(windows ? { shell: 'powershell' } : {}) }); seen.text = ''; await until(() => terminals.all.get(id)?.pid, 'the shell'); await wait(500); door.type({ id, text: say('ready') }); await until(() => seen.text.includes('ready'), () => `the prompt: ${JSON.stringify(seen.text.slice(-300))}`); return id; };
  return { terminals, door, seen, folder, say, open };
}
// Windows gives numbers out again: a program older than its "parent" is a stranger's.
const below = async root => { const list = await processList(), found = []; for (const next = list.filter(item => item.pid === root); next.length;) { const parent = next.shift(); if (found.includes(parent.pid)) continue; found.push(parent.pid); next.push(...list.filter(item => item.ppid === parent.pid && item.started >= parent.started)); } return found; };

test('a real shell: folder, Khmer and Korean from a program, colours, size, Ctrl+C and exit', { skip }, async () => {
  const { terminals, door, seen, folder, say, open } = real();
  try {
    const id = await open(), type = text => { seen.text = ''; door.type({ id, text }); };
    assert.equal(seen.list[0].path, folder);
    writeFileSync(path.join(folder, 'here.txt'), 'សួស្តី 한국');
    type(windows ? 'Get-Content -Encoding UTF8 here.txt\r' : 'cat here.txt; echo\r'); await until(() => /សួស្តី 한국/.test(seen.text), () => `Khmer and Korean: ${JSON.stringify(seen.text.slice(-300))}`);
    type(windows ? 'Write-Host ("col" + "oured") -ForegroundColor Red\r' : "printf '\\033[31m%s%s\\033[0m\\n' col oured\r"); await until(() => /\x1b\[[\d;]*m(?:\x1b\[[\d;?]*[a-zA-Z])*\s*coloured/.test(seen.text), () => `colours: ${JSON.stringify(seen.text.slice(-300))}`);
    door.size({ id, cols: 77, rows: 20 }); await wait(300); type(windows ? '"wide" + [Console]::WindowWidth\r' : 'echo "wide$(tput cols)"\r'); await until(() => seen.text.includes('wide77'), () => `the size: ${JSON.stringify(seen.text.slice(-300))}`);
    type(`"${process.execPath}" ticks.mjs\r`.replace(/^/, windows ? '& ' : '')); await until(() => seen.text.includes('tick\r\n'), () => `the running command: ${JSON.stringify(seen.text.slice(-300))}`); await until(() => seen.list[0].running === 'command', 'it is known that something runs');
    door.stop({ id }); await until(() => seen.list[0]?.running === '', 'it stopped'); type(say('again')); await until(() => seen.text.includes('again'), () => `the shell goes on: ${JSON.stringify(seen.text.slice(-300))}`);
    type('exit\r'); await until(() => seen.list.length === 0, 'the tab goes');
  } finally { await terminals.leave(); }
});

// The console of Windows hands a vowel over as a released Alt key while its text is UTF-8, and Windows PowerShell can drop that.
test('Khmer and Korean that are typed reach the shell whole', { skip, todo: windows && 'the console of Windows can lose Khmer vowels on the way into PowerShell' }, async () => {
  const { terminals, door, seen, folder, open } = real();
  try {
    const id = await open(), file = path.join(folder, 'typed.txt'); seen.text = '';
    door.type({ id, text: windows ? '[IO.File]::WriteAllText("$PWD\\typed.txt", "សួស្តី 한국" )\r' : "printf '%s' 'សួស្តី 한국' > typed.txt\r" });
    await until(() => existsSync(file) && readFileSync(file, 'utf8') === 'សួស្តី 한국', () => `the file: ${JSON.stringify(seen.text.slice(-300))}`, 20);
  } finally { await terminals.leave(); }
});

test('signing out ends the shell and what runs in it, and the process that held them', { skip }, async () => {
  const { terminals, door, seen, open } = real();
  const id = await open(); door.type({ id, text: `${windows ? '& ' : ''}"${process.execPath}" ticks.mjs\r` }); await until(() => seen.list[0]?.running === 'command', 'it runs');
  const host = terminals.pid, all = await below(host); assert.ok(all.length >= 3, `${all.length}`);
  const from = Date.now(); await terminals.leave(); assert.ok(Date.now() - from < 8000, 'within a few seconds');
  await until(() => !all.some(lives), () => `gone: ${all.filter(lives)}`, 10);
});

test('closing one ends what was in it and nothing else, also not later by a number that is free again', { skip }, async () => {
  const folder = temporary('ends'), notes = path.join(folder, 'ends.txt'), watch = path.join(folder, 'watch.mjs');
  // Stands in the holding process and writes down whom it ends.
  writeFileSync(watch, `import { appendFileSync } from 'node:fs'; const kill = process.kill.bind(process);
    process.kill = (pid, signal) => { let lives = true; try { kill(pid, 0); } catch { lives = false; } if (signal !== 0) appendFileSync(${JSON.stringify(notes)}, [pid, signal, lives].join(' ') + '\\n'); return kill(pid, signal); };`);
  const { terminals, door, seen, say, open } = real({ host: options => startHost({ ...options, env: { ...personEnvironment(), NODE_OPTIONS: `--import=${pathToFileURL(watch).href}` } }) });
  try {
    const first = await open(), second = await open(), all = await below(terminals.all.get(first).pid); assert.ok(all.length);
    await door.close({ id: first, sure: true }); await until(() => !all.some(lives), () => `gone: ${all.filter(lives)}`, 15); await wait(8000);
    const told = existsSync(notes) ? readFileSync(notes, 'utf8').trim().split('\n').map(line => line.split(' ')) : [];
    assert.deepEqual(told.filter(([pid, signal, was]) => !all.includes(Number(pid)) || (was !== 'true' && signal !== 'SIGCONT')), []);
    seen.text = ''; door.type({ id: second, text: say('still') }); await until(() => seen.text.includes('still'), 'the other goes on');
  } finally { await terminals.leave(); }
});

test('when the holding process is ended hard, nothing of it goes on, and the next terminal opens', { skip }, async () => {
  const { terminals, seen, open } = real();
  try {
    await open(); const host = terminals.pid, all = await below(host); process.kill(host, 'SIGKILL');
    await until(() => seen.stopped, 'the word that they stopped'); await until(() => !all.some(lives), () => `gone: ${all.filter(lives)}`, 15);
    await open(); assert.notEqual(terminals.pid, host);
  } finally { await terminals.leave(); }
});

test('when Rex Desk itself is gone without a word, its terminals end', { skip }, async () => {
  const folder = temporary('gone'), file = path.join(folder, 'desk.mjs');
  writeFileSync(file, `import { Terminals } from ${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, '../src/terminals.js')).href)};
    const door = { held: true, on(name, run) { door[name] = run; }, onShut() {}, onApp() {} }, terminals = new Terminals({ folders: () => [{ id: 'here', name: '', path: ${JSON.stringify(folder)} }] }); terminals.attach(door);
    await door.open({ folder: 'here' }); setInterval(() => { const item = [...terminals.all.values()][0]; if (item?.pid && item.text.length) console.log(JSON.stringify({ host: terminals.pid, shell: item.pid })); }, 100);`);
  const desk = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }); let text = ''; desk.stdout.on('data', part => { text += part; });
  const { host, shell } = await until(() => text.includes('\n') && JSON.parse(text.split('\n')[0]), 'its terminal'); assert.ok(lives(host) && lives(shell));
  desk.kill('SIGKILL'); await until(() => !lives(host) && !lives(shell), () => `gone: ${[host, shell].filter(lives)}`, 15);
});
