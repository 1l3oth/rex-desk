import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createApp } from '../src/server.js';
import { computerGuard } from '../src/mcp.js';
import { quietRunner, testFolder } from './test-desk.js';

const keyOf = id => createHash('sha256').update(`rex-phone:${id}`).digest('hex');
const SINCE = '2026-12-20T08:00:00.000Z';

// A computer where phone "old" was in use before phones needed a yes, and where three questions with outside words wait.
async function desk(t, label) {
  const { dir, remove } = testFolder(label);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  t.after(async () => { await app.close(); remove(); });
  const { phoneRelay: relay, outside, peers } = app.desk; relay.save({ enabled: true }); relay.account = 'me'; peers.rename('Home PC');
  const cameIn = id => relay.list.put({ key: keyOf(id), ref: `ref-${id}`, name: `iPhone of ${id}`, account: 'me', signin: `s-${id}`, at: SINCE, how: 'came' });
  relay.list.save({ until: 0 }); cameIn('old');
  const as = (id, more = {}) => ({ 'x-rex-relay': relay.secret, 'x-rex-relay-device': id, 'x-rex-relay-name': 'Another%20name', 'x-rex-relay-account': 'me', 'x-rex-relay-signin': `s-${id}`, ...more });
  const base = `http://127.0.0.1:${app.server.address().port}`, call = async (method, url, headers, data) => { const reply = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-rex-desk': '1', ...headers }, ...(data ? { body: JSON.stringify(data) } : {}) }); return { status: reply.status, ...(await reply.json().catch(() => ({}))) }; };
  const mine = (headers, action) => action ? call('POST', '/api/phone-yes', headers, { action }) : call('GET', '/api/phone-yes', headers);
  const wait = () => outside.question.askPerson({ action: 'task.start', from: { cn: 'cn_1', name: 'ChatGPT' }, facts: ['MARKERWORDS'], choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], hours: 5, then: { do: 'task.start', cn: 'cn_1' } });
  return { app, relay, cameIn, as, call, mine, wait, base };
}

test('a phone that came in without a yes asks from inside, sees the number of the question on the computer, and after the press has all the words', async t => {
  const { relay, as, call, mine, wait } = await desk(t, 'phone-yes'); for (let i = 0; i < 3; i++) await wait();
  const before = await call('GET', '/api/outside', as('old'));
  assert.equal(before.locked, true); assert.equal(before.mayAsk, 'ref-old', 'its own row in Devices'); assert.equal(before.waiting.length, 3); assert.ok(!JSON.stringify(before).includes('MARKERWORDS'));
  assert.deepEqual(await mine(as('old')), { status: 200, state: 'came', computer: 'Home PC' }); assert.deepEqual(relay.pending(), [], 'looking asks nothing');
  const asked = await mine(as('old'), 'ask'), [question] = relay.pending();
  assert.equal(asked.state, 'asks'); assert.match(asked.number, /^\d{6}$/); assert.equal(question.code, asked.number);
  assert.deepEqual({ name: question.name, known: question.known, since: question.since }, { name: 'iPhone of old', known: true, since: SINCE }, 'the name in Devices, not one the phone says now');
  assert.equal((await mine(as('old'))).number, asked.number); assert.equal((await mine(as('old'), 'ask')).number, asked.number, 'a second press keeps the number'); assert.equal(relay.pending().length, 1);
  assert.equal((await call('POST', '/api/phone-relay', {}, { action: 'approve', device: question.id, code: question.code })).status, 200);
  assert.equal((await mine(as('old'))).state, 'yes'); assert.deepEqual(relay.view().devices.map(({ id, how }) => ({ id, how })), [{ id: 'ref-old', how: 'yes' }], 'one phone, not two');
  const after = await call('GET', '/api/outside', as('old')); assert.equal(after.locked, undefined); assert.equal(after.mayAsk, undefined);
  assert.equal(after.waiting.filter(item => item.once && item.facts.includes('MARKERWORDS')).length, 3);
  assert.equal((await mine(as('old'), 'ask')).state, 'yes'); assert.deepEqual(relay.pending(), [], 'a phone with its yes has nothing to ask');
});

test('Cancel on the phone takes the question away and leaves the phone as it was', async t => {
  const { relay, as, mine } = await desk(t, 'phone-yes-stop'); await mine(as('old'), 'ask'); const [question] = relay.pending();
  assert.equal((await mine(as('old'), 'stop')).state, 'came'); assert.deepEqual(relay.pending(), []);
  assert.throws(() => relay.approve(question.id, question.code), /no longer waiting/); assert.deepEqual(relay.admit({ headers: as('old') }), { ok: true, approved: false });
});

test('"Not my phone" and signing it out both put it out at once, and an old question lets nobody back in', async t => {
  for (const out of ['deny', 'forget']) {
    const { relay, as, call, mine } = await desk(t, `phone-yes-${out}`); await mine(as('old'), 'ask'); const [question] = relay.pending(), destroyed = [];
    relay.streams.set(5, { key: keyOf('old'), request: { destroy: () => destroyed.push(5) } });
    assert.equal((await call('POST', '/api/phone-relay', {}, { action: out, device: question.id })).status, 200, out);
    assert.deepEqual(destroyed, [5], 'what it still had open ends too'); assert.deepEqual(relay.pending(), []); assert.deepEqual(relay.view().devices, []);
    assert.throws(() => relay.approve(question.id, question.code), /no longer waiting/);
    for (const reply of [await mine(as('old')), await mine(as('old'), 'ask')]) { assert.equal(reply.status, 403); assert.equal(reply.approve, true); assert.equal(reply.number, undefined); }
    assert.deepEqual(relay.pending(), []); assert.equal(relay.list.ending().length, 1, 'and its sign-in ends');
  }
});

test('a phone that is no longer on the list while it asks: "Not my phone" and signing it out still take its question away, and it stays out', async t => {
  for (const out of ['deny', 'forget']) {
    const { relay, as, call, mine } = await desk(t, `phone-yes-gone-${out}`); await mine(as('old'), 'ask'); const [question] = relay.pending(); relay.list.save({ phones: [] });
    assert.equal((await call('POST', '/api/phone-relay', {}, { action: out, device: question.id })).status, 200, out);
    assert.deepEqual(relay.pending(), []); assert.throws(() => relay.approve(question.id, question.code), /no longer waiting/); assert.equal(relay.admit({ headers: as('old') }).ok, false);
    if (out === 'deny') assert.deepEqual(relay.list.phones().map(({ how, signin }) => ({ how, signin })), [{ how: 'out', signin: 's-old' }], 'its no is written down');
  }
});

test('nobody else can start it: a stranger, a phone told no, another account, another computer, a browser on the network, this computer itself', async t => {
  const { relay, as, mine, call, base } = await desk(t, 'phone-yes-who'); relay.list.put({ key: keyOf('told-no'), ref: 'ref-no', name: 'x', account: 'me', signin: 's-told-no', at: SINCE, how: 'out' });
  const who = { stranger: as('stranger'), 'told no': as('told-no'), 'another account': as('old', { 'x-rex-relay-account': 'someone' }), 'another computer': as('desk.other'), 'no phone named': as(''), 'a made-up relay mark': as('old', { 'x-rex-relay': 'forged' }), 'this computer': {} };
  for (const [name, headers] of Object.entries(who)) for (const action of ['', 'ask', 'stop']) {
    const reply = await mine(headers, action); assert.ok(reply.status >= 400, `${name} ${action}: ${reply.status}`); assert.equal(reply.number, undefined, name);
  }
  assert.deepEqual(relay.pending(), []);
  assert.equal((await fetch(`${base}/api/phone-yes`, { method: 'POST', headers: as('old'), body: '{"action":"ask"}' })).ok, false, 'a page of another site cannot press it');
  assert.equal((await mine(as('old'), 'approve')).status >= 400, true); assert.deepEqual(relay.pending(), []);
  assert.equal((await call('GET', '/api/outside', {})).mayAsk, undefined);
});

test('nobody else can answer it: not the phone itself, not one with its yes, not another computer, and an agent\'s mouse waits', async t => {
  const { app, relay, cameIn, as, call, mine, base } = await desk(t, 'phone-yes-press'); cameIn('mine'); await mine(as('mine'), 'ask');
  const [own] = relay.pending(); relay.approve(own.id, own.code); await mine(as('old'), 'ask'); const [question] = relay.pending();
  for (const id of ['old', 'mine', 'desk.other']) assert.ok((await call('POST', '/api/phone-relay', as(id), { action: 'approve', device: question.id, code: question.code })).status >= 400, id);
  assert.equal(relay.approved('old'), false);
  const seen = await (await fetch(`${base}/api/state`, { headers: as('mine') })).text(); assert.ok(!seen.includes(question.code), 'no other phone sees the number');
  assert.ok(!JSON.stringify(app.store.events('', { limit: 50 })).includes(question.code), 'and it is never written down');
  for (const action of ['click', 'press_keys']) assert.throws(() => computerGuard(app.desk, app.desk.computer.action(action)), /new phone/i);
  assert.throws(() => relay.approve(question.id, '000000' === question.code ? '000001' : '000000'), /no longer waiting/);
});
