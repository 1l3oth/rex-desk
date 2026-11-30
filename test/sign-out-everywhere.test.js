import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

// Sign out everywhere, against a pretend Rex Desk account service: success only when the service confirms, a failure says
// nothing was signed out, a half-finished one never claims success, and chats and files on this computer stay.
const API = 'https://accounts.test';
const later = new Date(Date.now() + 30 * 86400000).toISOString();

function service() {
  const seen = [];
  // mode: ok, unreachable, fails (sessions kept), fails-after-sessions (the old order: sessions ended, then a later step failed), ended
  const state = { mode: 'ok', sessions: new Set(['session-1']) };
  const fetcher = async (url, init = {}) => {
    const { pathname } = new URL(String(url)), token = String(init.headers?.authorization || '').replace(/^Bearer /, '');
    seen.push({ pathname, method: init.method || 'GET', token });
    const reply = (status, data) => ({ ok: status < 300, status, json: async () => data });
    if (pathname === '/v1/sessions/revoke-all') {
      if (state.mode === 'unreachable') throw new TypeError('fetch failed');
      if (!state.sessions.has(token) || state.mode === 'ended') return reply(401, { error: { code: 'signed_out', message: 'Your sign-in ended.' } });
      if (state.mode === 'fails') return reply(500, { error: { code: 'server_error', message: 'Internal Server Error' } });
      state.sessions.clear();
      return state.mode === 'fails-after-sessions' ? reply(500, { error: { code: 'server_error', message: 'Internal Server Error' } }) : reply(200, { ok: true });
    }
    if (pathname === '/v1/me') return state.sessions.has(token) ? reply(200, { user: { email: 'person@example.com' }, plan: 'free' }) : reply(401, { error: { code: 'signed_out' } });
    return reply(404, {});
  };
  return { fetcher, seen, state };
}

async function signedInApp(svc) {
  const dir = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'rex-everywhere-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, accountFetcher: svc.fetcher, accountApi: API, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  app.store.cloud.account.save({ token: 'session-1', expiresAt: later, user: { email: 'person@example.com', name: 'Person' } }, { url: 'libsql://person.test', expiresAt: later });
  // Something of the person's own on this computer, to check it stays.
  app.store.put('run', 'chat-1', { id: 'chat-1', title: 'My chat', state: 'idle', createdAt: new Date().toISOString() });
  const press = (headers = { 'x-rex-desk': '1' }) => fetch(`${app.address}/api/account/sign-out-everywhere`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })
    .then(async response => ({ status: response.status, body: await response.json().catch(() => ({})) }));
  return { app, press };
}

test('only the dashboard itself can press it: no request from another site or without the dashboard header', async () => {
  const svc = service(), { app, press } = await signedInApp(svc);
  try {
    assert.equal((await press({})).status, 403, 'a plain POST, like a form on another site or a script, is refused');
    assert.equal((await press({ 'x-rex-desk': '1', origin: 'https://evil.example' })).status, 403, 'another site is refused');
    assert.equal(svc.seen.length, 0, 'the account service was never asked');
    assert.equal(app.store.cloud.account.signedIn, true);
  } finally { await app.close(); }
});

test('done only when the service confirms: this computer is signed out, and chats and files here stay', async () => {
  const svc = service(), { app, press } = await signedInApp(svc);
  try {
    const result = await press();
    assert.equal(result.status, 200); assert.deepEqual(result.body, { done: true });
    assert.deepEqual(svc.seen.find(call => call.pathname === '/v1/sessions/revoke-all'), { pathname: '/v1/sessions/revoke-all', method: 'POST', token: 'session-1' });
    assert.equal(app.store.cloud.account.signedIn, false, 'this computer moved to signed out');
    assert.equal(existsSync(app.store.cloud.account.file), false, 'the saved sign-in is gone from this computer');
    assert.equal(app.store.get('run', 'chat-1')?.title, 'My chat', 'local chats are untouched');
    // Pressing again with nobody signed in asks to sign in first.
    assert.equal((await press()).status, 400);
    // The next sign-in brings it back: a new sign-in is saved and used.
    app.store.cloud.account.save({ token: 'session-2', expiresAt: later, user: { email: 'person@example.com' } }, { url: 'libsql://person.test', expiresAt: later });
    assert.equal(app.store.cloud.account.signedIn, true);
  } finally { await app.close(); }
});

test('offline or a failure says nothing was signed out and keeps the sign-in for another try', async () => {
  for (const mode of ['unreachable', 'fails']) {
    const svc = service(); svc.state.mode = mode;
    const { app, press } = await signedInApp(svc);
    try {
      const result = await press();
      assert.deepEqual(result.body, { done: false, outcome: 'unreachable' }, mode);
      assert.equal(app.store.cloud.account.signedIn, true, `${mode}: still signed in here, so trying again works`);
      svc.state.mode = 'ok';
      assert.deepEqual((await press()).body, { done: true }, `${mode}: the retry finishes`);
    } finally { await app.close(); }
  }
});

test('a half-finished sign out (sessions ended, the rest failed) never claims success, and an already ended sign-in says so', async () => {
  const half = service(); half.state.mode = 'fails-after-sessions';
  const one = await signedInApp(half);
  try {
    assert.deepEqual((await one.press()).body, { done: false, outcome: 'partial' });
    assert.equal(one.app.store.cloud.account.signedIn, false, 'its sign-in ended, so this computer shows signed out');
  } finally { await one.app.close(); }
  const ended = service(); ended.state.mode = 'ended';
  const two = await signedInApp(ended);
  try {
    assert.deepEqual((await two.press()).body, { done: false, outcome: 'ended' });
    assert.equal(two.app.store.cloud.account.signedIn, false);
  } finally { await two.app.close(); }
});

test('the button, its question and every answer read plainly in English and Khmer', async () => {
  const { readFileSync } = await import('node:fs');
  const settings = readFileSync(new URL('../public/chat-settings.js', import.meta.url), 'utf8');
  const km = JSON.parse(readFileSync(new URL('../public/i18n/km.json', import.meta.url), 'utf8'));
  for (const text of ['Sign out everywhere', 'Signing out everywhere…',
    'Sign out everywhere? Every phone, browser and computer signed in to this Rex Desk account is signed out, this one too. Open phone screens close within a few minutes. Cloud backup pauses until you sign in again here. Chats and files on this computer stay.',
    'Signed out everywhere. Sign in again here to turn cloud backup back on.',
    'Nothing was signed out. Rex Desk could not reach its account service. Try again.']) {
    assert.ok(settings.includes(text), `the screen uses: ${text}`);
    assert.ok(km[text], `Khmer for: ${text}`);
  }
  assert.match(settings, /data-st-everywhere/);
});
