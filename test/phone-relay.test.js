import { source } from './ui-source.js';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { PhoneRelay, relayProblem } from '../src/phone-relay.js';
import { relayFrame, readRelayFrame, RELAY_OP } from '../src/phone-relay-frame.js';

function fakeDesk(port) {
  const rows = new Map(), events = [];
  const store = { nodeId: 'node-1', get: (kind, key) => rows.get(`${kind}/${key}`), put: (kind, key, value) => (rows.set(`${kind}/${key}`, value), value), event: (...args) => events.push(args) };
  return { desk: { store, port, net: { token: () => 'account-token' }, peers: { self: { name: 'Laptop' } } }, events };
}
function fakeSocket() {
  const listeners = {}, sent = [];
  const socket = { readyState: 1, sent, addEventListener: (name, fn) => { listeners[name] = fn; }, send: frame => sent.push(typeof frame === 'string' ? { text: frame } : readRelayFrame(frame)), close() {}, emit: (name, event) => listeners[name]?.(event) };
  socket.play = (op, streamId, payload) => socket.emit('message', { data: relayFrame(op, streamId, payload) });
  return socket;
}
const letIn = socket => socket.play(RELAY_OP.WELCOME, 0, Buffer.from('{}'));
const beats = ms => { for (let left = ms; left > 0; left -= 20000) mock.timers.tick(Math.min(20000, left)); };
const waitFor = async check => { for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error('timed out'); };

test('the relay connection says hello with the account and plays phone requests against the desk', async () => {
  const seen = [];
  const server = http.createServer((request, response) => {
    let raw = ''; request.on('data', chunk => { raw += chunk; });
    request.on('end', () => { seen.push({ method: request.method, url: request.url, headers: request.headers, body: raw }); response.writeHead(201, { 'content-type': 'text/plain' }); response.end('hello phone'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { desk } = fakeDesk(server.address().port), socket = fakeSocket();
    let dialled, address; const relay = new PhoneRelay(desk, { socket: (url, token) => { dialled = token; address = url; return socket; } });
    relay.setEnabled(true); socket.emit('open');
    assert.equal(dialled, 'account-token');
    const dial = new URL(address);
    assert.equal(dial.origin + dial.pathname, 'wss://api.rexdesk.dev/v1/relay/desk');
    assert.equal(dial.searchParams.get('device'), 'node-1'); assert.equal(dial.searchParams.get('name'), 'Laptop');
    const hello = socket.sent[0];
    assert.equal(hello.op, RELAY_OP.HELLO);
    assert.deepEqual(JSON.parse(hello.payload), { token: 'account-token', desk: 'node-1', name: 'Laptop', phones: true, computer: true, mayTurnOn: false });
    socket.play(RELAY_OP.WELCOME, 0, Buffer.from(JSON.stringify({ url: 'https://web.rexdesk.app/d/node-1' })));
    assert.equal(relay.view().state, 'online');

    socket.play(RELAY_OP.REQ, 7, Buffer.from(JSON.stringify({ method: 'POST', path: '/api/x?a=1', headers: { 'x-rex-relay': 'forged', 'content-type': 'text/plain', connection: 'close' }, device: { id: 'phone-1', name: 'Pixel' } })));
    socket.play(RELAY_OP.REQ_BODY, 7, Buffer.from('hi '));
    socket.play(RELAY_OP.REQ_BODY, 7, Buffer.from('desk'));
    socket.play(RELAY_OP.REQ_BODY, 7);
    await waitFor(() => socket.sent.some(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === 7 && !frame.payload.length));
    assert.equal(seen[0].method, 'POST'); assert.equal(seen[0].url, '/api/x?a=1'); assert.equal(seen[0].body, 'hi desk');
    assert.equal(seen[0].headers['x-rex-relay-device'], 'phone-1');
    assert.ok(relay.isRelayed({ headers: seen[0].headers }));
    assert.equal(relay.isRelayed({ headers: { 'x-rex-relay': 'forged' } }), false);
    const head = socket.sent.find(frame => frame.op === RELAY_OP.RES && frame.streamId === 7);
    assert.equal(JSON.parse(head.payload).status, 201);
    assert.equal(Buffer.concat(socket.sent.filter(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === 7).map(frame => frame.payload)).toString(), 'hello phone');

    socket.play(RELAY_OP.PING, 0, Buffer.from('p'));
    assert.equal(socket.sent.at(-1).op, RELAY_OP.PONG);
    relay.stop();
  } finally { server.close(); }
});

const asPhone = (relay, id, account) => ({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-device': id, ...(account ? { 'x-rex-relay-account': account } : {}) } });

test('a waiting number belongs to the phone id and its account: the same id under another account gets its own number', () => {
  const { desk } = fakeDesk(0), relay = new PhoneRelay(desk, { socket: () => fakeSocket() });
  const mine = relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-2' });
  const copied = relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-3' });
  assert.notEqual(copied.ref, mine.ref); assert.equal(relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-2' }).ref, mine.ref, 'same id and account: same wait');
  assert.equal(relay.view().pending.length, 2); assert.ok(!JSON.stringify(relay.view()).includes('phone-1'));
  relay.approve(mine.ref, mine.code);
  assert.equal(relay.admit(asPhone(relay, 'phone-1', 'user-2')).ok, true); assert.equal(relay.admit(asPhone(relay, 'phone-1', 'user-3')).ok, false);
  assert.equal(relay.admit(asPhone(relay, 'phone-1', '')).missing, true, 'the relay names no account: nobody comes in');
  assert.deepEqual(relay.view().pending.map(item => item.id), [copied.ref], 'the other account still waits for its own answer');
  assert.throws(() => relay.approve(copied.ref, mine.code === copied.code ? String((Number(mine.code) + 1) % 1000000).padStart(6, '0') : mine.code), /no longer waiting/);
});

test('removing a phone ends its open requests at once', () => {
  const { desk } = fakeDesk(1), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
  const { ref, code, key } = relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-2' }); relay.approve(ref, code);
  relay.setEnabled(true); socket.emit('open');
  const destroyed = [];
  relay.streams.set(5, { key, request: { destroy: () => destroyed.push(5) } });
  relay.streams.set(6, { key: 'other', request: { destroy: () => destroyed.push(6) } });
  relay.forget(ref);
  assert.deepEqual(destroyed, [5]); assert.ok(relay.streams.has(6)); assert.ok(!relay.streams.has(5));
  assert.ok(socket.sent.some(frame => frame.op === RELAY_OP.ABORT && frame.streamId === 5));
  assert.equal(relay.admit(asPhone(relay, 'phone-1', 'user-2')).ok, false);
  relay.stop();
});

test('a relay "not paid" or "signed out" close stops the desk dialling again', () => {
  for (const [code, state] of [[4002, 'not-paid'], [4003, 'signed-out'], [4001, 'replaced']]) {
    const { desk } = fakeDesk(1), sockets = [];
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); sockets.push(socket); return socket; } });
    relay.setEnabled(true); sockets[0].emit('close', { code });
    assert.equal(relay.view().state, state);
    assert.equal(relay.timer === null, code !== 4001, 'only "replaced" is dialled again, after a pause');
    relay.stop();
  }
  const { desk } = fakeDesk(1), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
  relay.setEnabled(true); socket.emit('close', { code: 1006 });
  assert.equal(relay.view().state, 'offline'); assert.ok(relay.timer); relay.stop();
});

test('a failed relay connect says why: not signed in, plan, server unreachable, or the error itself', () => {
  assert.deepEqual(relayProblem({ code: 4002, opened: true }), { reason: 'not-paid', detail: '' });
  assert.deepEqual(relayProblem({ code: 4003, opened: true }), { reason: 'signed-out', detail: '' });
  assert.equal(relayProblem({ code: 1006, error: 'getaddrinfo ENOTFOUND api.rexdesk.dev' }).reason, 'unreachable');
  assert.deepEqual(relayProblem({ code: 1011, reason: 'relay restarting', opened: true }), { reason: 'other', detail: 'relay restarting, code 1011' });
  const { desk, events } = fakeDesk(1), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
  relay.setEnabled(true); socket.emit('error', { message: 'connect ECONNREFUSED' }); socket.emit('close', { code: 1006 });
  assert.equal(relay.view().state, 'offline');
  assert.deepEqual(relay.view().problem, { reason: 'unreachable', detail: 'connect ECONNREFUSED, code 1006' }, 'the real error is kept');
  assert.ok(events.some(([, kind, data]) => kind === 'phone-relay-error' && /ECONNREFUSED/.test(data.message)), 'and logged');
  relay.stop();
  const signedOut = fakeDesk(1), gone = fakeSocket(), other = new PhoneRelay(signedOut.desk, { socket: () => gone });
  other.setEnabled(true); gone.emit('open'); gone.emit('close', { code: 4003 });
  assert.equal(other.view().state, 'signed-out'); assert.equal(other.view().problem.reason, 'signed-out');
  const page = source('chat-devices.js');
  assert.match(page, /app\.rexdesk\.dev/); assert.doesNotMatch(page, /web\.rexdesk\.app/, 'one address for the phone, the same as in the menu of a chat');
  assert.match(page, /problem\?\.reason === 'unreachable'/, 'the status line shows the reason');
});

test('the desk copies the relay\'s account and sign-in into the request and drops what the phone sent', async () => {
  const server = http.createServer(({ headers }, response) => { response.end(JSON.stringify({ account: headers['x-rex-relay-account'] || '', signin: headers['x-rex-relay-signin'] || '', place: decodeURIComponent(headers['x-rex-relay-place'] || '') })); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { desk } = fakeDesk(server.address().port), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
    relay.setEnabled(true);
    const body = async (streamId, meta) => {
      socket.play(RELAY_OP.REQ, streamId, Buffer.from(JSON.stringify({ method: 'GET', path: '/x', end: true, device: { id: 'p1' }, headers: { 'x-rex-relay-account': 'user-1', 'x-rex-relay-signin': 'fake', 'x-rex-relay-place': 'Elsewhere' }, ...meta })));
      for (let i = 0; i < 50 && !socket.sent.some(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === streamId && frame.payload.length); i++) await new Promise(resolve => setTimeout(resolve, 20));
      return JSON.parse(socket.sent.find(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === streamId && frame.payload.length).payload.toString());
    };
    assert.deepEqual(await body(1, {}), { account: '', signin: '', place: '' }, 'a header the phone set itself is not passed on');
    assert.deepEqual(await body(3, { account: { id: 'user-1' }, device: { id: 'p1', signin: 'session-1', place: 'Seoul, KR' } }), { account: 'user-1', signin: 'session-1', place: 'Seoul, KR' }, 'what the relay says is');
    relay.stop();
  } finally { server.close(); }
});

test('the desk pings the relay now and then, and dials again when the link has gone silent', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), socket = fakeSocket(); let closed = 0; socket.close = () => { closed++; socket.emit('close', { code: 1006 }); };
    let dials = 0; const relay = new PhoneRelay(desk, { socket: () => (dials++, socket) });
    relay.setEnabled(true); socket.emit('open'); letIn(socket);
    mock.timers.tick(20000);
    assert.ok(socket.sent.some(frame => frame.op === RELAY_OP.PING), 'a ping went out');
    socket.play(RELAY_OP.PONG, 0, Buffer.from('{}')); beats(60000);
    assert.equal(closed, 0, 'a link that answered is kept');
    beats(40000);
    assert.equal(closed, 1, 'a silent link is closed');
    assert.equal(dials, 2, 'and dialled again');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('a dead link that never reports its close is let go at once and dialled again, with a little spread in the wait', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), sockets = [];
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); socket.close = () => {}; sockets.push(socket); return socket; }, spread: () => 1 });
    relay.setEnabled(true); sockets[0].emit('open'); letIn(sockets[0]);
    beats(80000);
    assert.equal(relay.state, 'offline', 'the silent link is dropped without waiting for its close');
    assert.equal(relay.view().problem.detail, 'no answer from the relay');
    mock.timers.tick(599); assert.equal(sockets.length, 1, 'the wait is spread a little past half a second');
    mock.timers.tick(1); assert.equal(sockets.length, 2, 'then it dials again');
    sockets[0].emit('close', { code: 1006 }); assert.equal(relay.state, 'connecting', 'a late close of the old line changes nothing');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('a freeze of this desk is not read as a dead link: only real silence closes it', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), socket = fakeSocket(); let closed = 0; socket.close = () => { closed++; socket.emit('close', { code: 1006 }); };
    const relay = new PhoneRelay(desk, { socket: () => socket });
    relay.setEnabled(true); socket.emit('open'); letIn(socket);
    mock.timers.tick(20000); socket.play(RELAY_OP.PONG, 0, Buffer.from('{}'));
    mock.timers.setTime(Date.now() + 75000); mock.timers.tick(1);
    assert.equal(closed, 0, 'the stall itself does not close a healthy link');
    socket.play(RELAY_OP.PONG, 0, Buffer.from('{}')); beats(60000);
    assert.equal(closed, 0, 'and the pong read after the stall keeps it');
    beats(40000);
    assert.equal(closed, 1, 'a link that stays silent with the desk running is still closed');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('with cloud sync on and the phone switch off, a dropped link waits before dialing again, however often the sync loop asks', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  try {
    const { desk } = fakeDesk(1), sockets = [];
    desk.store.cloud = { ready: true };
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); sockets.push(socket); return socket; }, spread: () => 0.5 });
    relay.start(); assert.equal(sockets.length, 1);
    const askEverySecond = ms => { for (let i = 0; i < ms / 1000; i++) { mock.timers.tick(1000); relay.ensure(); } };
    sockets.at(-1).emit('close', { code: 1006 });
    askEverySecond(1000); assert.equal(sockets.length, 1, 'no dial the moment the sync loop asks');
    askEverySecond(1000); assert.equal(sockets.length, 2, 'the first wait is two seconds');
    for (const wait of [5000, 15000, 30000, 60000, 60000]) { sockets.at(-1).emit('close', { code: 1006 }); askEverySecond(wait - 1000); const before = sockets.length; askEverySecond(1000); assert.equal(sockets.length, before + 1, `waits ${wait / 1000} s`); }
    assert.equal(sockets.length, 7, 'about one dial a minute at most, not one a second');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('after "replaced" the desk dials again a few times quickly, then every five minutes for as long as the switch is on', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  try {
    const { desk } = fakeDesk(1), sockets = [];
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); sockets.push(socket); return socket; } });
    relay.setEnabled(true);
    for (let i = 0; i < 3; i++) { sockets.at(-1).emit('close', { code: 4001 }); mock.timers.tick(30000); assert.equal(sockets.length, i + 2, 'dialled again'); }
    sockets.at(-1).emit('close', { code: 4001 }); mock.timers.tick(120000);
    assert.equal(sockets.length, 4, 'the quick tries are used up'); assert.equal(relay.view().state, 'replaced');
    mock.timers.tick(180000); assert.equal(sockets.length, 5, 'five minutes after the last close it dials again');
    for (let i = 0; i < 2; i++) { sockets.at(-1).emit('close', { code: 4001 }); mock.timers.tick(299000); assert.equal(sockets.length, 5 + i, 'not before five minutes'); mock.timers.tick(1000); assert.equal(sockets.length, 6 + i, 'and again every five minutes'); }
    sockets.at(-1).emit('close', { code: 4001 }); relay.setEnabled(false); mock.timers.tick(600000);
    assert.equal(sockets.length, 7, 'turning the switch off stops it');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('a reply read before the late beat after a freeze is not pushed into the future', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), socket = fakeSocket(); let closed = 0; socket.close = () => { closed++; socket.emit('close', { code: 1006 }); };
    const relay = new PhoneRelay(desk, { socket: () => socket });
    relay.setEnabled(true); socket.emit('open'); letIn(socket);
    mock.timers.tick(20000);
    mock.timers.setTime(Date.now() + 75000); socket.play(RELAY_OP.PONG, 0, Buffer.from('{}'));
    const replied = Date.now();
    mock.timers.tick(1);
    assert.ok(relay.heard <= Date.now(), 'the last reply time is never later than now');
    assert.equal(relay.heard - replied, 1, 'only the 1 ms after that reply is credited, not the 75 s stall before it');
    beats(80000);
    assert.equal(closed, 1, 'a link that stays silent after that reply is closed on time');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('an old socket closing late does not stop the heartbeat of the one that took over', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), sockets = [];
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); sockets.push(socket); return socket; } });
    relay.setEnabled(true); sockets[0].emit('open');
    relay.socket = null; relay.start(); sockets[1].emit('open');
    sockets[0].emit('close', { code: 1006 });
    mock.timers.tick(20000);
    assert.ok(sockets[1].sent.some(frame => frame.op === RELAY_OP.PING), 'the new socket still pings');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('being welcomed for a moment does not give back the replaced retries; a stable minute does', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  try {
    const { desk } = fakeDesk(1), sockets = [];
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); sockets.push(socket); return socket; } });
    const welcome = socket => { socket.emit('open'); socket.play(RELAY_OP.WELCOME, 0, Buffer.from('{}')); };
    relay.setEnabled(true);
    for (let i = 0; i < 3; i++) { welcome(sockets.at(-1)); mock.timers.tick(5000); sockets.at(-1).emit('close', { code: 4001 }); mock.timers.tick(30000); }
    assert.equal(sockets.length, 4, 'three retries, each welcomed briefly');
    welcome(sockets.at(-1)); mock.timers.tick(5000); sockets.at(-1).emit('close', { code: 4001 }); mock.timers.tick(120000);
    assert.equal(sockets.length, 4, 'a brief welcome did not reset the quick tries, so it waits the slow five minutes');
    relay.replacedTries = 0; relay.setEnabled(false); relay.setEnabled(true);
    welcome(sockets.at(-1)); relay.replacedTries = 2; mock.timers.tick(60000);
    assert.equal(relay.replacedTries, 0, 'a minute up gives the retries back');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('a text ping the relay answers by itself replaces the old ping, so an idle line costs the relay nothing (L88)', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), socket = fakeSocket();
    const relay = new PhoneRelay(desk, { socket: () => socket });
    relay.setEnabled(true); socket.emit('open'); letIn(socket);
    mock.timers.tick(20000);
    assert.ok(socket.sent.some(frame => frame.text === 'ping') && socket.sent.some(frame => frame.op === RELAY_OP.PING), 'both go until the relay answers a text ping');
    socket.emit('message', { data: 'pong' }); socket.sent.length = 0; beats(40000);
    assert.ok(socket.sent.some(frame => frame.text === 'ping'));
    assert.ok(!socket.sent.some(frame => frame.op === RELAY_OP.PING), 'then only the text ping');
    relay.stop();
  } finally { mock.timers.reset(); }
});

test('with cloud backup on, the line stays up for sync notes even with the phone switch off; phones are not let in then (L88)', () => {
  const { desk } = fakeDesk(1), socket = fakeSocket(), notes = [];
  desk.store.cloud = { ready: true }; desk.peers.onSync = text => notes.push(text);
  const relay = new PhoneRelay(desk, { socket: () => socket });
  assert.equal(relay.sync('x'), false, 'no line yet: the caller keeps the note');
  relay.ensure(); socket.emit('open');
  assert.deepEqual(JSON.parse(socket.sent[0].payload), { token: 'account-token', desk: 'node-1', name: 'Laptop', phones: false, computer: true, mayTurnOn: true });
  assert.equal(relay.phonesOn(), false);
  socket.play(RELAY_OP.WELCOME, 0, Buffer.from('{}'));
  assert.equal(relay.sync('sealed note'), true);
  const sent = socket.sent.at(-1); assert.equal(sent.op, RELAY_OP.SYNC); assert.equal(String(sent.payload), 'sealed note');
  socket.play(RELAY_OP.SYNC, 0, Buffer.from('from the other computer'));
  assert.deepEqual(notes, ['from the other computer']);
  relay.stop();
  const free = fakeDesk(1), dials = []; const idle = new PhoneRelay(free.desk, { socket: () => (dials.push(1), fakeSocket()) });
  idle.ensure(); assert.equal(dials.length, 0);
});

test('a relay that passes compressed answers on gets the desk asked for gzip; an older relay does not', async () => {
  const seen = [];
  const server = http.createServer((request, response) => { seen.push(request.headers['accept-encoding'] || ''); response.end('ok'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const ask = async (welcome, streamId) => {
      const { desk } = fakeDesk(server.address().port), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
      relay.setEnabled(true); socket.emit('open');
      socket.play(RELAY_OP.WELCOME, 0, Buffer.from(JSON.stringify(welcome)));
      socket.play(RELAY_OP.REQ, streamId, Buffer.from(JSON.stringify({ method: 'GET', path: '/api/state', headers: {}, end: true, device: { id: 'phone-1', name: 'Pixel' } })));
      await waitFor(() => socket.sent.some(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === streamId && !frame.payload.length));
      relay.stop();
    };
    await ask({ url: 'https://web.rexdesk.app', account: 'user-1', gzip: true }, 3);
    await ask({ url: 'https://web.rexdesk.app', account: 'user-1' }, 4);
    assert.deepEqual(seen, ['gzip', '']);
  } finally { server.close(); }
});

test('a line that held a minute is dialled back within a second when the relay cuts it; one cut at once waits as usual', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const warn = mock.method(console, 'warn', () => {});
  try {
    const { desk } = fakeDesk(1), sockets = [];
    const relay = new PhoneRelay(desk, { socket: () => { const socket = fakeSocket(); sockets.push(socket); return socket; }, spread: () => 0.5 });
    relay.setEnabled(true); sockets[0].emit('open'); sockets[0].play(RELAY_OP.WELCOME, 0, Buffer.from('{}'));
    assert.equal(relay.state, 'online');
    mock.timers.tick(60000); sockets[0].emit('close', { code: 1006 });
    mock.timers.tick(499); assert.equal(sockets.length, 1); mock.timers.tick(1); assert.equal(sockets.length, 2, 'dialled again in half a second');
    mock.timers.tick(500); sockets[1].emit('open'); sockets[1].play(RELAY_OP.WELCOME, 0, Buffer.from('{}'));
    assert.equal(relay.state, 'online');
    assert.ok(warn.mock.calls.some(call => /back after 1\.0s/.test(call.arguments[0])), 'the gap is logged');
    sockets[1].emit('close', { code: 1006 });
    mock.timers.tick(1999); assert.equal(sockets.length, 2, 'a relay that drops the desk right after letting it in is not hammered');
    mock.timers.tick(1); assert.equal(sockets.length, 3);
    sockets[2].emit('close', { code: 1006 });
    mock.timers.tick(4999); assert.equal(sockets.length, 3, 'a dial that fails climbs the usual waits');
    mock.timers.tick(1); assert.equal(sockets.length, 4);
    relay.stop();
  } finally { warn.mock.restore(); mock.timers.reset(); }
});

test('a computer added from the phone: a yes turns the phone link on once, and never over a switch the person set', () => {
  const { desk, events } = fakeDesk(1), socket = fakeSocket();
  desk.store.cloud = { ready: true };
  const relay = new PhoneRelay(desk, { socket: () => socket }); relay.start(); socket.emit('open');
  const hello = JSON.parse(socket.sent[0].payload);
  assert.equal(hello.phones, false); assert.equal(hello.computer, true); assert.equal(hello.mayTurnOn, true);
  socket.play(RELAY_OP.COMPUTER, 0, Buffer.from(JSON.stringify({ phones: 'true' }))); assert.equal(relay.phonesOn(), false);
  socket.play(RELAY_OP.COMPUTER, 0, Buffer.from(JSON.stringify({ phones: true }))); assert.equal(relay.phonesOn(), true);
  assert.ok(events.some(event => event[1] === 'phone-relay-on'));
  socket.emit('open'); const second = JSON.parse(socket.sent.filter(frame => frame.op === RELAY_OP.HELLO).at(-1).payload);
  assert.equal(second.phones, true); assert.equal(second.mayTurnOn, false);
  relay.setEnabled(false); socket.emit('open');
  socket.play(RELAY_OP.COMPUTER, 0, Buffer.from(JSON.stringify({ phones: true }))); assert.equal(relay.phonesOn(), false, 'turned off here stays off');
  relay.stop();
});

test('the name goes both ways: a new name from the phone is kept, one given here is told', () => {
  const { desk } = fakeDesk(1), socket = fakeSocket(), names = [];
  desk.peers.rename = name => { names.push(name); desk.peers.self.name = name; };
  const relay = new PhoneRelay(desk, { socket: () => socket });
  relay.sayName(); assert.equal(socket.sent.length, 0);
  relay.setEnabled(true); socket.emit('open'); socket.play(RELAY_OP.WELCOME, 0, Buffer.from('{}'));
  socket.play(RELAY_OP.COMPUTER, 0, Buffer.from(JSON.stringify({ name: 'Home' })));
  socket.play(RELAY_OP.COMPUTER, 0, Buffer.from(JSON.stringify({ name: '  ' })));
  assert.deepEqual(names, ['Home']);
  assert.ok(!socket.sent.some(frame => frame.op === RELAY_OP.COMPUTER), 'a name from the relay is not said back');
  desk.peers.self.name = 'Studio'; relay.sayName();
  const said = socket.sent.at(-1); assert.equal(said.op, RELAY_OP.COMPUTER); assert.deepEqual(JSON.parse(said.payload), { name: 'Studio' });
  relay.stop();
});

// A server on this computer that a real socket dials. mood: silent takes the connection and says nothing, unwelcoming opens the socket and answers pings only, fine welcomes.
async function relayServer(t, mood) {
  const server = { mood, dials: 0, open: new Set() }, frame = (op, data) => Buffer.concat([Buffer.from([0x80 | op, data.length]), data]);
  const listener = net.createServer(line => {
    const now = server.mood; server.dials++; server.open.add(line); line.on('close', () => server.open.delete(line)); line.on('error', () => {});
    line.once('data', head => {
      if (now === 'silent') return;
      const key = /sec-websocket-key: (.+)\r\n/i.exec(String(head))[1], accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      line.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      if (now === 'fine') line.write(frame(2, Buffer.from(relayFrame(RELAY_OP.WELCOME, 0, Buffer.from('{}')))));
      else line.on('data', data => { if (data[0] === 0x88) line.end(); else line.write(frame(1, Buffer.from('pong'))); });
    });
  });
  await new Promise(resolve => { listener.listen(0, '127.0.0.1', resolve); });
  t.after(() => { for (const line of server.open) line.destroy(); listener.close(); });
  server.url = `ws://127.0.0.1:${listener.address().port}/v1/relay/desk`; return server;
}
const within = async (check, ms, what) => { for (const end = Date.now() + ms; !check();) { assert.ok(Date.now() < end, what); await new Promise(resolve => { setTimeout(resolve, 20); }); } };

for (const [mood, what, words] of [
  ['unwelcoming', 'takes the socket and never welcomes', /^other: no welcome from the relay$/],
  ['silent', 'takes the connection and never answers', /^unreachable: no answer to the dial$/],
]) test(`a server that ${what}: the desk hangs up, dials again and is online once the server is fine`, async t => {
  const warn = t.mock.method(console, 'warn', () => {}), server = await relayServer(t, mood), { desk, events } = fakeDesk(1);
  const relay = new PhoneRelay(desk, { url: server.url, welcomeMs: 300, spread: () => 0 }); t.after(() => relay.stop());
  relay.setEnabled(true); await within(() => server.dials === 1, 5000, 'it dials'); const [first] = server.open;
  await within(() => server.dials > 1, 8000, 'it never dialled again');
  assert.ok(events.some(([, kind, data]) => kind === 'phone-relay-error' && words.test(data.message)), JSON.stringify(events));
  server.mood = 'fine'; await within(() => relay.online, 20000, 'it is online again');
  await within(() => !server.open.has(first), 8000, 'the line that was given up is really closed');
  const lines = warn.mock.calls.map(call => call.arguments[0]).filter(line => /Phone relay:/.test(line));
  assert.ok(lines.some(line => /back after/.test(line))); for (const line of lines) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z Phone relay: /);
});

function dialler() {
  const { desk } = fakeDesk(1), sockets = [];
  const dial = () => { const socket = fakeSocket(); socket.close = () => { socket.closed = true; }; sockets.push(socket); return socket; };
  return { relay: new PhoneRelay(desk, { socket: dial, spread: () => 0.5 }), sockets };
}
const steps = seconds => { for (let left = seconds; left > 0; left--) mock.timers.tick(1000); };

test('the desk waits 30 seconds for the welcome, then dials with the usual waits; a welcome in time ends the wait', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] }); const warn = mock.method(console, 'warn', () => {});
  try {
    const { relay, sockets } = dialler(); relay.setEnabled(true); sockets[0].emit('open');
    for (let at = 0; at < 29; at++) { steps(1); sockets[0].emit('message', { data: 'pong' }); }
    assert.equal(sockets[0].closed, undefined, 'not before'); steps(1); assert.equal(sockets[0].closed, true, 'answered pings are no welcome'); assert.equal(relay.state, 'offline');
    steps(2); assert.equal(sockets.length, 2); steps(30 + 4); assert.equal(sockets.length, 2, 'the second wait is five seconds'); steps(1); assert.equal(sockets.length, 3);
    steps(29); sockets[2].emit('open'); letIn(sockets[2]);
    for (let at = 0; at < 120; at++) { steps(1); sockets[2].emit('message', { data: 'pong' }); }
    assert.equal(relay.state, 'online'); assert.equal(sockets.length, 3); assert.equal(sockets[2].closed, undefined); relay.stop();
    relay.start(); relay.stop(); steps(60); assert.equal(relay.state, 'off', 'a line hung up by hand is not counted as failed'); assert.equal(sockets.length, 4);
  } finally { warn.mock.restore(); mock.timers.reset(); }
});

test('a computer that was busy still reads the welcome that waited; one that is always busy does not wait for ever', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] }); const warn = mock.method(console, 'warn', () => {});
  const busy = ms => { mock.timers.setTime(Date.now() + ms); mock.timers.tick(1); };
  try {
    const { relay, sockets } = dialler(); relay.setEnabled(true); sockets[0].emit('open');
    steps(27); busy(75000); assert.equal(sockets[0].closed, undefined, 'the welcome may wait unread');
    letIn(sockets[0]); steps(40); assert.equal(relay.state, 'online'); assert.equal(sockets.length, 1); relay.stop();
    relay.setEnabled(true); sockets[1].emit('open'); for (let at = 0; at < 20 && !sockets[1].closed; at++) busy(9000);
    assert.equal(sockets[1].closed, true); relay.stop();
  } finally { warn.mock.restore(); mock.timers.reset(); }
});
