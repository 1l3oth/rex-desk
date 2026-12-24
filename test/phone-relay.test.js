import { source } from './ui-source.js';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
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

test('a new phone gets one 6-digit code and comes in only after the person approves that code', () => {
  const { desk, events } = fakeDesk(0), relay = new PhoneRelay(desk, { socket: () => fakeSocket() });
  const phone = { id: 'phone-1', name: 'Pixel', account: 'user-2' };
  assert.equal(relay.approved('phone-1', 'user-2'), false);
  const first = relay.pendingFor(phone), again = relay.pendingFor(phone);
  assert.match(first.code, /^\d{6}$/); assert.equal(again.code, first.code);
  assert.equal(events.filter(([, kind]) => kind === 'phone-approval').length, 1);
  const [waiting] = relay.view().pending, ref = waiting.id;
  assert.notEqual(ref, 'phone-1'); assert.ok(!JSON.stringify(relay.view()).includes('phone-1')); assert.ok(!JSON.stringify(desk.store.get('phone-relay', 'main')).includes('phone-1'));
  assert.throws(() => relay.approve('phone-1', first.code), /no longer waiting/);
  assert.throws(() => relay.approve(ref, first.code === '000000' ? '111111' : '000000'));
  assert.equal(relay.approved('phone-1', 'user-2'), false);
  relay.approve(ref, first.code);
  assert.equal(relay.approved('phone-1', 'user-2'), true); assert.equal(relay.approved(ref, 'user-2'), false);
  assert.deepEqual(relay.view().pending, []);
  assert.equal(relay.view().devices[0].id, ref);
  relay.forget(ref);
  assert.equal(relay.approved('phone-1', 'user-2'), false);
});

test('an approval from before accounts were kept lets the phone in under no account: it pairs again', () => {
  const { desk } = fakeDesk(0), relay = new PhoneRelay(desk, { socket: () => fakeSocket() });
  const key = createHash('sha256').update('rex-phone:old-phone').digest('hex');
  relay.save({ devices: [{ key, ref: key.slice(0, 20), name: 'Old phone', at: '2026-11-01T00:00:00.000Z' }] });
  const as = account => ({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'old-phone', ...(account ? { 'x-rex-relay-account': account } : {}) } });
  for (const account of ['user-1', 'user-2']) {
    assert.equal(relay.approved('old-phone', account), false, `no stored account: not accepted under ${account}`);
    assert.equal(relay.admit(as(account)).ok, false);
  }
  assert.equal(relay.approved('old-phone'), false); assert.equal(relay.admit(as('')).missing, true, 'no account from the relay: no code can let it in');
  const waiting = relay.pendingFor({ ...relay.admit(as('user-2')).phone }); relay.approve(waiting.ref, waiting.code);
  assert.equal(relay.admit(as('user-2')).ok, true); assert.equal(relay.admit(as('user-1')).ok, false);
  assert.equal(relay.settings().devices.length, 1, 'the new approval replaces the old one');
});

test('a waiting code belongs to the phone id and its account: the same id under another account gets its own code', () => {
  const { desk } = fakeDesk(0), relay = new PhoneRelay(desk, { socket: () => fakeSocket() });
  const mine = relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-2' });
  const copied = relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-3' });
  assert.notEqual(copied.ref, mine.ref); assert.equal(relay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-2' }).ref, mine.ref, 'same id and account: same wait');
  assert.equal(relay.view().pending.length, 2);
  relay.approve(mine.ref, mine.code);
  assert.equal(relay.approved('phone-1', 'user-2'), true); assert.equal(relay.approved('phone-1', 'user-3'), false);
  assert.deepEqual(relay.view().pending.map(item => item.id), [copied.ref], 'the other account still waits for its own code');
  assert.throws(() => relay.approve(copied.ref, mine.code === copied.code ? String((Number(mine.code) + 1) % 1000000).padStart(6, '0') : mine.code), /no longer waiting/);
});

test('removing a phone ends its open requests at once', () => {
  const { desk } = fakeDesk(1), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
  relay.pendingFor({ id: 'phone-1', name: 'Pixel' }); const { id: ref, code } = relay.view().pending[0]; relay.approve(ref, code);
  relay.setEnabled(true); socket.emit('open');
  const destroyed = [];
  relay.streams.set(5, { key: relay.settings().devices[0].key, request: { destroy: () => destroyed.push(5) } });
  relay.streams.set(6, { key: 'other', request: { destroy: () => destroyed.push(6) } });
  relay.forget(ref);
  assert.deepEqual(destroyed, [5]); assert.ok(relay.streams.has(6)); assert.ok(!relay.streams.has(5));
  assert.ok(socket.sent.some(frame => frame.op === RELAY_OP.ABORT && frame.streamId === 5));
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
  assert.match(page, /web\.rexdesk\.app/); assert.doesNotMatch(page, /app\.rexdesk\.dev/);
  assert.match(page, /problem\?\.reason === 'unreachable'/, 'the status line shows the reason');
});

test('a phone signed in to the desk\'s own account comes in with no code; another account or a forged header still needs it', () => {
  const { desk } = fakeDesk(1), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
  relay.setEnabled(true);
  const ask = account => ({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'new-phone', ...(account ? { 'x-rex-relay-account': account } : {}) } });
  assert.equal(relay.sameAccount(ask('user-1')), false, 'no WELCOME yet: the desk does not know its account');
  socket.emit('message', { data: relayFrame(RELAY_OP.WELCOME, 0, Buffer.from(JSON.stringify({ url: 'https://web.rexdesk.app', account: 'user-1' }))) });
  assert.equal(relay.sameAccount(ask('user-1')), true, 'same account: straight in');
  assert.equal(relay.sameAccount(ask('user-2')), false, 'another account needs the code');
  assert.equal(relay.sameAccount(ask('')), false, 'an older relay that sends no account needs the code');
  assert.equal(relay.sameAccount({ headers: { 'x-rex-relay': 'forged', 'x-rex-relay-account': 'user-1' } }), false, 'only requests the relay played count');
  relay.save({ askCode: true }); assert.equal(relay.sameAccount(ask('user-1')), false, 'the person can still ask for the code');
  relay.save({ askCode: false });
  assert.deepEqual(relay.admit({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-account': 'user-1' } }), { ok: true }, 'same account with no phone id');
  assert.equal(relay.admit({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-account': 'user-2' } }).missing, true, 'another account still needs a phone id');
  const waiting = relay.pendingFor({ id: 'their-phone', name: 'Pixel', account: 'user-2' }); relay.approve(waiting.ref, waiting.code);
  const as = account => ({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'their-phone', ...(account ? { 'x-rex-relay-account': account } : {}) } });
  assert.equal(relay.admit(as('user-2')).ok, true, 'approved phone, same account as when approved');
  assert.equal(relay.admit(as('user-3')).ok, false, 'the copied id under another account');
  assert.equal(relay.admit(as('')).ok, false, 'the copied id with no account');
  assert.equal(relay.setAskCode(true).askCode, true); assert.equal(relay.admit({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-account': 'user-1' } }).ok, false, 'askCode on: the same account needs the code too');
  assert.equal(relay.setAskCode(false).askCode, false, 'off again');
  socket.emit('close', { code: 1006 }); relay.stop();
  assert.equal(relay.account, '', 'a closed connection forgets the account');
});

test('the desk copies the relay\'s account into the request and drops one the phone sent', async () => {
  const server = http.createServer((request, response) => { response.end(JSON.stringify({ account: request.headers['x-rex-relay-account'] || '' })); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { desk } = fakeDesk(server.address().port), socket = fakeSocket(), relay = new PhoneRelay(desk, { socket: () => socket });
    relay.setEnabled(true);
    const body = async (streamId, meta) => {
      socket.play(RELAY_OP.REQ, streamId, Buffer.from(JSON.stringify({ method: 'GET', path: '/x', end: true, device: { id: 'p1' }, headers: { 'x-rex-relay-account': 'user-1' }, ...meta })));
      for (let i = 0; i < 50 && !socket.sent.some(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === streamId && frame.payload.length); i++) await new Promise(resolve => setTimeout(resolve, 20));
      return JSON.parse(socket.sent.find(frame => frame.op === RELAY_OP.RES_BODY && frame.streamId === streamId && frame.payload.length).payload.toString()).account;
    };
    assert.equal(await body(1, {}), '', 'a header the phone set itself is not passed on');
    assert.equal(await body(3, { account: { id: 'user-1' } }), 'user-1', 'the relay\'s account is');
    relay.stop();
  } finally { server.close(); }
});

test('the desk pings the relay now and then, and dials again when the link has gone silent', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { desk } = fakeDesk(1), socket = fakeSocket(); let closed = 0; socket.close = () => { closed++; socket.emit('close', { code: 1006 }); };
    let dials = 0; const relay = new PhoneRelay(desk, { socket: () => (dials++, socket) });
    relay.setEnabled(true); socket.emit('open');
    mock.timers.tick(20000);
    assert.ok(socket.sent.some(frame => frame.op === RELAY_OP.PING), 'a ping went out');
    socket.play(RELAY_OP.PONG, 0, Buffer.from('{}')); beats(60000);
    assert.equal(closed, 0, 'a link that answered is kept');
    beats(80000);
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
    relay.setEnabled(true); sockets[0].emit('open');
    beats(80000);
    assert.equal(relay.state, 'offline', 'the silent link is dropped without waiting for its close');
    assert.equal(relay.view().problem.detail, 'no answer from the relay');
    mock.timers.tick(2399); assert.equal(sockets.length, 1, 'the wait is spread a little past two seconds');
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
    relay.setEnabled(true); socket.emit('open');
    mock.timers.tick(20000); socket.play(RELAY_OP.PONG, 0, Buffer.from('{}'));
    mock.timers.setTime(Date.now() + 75000); mock.timers.tick(1);
    assert.equal(closed, 0, 'the stall itself does not close a healthy link');
    socket.play(RELAY_OP.PONG, 0, Buffer.from('{}')); beats(60000);
    assert.equal(closed, 0, 'and the pong read after the stall keeps it');
    beats(80000);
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
    relay.setEnabled(true); socket.emit('open');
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
    relay.setEnabled(true); socket.emit('open');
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
