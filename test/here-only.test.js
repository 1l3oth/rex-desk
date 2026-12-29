import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { temporary } from './helpers.js';
import { accountApp } from './fake-cloud.js';

const passphrase = 'correct horse battery';
const send = (app, route, { method = 'POST', data = {}, headers = {} } = {}) => new Promise((resolve, reject) => {
  const request = http.request(app.address + route, { method, headers: { 'x-rex-desk': '1', 'content-type': 'application/json', ...headers } }, response => { let raw = ''; response.on('data', chunk => { raw += chunk; }); response.on('end', () => resolve({ status: response.statusCode, cookies: (response.headers['set-cookie'] || []).map(item => item.split(';')[0]), body: raw })); });
  request.on('error', reject); request.end(method === 'GET' ? undefined : JSON.stringify(data));
});

test('what opens a window on this computer is done only from this computer', async () => {
  const did = [], app = await accountApp(temporary('here-only'), { requireAccount: false, githubLogin: async ({ browser }) => { did.push(`github${browser ? '' : ' without the browser'}`); return { state: 'waiting', code: 'ABCD-1234' }; } });
  try {
    const { cookies } = await send(app, '/api/auth/create', { data: { email: 'owner@example.com', passphrase } }), here = { cookie: cookies.join('; ') };
    const { desk } = app, relay = desk.phoneRelay;
    // Nothing real opens: only what would have been done is written down.
    desk.agents.login = provider => { did.push(`login ${provider}`); return { started: true }; }; desk.agents.terminalJob = desk.terminalJob = () => { did.push('terminal'); throw new Error('Not here.'); };
    desk.agents.signOut = async provider => { did.push(`signout ${provider}`); return {}; };
    desk.agents.addProfile = provider => { did.push(`add ${provider}`); return { profile: 'x' }; };
    relay.save({ enabled: true });
    const line = { host: 'node-1.relay.rexdesk.dev', 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-name': 'Pixel', 'x-rex-relay-account': 'user-2' };
    const code = /(\d{3}) (\d{3})/.exec((await send(app, '/', { method: 'GET', headers: { ...line, accept: 'text/html' } })).body).slice(1).join('');
    const listed = JSON.parse((await send(app, '/api/phone-relay', { method: 'GET', headers: here })).body);
    await send(app, '/api/phone-relay', { data: { action: 'approve', device: listed.pending[0].id, code }, headers: here });
    const far = {
      'a phone': line,
      'another computer': { host: 'mylaptop.tail1234.ts.net', 'x-rex-peer-key': desk.peers.key() },
      'a call passed on by a program here': { ...here, 'x-forwarded-for': '100.64.0.7' },
    };
    const opens = [['/api/agents/login', { provider: 'claude' }, ['login claude']], ['/api/agents/add', { provider: 'codex', name: 'work' }, ['add codex', 'login codex']], ['/api/agents/signout', { provider: 'gemini' }, ['signout gemini']]];
    for (const [who, headers] of Object.entries(far)) {
      assert.equal((await send(app, '/api/state', { method: 'GET', headers })).status, 200, `${who} is let in`);
      for (const [route, data] of opens) { const answer = await send(app, route, { data, headers }); assert.equal(answer.status, 403, `${who}: ${route}`); assert.equal(JSON.parse(answer.body).code, 'here_only'); }
    }
    // A terminal needs the key of the app's window as well (test/terminal-door.test.js), so not even a browser of this computer gets one.
    for (const headers of [...Object.values(far), here]) for (const [route, data] of [['/api/door/card', { id: 'q1' }], ['/api/door/ai', { provider: 'claude' }]]) assert.equal((await send(app, route, { data, headers })).status, 403, route);
    assert.deepEqual(did, [], 'nothing was started or made');
    // The code is in the answer, so a phone can sign in to GitHub; only the browser of this computer stays closed.
    for (const [who, headers] of Object.entries(far)) { const answer = await send(app, '/api/github/login', { headers }); assert.equal(answer.status, 200, who); assert.equal(JSON.parse(answer.body).code, 'ABCD-1234'); assert.deepEqual(did.splice(0), ['github without the browser'], who); }
    assert.equal((await send(app, '/api/github/login', { headers: here })).status, 200); assert.deepEqual(did.splice(0), ['github']);
    // What opens no window stays as it was.
    assert.equal((await send(app, '/api/agents/login', { data: { provider: 'claude', background: true }, headers: line })).status, 200);
    assert.equal((await send(app, '/api/agents/signout', { data: { provider: 'claude' }, headers: line })).status, 200);
    assert.deepEqual(did.splice(0), ['login claude', 'signout claude']);
    for (const [route, data, done] of opens) { assert.equal((await send(app, route, { data, headers: here })).status, 200, `here: ${route}`); assert.deepEqual(did.splice(0), done); }
  } finally { await app.close(); }
});
