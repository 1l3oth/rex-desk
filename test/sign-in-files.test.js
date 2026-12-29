// The sign-in files of other AI programs are opened only while somebody sees what they are needed for, never on a timer. Made-up files in a made-up home.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { temporary } from './helpers.js';

const { mkdirSync, writeFileSync } = fs, home = temporary('sign-in-home'), opened = [], timers = [];
Object.assign(process.env, { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), REX_DESK_MEMORY: path.join(home, 'memory') });
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME']) delete process.env[name];
const SIGN_IN = /(?:\.credentials\.json|\.claude\.json|auth\.json|oauth_creds\.json)$/i, note = file => { if (SIGN_IN.test(String(file))) opened.push(path.basename(String(file))); };
for (const [from, names] of [[fs, ['readFileSync', 'readFile', 'openSync', 'open', 'createReadStream', 'copyFileSync']], [fs.promises, ['readFile', 'open', 'copyFile']]]) for (const name of names) { const real = from[name]; from[name] = function (file, ...rest) { note(file); return real.call(this, file, ...rest); }; }
const every = globalThis.setInterval; globalThis.setInterval = (work, ms, ...rest) => { timers.push({ work, ms }); return every(work, ms, ...rest); };
syncBuiltinESMExports();

const HOUR = 3600000, soon = new Date(Date.now() + HOUR).toISOString();
mkdirSync(path.join(home, '.claude')); mkdirSync(path.join(home, '.codex'));
writeFileSync(path.join(home, '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'made-up', expiresAt: Date.now() + 24 * HOUR } }));
writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'made-up-1' }, mcpServers: {} })); writeFileSync(path.join(home, '.codex', 'auth.json'), JSON.stringify({ tokens: { account_id: 'made-up-2' } }));

test('with no page on a screen no timer opens a sign-in file; a page that is seen gets its limits', { timeout: 120000 }, async () => {
  const { createApp } = await import('../src/server.js'), { keyOf } = await import('../src/ready-programs.js');
  const app = await createApp({ dataDirectory: path.join(home, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, interrupt() {}, close() {} }), fetcher: async () => { throw new Error('no network'); } }), { desk } = app;
  const asked = []; let used = 40;
  desk.agents.overview = async () => ({ claude: { profiles: [{ profile: '', loggedIn: true }] } });
  desk.limitsFetcher = async url => { asked.push(url); return { ok: true, json: async () => ({ five_hour: { utilization: used, resets_at: soon } }) }; };
  const seen = async (data, headers = {}) => { const { port } = app.server.address(); assert.equal((await fetch(`http://127.0.0.1:${port}/api/presence`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1', ...headers }, body: JSON.stringify(data) })).status, 200); await new Promise(resolve => setTimeout(resolve, 100)); };
  const left = () => desk.store.get('usage', 'claude:default')?.windows?.five_hour?.used;
  try {
    // A program that waits for the next message is looked at on a timer too.
    const programs = desk.readyPrograms, options = { cwd: home, sourcePath: home, agentEnv: {}, run: { id: 'r1', sessionId: 's1' } };
    desk.store.put('run', 'r1', { id: 'r1', state: 'finished', provider: 'claude', sessionId: 's1' }); Object.assign(programs, { free: () => 16 * 2 ** 30, allowed: () => true });
    programs.items.set('r1', { runId: 'r1', key: await keyOf(options), host: { options, post: async () => {}, cleanup() {} }, state: { pid: process.pid }, until: Date.now() + HOUR });
    opened.length = 0;
    const own = timers.filter(item => item.ms >= 1000), slow = own.find(item => item.ms === 15000); assert.ok(slow, 'the 15 second timer');
    // An hour of it, and every other timer a few times.
    for (let at = 0; at < 240; at++) { slow.work(); if (at % 60 === 0) for (const item of own) if (item !== slow) item.work(); await new Promise(resolve => setTimeout(resolve, 5)); }
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.deepEqual(opened, []); assert.deepEqual(asked, []); assert.ok(programs.items.has('r1'), 'the waiting program was looked at and stays'); programs.items.clear();

    await seen({ focused: false, seen: false }); assert.deepEqual(opened, [], 'a hidden page needs nothing');
    await seen({ focused: false, seen: true }); assert.deepEqual(opened, ['.credentials.json']); assert.equal(left(), 40, 'also when another window has the keyboard');
    await seen({ focused: true, seen: true }); assert.equal(asked.length, 1, 'not at every sign of life');
    // Five minutes later: today's pace while it is on the screen, nothing while it is not.
    used = 70; desk.limitsSeenAt -= 6 * 60000; for (const item of desk.limitsAsked.values()) item.at -= 6 * 60000;
    await seen({ focused: false, seen: false }); assert.equal(asked.length, 1);
    await seen({ focused: true, seen: true }); assert.equal(asked.length, 2); assert.equal(left(), 70);
  } finally { await app.close(); }
});

test('the token report opens an account file again only when it has changed', async () => {
  const { accountsHere } = await import('../src/ai-usage/accounts.js'), look = () => accountsHere({ home, profiles: () => [{ profile: '' }] });
  opened.length = 0; const first = await look(); assert.equal(Object.keys(first).length, 2); assert.deepEqual(opened.sort(), ['.claude.json', 'auth.json']);
  assert.deepEqual(await look(), first); assert.equal(opened.length, 2);
  writeFileSync(path.join(home, '.codex', 'auth.json'), JSON.stringify({ tokens: { account_id: 'made-up-other' } }));
  const next = await look(); assert.equal(opened.length, 3); assert.notDeepEqual(Object.keys(next), Object.keys(first), 'another account is seen at once');
});
