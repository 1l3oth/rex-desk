import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { takeTurn, WAITING_TEXT } from '../src/browser-turns.js';

const turnsModule = pathToFileURL(path.resolve('src/browser-turns.js')).href;

const check = `
const { chromium } = await import('playwright');
import { appendFileSync } from 'node:fs';
import { takeTurns } from ${JSON.stringify(turnsModule)};
takeTurns(chromium, { onWait: text => process.stderr.write(text + '\\n') });
const name = process.argv[1], log = process.env.TURN_LOG;
const browser = await chromium.launch({ headless: true });
const started = Date.now();
const page = await browser.newPage();
await page.setContent('<h1>Check ' + name + '</h1>');
if (await page.locator('h1').innerText() !== 'Check ' + name) throw new Error('wrong page');
await new Promise(resolve => setTimeout(resolve, 800));
const ended = Date.now();
await browser.close();
appendFileSync(log, JSON.stringify({ name, started, ended }) + '\\n');
console.log('passed ' + name);
`;

const runCheck = (name, env) => new Promise(resolve => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', check, name], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err += chunk; });
  child.on('close', code => resolve({ name, code, out, err }));
});

test('three browser checks started at once run one after another, and all pass', { timeout: 180000 }, async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'turns-')), log = path.join(folder, 'log.jsonl');
  const env = { REXDESK_BROWSER_TURNS_DIR: path.join(folder, 'slots'), REXDESK_BROWSER_SLOTS: '1', TURN_LOG: log };
  const results = await Promise.all(['a', 'b', 'c'].map(name => runCheck(name, env)));
  for (const result of results) { assert.equal(result.code, 0, result.err); assert.match(result.out, new RegExp(`passed ${result.name}`)); }
  const runs = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).sort((a, b) => a.started - b.started);
  assert.equal(runs.length, 3);
  for (let index = 1; index < runs.length; index++) assert.ok(runs[index].started >= runs[index - 1].ended, `browser ${runs[index].name} started while ${runs[index - 1].name} was still open`);
  assert.equal(results.filter(result => result.err.includes(WAITING_TEXT)).length, 2);
  assert.deepEqual(readdirSync(env.REXDESK_BROWSER_TURNS_DIR), []);
});

test('a set number of browsers may run at once; the next one waits for a free slot', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'turns-'));
  const options = { folder, slots: 2, pollMs: 20 };
  const first = await takeTurn('one', options), second = await takeTurn('two', options);
  let waitingNote = '', thirdStarted = false;
  const third = takeTurn('three', { ...options, onWait: note => { waitingNote = note; } }).then(release => { thirdStarted = true; return release; });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(thirdStarted, false);
  assert.match(waitingNote, new RegExp(WAITING_TEXT));
  first();
  (await third)(); second();
  assert.equal(thirdStarted, true);
  assert.deepEqual(readdirSync(folder), []);
});

test('a second browser of the same test file shares its turn instead of waiting on itself', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'turns-'));
  const options = { folder, slots: 1, maxWaitMs: 1000, pollMs: 20 };
  const outer = await takeTurn('file', options), inner = await takeTurn('file', options);
  inner();
  await assert.rejects(takeTurn('other', options), { code: 'BROWSER_TURN_TIMEOUT' });
  outer();
  (await takeTurn('other', options))();
});

test('a turn held by a process that has ended is taken back', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'turns-')); mkdirSync(folder, { recursive: true });
  const ended = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  writeFileSync(path.join(folder, 'slot-0.json'), JSON.stringify({ pid: Number(ended.stdout.trim()), holder: 'crashed' }));
  const release = await takeTurn('next', { folder, slots: 1, maxWaitMs: 2000, pollMs: 20 });
  assert.equal(JSON.parse(readFileSync(path.join(folder, 'slot-0.json'), 'utf8')).holder, 'next');
  release();
});

test('a process that holds the slot never waits on itself: a run\'s browser started inside a browser check shares its slot (L448, CI hang)', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'rex-turns-own-'));
  const check = await takeTurn(undefined, { folder, slots: 1, pollMs: 20 });
  const run = await Promise.race([takeTurn('run-1', { folder, slots: 1, pollMs: 20 }), new Promise(resolve => setTimeout(() => resolve('waited'), 1500))]);
  assert.equal(typeof run, 'function', 'the run did not wait for its own process\'s slot');
  assert.equal(readdirSync(folder).length, 1, 'still one slot taken');
  run(); assert.equal(readdirSync(folder).length, 1, 'the check still holds it');
  check(); assert.equal(readdirSync(folder).length, 0, 'given back when both are done');
});

test('a shared test file that opens a browser is one setup-tmp.js knows, so the tests that use it wait for their turn before they start', () => {
  const setup = readFileSync(path.join(import.meta.dirname, 'setup-tmp.js'), 'utf8');
  const openers = readdirSync(import.meta.dirname).filter(name => name.endsWith('.js') && !name.endsWith('.test.js') && /^import .+ from 'playwright'/m.test(readFileSync(path.join(import.meta.dirname, name), 'utf8')));
  assert.deepEqual(openers.filter(name => !setup.includes(name.replace('.', '\\.'))), [], 'add it to the browserFile check in setup-tmp.js');
});
