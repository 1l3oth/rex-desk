// The notes the computers of one account send each other: the first change at once, then one note every five seconds with all that came in between.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Peers } from '../src/peers.js';
import { temporary } from './helpers.js';

const v = n => `${String(n).padStart(9, '0')}.0000.a`;
const record = (n, id = `r${n}`, kind = 'roommsg', more = {}) => ({ kind, id, value: { id, text: `text ${n}` }, deleted: false, v: v(n), ...more });
const row = (n, more = {}) => ({ uid: `u${n}`, run_id: 'run-1', kind: 'agent-text', visible: 1, value: JSON.stringify({ text: `line ${n}` }), created_at: '', v: v(n), deleted: 0, ...more });

function line(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = new Store(temporary('note-pace')); t.after(() => store.close());
  store.cloud = { ready: true, workspace: 'w1', record() {}, remove() {}, event() {}, schedule() {} };
  const wire = { up: true, now: 0, notes: [] };
  const desk = { store, specialists: { status: () => ({ state: 'idle' }) }, phoneRelay: { get online() { return wire.up; }, sync(text) { if (!wire.up) return false; wire.notes.push({ when: wire.now, size: Buffer.byteLength(text), ...JSON.parse(store.decrypt(text)) }); return true; } } };
  const peers = new Peers(desk);
  const pass = ms => { for (let left = ms; left > 0; left -= 100) { wire.now += 100; t.mock.timers.tick(100); } };
  return { peers, wire, pass, notes: wire.notes };
}

test('100 uploads in 30 seconds are 7 notes: the first at once, then one every 5 seconds, all in order and the last one too', t => {
  const { peers, notes, pass } = line(t);
  for (let n = 1; n <= 100; n++) { peers.uploaded({ shared: v(n), chat: v(n), records: [record(n)], rows: [row(n)] }); if (n === 1) assert.equal(notes.length, 1, 'the first goes at once'); pass(300); }
  pass(5000);
  assert.equal(notes.length, 7);
  for (let at = 1; at < notes.length; at++) assert.ok(notes[at].when - notes[at - 1].when >= 5000, `five seconds apart: ${notes.map(note => note.when)}`);
  const all = Array.from({ length: 100 }, (_, at) => at + 1);
  assert.deepEqual(notes.flatMap(note => note.records.map(item => item.id)), all.map(n => `r${n}`));
  assert.deepEqual(notes.flatMap(note => note.rows.map(item => item.uid)), all.map(n => `u${n}`));
  for (const note of notes) { assert.equal(note.shared, note.records[0].v, 'the oldest time in it'); assert.equal(note.chat, note.rows[0].v); assert.equal(note.more, undefined); }
  const count = notes.length; pass(20000);
  assert.equal(notes.length, count, 'nothing more to say, so nothing is sent');
  peers.uploaded({ shared: v(200), records: [record(200)] });
  assert.equal(notes.length, count + 1, 'after a quiet moment the next goes at once again');
});

test('of a record that changed several times only the newest goes, and a message taken back comes after the message', t => {
  const { peers, notes, pass } = line(t);
  peers.uploaded({ shared: v(1), records: [record(1)] });
  peers.uploaded({ shared: v(2), records: [record(2, 'same')] });
  peers.uploaded({ shared: v(3), chat: v(3), records: [record(3, 'other')], rows: [row(3)] });
  peers.uploaded({ shared: v(5), records: [record(5, 'same', 'roommsg', { value: null, deleted: true })] });
  peers.uploaded({ shared: v(4), chat: v(6), records: [record(4, 'same')], rows: [row(6, { uid: 'u3', value: null, deleted: 1 })] });
  pass(5000);
  assert.equal(notes.length, 2);
  assert.deepEqual(notes[1].records.map(item => [item.id, item.v, item.deleted]), [['other', v(3), false], ['same', v(5), true]]);
  assert.deepEqual(notes[1].rows.map(item => [item.uid, item.deleted]), [['u3', 0], ['u3', 1]]);
  assert.deepEqual([notes[1].shared, notes[1].chat], [v(2), v(3)]);
});

test('what a person sent to an agent on another computer goes at once, with all that waited before it', t => {
  const { peers, notes, pass } = line(t);
  peers.uploaded({ shared: v(1), records: [record(1)] }); pass(1000);
  peers.uploaded({ shared: v(2), records: [record(2)] });
  assert.equal(notes.length, 1);
  peers.uploaded({ shared: v(3), records: [record(3, 'send-1', 'peercmd')] });
  assert.equal(notes.length, 2);
  assert.deepEqual(notes[1].records.map(item => item.id), ['r2', 'send-1']);
  peers.uploaded({ shared: v(4), records: [record(4)] }); pass(4900);
  assert.equal(notes.length, 2, 'the five seconds count from the last note');
  pass(100); assert.equal(notes[2].records[0].id, 'r4');
});

test('in a room, what a person writes to an agent on another computer goes at once; what agents write to each other is still collected', t => {
  const { peers, notes, pass } = line(t), said = (n, type, to, more = {}) => peers.uploaded({ shared: v(n), records: [record(n, `r${n}`, 'roommsg', { value: { id: `r${n}`, from: { type, id: 'x' }, to, text: 'Hi' }, ...more })] });
  peers.store.put('specialist', 'away', { id: 'away', name: 'Away', node: 'other' }); peers.store.put('specialist', 'here', { id: 'here', name: 'Here', node: peers.self.id });
  said(1, 'agent', ['away']); assert.equal(notes.length, 1, 'the first after a quiet moment');
  for (let n = 2; n <= 20; n++) said(n, 'agent', ['away', 'you']);
  said(21, 'human', ['here']); said(22, 'human', ['you']); said(23, 'system', ['you']); said(24, 'human', ['away'], { value: null, deleted: true });
  assert.equal(notes.length, 1, 'none of these is in a hurry');
  said(25, 'human', ['here', 'away']); assert.equal(notes.length, 2, 'the person wrote to the agent there');
  assert.deepEqual(notes[1].records.map(item => item.id), Array.from({ length: 24 }, (_, at) => `r${at + 2}`), 'with all that waited, in order');
  said(26, 'telegram', ['away']); assert.equal(notes.length, 3, 'also from a Telegram group');
  said(27, 'agent', ['away']); pass(4900); assert.equal(notes.length, 3); pass(100); assert.equal(notes.length, 4);
});

test('a status goes at once after a quiet moment and rides along with a waiting note, the newest one', t => {
  const { peers, notes, pass } = line(t);
  assert.equal(peers.beat({ name: 'A', agents: { one: 1 } }), true); assert.equal(notes.length, 1);
  peers.beat({ name: 'A', agents: { one: 2 } }); peers.uploaded({ shared: v(1), records: [record(1)] }); peers.beat({ name: 'A', agents: { one: 3 } });
  pass(5000);
  assert.equal(notes.length, 2); assert.deepEqual(notes[1].p.agents, { one: 3 }); assert.equal(notes[1].records.length, 1);
  peers.beat({ name: 'A', agents: { one: 4 } }); pass(5000);
  assert.deepEqual([notes[2].p.agents, notes[2].shared, notes[2].more], [{ one: 4 }, undefined, undefined]);
});

test('too much for one note, in any language: the other computer is told from where to read, and the note stays under what the server takes', t => {
  const { peers, notes, pass } = line(t);
  peers.uploaded({ shared: v(1), records: [record(1)] });
  for (let n = 2; n <= 40; n++) peers.uploaded({ shared: v(n), chat: v(n), records: [record(n)], rows: [row(n, { value: JSON.stringify({ text: 'ភាសាខ្មែរ'.repeat(100) }) })] });
  pass(5000);
  assert.equal(notes.length, 2);
  assert.deepEqual([notes[1].more, notes[1].shared, notes[1].chat, notes[1].rows, notes[1].records], [true, v(2), v(2), undefined, undefined]);
  // Just under the limit it still carries everything.
  peers.uploaded({ chat: v(50), rows: [row(50, { value: 'ក'.repeat(15800) })] }); pass(5000);
  assert.equal(notes[2].rows.length, 1); assert.ok(notes[2].size > 60000 && notes[2].size <= 64 * 1024, `${notes[2].size} bytes`);
});

test('the line goes while a change waits: the oldest time is said when it is back, also when the cloud was not ready yet', t => {
  const { peers, wire, notes, pass } = line(t);
  peers.uploaded({ shared: v(1), records: [record(1)] });
  peers.uploaded({ shared: v(3), chat: v(3), records: [record(3)], rows: [row(3)] });
  wire.up = false; pass(5000);
  peers.uploaded({ shared: v(2) }); peers.uploaded({ chat: v(4) });
  assert.equal(notes.length, 1);
  wire.up = true; peers.store.cloud.ready = false; peers.relayUp(); assert.equal(notes.length, 1);
  peers.store.cloud.ready = true; peers.relayUp();
  assert.deepEqual([notes[1].shared, notes[1].chat, notes[1].records, notes[1].rows], [v(2), v(3), undefined, undefined]);
  // Gone and back before the five seconds are over.
  peers.uploaded({ shared: v(9), records: [record(9)] }); wire.up = false; wire.up = true; peers.relayUp();
  assert.equal(notes[2].shared, v(9)); pass(10000); assert.equal(notes.length, 3, 'and it is not said twice');
});

test('a goodbye goes at once, after what waited, and nothing follows it', t => {
  const { peers, notes, pass } = line(t);
  peers.uploaded({ shared: v(1), records: [record(1)] }); peers.uploaded({ shared: v(2), records: [record(2)] });
  peers.goodbye();
  assert.deepEqual(notes.map(note => note.bye ? 'bye' : note.records[0].id), ['r1', 'r2', 'bye']);
  peers.uploaded({ shared: v(3), records: [record(3)] }); peers.beat({ name: 'A', agents: {} }); peers.relayUp(); pass(20000);
  assert.equal(notes.length, 3);
});
