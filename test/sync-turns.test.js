// L1303: synced records were applied up to 400 at a time on the thread that answers the page (21 s on a slow disk), and the
// check for a chat that went two ways read whole messages there every minute (28 s).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Peers } from '../src/peers.js';
import { ChatSplits } from '../src/chat-split.js';
import { temporary } from './helpers.js';

const SAVE_MS = 15, OTHER = 'other-computer', pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const stampAt = (at, count = 0) => `${at.toString(36).padStart(9, '0')}.${String(count).padStart(4, '0')}.${OTHER}`;
const row = (kind, id, value, v) => ({ kind, id, value: { id, node: OTHER, ...value, _v: v }, v });
function desk(t, label) {
  const store = new Store(temporary(label)), delivered = [], ran = [];
  const peers = new Peers({ store, rooms: { tasksIn: () => [], async deliver(room, message) { delivered.push(message.id); } }, vaultCopies: null });
  peers.runCommand = async command => { ran.push(command.id); };
  t.after(() => { if (!store.closed) store.close(); });
  return { store, peers, delivered, ran };
}
// Each save waits as on a busy hard disk, made up.
function slowSaves(store) {
  const real = store.db.exec.bind(store.db);
  store.db.exec = sql => { if (sql === 'COMMIT') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SAVE_MS); return real(sql); };
}

test('the desk keeps answering while synced records come in, in order, and the newest change still wins', async t => {
  const { store, peers } = desk(t, 'turns'), at = Date.now() - 60000;
  const page = Array.from({ length: 200 }, (_, n) => row('pin', `pin-${n}`, { text: `first ${n}` }, stampAt(at, n)));
  slowSaves(store);
  let longest = 0, last = performance.now(), changed = false;
  const timer = setInterval(() => {
    const when = performance.now(); longest = Math.max(longest, when - last); last = when;
    if (!changed && store.get('pin', 'pin-20')) { changed = true; store.put('pin', 'pin-150', { id: 'pin-150', text: 'changed here meanwhile' }); }
  }, 5), began = last;
  // A second packet that comes in meanwhile waits for the first: its newer word on the last record stays.
  await Promise.all([peers.applyAll(page, { cloud: true }), peers.applyAll([row('pin', 'pin-199', { text: 'second' }, stampAt(at + 1000))])]);
  longest = Math.max(longest, performance.now() - last); clearInterval(timer);
  t.diagnostic(`200 records: longest pause ${Math.round(longest)} ms of ${Math.round(performance.now() - began)} ms`);
  assert.ok(longest < 1000, `the desk did not answer for ${Math.round(longest)} ms`);
  assert.equal(store.list('pin').length, 200); assert.equal(store.get('pin', 'pin-3').text, 'first 3');
  assert.ok(changed); assert.equal(store.get('pin', 'pin-150').text, 'changed here meanwhile');
  assert.equal(store.get('pin', 'pin-199').text, 'second');
});

test('a desk that closes while records come in loses nothing: the packet comes again, and each message is handed over once', async t => {
  const { store, peers, delivered, ran } = desk(t, 'turns-cut'), at = Date.now() - 60000, days = new Date(at).toISOString();
  store.put('specialist', 'dara', { id: 'dara', name: 'Dara', node: store.nodeId });
  const message = n => row('roommsg', `m${n}`, { roomId: 'r', to: ['dara'], text: `message ${n}`, at: days }, stampAt(at, n));
  // The room comes after its messages, as it does when it changed later.
  const page = [message(1), message(2), message(3), message(4), ...['c1', 'c2'].map((id, n) => row('peercmd', id, { target: store.nodeId, at: days, n }, stampAt(at, 10 + n))), row('room', 'r', { name: 'Team', members: ['dara'] }, stampAt(at, 20))];
  slowSaves(store); slowSaves(store); // two waits, so a turn holds one record
  const first = peers.applyAll(page); while (delivered.length < 2) await pause(1);
  peers.stopped = true; await assert.rejects(first, /closing/);
  assert.ok(delivered.length < 4); assert.equal(store.list('roommsg').length, delivered.length, 'no message is stored that was not handed over');
  assert.deepEqual(ran, []);
  peers.stopped = false; await peers.applyAll(page); await peers.applyAll(page);
  assert.deepEqual(delivered, ['m1', 'm2', 'm3', 'm4'], 'each once, in order'); assert.deepEqual(ran, ['c1', 'c2']);
});

test('the check for a chat that went two ways reads in the worker, also on a big desk without the extra index', async t => {
  const { store, peers } = desk(t, 'turns-split'), RUN = 'run-1';
  store.cloud = { ready: true, record() {}, remove() {}, event() {}, schedule() {}, shared() {}, enqueue() {} };
  store.put('specialist', 'dara', { id: 'dara', name: 'Dara', node: OTHER, runId: RUN });
  store.event(RUN, 'human-message', { text: 'Said here' }, true); store.event(RUN, 'agent-text', { text: 'Answered here' }, true);
  store.applyChatEvents([{ uid: `${OTHER}.1`, run_id: RUN, kind: 'human-message', visible: 1, value: JSON.stringify({ text: 'Said there' }), created_at: new Date().toISOString() }]);
  store.db.exec('UPDATE events SET pushed=NULL; DROP INDEX event_unsent_kind');
  const plan = new DatabaseSync(path.join(store.directory, 'desk.sqlite'), { readOnly: true }); t.after(() => plan.close());
  assert.match(plan.prepare("EXPLAIN QUERY PLAN SELECT sequence FROM events INDEXED BY event_unsent WHERE run_id=? AND visible=1 AND pushed IS NULL AND uid LIKE ? || '.%'").all('a', 'b').map(step => step.detail).join(), /event_unsent/);
  const here = [], prepare = store.db.prepare.bind(store.db); store.db.prepare = sql => { if (/FROM events/.test(sql)) here.push(sql); return prepare(sql); };
  const splits = new ChatSplits({ store, peers });
  assert.deepEqual(await splits.detect(), ['dara']);
  assert.deepEqual(here, ['SELECT value FROM events WHERE sequence=?'], 'only the last message itself is read on this thread');
  const [side] = store.get('chatsplit', 'dara').sides; assert.equal(side.messages, 2); assert.equal(side.lastText, 'Answered here');
  assert.deepEqual(await splits.detect(), [], 'asked once');

  // Picked while the next check reads: the pick stays.
  store.delete('chatsplit', 'dara'); const reading = splits.detect();
  store.put('specialist', 'dara', { ...store.get('specialist', 'dara'), node: store.nodeId });
  assert.deepEqual(await reading, []); assert.equal(store.get('chatsplit', 'dara'), undefined);
});
