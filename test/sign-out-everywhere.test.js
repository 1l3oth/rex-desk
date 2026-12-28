import { source } from './ui-source.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

const API = 'https://accounts.test';
const later = new Date(Date.now() + 30 * 86400000).toISOString();

function service() {
  const seen = [];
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

// Signed out, the desk still has its cloud copy: whose it is stays, or the next person to sign in here would get to it. Nothing that opens anything.
const NOTE = { user: { id: 'person-1' }, url: 'libsql://person.test' };
const left = ({ store }) => JSON.parse(store.decrypt(readFileSync(store.cloud.account.file, 'utf8')));

async function signedInApp(svc) {
  const dir = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'rex-everywhere-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, accountFetcher: svc.fetcher, accountApi: API, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  app.store.cloud.account.save({ token: 'session-1', expiresAt: later, user: { id: 'person-1', email: 'person@example.com', name: 'Person' } }, { url: 'libsql://person.test', expiresAt: later });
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
    assert.deepEqual(svc.seen.filter(item => item.pathname !== '/flags' && item.pathname !== '/v1/flags'), [], 'the account service was never asked to sign anyone out');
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
    assert.deepEqual(left(app), NOTE, 'the saved sign-in is gone from this computer');
    assert.equal(app.store.get('run', 'chat-1')?.title, 'My chat', 'local chats are untouched');
    assert.equal((await press()).status, 400);
    app.store.cloud.account.save({ token: 'session-2', expiresAt: later, user: { email: 'person@example.com' } }, { url: 'libsql://person.test', expiresAt: later });
    assert.equal(app.store.cloud.account.signedIn, true);
  } finally { await app.close(); }
});

test('signing out on this computer only leaves the same note, somebody else gets nothing from it, and it goes with the cloud copy', async () => {
  const { app } = await signedInApp(service()), post = route => fetch(`${app.address}/api/database/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: '{}' }), { account } = app.store.cloud;
  try {
    assert.equal((await post('account-signout')).status, 200); assert.equal(account.signedIn, false); assert.deepEqual(left(app), NOTE);
    assert.deepEqual([account.takes({ id: 'person-2' }), account.takes({ id: 'person-1' })], [false, true]);
    assert.equal((await post('disconnect')).status, 200); assert.equal(existsSync(account.file), false, 'no copy, no note'); assert.equal(account.takes({ id: 'person-2' }), true);
  } finally { await app.close(); }
});

test('an open door for an outside AI is told off while the key still works: everywhere, and the account alone', async () => {
  for (const way of ['everywhere', 'account-signout']) {
    const svc = service(), { app, press } = await signedInApp(svc), cn = `cn_${'7'.repeat(24)}`;
    try {
      app.desk.outside.store.put('outside-connection', cn, { id: cn, app: 'chatgpt', name: 'ChatGPT', state: 'door', why: '', agents: ['main'], rights: { ask: true, task: false, project: null }, confirmed: true, address: `https://mcp.rexdesk.dev/${cn}`, until: Date.now() + 60_000, createdAt: new Date().toISOString() });
      if (way === 'everywhere') assert.deepEqual((await press()).body, { done: true });
      else assert.equal((await fetch(`${app.address}/api/database/account-signout`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: '{}' })).status, 200);
      const paths = svc.seen.map(call => call.pathname), told = svc.seen.find(call => call.pathname === '/v1/ai/connection');
      assert.equal(told?.token, 'session-1', way);
      assert.ok(paths.indexOf('/v1/ai/connection') < paths.findIndex(each => each === '/v1/sessions/revoke-all' || each === '/v1/session'), `${way}: before the sign-in ends`);
      assert.equal(app.desk.outside.get(cn).state, 'off');
    } finally { await app.close(); }
  }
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
  const settings = source('chat-settings.js');
  const km = JSON.parse(readFileSync(new URL('../public/i18n/km.json', import.meta.url), 'utf8'));
  for (const text of ['Sign out everywhere', 'Signing out everywhere…',
    'Sign out everywhere? Every phone, browser and computer signed in to this Rex Desk account is signed out, this one too. Open phone screens close within a few minutes. Cloud backup pauses until you sign in again here. Chats and files on this computer stay.',
    'Signed out everywhere. Sign in again here to turn cloud backup back on.',
    'Nothing was signed out. Rex Desk could not reach its account service. Try again.']) {
    assert.ok(settings.includes(text), `the screen uses: ${text}`);
    assert.ok(km[text], `Khmer for: ${text}`);
  }
  assert.match(settings, /st-everywhere/);
});
