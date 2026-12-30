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

test('flags: a feature counts as confirmed only when the service named it since the start, for the account that is signed in now', async () => {
  const file = path.join(temporary('flags-confirmed'), 'feature-flags.json'); writeFileSync(file, JSON.stringify({ flags: { counts: true }, plan: null, at: '' }));
  let token = 'key-1', answer = new Error('offline'), slow; const flags = new FeatureFlags({ file, tokenOf: () => token, fetchFlags: async () => { await slow; if (answer instanceof Error) throw answer; return { flags: answer }; } });
  assert.equal(flags.values().counts, true); assert.equal(flags.confirmed('counts'), false, 'kept from last time');
  await flags.refresh(); assert.equal(flags.confirmed('counts'), false, 'not reached');
  answer = { counts: true }; await flags.refresh(); assert.equal(flags.confirmed('counts'), true); assert.equal(flags.confirmed('voice'), false, 'never named');
  answer = new Error('offline'); await flags.refresh(); assert.equal(flags.confirmed('counts'), true, 'away for a moment: what it said still holds');
  token = 'key-2'; assert.equal(flags.confirmed('counts'), false, 'somebody else is signed in');
  let go; slow = new Promise(resolve => { go = resolve; }); answer = { counts: true }; const asked = flags.refresh(); token = 'key-3'; go(); await asked; assert.equal(flags.confirmed('counts'), false, 'the answer was for the one before');
  token = ''; await flags.refresh(); assert.equal(flags.confirmed('counts'), true, 'signed out is an answer of its own');
  answer = { counts: false }; await flags.refresh(); assert.equal(flags.confirmed('counts'), false);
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
    assert.deepEqual(calls, ['GET /flags?notices=']);
  } finally { await app.close(); }
});
