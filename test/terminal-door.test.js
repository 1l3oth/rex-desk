import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { accountApp } from './fake-cloud.js';
import { doorIn } from './pretend-terminals.js';
import { proofOf } from '../src/door-key.js';
import { TerminalDoor } from '../src/terminal-door.js';

const passphrase = 'correct horse battery';
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
function open(app, route, { method = 'POST', headers = {} } = {}) {
  let request, text = '';
  const answer = new Promise((resolve, reject) => {
    request = http.request(app.address + route, { method, headers: { 'content-type': 'application/json', ...headers } }, response => {
      const done = () => resolve({ status: response.statusCode, cookies: (response.headers['set-cookie'] || []).map(item => item.split(';')[0]), body: text });
      response.on('data', chunk => { text += chunk; }); response.on('end', done); response.on('error', done);
    });
    request.on('error', reject);
  });
  return { request, answer };
}
const send = (app, route, { data = {}, raw, ...options } = {}) => { const { request, answer } = open(app, route, options); request.end(options.method === 'GET' ? undefined : raw ?? JSON.stringify(data)); return answer; };
const without = (headers, ...names) => Object.fromEntries(Object.entries(headers).filter(([name]) => !names.includes(name)));

// A desk of the installed app with an account signed in, and what its own window sends.
async function desk() {
  const app = await accountApp(temporary('terminal-door'), { requireAccount: false, door: doorIn(path.join(temporary('door-keys'), 'own')) });
  await app.door.ready;
  const { port } = app.server.address(), host = `127.0.0.1:${port}`, did = [];
  const { cookies } = await send(app, '/api/auth/create', { data: { email: 'owner@example.com', passphrase }, headers: { 'x-rex-desk': '1' } });
  app.door.on('type', input => { did.push(input.text); return { ok: true }; }); app.door.on('look', () => ({ seen: true }), { changes: false });
  return { app, port, did, own: { host, cookie: cookies.join('; '), origin: `http://${host}`, 'x-rex-desk': '1', 'x-rex-door': app.door.key.page } };
}

test('the window of the app gets in, and every rule on its own keeps the rest out with one and the same answer', async () => {
  const { app, port, own, did } = await desk();
  try {
    assert.deepEqual(JSON.parse((await send(app, '/api/door/type', { data: { text: 'ls' }, headers: own })).body), { ok: true });
    assert.deepEqual(JSON.parse((await send(app, '/api/door/type', { data: { text: 'pwd' }, headers: { ...own, host: `localhost:${port}`, origin: `http://localhost:${port}` } })).body), { ok: true });
    assert.deepEqual(did.splice(0), ['ls', 'pwd']);
    const relay = app.desk.phoneRelay, peer = app.desk.peers.key(); relay.save({ enabled: true });
    const outside = {
      'no key': without(own, 'x-rex-door'),
      'a wrong key': { ...own, 'x-rex-door': randomBytes(32).toString('base64url') },
      'an empty key': { ...own, 'x-rex-door': '' },
      'nobody signed in': without(own, 'cookie'),
      'another sign-in': { ...own, cookie: 'rex_session=someone-else' },
      'no origin': without(own, 'origin'),
      'the page of another site': { ...own, origin: 'https://example.com' },
      'the page of another program here': { ...own, origin: 'http://127.0.0.1:3000' },
      'the origin of the other name': { ...own, origin: `http://localhost:${port}` },
      'https': { ...own, origin: own.origin.replace('http', 'https') },
      'no dashboard header': without(own, 'x-rex-desk'),
      'a made-up host': { ...own, host: 'desk.example.com', origin: 'http://desk.example.com' },
      'a host without the port': { ...own, host: '127.0.0.1', origin: 'http://127.0.0.1' },
      'the long address': { ...own, host: `[::1]:${port}`, origin: `http://[::1]:${port}` },
      'a phone through the relay': { ...own, 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-account': 'user-2' },
      'a wrong relay mark': { ...own, 'x-rex-relay': 'x' },
      'another computer': { ...own, 'x-rex-peer-key': peer },
      'Tailscale\'s own address': { ...own, host: 'mylaptop.tail1234.ts.net', origin: 'https://mylaptop.tail1234.ts.net', 'x-rex-peer-key': peer },
      'Tailscale in between': { ...own, 'tailscale-user-login': 'a@example.com' },
      'a tunnel': { ...own, 'x-forwarded-for': '203.0.113.9' }, 'a tunnel, other header': { ...own, forwarded: 'for=203.0.113.9' },
      'a go-between': { ...own, via: '1.1 proxy' }, 'a go-between, other header': { ...own, 'x-real-ip': '203.0.113.9' },
    };
    const answers = new Set();
    for (const [who, headers] of Object.entries(outside)) for (const route of ['type', 'look', 'no-such-thing']) { const answer = await send(app, `/api/door/${route}`, { data: { text: who }, headers }); assert.equal(answer.status, 403, `${who}: ${route}`); answers.add(answer.body); }
    const got = await send(app, '/api/door/look', { method: 'GET', headers: own }); assert.equal(got.status, 403, 'a browser sends no origin with a GET, so there is none'); answers.add(got.body);
    answers.add((await send(app, '/api/door/no-such-thing', { headers: own })).body);
    assert.equal(answers.size, 1, 'nobody can tell from the answer what was missing'); assert.deepEqual(did, []);
  } finally { await app.close(); }
});

test('no accounts, no terminal', async () => {
  const { createApp } = await import('../src/server.js');
  const app = await createApp({ dataDirectory: temporary('no-accounts'), port: 0, requireAccount: false, door: doorIn(path.join(temporary('door-keys'), 'own')) });
  try {
    await app.door.ready; const host = `127.0.0.1:${app.server.address().port}`; app.door.on('look', () => ({ seen: true }), { changes: false });
    assert.equal((await send(app, '/api/door/look', { headers: { host, origin: `http://${host}`, 'x-rex-desk': '1', 'x-rex-door': app.door.key.page } })).status, 403);
  } finally { await app.close(); }
});

test('the server proves itself to a program that can read the key file, before anybody signs in, and only to one here', async () => {
  const folder = path.join(temporary('door-keys'), 'own'), app = await accountApp(temporary('terminal-door'), { requireAccount: false, door: doorIn(folder) });
  try {
    await app.door.ready; const { port } = app.server.address(), host = `127.0.0.1:${port}`, nonce = randomBytes(32), asks = { host, 'x-rex-desk': '1', 'content-type': 'application/octet-stream' };
    const key = readFileSync(path.join(folder, `terminal-${port}.key`), 'utf8').trim(), good = await send(app, '/api/door/prove', { raw: nonce, headers: asks });
    assert.equal(good.status, 200);
    const { pid, proof } = JSON.parse(good.body);
    assert.equal(pid, process.pid); assert.equal(proof, proofOf(key, nonce, port, pid)); assert.ok(!good.body.includes(key) && !good.body.includes(app.door.key.page));
    for (const [why, options] of Object.entries({
      '31 bytes': { raw: nonce.subarray(1), headers: asks }, '33 bytes': { raw: Buffer.concat([nonce, Buffer.from('x')]), headers: asks }, nothing: { raw: Buffer.alloc(0), headers: asks },
      'a web page': { raw: nonce, headers: { ...asks, origin: `http://${host}` } }, 'no header of ours': { raw: nonce, headers: without(asks, 'x-rex-desk') }, 'a made-up host': { raw: nonce, headers: { ...asks, host: 'desk.example.com' } },
      'a phone': { raw: nonce, headers: { ...asks, 'x-rex-relay': 'x' } }, 'a tunnel': { raw: nonce, headers: { ...asks, 'x-forwarded-for': '203.0.113.9' } }, 'a PUT': { method: 'PUT', raw: nonce, headers: asks },
    })) assert.equal((await send(app, '/api/door/prove', options)).status, 403, why);
  } finally { await app.close(); }
});

test('while an agent has its hands on the mouse, and a moment after, nothing can be changed', async () => {
  const { app, own, did } = await desk();
  try {
    const { question } = app.desk; let now = 1000; question.now = () => now; const done = question.agentHands();
    const type = () => send(app, '/api/door/type', { data: { text: 'x' }, headers: own }), look = () => send(app, '/api/door/look', { headers: own });
    const refused = await type(); assert.equal(refused.status, 409); assert.equal(JSON.parse(refused.body).code, 'agent_hands'); assert.equal((await look()).status, 200, 'looking goes on');
    done(); now += 1900; assert.equal((await type()).status, 409); assert.deepEqual(did, []);
    now += 200; assert.equal((await type()).status, 200); assert.deepEqual(did, ['x']);
  } finally { await app.close(); }
});

test('signing out: what is on its way goes nowhere, open streams end, and that before anything is waited for', async () => {
  const { app, own, did } = await desk();
  try {
    const order = [], { outside } = app.desk, leave = outside.leave.bind(outside);
    outside.leave = async () => { order.push('leave'); await later(300); return leave(); };
    app.door.on('stream', (input, pass) => { pass.stream().write('first'); }, { changes: false }); app.door.onShut(() => order.push('terminals'));
    const stream = open(app, '/api/door/stream', { headers: own }); stream.request.end('{}');
    const typing = open(app, '/api/door/type', { headers: own }); typing.request.write('{"text":"rm'); await later(150);
    const out = send(app, '/api/auth/logout', { headers: own }); await later(100);
    typing.request.end(' it"}');
    assert.equal((await typing.answer).status, 403); assert.deepEqual(did, []);
    assert.equal((await stream.answer).body, 'first', 'nothing more came');
    assert.equal((await send(app, '/api/door/look', { headers: own })).status, 403);
    await out; assert.deepEqual(order.slice(0, 2), ['terminals', 'leave']);
  } finally { await app.close(); }
});

test('a stream opens only for somebody who is still signed in, and ends when what writes into it fails', async () => {
  const { app, own } = await desk();
  try {
    let go; const waits = new Promise(done => { go = done; });
    app.door.on('slow', async (input, pass) => { await waits; pass.stream().write('late'); }, { changes: false });
    app.door.on('breaks', (input, pass) => { pass.stream().write('first'); throw new Error('It broke.'); }, { changes: false });
    const broken = await send(app, '/api/door/breaks', { headers: own }); assert.deepEqual([broken.status, broken.body], [200, 'first'], 'it ends');
    const slow = open(app, '/api/door/slow', { headers: own }); slow.request.end('{}'); await later(100);
    await send(app, '/api/auth/logout', { headers: own }); go();
    const answer = await slow.answer; assert.equal(answer.status, 403); assert.ok(!answer.body.includes('late'));
  } finally { await app.close(); }
});

test('both ends of the connection must be on this computer', () => {
  const door = new TerminalDoor({ sessionOf: () => null, cookieOf: () => '' }), from = (localAddress, remoteAddress) => door.here({ socket: { localAddress, remoteAddress }, headers: { host: '127.0.0.1:5001' } });
  door.opened(5001, null);
  assert.equal(from('127.0.0.1', '127.0.0.1'), true);
  assert.equal(from('100.64.0.2', '127.0.0.1'), false); assert.equal(from('127.0.0.1', '100.64.0.7'), false); assert.equal(from('127.0.0.1', undefined), false);
});

test('a key that comes after the desk closed is put away, not kept', () => {
  const door = new TerminalDoor({ sessionOf: () => null, cookieOf: () => '' }), put = []; door.close();
  door.opened(5001, { page: 'x', close: () => put.push('away') }); assert.deepEqual(put, ['away']); assert.equal(door.key, null);
});
