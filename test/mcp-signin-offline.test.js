import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { McpSignIn } from '../src/mcp-signin.js';

// L480: a server like Vercel's MCP names only "openid" for itself, while its sign-in server lists "offline_access" and
// hands out a refresh token only when that scope is asked for. Without it the sign-in ended when the access token ran out
// and the person had to sign in again every few hours.
async function vercelLike({ expiresIn = 3600 } = {}) {
  const seen = { granted: '', challenge: '', tokenCalls: [], refresh: 'refresh-0', access: 'access-0' };
  let base = '';
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, base); let text = ''; for await (const part of request) text += part;
    const json = (status, body) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['openid'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['openid', 'email', 'offline_access', 'profile'] });
    if (url.pathname === '/register') return json(201, { ...JSON.parse(text), client_id: 'client-1' });
    if (url.pathname === '/token') {
      const form = new URLSearchParams(text); seen.tokenCalls.push(form.get('grant_type'));
      if (form.get('grant_type') === 'authorization_code') {
        if (createHash('sha256').update(form.get('code_verifier')).digest('base64url') !== seen.challenge) return json(400, { error: 'invalid_grant' });
      } else {
        if (form.get('refresh_token') !== seen.refresh) return json(400, { error: 'invalid_grant' });
        seen.refresh = `refresh-${seen.tokenCalls.length}`; seen.access = `access-${seen.tokenCalls.length}`;
      }
      const offline = seen.granted.split(' ').includes('offline_access');
      return json(200, { access_token: seen.access, ...(offline ? { refresh_token: seen.refresh } : {}), token_type: 'Bearer', expires_in: expiresIn });
    }
    return json(401, { error: 'Unauthorized' });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: `${base}/mcp`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
function memoryStore() {
  const records = new Map();
  return { records, get: (kind, id) => records.get(`${kind}:${id}`) ?? null, put: (kind, id, value) => { records.set(`${kind}:${id}`, value); }, delete: (kind, id) => { records.delete(`${kind}:${id}`); },
    list: kind => [...records].filter(([key]) => key.startsWith(`${kind}:`)).map(([, value]) => value), encrypt: text => `sealed:${Buffer.from(text).toString('base64')}`, decrypt: text => Buffer.from(text.slice(7), 'base64').toString() };
}
async function signInThrough(fake, signIn) {
  const { url, done } = await signIn.start('vercel', fake.url);
  const asked = new URL(url).searchParams; fake.seen.challenge = asked.get('code_challenge'); fake.seen.granted = asked.get('scope') || '';
  const back = new URL(asked.get('redirect_uri')); back.searchParams.set('code', 'the-code'); back.searchParams.set('state', asked.get('state'));
  assert.equal((await fetch(back)).status, 200); await done;
  return asked;
}

test('a server that offers offline_access is asked for it, so the sign-in renews itself past the access token lifetime', async () => {
  const fake = await vercelLike(), store = memoryStore(), signIn = new McpSignIn(store, { loopback: true });
  try {
    const asked = await signInThrough(fake, signIn);
    assert.deepEqual(asked.get('scope').split(' ').sort(), ['offline_access', 'openid']);
    // The access token runs out (the computer slept past it): the timer renews it, nobody signs in again.
    const [key, record] = [...store.records].find(([id]) => id.startsWith('mcpauth:'));
    store.records.set(key, { ...record, expiresAt: Date.now() - 60000 });
    await signIn.tick();
    assert.equal(signIn.state(fake.url).state, 'connected');
    assert.deepEqual(signIn.expired(), []);
    assert.deepEqual(fake.seen.tokenCalls, ['authorization_code', 'refresh_token']);
    assert.equal((await signIn.authorize({ url: fake.url })).headers.Authorization, 'Bearer access-2');
  } finally { signIn.stop(); fake.close(); }
});

test('offline_access is not added when the sign-in server does not list it', async () => {
  const fake = await vercelLike(), signIn = new McpSignIn(memoryStore(), { loopback: true });
  const original = signIn.fetcher;
  // The same server, but its sign-in server metadata without offline_access.
  signIn.fetcher = async (target, init) => {
    const response = await original(target, init);
    if (!String(target).includes('oauth-authorization-server')) return response;
    const data = await response.json(); data.scopes_supported = ['openid', 'email'];
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const asked = await signInThrough(fake, signIn);
    assert.equal(asked.get('scope'), 'openid');
  } finally { signIn.stop(); fake.close(); }
});
