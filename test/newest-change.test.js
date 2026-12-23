import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { SHARED, Store } from '../src/store.js';
import { Peers } from '../src/peers.js';
import { TursoSync } from '../src/turso.js';
import { temporary } from './helpers.js';

// What a person changes on one computer after seeing the other computer's change is what both show, whatever the clocks say.
// The older change used to win when both fell in one millisecond, or when the second computer's clock was behind.
const real = Date.now, HOUR = 3600000;
const at = (time, work) => { Date.now = () => time; try { return work(); } finally { Date.now = real; } };
const keyOf = kind => (kind === 'task' ? 'local:one' : 'one');
const value = (kind, text) => ({ id: keyOf(kind), name: 'One', title: 'One', text, agentId: 'agent-one', body: text, version: text, lineage: ['first'], at: '2026-12-22T00:00:00.000Z', createdAt: '2026-12-22T00:00:00.000Z' });
const send = (from, to, kind) => to.applyRemote(kind, keyOf(kind), from.get(kind, keyOf(kind)));
const TIMES = [['in the same millisecond', 0], ['with a clock an hour behind', HOUR]];

for (const [when, behind] of TIMES) {
  test(`a change made after reading the other computer's wins ${when}, for every kind of shared record`, () => {
    const a = new Store(temporary('newest-a')), b = new Store(temporary('newest-b')), time = real(), wrong = [];
    for (const kind of SHARED) {
      // The first computer has written more, so its count within the millisecond is ahead.
      at(time, () => { for (const text of ['x', 'y', 'first']) a.put(kind, keyOf(kind), value(kind, text)); });
      at(time - behind, () => { send(a, b, kind); b.put(kind, keyOf(kind), { ...b.get(kind, keyOf(kind)), text: 'second', body: 'second', version: 'second' }); });
      at(time, () => send(b, a, kind));
      if (a.get(kind, keyOf(kind)).text !== 'second') wrong.push(kind);
    }
    assert.deepEqual(wrong, [], 'kinds whose newer change was ignored');
    a.close(); b.close();
  });
}

test('the same holds after a restart, for many records saved at once, and when the count in one millisecond runs out', () => {
  const a = new Store(temporary('newest-a')), directory = temporary('newest-b'), time = real(); let b = new Store(directory);
  at(time, () => { a.put('task', 'local:one', value('task', 'first')); a.put('pin', 'one', value('pin', 'first')); });
  at(time - HOUR, () => { send(a, b, 'task'); send(a, b, 'pin'); }); b.close();
  b = new Store(directory);
  at(time - HOUR, () => { b.put('task', 'local:one', { ...b.get('task', 'local:one'), text: 'second' }); });
  b.close(); b = new Store(directory);
  at(time - HOUR, () => { b.putMany([{ kind: 'pin', id: 'one', value: { ...b.get('pin', 'one'), text: 'second' } }]); });
  send(b, a, 'task'); send(b, a, 'pin');
  assert.equal(a.get('task', 'local:one').text, 'second'); assert.equal(a.get('pin', 'one').text, 'second');
  at(time, () => { a.clock = 1679614; const stamps = [a.stamp(), a.stamp(), a.stamp()]; assert.deepEqual([...stamps].sort(), stamps, 'stamps only go up'); });
  a.close(); b.close();
});

test('two notes removed on another computer and made again here stay, and an old removal read again takes nothing away', async () => {
  const store = new Store(temporary('newest-many')), peers = new Peers({ store, rooms: { tasksIn: () => [], deliver() {} }, vaultCopies: null }), time = real();
  const other = `${(time + HOUR).toString(36).padStart(9, '0')}.0009.other`, ids = ['one', 'two'], gone = ids.map(id => ({ kind: 'memnote', id, deleted: true, v: other }));
  const note = id => ({ ...value('memnote', 'text'), id });
  for (const id of ids) store.put('memnote', id, note(id));
  await peers.applyAll(gone, { cloud: true });
  assert.deepEqual(ids.map(id => store.get('memnote', id)), ids.map(() => store.get('memnote', 'none')), 'both are removed');
  for (const id of ids) { store.put('memnote', id, note(id)); assert.ok(store.get('memnote', id)._v > other, 'made again after the removal, so it is newer'); }
  await peers.applyAll(gone, { cloud: true }); await peers.applyAll(gone.slice(0, 1), { cloud: true });
  assert.ok(ids.every(id => store.get('memnote', id)), 'the same removal read again takes nothing away');
  store.close();
});

test('after a restart with a clock behind, a new record comes after everything the cloud was read up to', () => {
  const directory = temporary('newest-restart'), time = real(), read = time + HOUR; let store = new Store(directory);
  store.put('peers', 'main', { tursoAt: read }); store.close(); store = new Store(directory);
  at(time, () => store.put('task', 'local:new', value('task', 'new')));
  assert.ok(parseInt(store.get('task', 'local:new')._v.split('.')[0], 36) > read, 'other computers do not read past it');
  store.close();
});

// The app before this fix: its stamps look only at its own clock.
function older(store) {
  store.sawStamp = () => {}; store.stampAt = 0;
  store.stamp = function stamp() { this.clock = (this.clock + 1) % 1679616; this.stampAt = Math.max(Date.now(), this.stampAt || 0); return `${this.stampAt.toString(36).padStart(9, '0')}.${this.clock.toString(36).padStart(4, '0')}.${this.nodeId}`; };
  return store;
}
test('an older app on the other computer still syncs both ways', () => {
  const old = older(new Store(temporary('newest-old'))), fresh = new Store(temporary('newest-new')), time = real();
  at(time, () => { for (const text of ['x', 'y', 'first']) old.put('task', 'local:one', value('task', text)); });
  at(time - HOUR, () => { send(old, fresh, 'task'); fresh.put('task', 'local:one', { ...fresh.get('task', 'local:one'), text: 'second' }); });
  at(time + 5, () => { send(fresh, old, 'task'); assert.equal(old.get('task', 'local:one').text, 'second', 'the older app takes the change of the new one'); });
  at(time + 10, () => { old.put('task', 'local:one', { ...old.get('task', 'local:one'), text: 'third' }); send(old, fresh, 'task'); });
  assert.equal(fresh.get('task', 'local:one').text, 'third', 'and the new app takes the change of the older one');
  old.close(); fresh.close();
});

function cloud() {
  const remote = new DatabaseSync(':memory:');
  return { remote, clientFactory: () => ({
    async batch(statements) { remote.exec('BEGIN'); try { for (const item of statements) typeof item === 'string' ? remote.exec(item) : remote.prepare(item.sql).run(...item.args); remote.exec('COMMIT'); } catch (error) { remote.exec('ROLLBACK'); throw error; } },
    async execute({ sql, args }) { return { rows: remote.prepare(sql).all(...args) }; }, close() {},
  }) };
}
test('through the cloud, a change, a removal and the same thing made again all reach the other computer with a clock behind', async () => {
  const hub = cloud(), folders = [temporary('newest-a'), temporary('newest-b')], open = async directory => {
    const store = new Store(directory); store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 1000 });
    if (directory === folders[0]) await store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' }); else await store.cloud.open();
    return { store, peers: new Peers({ store, rooms: { tasksIn: () => [], deliver() {} }, vaultCopies: null }) };
  };
  const a = await open(folders[0]); await a.store.cloud.flush();
  for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  const b = await open(folders[1]); assert.notEqual(a.store.nodeId, b.store.nodeId);
  const read = async to => to.peers.applyAll(await to.store.cloud.pullShared(''), { cloud: true });
  const time = real(), put = (from, text, when) => at(when, () => from.store.put('task', 'local:one', { ...value('task', text), ...from.store.get('task', 'local:one'), text }));
  const text = from => from.store.get('task', 'local:one')?.text;
  put(a, 'first', time); await a.store.cloud.flush(); await read(b); assert.equal(text(b), 'first');
  put(b, 'second', time - HOUR); await b.store.cloud.flush(); await read(a); assert.equal(text(a), 'second', 'the cloud takes the change');
  put(a, 'third', time + 1); await a.store.cloud.flush(); await read(b);
  at(time - HOUR, () => b.store.delete('task', 'local:one')); await b.store.cloud.flush(); await read(a);
  assert.equal(text(a), undefined, 'the cloud takes the removal');
  // Made again on the second computer before the first one's own word about the removal arrives.
  put(b, 'again', time - HOUR); await b.store.cloud.flush(); await a.store.cloud.flush(); await read(a); await read(b);
  assert.equal(text(a), 'again'); assert.equal(text(b), 'again', 'the first computer does not remove it a second time');
  await a.store.cloud.close(); await b.store.cloud.close(); a.store.close(); b.store.close();
});
