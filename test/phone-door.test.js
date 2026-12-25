import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PhoneRelay } from '../src/phone-relay.js';
import { RELAY_OP } from '../src/phone-relay-frame.js';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';
import { quietRunner, testFolder } from './test-desk.js';

const DAY = 86400000, keyOf = id => createHash('sha256').update(`rex-phone:${id}`).digest('hex');

// A computer: its own folder, and the records it shares with the other computers of the desk.
function computer({ before, dir = temporary('phone-door'), fresh = false } = {}) {
  const rows = new Map(before ? [['phone-relay/main', before]] : []), events = [], notices = [], disk = { full: false }, server = { ended: [], answer: async () => ({ ok: true }) };
  const room = () => { if (disk.full) throw new Error('database or disk is full'); };
  const store = { nodeId: 'node-1', directory: dir, fresh, get: (kind, key) => rows.get(`${kind}/${key}`), put: (kind, key, value) => { room(); rows.set(`${kind}/${key}`, value); return value; }, event: (...args) => { room(); events.push(args); } };
  const desk = { store, port: 0, net: { token: () => 'account-token', api: async (method, pathname) => { server.ended.push(`${method} ${pathname}`); return server.answer(); } }, peers: { self: { name: 'Home PC' } }, notifier: { notify: notice => notices.push(notice) } };
  const start = ({ line = true } = {}) => { const relay = new PhoneRelay(desk, { socket: () => ({ readyState: 0, addEventListener() {}, close() {} }) }); if (line) relay.onFrame({ op: RELAY_OP.WELCOME, streamId: 0, payload: Buffer.from(JSON.stringify({ url: '', account: 'me' })) }); return relay; };
  const files = () => readdirSync(dir).filter(name => name.startsWith('phones.json')).map(name => path.join(dir, name));
  return { dir, rows, events, notices, disk, server, start, files };
}
const from = (relay, id, { account = 'me', name = 'iPhone', signin = '', place = '' } = {}) => ({ headers: { 'x-rex-relay': relay.secret, 'x-rex-relay-device': id, 'x-rex-relay-name': encodeURIComponent(name), 'x-rex-relay-account': account, 'x-rex-relay-signin': signin, 'x-rex-relay-place': encodeURIComponent(place) } });
const ask = (relay, id) => relay.pendingFor(relay.admit(from(relay, id)).phone);

test('a new desk: a phone of the same account waits, one yes lets it in, a no keeps it out, both after a restart too', () => {
  const pc = computer({ fresh: true }), relay = pc.start(); relay.setEnabled(true);
  assert.equal(relay.admit(from(relay, 'lina')).ok, false, 'the same account is not enough');
  const lina = ask(relay, 'lina'), other = ask(relay, 'other');
  assert.match(lina.code, /^\d{6}$/); assert.equal(ask(relay, 'lina').code, lina.code, 'the number stays while the phone waits');
  assert.deepEqual(relay.pending().map(item => item.code).sort(), [lina.code, other.code].sort());
  relay.approve(lina.ref, lina.code); relay.deny(other.ref);
  for (const now of [relay, pc.start()]) {
    assert.deepEqual(now.admit(from(now, 'lina')), { ok: true, approved: true });
    assert.equal(now.admit(from(now, 'other')).ok, false); assert.equal(now.admit(from(now, 'other')).out, true, 'it knows this phone was told no');
    assert.equal(now.admit(from(now, 'lina', { account: 'someone' })).ok, false, 'the same phone under another account');
  }
  relay.stop();
});

test('a desk that had phones before: every phone comes in for 14 days, is written down and announced once; then only a new one waits', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T00:00:00Z') });
  try {
    const pc = computer({ before: { enabled: true, devices: [], pending: [] } }), relay = pc.start();
    assert.deepEqual(relay.admit(from(relay, 'lina', { name: 'Lina\'s iPhone' })), { ok: true, approved: false }, 'in, but not the same as a yes');
    relay.admit(from(relay, 'lina')); relay.admit(from(relay, 'lina'));
    assert.equal(pc.notices.length, 1); assert.match(`${pc.notices[0].title} ${pc.notices[0].body}`, /Lina's iPhone came in.*Not yours\?.*Sign it out on your computer/);
    assert.deepEqual(relay.view().devices.map(({ name, how }) => ({ name, how })), [{ name: 'Lina\'s iPhone', how: 'came' }]);
    assert.equal(relay.admit(from(relay, 'guest', { account: 'someone' })).ok, false, 'another account still waits');
    mock.timers.tick(13 * DAY);
    const later = pc.start(); assert.equal(later.admit(from(later, 'late')).ok, true, 'day 13, also after a restart');
    mock.timers.tick(1 * DAY + 1000);
    const over = pc.start();
    assert.equal(over.admit(from(over, 'lina')).ok, true, 'in use before: stays in'); assert.equal(over.admit(from(over, 'late')).ok, true);
    assert.equal(over.admit(from(over, 'visitor')).ok, false, 'a new one needs a yes now');
    assert.equal(pc.notices.length, 2);
  } finally { mock.timers.reset(); }
});

test('no 14 days where no phone could be in without a yes: a new computer, the link was off, or it asked for a code already', () => {
  const allowed = { key: keyOf('pixel'), ref: 'r1', name: 'Pixel', account: 'me', at: '2026-12-01T00:00:00.000Z' };
  for (const [why, options] of Object.entries({
    'a new computer that got its records from the cloud copy': { fresh: true, before: { enabled: true, devices: [allowed], pending: [] } },
    'the link was off': { before: { enabled: false, devices: [], pending: [] } },
    'never used': {},
  })) {
    const pc = computer(options), relay = pc.start(); relay.setEnabled(true);
    assert.equal(relay.admit(from(relay, 'pixel')).ok, false, why); assert.equal(relay.view().until, 0, why); relay.stop();
  }
  const pc = computer({ before: { enabled: true, askCode: true, devices: [allowed, { key: keyOf('old'), ref: 'r2', name: 'No account kept', at: '' }], pending: [] } }), relay = pc.start();
  assert.deepEqual(relay.admit(from(relay, 'pixel')), { ok: true, approved: false }, 'allowed with a code before, maybe on another computer: stays in, without a yes of this one');
  assert.deepEqual(relay.view().devices.map(item => item.how), ['came']);
  assert.equal(relay.admit(from(relay, 'old')).ok, false); assert.equal(relay.admit(from(relay, 'lina')).ok, false);
});

test('a yes counts on this computer only: nothing in the shared records lets a phone in, and no number is ever written down', () => {
  const pc = computer({ fresh: true }), relay = pc.start(); relay.setEnabled(true);
  const lina = ask(relay, 'lina');
  const written = () => JSON.stringify([[...pc.rows], pc.events, pc.notices, existsSync(path.join(pc.dir, 'phones.json')) ? readFileSync(path.join(pc.dir, 'phones.json'), 'utf8') : '']);
  assert.ok(!written().includes(lina.code)); relay.approve(lina.ref, lina.code); assert.ok(!written().includes(lina.code)); assert.ok(!written().includes('"lina"'), 'nor the id of the phone');
  const second = computer({ fresh: true, before: pc.rows.get('phone-relay/main') }), there = second.start();
  assert.equal(there.admit(from(there, 'lina')).ok, false, 'the other computer asks for itself');
  second.rows.set('phone-relay/main', { enabled: true, devices: [{ key: keyOf('thief'), ref: 'x', name: 'x', account: 'me' }], pending: [] });
  assert.equal(there.admit(from(there, 'thief')).ok, false, 'a row put into the cloud copy opens nothing');
  relay.stop();
});

test('signing a phone out ends the 14 days: from then on a new phone asks; the others stay in', () => {
  const pc = computer({ before: { enabled: true, devices: [], pending: [] } }), relay = pc.start();
  relay.admit(from(relay, 'lina', { name: 'Lina' })); relay.admit(from(relay, 'visitor', { name: 'Visitor' }));
  relay.forget(relay.view().devices.find(item => item.name === 'Visitor').id);
  for (const now of [relay, pc.start()]) {
    assert.equal(now.admit(from(now, 'visitor')).ok, false); assert.equal(now.admit(from(now, 'visitor-2')).ok, false);
    assert.equal(now.admit(from(now, 'lina')).ok, true);
    assert.deepEqual(now.view().devices.map(item => item.name), ['Lina'], 'a phone that was signed out is not in the list');
  }
});

// Lets what waits on a promise go on, also while the clock is held.
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('a no signs the phone out on the account server too: a few seconds later, so its page can still say so, and the phones that are in stay', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(), as = (id, signin) => from(relay, id, { signin, place: 'Phnom Penh, KH' });
    relay.door(as('lina', 's-lina'), 'open'); relay.door(as('visitor', 's-visitor'), 'open'); const [lina, visitor] = relay.pending();
    assert.equal(lina.place, 'Phnom Penh, KH'); assert.ok(!JSON.stringify(relay.view()).includes('s-lina'), 'the window is not told the sign-in');
    relay.approve(lina.id, lina.code); relay.deny(visitor.id);
    assert.equal(relay.door(as('visitor', 's-visitor')).state, 'no'); mock.timers.tick(4000); await settle(); assert.deepEqual(pc.server.ended, []);
    mock.timers.tick(5000); await settle(); assert.deepEqual(pc.server.ended, ['DELETE /v1/signing/devices/s-visitor']);
    mock.timers.tick(60 * 60000); await settle(); assert.equal(pc.server.ended.length, 1, 'once');
    // It signs in again: asked anew, not met with the old no.
    assert.equal(relay.door(as('visitor', 's-again'), 'open').state, 'waiting'); relay.deny(relay.pending()[0].id); assert.equal(relay.door(as('visitor', 's-again'), 'open').state, 'no');
    mock.timers.tick(9000); await settle(); assert.equal(pc.server.ended.at(-1), 'DELETE /v1/signing/devices/s-again');
  } finally { mock.timers.reset(); }
});

test('No by mistake: a yes in the first seconds after it takes it back, and the phone stays signed in', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(), lina = from(relay, 'lina', { signin: 's-lina' });
    relay.door(lina, 'open'); relay.deny(relay.pending()[0].id); relay.door(lina, 'again');
    mock.timers.tick(5000); await settle(); const [asked] = relay.pending(); relay.approve(asked.id, asked.code);
    mock.timers.tick(60 * 60000); await settle(); assert.deepEqual(pc.server.ended, []); assert.equal(relay.admit(lina).ok, true);
  } finally { mock.timers.reset(); }
});

test('a yes for one phone holds while another one is being signed out', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(), phones = ['a', 'b'].map(id => from(relay, id, { signin: `s-${id}` })); let answer;
    for (const phone of phones) { relay.door(phone, 'open'); relay.deny(relay.pending()[0].id); }
    pc.server.answer = () => new Promise(done => { answer = done; }); mock.timers.tick(9000); await settle(); assert.deepEqual(pc.server.ended, ['DELETE /v1/signing/devices/s-a']);
    relay.door(phones[1], 'again'); const [b] = relay.pending(); relay.approve(b.id, b.code); answer({ ok: true }); await settle();
    assert.equal(pc.server.ended.length, 1); assert.equal(relay.admit(phones[1]).ok, true);
  } finally { mock.timers.reset(); }
});

test('a no ends the sign-in also while the phone asks again; its question leaves the screen until it signs in anew', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(), visitor = from(relay, 'visitor', { signin: 's-old' });
    relay.door(visitor, 'open'); relay.deny(relay.pending()[0].id); relay.door(from(relay, 'visitor-2', { signin: 's-old' }), 'open');
    for (let i = 0; i < 4; i++) { assert.equal(relay.door(visitor, 'again').state, 'waiting'); mock.timers.tick(2000); await settle(); }
    assert.deepEqual(pc.server.ended, ['DELETE /v1/signing/devices/s-old']); assert.deepEqual(relay.pending(), []);
    assert.equal(relay.door(visitor, 'again').state, 'no', 'a sign-in that ended asks nothing any more'); assert.deepEqual(relay.pending(), []);
    assert.equal(relay.door(from(relay, 'visitor', { signin: 's-new' }), 'open').state, 'waiting');
  } finally { mock.timers.reset(); }
});

test('a sign-out the server did not hear is tried again: later, and when the line is back after a restart', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(), lina = from(relay, 'lina', { signin: 's-old' });
    relay.door(lina, 'open'); const [asked] = relay.pending(); relay.approve(asked.id, asked.code);
    relay.admit(from(relay, 'lina', { signin: 's-new' })); // signed in again meanwhile: that one ends
    pc.server.answer = async () => { throw new Error('offline'); }; relay.forget(asked.id);
    mock.timers.tick(9000); await settle(); mock.timers.tick(60000); await settle(); assert.deepEqual([...new Set(pc.server.ended)], ['DELETE /v1/signing/devices/s-new']); assert.ok(pc.server.ended.length >= 2);
    assert.equal(relay.admit(from(relay, 'lina', { signin: 's-new' })).ok, false, 'here it is out all the while'); relay.stop();
    const next = pc.start(); pc.server.ended.length = 0; pc.server.answer = async () => ({ ok: true });
    next.onFrame({ op: RELAY_OP.WELCOME, streamId: 0, payload: Buffer.from(JSON.stringify({ url: '', account: 'me' })) });
    mock.timers.tick(9000); await settle(); assert.deepEqual(pc.server.ended, ['DELETE /v1/signing/devices/s-new']);
    next.onFrame({ op: RELAY_OP.WELCOME, streamId: 0, payload: Buffer.from(JSON.stringify({ url: '', account: 'me' })) });
    mock.timers.tick(9000); await settle(); assert.equal(pc.server.ended.length, 1, 'done is done'); next.stop();
  } finally { mock.timers.reset(); }
});

const word = signin => `DELETE /v1/signing/devices/${signin}`;
const held = run => async () => { mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2027-01-01T00:00:00Z') }); try { await run(async ms => { mock.timers.tick(ms); await settle(); await settle(); }); } finally { mock.timers.reset(); } };

test('every sign-in that was told no ends, also when the phone is back with another one first; a yes takes back only its own', held(async pass => {
  const pc = computer({ fresh: true }), relay = pc.start(), as = signin => from(relay, 'visitor', { signin }), no = signin => { relay.door(as(signin), 'open'); relay.deny(relay.pending()[0].id); };
  no('s-a'); await pass(3000); no('s-b'); assert.equal(relay.door(as('s-a')).state, 'no', 'the first no still stands'); await pass(9000);
  assert.deepEqual(pc.server.ended, [word('s-a'), word('s-b')]);
  pc.server.answer = async () => { throw new Error('offline'); }; no('s-c'); await pass(9000); await pass(20 * 60000); no('s-d'); await pass(9000); relay.stop();
  const next = pc.start(); pc.server.ended.length = 0; pc.server.answer = async () => ({ ok: true }); next.signOutSoon(); await pass(9000); assert.deepEqual(pc.server.ended, [word('s-c'), word('s-d')], 'both are still known after a restart');
  await pass(2 * 60 * 60000); assert.equal(pc.server.ended.length, 2, 'each one once');
  const last = computer({ fresh: true }), desk = last.start(), come = signin => desk.door(from(desk, 'visitor', { signin }), 'open');
  const both = computer({ before: { enabled: true, devices: [], pending: [] } }), open = both.start(), guest = id => from(open, id, { account: 'someone', signin: 's-g' });
  open.door(guest('g-1'), 'open'); open.deny(open.pending()[0].id); await pass(9000); assert.deepEqual(both.server.ended, [], 'our server is asked only for the account of this line'); open.account = 'someone'; assert.equal(open.admit(guest('g-2')).ok, false, 'a sign-in that has to end does not come in by itself under a new phone id'); assert.equal(open.admit(from(open, 'g-3', { account: 'someone', signin: 's-h' })).ok, true);
  come('s-e'); desk.deny(desk.pending()[0].id); come('s-f'); const [asked] = desk.pending(); desk.approve(asked.id, asked.code); await pass(9000); assert.deepEqual(last.server.ended, [word('s-e')]); assert.equal(desk.admit(from(desk, 'visitor', { signin: 's-f' })).ok, true);
}));

test('a phone that was signed out before this computer knew its sign-in: the first one it comes with ends, and the next one asks', held(async pass => {
  const pc = computer({ before: { enabled: true, devices: [{ key: keyOf('pixel'), ref: 'r1', name: 'Pixel', account: 'me', at: '2026-12-01T00:00:00.000Z' }], pending: [] } }), relay = pc.start();
  relay.forget('r1'); await pass(9000); assert.deepEqual(pc.server.ended, []); relay.stop();
  const next = pc.start(); await pass(60000); assert.equal(next.door(from(next, 'pixel', { signin: 's-a' }), 'open').state, 'no'); await pass(9000); assert.deepEqual(pc.server.ended, [word('s-a')]);
  assert.equal(next.door(from(next, 'pixel', { signin: 's-b' }), 'open').state, 'waiting'); await pass(60 * 60000); assert.equal(pc.server.ended.length, 1);
}));

test('a full disk: signing a phone out closes its open pages, ends its sign-in, and goes on trying', held(async pass => {
  const pc = computer({ before: { enabled: true, devices: [{ key: keyOf('pixel'), ref: 'r1', name: 'Pixel', account: 'me' }], pending: [] } }), relay = pc.start(), pixel = from(relay, 'pixel', { signin: 's-a' }); let closed = 0;
  assert.equal(relay.admit(pixel).ok, true); relay.streams.set(7, { key: keyOf('pixel'), request: { destroy: () => { closed += 1; } } }); relay.streams.set(8, { key: keyOf('other') });
  pc.disk.full = true; relay.list.write = () => { throw new Error('ENOSPC'); }; pc.server.answer = async () => { throw new Error('offline'); };
  assert.throws(() => relay.forget('r1'), /could not be saved/); assert.equal(closed, 1); assert.deepEqual([...relay.streams.keys()], [8]); assert.equal(relay.admit(pixel).ok, false);
  await pass(9000); assert.deepEqual(pc.server.ended, [word('s-a')]); pc.server.answer = async () => ({ ok: true }); await pass(60000); assert.equal(pc.server.ended.length, 2, 'tried again'); await pass(60 * 60000); assert.equal(pc.server.ended.length, 2);
}));

test('a list that is gone or empty does not start the 14 days again, and does not cut them short', held(async pass => {
  for (const lose of [pc => pc.files().forEach(file => rmSync(file)), pc => pc.files().forEach(file => writeFileSync(file, ''))]) {
    const pc = computer({ before: { enabled: true, devices: [], pending: [] } }), relay = pc.start(); relay.admit(from(relay, 'lina')); await pass(10 * DAY);
    lose(pc); const within = pc.start(); assert.equal(within.admit(from(within, 'lina')).ok, true, 'day 10'); await pass(5 * DAY);
    lose(pc); const over = pc.start(); assert.equal(over.admit(from(over, 'lina')).ok, false, 'day 15'); assert.equal(over.view().until, 0);
    const asks = computer({ before: { enabled: true, devices: [{ key: keyOf('pixel'), ref: 'r1', name: 'Pixel', account: 'me' }], pending: [] } }); asks.start().askNow(); lose(asks);
    const after = asks.start(); for (const id of ['lina', 'pixel']) assert.equal(after.admit(from(after, id)).ok, false, 'after "Ask from now on"');
    const off = computer({ before: { enabled: false, devices: [], pending: [] } }); off.start().setEnabled(true); lose(off);
    const on = off.start(); assert.equal(on.admit(from(on, 'lina')).ok, false, 'the link was off at the first start: never had the 14 days'); on.stop();
  }
}));

test('a damaged list is read from its second copy: who was in stays in, who was signed out stays out', held(async pass => {
  const zeros = file => writeFileSync(file, Buffer.alloc(300)), pc = computer({ before: { enabled: true, devices: [], pending: [] } }), relay = pc.start();
  for (const id of ['lina', 'visitor']) relay.admit(from(relay, id, { name: id })); await pass(15 * DAY); relay.forget(relay.view().devices.find(item => item.name === 'visitor').id);
  zeros(path.join(pc.dir, 'phones.json')); const next = pc.start(); assert.equal(next.admit(from(next, 'lina')).ok, true); assert.equal(next.admit(from(next, 'visitor')).ok, false);
  const both = computer({ before: { enabled: true, devices: [], pending: [] } }); both.start(); both.files().forEach(zeros); assert.equal(both.files().length, 2);
  const within = both.start(); assert.equal(within.admit(from(within, 'lina')).ok, true, 'both damaged: the 14 days go on'); await pass(15 * DAY); assert.equal(within.admit(from(within, 'new')).ok, false);
  // A second copy that cannot be written goes: an older one would let a phone back in that was signed out.
  const old = both.files().find(file => file !== path.join(both.dir, 'phones.json')); mkdirSync(`${old}.tmp`); within.forget(within.view().devices[0].id); assert.equal(existsSync(old), false);
}));

test('turning the phone link off right after a no still ends that sign-in', held(async pass => {
  const pc = computer({ fresh: true }), relay = pc.start(); relay.door(from(relay, 'visitor', { signin: 's-a' }), 'open'); relay.deny(relay.pending()[0].id);
  relay.setEnabled(false); await pass(1000); assert.deepEqual(pc.server.ended, [word('s-a')]); await pass(60 * 60000); assert.equal(pc.server.ended.length, 1);
}));

test('a clock that was wrong at the first start: 14 days from the first time the line is up, not years and not none; a date in the file alone gives nothing', () => {
  const at = now => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: Date.parse(now) }); };
  try {
    at('2020-01-01T00:00:00Z'); const early = computer({ before: { enabled: true, devices: [], pending: [] } }); early.start({ line: false });
    at('2036-05-01T00:00:00Z'); const pc = computer({ before: { enabled: true, devices: [], pending: [] } }); pc.start({ line: false });
    at('2027-01-01T00:00:00Z'); const set = early.start(); assert.equal(set.admit(from(set, 'lina')).ok, true); assert.equal(set.view().until, Date.parse('2027-01-15T00:00:00Z'));
    const relay = pc.start(); assert.equal(relay.admit(from(relay, 'lina')).ok, true, 'nobody is shut out'); assert.equal(relay.view().until, Date.parse('2027-01-15T00:00:00Z'));
    at('2027-01-14T00:00:00Z'); assert.equal(relay.admit(from(relay, 'late')).ok, true); at('2027-01-16T00:00:00Z');
    for (const now of [relay, pc.start()]) { assert.equal(now.admit(from(now, 'new')).ok, false); assert.equal(now.admit(from(now, 'lina')).ok, true); }
    relay.askNow(); const file = path.join(pc.dir, 'phones.json'), saved = JSON.parse(readFileSync(file, 'utf8')); writeFileSync(file, JSON.stringify({ ...saved, until: Date.parse('2027-01-20T00:00:00Z') }));
    const next = pc.start(); assert.equal(next.admit(from(next, 'new')).ok, false); assert.equal(next.admit(from(next, 'lina')).ok, true);
  } finally { mock.timers.reset(); }
});

test('approved(phone) is for doors that open wider: true after a yes here, not for a phone that came in by itself, one that is out, or one never seen', () => {
  const pc = computer({ before: { enabled: true, devices: [], pending: [] } }), relay = pc.start();
  relay.admit(from(relay, 'came')); assert.equal(relay.admit(from(relay, 'came')).ok, true); assert.equal(relay.approved('came'), false);
  relay.askNow(); const lina = ask(relay, 'lina'); assert.equal(relay.approved('lina'), false); relay.approve(lina.ref, lina.code); assert.equal(relay.approved('lina'), true);
  relay.account = 'someone'; assert.equal(relay.approved('lina'), false, 'under another account'); relay.account = 'me';
  relay.forget(lina.ref); assert.equal(relay.approved('lina'), false); for (const id of ['never', '', undefined]) assert.equal(relay.approved(id), false);
  relay.stop();
});

test('"Ask from now on" ends the 14 days and keeps the phones that came in', () => {
  const pc = computer({ before: { enabled: true, devices: [], pending: [] } }), relay = pc.start();
  relay.admit(from(relay, 'lina')); assert.ok(relay.view().until > Date.now()); assert.equal(relay.askNow().until, 0);
  assert.equal(relay.admit(from(relay, 'lina')).ok, true); assert.equal(relay.admit(from(relay, 'new')).ok, false);
});

test('a list that cannot be read never opens the door: a damaged file asks once per phone, a file held by another program is not written over', () => {
  const pc = computer({ before: { enabled: true, devices: [], pending: [] } }); writeFileSync(path.join(pc.dir, 'phones.json'), '{"until": 99999999999999, "pho');
  const relay = pc.start(); assert.equal(relay.admit(from(relay, 'lina')).ok, false, 'no new 14 days');
  const lina = ask(relay, 'lina'); relay.approve(lina.ref, lina.code); const next = pc.start(); assert.equal(next.admit(from(next, 'lina')).ok, true, 'one yes repairs it');
  const held = computer({ before: { enabled: true, devices: [], pending: [] } }); mkdirSync(path.join(held.dir, 'phones.json'));
  const blocked = held.start(), waiting = ask(blocked, 'lina');
  assert.throws(() => blocked.approve(waiting.ref, waiting.code), /could not be saved/i); assert.equal(blocked.pending().length, 1, 'the question stays');
});

test('a full disk: a yes is not given by half, a sign-out holds at once, and both say so', () => {
  const pc = computer({ fresh: true }), relay = pc.start(), lina = ask(relay, 'lina'), other = ask(relay, 'other'); relay.approve(other.ref, other.code);
  const write = relay.list.write; relay.list.write = () => { throw new Error('ENOSPC'); };
  assert.throws(() => relay.approve(lina.ref, lina.code), /could not be saved/); assert.equal(relay.admit(from(relay, 'lina')).ok, false);
  assert.throws(() => relay.forget(other.ref), /could not be saved/); assert.equal(relay.admit(from(relay, 'other')).ok, false);
  relay.list.write = write; relay.approve(lina.ref, lina.code); assert.equal(relay.admit(from(relay, 'lina')).ok, true);
});

test('a question whose phone went away leaves the screen by itself, and turning the phone link off ends the questions', () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(); let told = 0; relay.changed = () => { told += 1; };
    ask(relay, 'lina'); mock.timers.tick(9 * 60000); relay.door(from(relay, 'lina')); told = 0;
    mock.timers.tick(5 * 60000); assert.equal(relay.pending().length, 1, 'it still asks: the question stays'); mock.timers.tick(6 * 60000);
    assert.deepEqual(relay.pending(), []); assert.equal(told, 1, 'the window is told');
    ask(relay, 'lina'); relay.setEnabled(false); assert.deepEqual(relay.pending(), []);
  } finally { mock.timers.reset(); }
});

test('a yes with another number, for a question that is gone, or pressed twice lets nobody in', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    const pc = computer({ fresh: true }), relay = pc.start(), lina = ask(relay, 'lina');
    assert.throws(() => relay.approve(lina.ref, lina.code === '000000' ? '111111' : '000000'), /no longer waiting/);
    mock.timers.tick(11 * 60000); assert.deepEqual(relay.pending(), []); assert.throws(() => relay.approve(lina.ref, lina.code), /no longer waiting/);
    assert.equal(relay.admit(from(relay, 'lina')).ok, false);
  } finally { mock.timers.reset(); }
});

test('what the waiting page asks: it waits with its number, sees the yes and the no, takes the question back, and asks again', () => {
  const pc = computer({ fresh: true }), relay = pc.start(); relay.setEnabled(true); const lina = from(relay, 'lina');
  const first = relay.door(lina); assert.equal(first.state, 'waiting'); assert.equal(first.number, relay.pending()[0].code); assert.equal(first.computer, 'Home PC');
  assert.equal(relay.door(lina).number, first.number);
  assert.equal(relay.door(lina, 'stop').state, 'stopped'); assert.deepEqual(relay.pending(), [], 'the computer stops asking');
  relay.door(lina); relay.deny(relay.pending()[0].id);
  assert.equal(relay.door(lina).state, 'no'); assert.deepEqual(relay.pending(), [], 'a reload after a no does not ask again');
  assert.equal(relay.door(lina, 'again').state, 'waiting'); const [again] = relay.pending(); relay.approve(again.id, again.code);
  assert.deepEqual(relay.door(lina), { state: 'in' });
  relay.stop();
});

test('the waiting page leaves once: the page it goes to may take its time, and only a page that never came is asked for again', async () => {
  const script = readFileSync(new URL('../public/phone-door.js', import.meta.url), 'utf8');
  for (const answer of [{ type: 'opaqueredirect' }, { type: 'basic', ok: true, json: async () => ({ state: 'in' }) }]) {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    try {
      const words = Object.fromEntries(['same', 'once', 'wait', 'silent'].map(key => [key, key])), node = () => ({ textContent: JSON.stringify({ computer: 'Home', words: { en: words } }), addEventListener() {} }); let loads = 0;
      const document = { hidden: false, body: { dataset: { state: 'waiting' }, toggleAttribute() {} }, documentElement: { lang: 'en' }, getElementById: node, querySelector: node, querySelectorAll: () => [], addEventListener() {} };
      new Function('document', 'location', 'localStorage', 'fetch', 'addEventListener', script)(document, { reload: () => { loads += 1; } }, { getItem: () => null }, async () => answer, () => {});
      mock.timers.tick(2000); await settle(); assert.equal(loads, 1);
      for (let i = 0; i < 10; i++) { mock.timers.tick(2000); await settle(); } assert.equal(loads, 1, 'it does not start over');
      mock.timers.tick(12000); await settle(); assert.equal(loads, 2, 'nothing came: once more');
    } finally { mock.timers.reset(); }
  }
});

test('many phones at once: at most 5 questions, and a waiting page never pushes another one out', () => {
  const pc = computer({ fresh: true }), relay = pc.start();
  for (let i = 0; i < 5; i++) relay.door(from(relay, `phone-${i}`));
  const sixth = relay.door(from(relay, 'phone-5')); assert.equal(sixth.state, 'waiting'); assert.equal(sixth.number, ''); assert.equal(relay.pending().length, 5);
  relay.deny(relay.pending()[0].id); assert.match(relay.door(from(relay, 'phone-5')).number, /^\d{6}$/, 'it gets its number when there is room');
});

test('the words of the waiting page are there in Khmer and Korean, with the name of the computer kept', async () => {
  const { doorWords } = await import('../src/phone-door.js'), { en, km, ko } = doorWords();
  for (const [key, text] of Object.entries(en)) for (const other of [km, ko]) { assert.notEqual(other[key], text, key); assert.equal(other[key].includes('{0}'), text.includes('{0}'), key); }
});

async function desk(t, label) {
  const { dir, remove } = testFolder(label);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const { phoneRelay } = app.desk; phoneRelay.save({ enabled: true }); phoneRelay.account = 'me';
  t.after(async () => { await app.close(); remove(); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const phone = (id, more = {}) => ({ ...from(phoneRelay, id).headers, ...more }), page = { accept: 'text/html,application/xhtml+xml' };
  const post = (url, headers, data) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1', ...headers }, body: JSON.stringify(data) });
  return { app, phoneRelay, base, phone, page, post };
}

test('through the server: only a page load asks, the page is the waiting page, everything else is refused without a number', async t => {
  const { phoneRelay, base, phone, page, post } = await desk(t, 'door-http');
  for (const url of ['/api/state', '/app/index.js', '/']) {
    const refused = await fetch(base + url, { headers: phone('lina') }); assert.equal(refused.status, 403, url);
    const body = await refused.json(); assert.equal(body.approve, true); assert.equal(body.code, undefined);
  }
  assert.deepEqual(phoneRelay.pending(), [], 'a call from an old page asks nothing');
  const door = await fetch(`${base}/`, { headers: phone('lina', page) }), html = await door.text(), [question] = phoneRelay.pending();
  assert.equal(door.status, 200); assert.equal(door.headers.get('cache-control'), 'no-store'); assert.match(door.headers.get('content-security-policy'), /default-src 'none'/);
  assert.ok(html.includes(`${question.code.slice(0, 3)} ${question.code.slice(3)}`));
  for (const file of ['/phone-door.js', '/phone-door.css']) assert.equal((await fetch(base + file, { headers: phone('lina') })).status, 200, file);
  assert.equal((await (await fetch(`${base}/api/phone-door`, { headers: phone('lina') })).json()).number, question.code);
  assert.equal((await fetch(`${base}/api/phone-door`, { method: 'POST', headers: phone('lina'), body: '{}' })).status, 403, 'a form of another site cannot press Stop or Try again');
  assert.equal((await (await post('/api/phone-door', phone('lina'), { action: 'stop' })).json()).state, 'stopped');
  assert.deepEqual(phoneRelay.pending(), []);
});

test('while another program holds the list, an open page hears "try again", not that its phone is out', async t => {
  const { phoneRelay, base, phone, post } = await desk(t, 'door-held'), lina = ask(phoneRelay, 'lina'); phoneRelay.approve(lina.ref, lina.code);
  // As after a start: nothing in memory yet, and the file cannot be read.
  const { list } = phoneRelay, { file } = list, call = () => fetch(`${base}/api/auth`, { headers: phone('lina') }); list.list = null; list.file = path.dirname(file);
  for (const refused of [await call(), await post('/api/settings', phone('lina'), {})]) { assert.equal(refused.status, 503); assert.equal((await refused.json()).approve, undefined); }
  // The file is free again in the middle of one question.
  const { find } = list; list.find = (...of) => { delete list.find; const none = find.apply(list, of); list.file = file; return none; }; assert.equal((await call()).status, 503);
  assert.equal((await call()).status, 200, 'and it is in as soon as the file can be read');
  assert.equal((await fetch(`${base}/api/auth`, { headers: phone('other') })).status, 403);
});

test('only the window on this computer can say yes: not the phone, not another phone, not another computer, not without its sign-in', async t => {
  const { app, phoneRelay, base, phone, post } = await desk(t, 'door-press');
  const lina = ask(phoneRelay, 'lina'); phoneRelay.pendingFor({ id: 'mine', name: 'Pixel', account: 'me' }); const mine = phoneRelay.pending().find(item => item.name === 'Pixel');
  const yes = { action: 'approve', device: lina.ref, code: lina.code };
  assert.equal((await post('/api/phone-relay', {}, { action: 'approve', device: mine.id, code: mine.code })).status, 200);
  for (const id of ['lina', 'mine', 'desk.other-computer']) assert.ok([400, 403].includes((await post('/api/phone-relay', phone(id), yes)).status), id);
  assert.equal(phoneRelay.admit(from(phoneRelay, 'lina')).ok, false);
  const seen = await (await fetch(`${base}/api/state`, { headers: phone('mine') })).text();
  assert.ok(!seen.includes(lina.code) && !seen.includes(lina.ref), 'a phone is not even told that another one waits');
  assert.equal(JSON.parse(await (await fetch(`${base}/api/state`)).text()).phones.pending[0].code, lina.code, 'the window on this computer is');
  assert.ok(!JSON.stringify(app.store.events('', { limit: 50 })).includes(lina.code));
});

test('the mouse and keyboard of an agent wait while a phone asks: a press on the screen is the person\'s alone', async t => {
  const { app, phoneRelay } = await desk(t, 'door-mouse'), { computer } = app.desk, ran = [];
  const { computerGuard } = await import('../src/mcp.js');
  computer.run = async action => { ran.push(action); return {}; };
  const lina = ask(phoneRelay, 'lina');
  for (const action of ['click', 'click_item', 'press_keys', 'drag']) assert.throws(() => computerGuard(app.desk, computer.action(action)), /new phone/i, action);
  computerGuard(app.desk, computer.action('screen_items'));
  phoneRelay.deny(lina.ref); computerGuard(app.desk, computer.action('click'));
});
