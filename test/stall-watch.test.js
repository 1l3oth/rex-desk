import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { watchStalls, stopStallWatch, doing, step, waitStep } from '../src/stall-watch.js';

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
