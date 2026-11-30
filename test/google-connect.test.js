import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { McpSignIn } from '../src/mcp-signin.js';
import { catalogItem } from '../src/connector-catalog.js';

// Google Drive and Gmail connect through the Rex Desk server, which holds our Google client secret: this computer only ever
// gets the person's tokens, through a one-time code on its own port that only it can swap (it alone knows the verifier).
const DRIVE = 'https://drivemcp.googleapis.com/mcp/v1', GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1';

function memoryStore() {
  const records = new Map();
  return { records, get: (kind, id) => records.get(`${kind}:${id}`) ?? null, put: (kind, id, value) => { records.set(`${kind}:${id}`, value); }, delete: (kind, id) => { records.delete(`${kind}:${id}`); },
    list: kind => [...records].filter(([key]) => key.startsWith(`${kind}:`)).map(([, value]) => value), encrypt: text => `sealed:${Buffer.from(text).toString('base64')}`, decrypt: text => Buffer.from(text.slice(7), 'base64').toString() };
}
// The pretend Google: which Google account each refresh token belongs to, and the accounts whose access was revoked. Google
// says a revoke "removes all OAuth 2.0 scopes previously granted to a project", so one revoke ends every token of that account.
const google = { owner: new Map(), revoked: new Set(), offline: false };
// A pretend Rex Desk server: begin, exchange and refresh, as rex-desk-api serves them (src/google-connect.ts there).
async function fakeServer({ googleUrl = 'https://accounts.google.com/o/oauth2/v2/auth' } = {}) {
  const seen = { begun: [], refreshed: [], exchanged: [] }, codes = new Map();
  let issued = 0;
  const reply = { refresh: { accessToken: 'access-2', expiresIn: 3599 }, refreshStatus: 200 };
  const server = http.createServer((request, response) => {
    let body = ''; request.on('data', chunk => body += chunk); request.on('end', () => {
      const send = (status, data) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      if (request.headers.authorization !== 'Bearer desk-key') return send(401, { error: { code: 'signed_out' } });
      const data = JSON.parse(body || '{}');
      if (request.url === '/v1/connect/google/begin') { seen.begun.push(data); return send(200, { url: `${googleUrl}?state=server-state&client_id=ours` }); }
      if (request.url === '/v1/connect/google/exchange') {
        seen.exchanged.push(data);
        const kept = codes.get(data.code); codes.delete(data.code);
        if (!kept || createHash('sha256').update(String(data.verifier)).digest('base64url') !== kept.challenge) return send(400, { error: { code: 'bad_code' } });
        const refreshToken = `refresh-${++issued}`; google.owner.set(refreshToken, kept.email || 'person@gmail.com'); google.revoked.delete(kept.email || 'person@gmail.com');
        return send(200, { service: kept.service, ...(kept.email === null ? {} : { email: kept.email || 'person@gmail.com' }), accessToken: 'access-1', refreshToken, expiresIn: 3599, scope: 'openid email' });
      }
      if (request.url === '/v1/connect/google/refresh') {
        seen.refreshed.push(data);
        const gone = reply.refreshStatus !== 200 || google.revoked.has(google.owner.get(data.refreshToken));
        return send(gone ? 400 : 200, gone ? { error: { code: 'invalid_grant' } } : reply.refresh);
      }
      send(404, {});
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  // What Google and the server do after the person agrees: the browser lands on the app's own port with a one-time code.
  const land = async (params = {}, email) => {
    const begun = seen.begun.at(-1), code = 'c'.repeat(42) + String(codes.size);
    codes.set(code, { challenge: begun.challenge, service: begun.service, email });
    const response = await fetch(`http://127.0.0.1:${begun.port}/callback?${new URLSearchParams({ code, state: begun.state, ...params })}`);
    return { status: response.status, text: await response.text() };
  };
  return { base: `http://127.0.0.1:${server.address().port}`, seen, reply, land, close: () => server.close() };
}
// Google's revoke address is never reached for real in a test.
const revokes = [];
const fetcher = async (url, init) => {
  if (google.offline) throw new Error('offline');
  const body = String(init?.body || ''); revokes.push({ url: String(url), body });
  google.revoked.add(google.owner.get(new URLSearchParams(body).get('token')));
  return { ok: true, status: 200, headers: { get: () => null }, body: { cancel: async () => {} } };
};
const make = (server, store = memoryStore(), token = 'desk-key') => new McpSignIn(store, { loopback: true, fetcher, env: {}, oauthFor: (_name, url) => (url === GMAIL ? catalogItem('gmail') : catalogItem('googledrive')).connect.oauth });
const withBroker = (signIn, server, token = 'desk-key') => Object.assign(signIn, { broker: { base: server.base, token: () => token } });

test('Connect signs in to Google through the Rex Desk server, and this computer keeps only the person tokens', async () => {
  const server = await fakeServer(), store = memoryStore(), signIn = withBroker(make(server, store), server);
  try {
    const started = await signIn.start('Google Drive', DRIVE);
    assert.equal(new URL(started.url).origin, 'https://accounts.google.com', 'the page opened is Google');
    const begun = server.seen.begun.at(-1);
    assert.equal(begun.service, 'drive'); assert.match(begun.challenge, /^[A-Za-z0-9_-]{43}$/); assert.ok(!('verifier' in begun), 'the verifier never leaves this computer before the swap');
    assert.equal(signIn.state(DRIVE).waiting, true);
    const tab = await server.land();
    await started.done;
    assert.equal(tab.status, 200); assert.match(tab.text, /Connected as person@gmail\.com/);
    assert.deepEqual({ state: signIn.state(DRIVE).state, email: signIn.state(DRIVE).accountEmail, waiting: signIn.state(DRIVE).waiting }, { state: 'connected', email: 'person@gmail.com', waiting: false });
    const record = signIn.record(DRIVE), secret = signIn.secret(record);
    assert.equal(secret.accessToken, 'access-1'); assert.equal(secret.refreshToken, 'refresh-1'); assert.equal(secret.service, 'drive');
    assert.ok(!JSON.stringify(secret).match(/client_secret|clientSecret/), 'no client secret on this computer');
    assert.ok(!JSON.stringify(record).includes('access-1'), 'tokens are kept sealed');
    // Only the Drive server gets the token, as a Bearer header.
    assert.equal((await signIn.authorize({ url: DRIVE })).headers.Authorization, 'Bearer access-1');
    // Gmail is its own connection, with its own service.
    const gmail = await signIn.start('Gmail', GMAIL); assert.equal(server.seen.begun.at(-1).service, 'gmail');
    await server.land(); await gmail.done;
    assert.equal(signIn.state(GMAIL).state, 'connected');

    // It still works after a restart: a new desk on the same store, and a refresh through the server.
    const again = withBroker(make(server, store), server);
    assert.equal(again.state(DRIVE).state, 'connected');
    assert.equal(await again.refresh(DRIVE), true);
    assert.deepEqual(server.seen.refreshed.at(-1), { service: 'drive', refreshToken: 'refresh-1' });
    assert.equal((await again.authorize({ url: DRIVE })).headers.Authorization, 'Bearer access-2');
    assert.equal(again.secret(again.record(DRIVE)).refreshToken, 'refresh-1', 'the refresh token is kept');
    // Google said the connection is over: the row asks to connect again instead of showing Connected.
    server.reply.refreshStatus = 400;
    assert.equal(await again.refresh(DRIVE), false);
    assert.equal(again.state(DRIVE).state, 'expired');

    // Disconnect clears it here and asks Google to forget the token.
    const out = await again.signOut(GMAIL);
    assert.equal(out.localCleared, true); assert.equal(out.revoked, true);
    assert.equal(revokes.at(-1).url, 'https://oauth2.googleapis.com/revoke'); assert.match(revokes.at(-1).body, /token=refresh-2/); assert.doesNotMatch(revokes.at(-1).body, /client_secret/);
    assert.equal(again.state(GMAIL).state, '');
    again.stop();
  } finally { signIn.stop(); server.close(); }
});

test('Connect says plainly why it did not work, and never shows Connected', async () => {
  const server = await fakeServer();
  try {
    await assert.rejects(() => withBroker(make(server), server, '').start('Google Drive', DRIVE), /Sign in to your Rex Desk account first/);
    await assert.rejects(() => withBroker(make(server), server, 'wrong-key').start('Google Drive', DRIVE), /Rex Desk sign-in ended/);
    const evil = await fakeServer({ googleUrl: 'https://accounts.evil.example/o/oauth2/v2/auth' });
    try { await assert.rejects(() => withBroker(make(evil), evil).start('Google Drive', DRIVE), /not Google/); } finally { evil.close(); }

    const signIn = withBroker(make(server), server);
    try {
      // A link that is not this sign-in is turned away and the sign-in keeps waiting.
      const started = await signIn.start('Google Drive', DRIVE), begun = server.seen.begun.at(-1);
      assert.equal((await fetch(`http://127.0.0.1:${begun.port}/callback?code=${'x'.repeat(43)}&state=other`)).status, 400);
      assert.equal(signIn.state(DRIVE).waiting, true);
      // The person unticked a box on Google's page.
      const tab = await fetch(`http://127.0.0.1:${begun.port}/callback?${new URLSearchParams({ state: begun.state, error: 'scope_missing' })}`);
      assert.match(await tab.text(), /did not finish/);
      await started.done.catch(() => {});
      assert.equal(signIn.state(DRIVE).state, '');
      assert.match(signIn.state(DRIVE).error, /leave the boxes ticked/);
      // A code swapped with the wrong verifier (another computer) is refused.
      const second = await signIn.start('Google Drive', DRIVE), next = server.seen.begun.at(-1);
      await fetch(`http://127.0.0.1:${next.port}/callback?${new URLSearchParams({ state: next.state, code: 'z'.repeat(43) })}`);
      await second.done.catch(() => {});
      assert.equal(signIn.state(DRIVE).state, '');
      assert.match(signIn.state(DRIVE).error, /Try again/);
    } finally { signIn.stop(); }
  } finally { server.close(); }
});

// Connect Drive and Gmail on one store, each with its own Google account (undefined means the same person@gmail.com).
async function bothConnected(driveEmail, gmailEmail) {
  const server = await fakeServer(), store = memoryStore(), signIn = withBroker(make(server, store), server);
  const drive = await signIn.start('Google Drive', DRIVE); await server.land({}, driveEmail); await drive.done;
  const gmail = await signIn.start('Gmail', GMAIL); await server.land({}, gmailEmail); await gmail.done;
  return { server, store, signIn };
}

test('disconnecting Drive keeps Gmail working when both use the same Google account, and the last one revokes at Google', async () => {
  const { server, store, signIn } = await bothConnected();
  try {
    const before = revokes.length;
    const out = await signIn.signOut(DRIVE);
    assert.deepEqual({ revocation: out.revocation, keptFor: out.keptFor, cleared: out.localCleared }, { revocation: 'kept', keptFor: ['Gmail'], cleared: true });
    assert.equal(revokes.length, before, 'Google is not asked to revoke while Gmail still uses the account');
    assert.equal(signIn.record(DRIVE), null, "Drive's tokens are gone from this computer");
    assert.ok(![...store.records.values()].some(record => JSON.stringify(record).includes(DRIVE)), 'nothing of Drive is left in the store');
    // Gmail keeps working: its refresh still goes through, and it stays Connected.
    assert.equal(await signIn.refresh(GMAIL), true); assert.equal(signIn.state(GMAIL).state, 'connected');
    // After a restart the same holds.
    const again = withBroker(make(server, store), server);
    assert.equal(again.state(DRIVE).state, ''); assert.equal(again.state(GMAIL).state, 'connected');
    // Connecting Drive again works and Gmail stays.
    const drive = await again.start('Google Drive', DRIVE); await server.land(); await drive.done;
    assert.equal(again.state(DRIVE).state, 'connected'); assert.equal(await again.refresh(GMAIL), true);
    // Gmail goes too: Drive still uses the account, so nothing is revoked yet; Drive is the last one and does revoke.
    assert.equal((await again.signOut(GMAIL)).revocation, 'kept');
    const last = await again.signOut(DRIVE);
    assert.deepEqual({ revocation: last.revocation, revoked: last.revoked }, { revocation: 'revoked', revoked: true });
    assert.equal(revokes.length, before + 1, 'one revoke, for the last service');
    again.stop();
  } finally { signIn.stop(); server.close(); }
});

test('two different Google accounts are revoked one by one, and an unknown account is treated as possibly the same', async () => {
  const two = await bothConnected('work@example.com', 'home@example.com');
  try {
    const before = revokes.length;
    assert.equal((await two.signIn.signOut(DRIVE)).revocation, 'revoked', 'the work account is used by nothing else here');
    assert.equal(revokes.length, before + 1);
    assert.equal(await two.signIn.refresh(GMAIL), true, 'the home account is not touched');
  } finally { two.signIn.stop(); two.server.close(); }
  const unknown = await bothConnected(null, 'home@example.com');
  try {
    const out = await unknown.signIn.signOut(DRIVE);
    assert.equal(out.revocation, 'kept', 'Rex Desk could not tell the account apart, so it keeps the access rather than cut Gmail off');
    assert.equal(unknown.signIn.record(DRIVE), null);
  } finally { unknown.signIn.stop(); unknown.server.close(); }
});

test('access removed at Google (its account page, or the last service revoked on another computer) turns the row to connect again', async () => {
  const { server, signIn } = await bothConnected();
  try {
    // The other computer revoked the last service there, or the person removed Rex Desk on Google's own account page.
    google.revoked.add('person@gmail.com');
    assert.equal(await signIn.refresh(DRIVE), false); assert.equal(await signIn.refresh(GMAIL), false);
    assert.equal(signIn.state(DRIVE).state, 'expired'); assert.equal(signIn.state(GMAIL).state, 'expired');
    // The agent's next call is refused by Google: the row asks to sign in again instead of claiming it is connected.
    assert.equal(await signIn.refused({ url: DRIVE }), false);
  } finally { signIn.stop(); server.close(); }
});

test('a revoke that fails offline still removes the tokens here and says so', async () => {
  const { server, signIn } = await bothConnected('a@example.com', 'b@example.com');
  google.offline = true;
  try {
    const out = await signIn.signOut(DRIVE);
    assert.deepEqual({ revocation: out.revocation, cleared: out.localCleared }, { revocation: 'failed', cleared: true });
    assert.equal(signIn.record(DRIVE), null);
    assert.equal(typeof out.manageUrl, 'string');
  } finally { google.offline = false; signIn.stop(); server.close(); }
});
