import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { watchStalls, stopStallWatch, doing, step, waitStep, watchAnswers, openRequests, requestName } from '../src/stall-watch.js';

test('a stuck server writes to the log how long it was stuck and what it was doing', async () => {
  const logFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-stall-')), 'server-error.log');
  watchStalls({ logFile, threshold: 400, every: 50 });
  try {
    await new Promise(resolve => setTimeout(resolve, 300));
    doing('cloud sync: uploading everything');
    const until = Date.now() + 1600; while (Date.now() < until) { /* busy */ }
    doing('GET /api/state');
    for (let i = 0; i < 150 && !(existsSync(logFile) && /was stuck/.test(readFileSync(logFile, 'utf8'))); i++) await new Promise(resolve => setTimeout(resolve, 100));
    const log = readFileSync(logFile, 'utf8');
    assert.match(log, /Rex Desk server was stuck for \d+\.\ds while: cloud sync: uploading everything/);
  } finally { stopStallWatch(); }
});

test('by default every freeze over 2 seconds is logged with what was running, a shorter pause is not', async () => {
  const logFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-stall-')), 'server-error.log');
  watchStalls({ logFile });
  const block = ms => { const until = Date.now() + ms; while (Date.now() < until) { /* busy */ } }, rest = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await rest(600);
    doing('a short job'); block(1200); doing(''); await rest(600);
    doing('sync shared: applyAll (2 rows)'); block(2050); doing('');
    for (let i = 0; i < 60 && !(existsSync(logFile) && /was stuck/.test(readFileSync(logFile, 'utf8'))); i++) await rest(100);
    const log = readFileSync(logFile, 'utf8');
    assert.match(log, /was stuck for 2\.\ds while: sync shared: applyAll \(2 rows\)/);
    assert.doesNotMatch(log, /a short job/);
  } finally { stopStallWatch(); }
});

test('a freeze names the database step really running with its time, and a slow step is logged by name', async () => {
  const logFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-stall-')), 'server-error.log');
  watchStalls({ logFile, threshold: 400, every: 50 });
  const block = ms => { const until = Date.now() + ms; while (Date.now() < until) { /* busy */ } };
  try {
    await new Promise(resolve => setTimeout(resolve, 300));
    step('sync chat: applyChatEvents (500 rows, page 1)', () => block(80));
    step('sync chat: save read position', () => block(1600));
    for (let i = 0; i < 150 && !(existsSync(logFile) && /was stuck/.test(readFileSync(logFile, 'utf8'))); i++) await new Promise(resolve => setTimeout(resolve, 100));
    const log = readFileSync(logFile, 'utf8');
    assert.match(log, /was stuck for \d+\.\ds while: sync chat: save read position \(step running \d+ ms\)/);
    // At least the 1.6 s it blocked; a busy CI runner can add more.
    assert.match(log, /Slow step: sync chat: save read position took (1[5-9]|[2-9]\d)\d\d ms/);
    assert.doesNotMatch(log, /applyChatEvents/, 'a quick step is not logged');
    assert.equal(await waitStep('sync chat: cloud page 1', async () => 7), 7);
  } finally { stopStallWatch(); }
});

test('an unmarked freeze writes the stack of the code that holds the server, so the cause has a name', async () => {
  const logFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-stall-')), 'server-error.log');
  watchStalls({ logFile, threshold: 400, every: 50 });
  try {
    await new Promise(resolve => setTimeout(resolve, 300));
    function readEveryFileOnStart() { const until = Date.now() + 2500; while (Date.now() < until) { /* busy */ } }
    readEveryFileOnStart();
    for (let i = 0; i < 60 && !(existsSync(logFile) && /stuck in:[\s\S]*was stuck|was stuck[\s\S]*stuck in:/.test(readFileSync(logFile, "utf8"))); i++) await new Promise(resolve => setTimeout(resolve, 100));
    const log = readFileSync(logFile, 'utf8');
    assert.match(log, /while: nothing marked/);
    assert.match(log, /Rex Desk server stuck in: readEveryFileOnStart test\/stall-watch\.test\.js:\d+/, log);
  } finally { stopStallWatch(); }
});

test('a server whose main thread is free but that stops answering on its port says so, with what it holds, and when it answers again', async () => {
  const logFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-stall-')), 'server-error.log');
  let deaf = false;
  const server = http.createServer((request, response) => { if (!deaf) response.end('{}'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const read = () => existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
  const until = async pattern => { for (let i = 0; i < 100 && !pattern.test(read()); i++) await new Promise(resolve => setTimeout(resolve, 100)); };
  watchStalls({ logFile, threshold: 400, every: 50, askEvery: 150, askWait: 300 });
  try {
    watchAnswers(server.address().port);
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal(read(), '', 'a server that answers writes nothing');
    deaf = true; openRequests(3, 120, Date.now() - 5000, 'POST /mcp');
    await until(/does not answer/);
    assert.match(read(), new RegExp(`does not answer on port ${server.address().port} \\(no answer in 300 ms\\) while its main thread is free; 3 requests open, 120 connections, oldest POST /mcp for [5-9]s`));
    assert.doesNotMatch(read(), /was stuck/, 'the main thread was free all along');
    deaf = false;
    await until(/answers on its port again/);
    assert.match(read(), /Rex Desk server answers on its port again after \d+\.\ds/);
    assert.equal(read().match(/does not answer/g).length, 1, 'said once, not every check');
  } finally { stopStallWatch(); watchAnswers(0); server.closeAllConnections(); server.close(); }
});

test('when the whole process is held (the watch thread wakes late too), the log says so instead of blaming a step', async () => {
  const logFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-stall-')), 'server-error.log');
  // pauseOnce holds the watch thread once, as a busy or paging computer would hold the whole process.
  watchStalls({ logFile, threshold: 400, every: 50, pauseOnce: 1500 });
  try {
    for (let i = 0; i < 60 && !(existsSync(logFile) && /paused for/.test(readFileSync(logFile, 'utf8'))); i++) await new Promise(resolve => setTimeout(resolve, 100));
    const log = readFileSync(logFile, 'utf8');
    assert.match(log, /Rex Desk server process was paused for [12]\.\ds \(its watch thread too\)/);
    assert.doesNotMatch(log, /was stuck/);
  } finally { stopStallWatch(); }
});

test('a request in the log never carries an id, a file name or a person\'s words from its address', () => {
  const name = (method, url) => requestName({ method, url });
  assert.equal(name('GET', '/api/state?q=secret'), 'GET /api/state');
  assert.equal(name('POST', '/api/agents/068a6251-1941/pause'), 'POST /api/agents/…/pause');
  assert.equal(name('GET', '/api/memory/page/visa-trip-seoul'), 'GET /api/memory/…/…');
  assert.equal(name('GET', '/api/memory/payroll'), 'GET /api/memory/…');
  assert.equal(name('GET', '/artifacts/068a/Payroll%20December.pdf'), 'GET /artifacts/…');
  assert.equal(name('GET', '/'), 'GET /');
});
