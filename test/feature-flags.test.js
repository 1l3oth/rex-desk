import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { createApp } from '../src/server.js';
import { FeatureFlags } from '../src/feature-flags.js';
import { temporary } from './helpers.js';

const API = 'https://accounts.test';
const never = () => new Promise(() => {});

test('flags: the last answer is kept in a file, a failed ask keeps it, and a feature never named stays on', async () => {
  const file = path.join(temporary('flags-unit'), 'feature-flags.json'), changes = [];
  writeFileSync(file, JSON.stringify({ flags: { voice: false }, plan: null, at: '' }));
  let answer = { flags: { voice: true, phone: false }, plan: { id: 'free' }, at: '2026-12-13T00:00:00.000Z' };
  const asked = [];
  const flags = new FeatureFlags({ file, tokenOf: () => 'key-1', fetchFlags: async token => { asked.push(token); if (answer instanceof Error) throw answer; return answer; } });
  flags.onChange(values => changes.push(values));
  assert.equal(flags.on('voice'), false, 'the saved answer counts before any ask');
  assert.equal(flags.on('never-seen'), true);
  await flags.refresh();
  assert.deepEqual(asked, ['key-1']);
  assert.deepEqual(flags.values(), { voice: true, phone: false });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).flags, { voice: true, phone: false });
  assert.equal(changes.length, 1);
  await flags.refresh();
  assert.equal(changes.length, 1, 'the same answer again is no change');
  answer = new Error('offline');
  await flags.refresh();
  assert.deepEqual(flags.values(), { voice: true, phone: false }, 'offline keeps the last answer');
  assert.deepEqual(new FeatureFlags({ file, fetchFlags: never }).values(), { voice: true, phone: false }, 'the next start reads the file');
});

test('flags: a slow account service never holds up the desk, and signed out asks for the default plan\'s flags', async () => {
  const dir = temporary('flags-app'), calls = [];
  writeFileSync(path.join(dir, 'feature-flags.json'), JSON.stringify({ flags: { voice: false }, plan: null, at: '' }));
  const accountFetcher = (url, options = {}) => { calls.push(`${options.method || 'GET'} ${String(url).replace(API, '')}`); return never(); };
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, accountFetcher, accountApi: API, runnerFactory: () => ({ run: async () => ({}) }) });
  try {
    const started = Date.now();
    const state = await (await fetch(`${app.address}/api/state`, { headers: { 'x-rex-desk': '1' } })).json();
    assert.ok(Date.now() - started < 2000, 'answered without waiting for the flags');
    assert.deepEqual(state.flags, { voice: false });
    assert.deepEqual(calls, ['GET /flags']);
  } finally { await app.close(); }
});
