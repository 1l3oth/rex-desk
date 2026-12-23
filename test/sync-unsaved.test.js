// What the other computer sent and could not be saved here (a full disk, a locked database, damaged data). All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Store, savesLater } from '../src/store.js';
import { Peers } from '../src/peers.js';
import { TursoSync } from '../src/turso.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';

const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const deskOf = (store, delivered = []) => ({ store, delivered, peers: new Peers({ store, specialists: { list: () => [], status: () => ({}) }, rooms: { tasksIn: () => [], async deliver(room, message) { delivered.push(message.id); } }, vaultCopies: null }) });

async function twoComputers(t) {
  const hub = fakeTurso(), folders = [temporary('unsaved-a'), temporary('unsaved-b')];
  const open = async directory => {
    const store = new Store(directory); store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 1000 });
    if (directory === folders[0]) await store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' }); else await store.cloud.open();
    t.after(async () => { await store.cloud.close?.(); if (!store.closed) store.close(); });
    return deskOf(store);
  };
  const a = await open(folders[0]); await a.store.cloud.flush();
  for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  const b = await open(folders[1]); b.store.db.exec('PRAGMA busy_timeout=20');
  const chat = (uid, value, at) => hub.remote.prepare('INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,0)')
    .run(a.store.cloud.workspace, uid, 'run-1', 'agent-text', 1, value, new Date(at).toISOString(), a.store.stamp(), a.store.nodeId);
  return { hub, a, b, chat, again: () => open(folders[1]) };
}
// Another program holds the database, as a virus scanner or a backup does.
function lock(store) { const other = new DatabaseSync(path.join(store.directory, 'desk.sqlite')); other.exec('BEGIN IMMEDIATE'); return () => { other.exec('ROLLBACK'); other.close(); }; }
// SQLite's own "database or disk is full".
function fullDisk(store) {
  const pages = store.db.prepare('PRAGMA page_count').get().page_count; store.db.exec(`PRAGMA max_page_count=${pages + 2}`);
  return () => store.db.exec('PRAGMA max_page_count=1000000');
}
const logged = store => store.events('', { visible: false, limit: 500 }).filter(event => event.kind === 'error' && /damaged/.test(event.message));

for (const [name, stop] of [['the disk is full', fullDisk], ['the database is locked', lock]]) test(`a record that cannot be saved while ${name} is read again and is there after`, async t => {
  const { a, b } = await twoComputers(t), long = 'x'.repeat(60000);
  a.store.put('room', 'r', { id: 'r', name: 'Team', members: ['dara'] }); b.store.put('specialist', 'dara', { id: 'dara', name: 'Dara' });
  for (const id of ['one', 'two', 'three']) a.store.put('pin', id, { id, text: `${id} ${long}` });
  a.store.put('roommsg', 'm1', { id: 'm1', roomId: 'r', to: ['dara'], text: 'hello', at: new Date().toISOString() });
  await a.store.cloud.flush();
  const free = stop(b.store);
  assert.equal(await b.peers.pullTurso(), false); assert.equal(await b.peers.pullTurso(), false);
  assert.equal(b.store.get('pin', 'three'), undefined, 'it could not be saved');
  assert.equal(b.peers.settings().tursoAt || 0, 0, 'the read position has not moved');
  free();
  a.store.put('pin', 'two', { id: 'two', text: 'changed there meanwhile' }); await a.store.cloud.flush();
  b.store.put('pin', 'three', { id: 'three', text: 'changed here meanwhile' });
  assert.equal(await b.peers.pullTurso(), true); await b.peers.pullTurso();
  assert.equal(b.store.get('pin', 'one')?.text, `one ${long}`);
  assert.equal(b.store.get('pin', 'two').text, 'changed there meanwhile'); assert.equal(b.store.get('pin', 'three').text, 'changed here meanwhile');
  assert.deepEqual(b.delivered, ['m1'], 'the room message is handed over, once');
  assert.ok(b.peers.settings().tursoAt > 0); assert.deepEqual(logged(b.store), [], 'nothing was damaged');
});

test('chat messages that cannot be saved are read again, each once', async t => {
  const { b, chat } = await twoComputers(t), at = Date.now() - 5000;
  chat('c1', JSON.stringify({ text: 'first' }), at); chat('c2', JSON.stringify({ text: 'second' }), at + 1);
  const free = lock(b.store);
  await assert.rejects(b.peers.pullChats()); free();
  assert.equal(b.peers.settings().chatAt || '', '');
  await b.peers.pullChats(); await b.peers.pullChats();
  assert.deepEqual(b.store.events('run-1').map(event => event.text), ['first', 'second']);
});

test('one damaged record or message is left out and logged once; all the others come in', async t => {
  const { hub, a, b, chat, again } = await twoComputers(t), at = Date.now() - 5000;
  for (const id of ['one', 'bad', 'two', 'odd']) a.store.put('pin', id, { id, text: id });
  a.store.put('roommsg', 'm-odd', { id: 'm-odd', roomId: 'r', to: 'dara', text: { not: 'words' }, at: '' });
  await a.store.cloud.flush();
  const spoil = (id, value) => hub.remote.prepare('UPDATE rex_shared SET value=? WHERE id=?').run(value, id);
  spoil('bad', '{"id":"bad","text":'); spoil('odd', '"only words"');
  chat('c1', JSON.stringify({ text: 'first' }), at); chat('c-bad', '{"text":', at + 1); chat('c2', JSON.stringify({ text: 'second' }), at + 2);
  for (let look = 0; look < 3; look++) { assert.equal(await b.peers.pullTurso(), true); await b.peers.pullChats(); }
  assert.ok(b.store.get('pin', 'one') && b.store.get('pin', 'two')); assert.equal(b.store.get('pin', 'bad'), undefined); assert.equal(b.store.get('pin', 'odd'), undefined);
  assert.ok(b.peers.settings().tursoAt > 0, 'the read position moves on');
  assert.deepEqual(b.store.events('run-1').map(event => event.text), ['first', 'second'], 'and the chat still opens');
  assert.equal(logged(b.store).length, 3, logged(b.store).map(event => event.message).join('\n'));
  await b.store.cloud.close?.(); b.store.close(); const later = await again(); later.peers.save({ tursoAt: 0, tursoSettled: '', chatAt: '', chatNode: '' });
  await later.peers.pullTurso(); await later.peers.pullChats();
  assert.equal(logged(later.store).length, 3, 'not again after a restart');
  a.store.put('pin', 'bad', { id: 'bad', text: 'whole again' }); await a.store.cloud.flush(); await later.peers.pullTurso();
  assert.equal(later.store.get('pin', 'bad')?.text, 'whole again', 'a repaired one comes in');
});

test('a message that is saved while something after it fails is still handed over', async t => {
  const store = new Store(temporary('unsaved-after')), { peers, delivered } = deskOf(store); t.after(() => store.close());
  store.put('specialist', 'dara', { id: 'dara', name: 'Dara', node: store.nodeId }); store.put('room', 'r', { id: 'r', name: 'Team', members: ['dara'] });
  let once = true; store.on('change', ({ id }) => { if (id === 'm1' && once) { once = false; throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); } });
  const v = `${Date.now().toString(36).padStart(9, '0')}.0001.other`, message = { kind: 'roommsg', id: 'm1', v, value: { id: 'm1', node: 'other', _v: v, roomId: 'r', to: ['dara'], text: 'hello', at: new Date().toISOString() } };
  await peers.applyAll([message]).catch(() => {}); await peers.applyAll([message]);
  assert.deepEqual(delivered, ['m1']);
});

test('while saving fails the cloud is read less and less often, the desk answers, and a note that failed is looked for again', async t => {
  const { a, b, chat } = await twoComputers(t), looks = { shared: 0, chat: 0 };
  a.store.put('pin', 'one', { id: 'one', text: 'one' }); await a.store.cloud.flush(); chat('c1', JSON.stringify({ text: 'first' }), Date.now());
  for (const [part, name] of [['shared', 'pullShared'], ['chat', 'pullChat']]) { const read = b.store.cloud[name].bind(b.store.cloud); b.store.cloud[name] = (...input) => { looks[part]++; return read(...input); }; }
  const free = lock(b.store), v = a.store.stamp();
  b.peers.onSync(a.store.encrypt(JSON.stringify({ w: b.store.cloud.workspace, n: a.store.nodeId, chat: v, shared: v, rows: [{ uid: 'c9', run_id: 'run-1', kind: 'agent-text', visible: 1, value: '{"text":"noted"}', created_at: new Date().toISOString(), v, deleted: 0 }], records: [{ kind: 'pin', id: 'nine', v, value: { id: 'nine', _v: v } }] })));
  await pause(50); assert.deepEqual(Object.keys(b.peers.due).sort(), ['chat', 'shared'], 'both are looked for again');
  let longest = 0, last = performance.now(); const timer = setInterval(() => { const when = performance.now(); longest = Math.max(longest, when - last); last = when; }, 10);
  b.peers.start();
  try {
    await pause(6500);
    assert.ok(looks.shared >= 2 && looks.shared <= 4, `${looks.shared} looks at the records in 6.5 s`); assert.ok(looks.chat >= 2 && looks.chat <= 4, `${looks.chat} looks at the chats in 6.5 s`);
    assert.ok(longest < 1000, `the desk did not answer for ${Math.round(longest)} ms`);
    free();
    for (let i = 0; i < 200 && !(b.store.get('pin', 'one') && b.store.events('run-1').length); i++) await pause(50);
    assert.ok(b.store.get('pin', 'one')); assert.equal(b.store.events('run-1')[0]?.text, 'first', 'and it all comes in once saving works');
  } finally { clearInterval(timer); b.peers.stop(); await pause(100); }
});

const stampOf = step => `${Date.now().toString(36).padStart(9, '0')}.000${step}.other`;
// The upload queue here already has a line under the number the next change gets.
function clash(store) {
  const next = Number(store.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='cloud_outbox'").get()?.seq || 0) + 1, add = store.db.prepare("INSERT OR IGNORE INTO cloud_queue(sequence,destination) VALUES(?,'somewhere else')");
  for (let step = 0; step < 50; step++) add.run(next + step);
  return () => store.db.exec("DELETE FROM cloud_queue WHERE destination='somewhere else'");
}

test('a clash in the upload queue of this computer loses no record: the packet fails and comes again', async t => {
  const { b } = await twoComputers(t), packet = ['one', 'two'].map((id, at) => ({ kind: 'pin', id, value: { id, text: id, _v: stampOf(at + 1) } }));
  const free = clash(b.store);
  await assert.rejects(b.peers.applyAll(packet), error => error.errcode === 1555); assert.equal(b.peers.unsaved, true, 'and the next look waits a little');
  free(); await b.peers.applyAll(packet);
  assert.equal(b.store.get('pin', 'one')?.text, 'one'); assert.equal(b.store.get('pin', 'two')?.text, 'two'); assert.deepEqual(logged(b.store), []);
  assert.equal(savesLater({ code: 'ERR_SQLITE_ERROR', errcode: 2067 }), true); assert.equal(savesLater({ code: 'ERR_SQLITE_ERROR', errcode: 1299 }), false, 'a missing value is the record itself');
});

test('a damaged record or message whose line in the log cannot be written comes again', async t => {
  const { hub, a, b, chat } = await twoComputers(t);
  a.store.put('pin', 'bad', { id: 'bad', text: 'bad' }); a.store.put('pin', 'good', { id: 'good', text: 'good' }); await a.store.cloud.flush();
  hub.remote.prepare("UPDATE rex_shared SET value='{\"id\":' WHERE id='bad'").run(); chat('c-bad', '{"text":', Date.now() - 5000);
  const event = b.store.event; b.store.event = () => { throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); };
  assert.equal(await b.peers.pullTurso(), false); await assert.rejects(b.peers.pullChats());
  assert.equal(b.peers.settings().tursoAt || 0, 0, 'the read position of the records stays'); assert.equal(b.peers.settings().chatAt || '', '', 'and that of the chats');
  assert.equal(b.store.get('pin', 'good')?.text, 'good', 'a good record in the same packet is in already');
  b.store.event = event; assert.equal(await b.peers.pullTurso(), true); await b.peers.pullChats(); await b.peers.pullTurso();
  assert.equal(logged(b.store).length, 2, 'one line each'); assert.ok(b.peers.settings().tursoAt > 0);
});

test('a room message without a version that could not be saved is not taken as saved', async t => {
  const { b } = await twoComputers(t); b.store.put('specialist', 'dara', { id: 'dara', name: 'Dara', node: b.store.nodeId }); b.store.put('room', 'r', { id: 'r', name: 'Team', members: ['dara'] });
  const packet = [{ kind: 'roommsg', id: 'm1', value: { id: 'm1', node: 'other', roomId: 'r', to: ['dara'], text: 'hello', at: new Date().toISOString() } }], free = lock(b.store);
  await assert.rejects(b.peers.applyAll(packet)); assert.deepEqual(b.delivered, []);
  free(); await b.peers.applyAll(packet); assert.ok(b.store.get('roommsg', 'm1')); assert.deepEqual(b.delivered, ['m1']);
});

test('one damaged record that comes through the cloud and the direct link is logged once', async t => {
  const { b } = await twoComputers(t), v = stampOf(1), value = { id: 'm-odd', _v: v, roomId: 'r', to: ['dara'], text: 'x', at: '' };
  b.peers.desk.rooms.tasksIn = () => { throw new TypeError('text.match is not a function'); };
  await b.peers.applyAll([{ kind: 'roommsg', id: 'm-odd', v, value }], { cloud: true }); await b.peers.applyAll([{ kind: 'roommsg', id: 'm-odd', value }]);
  assert.equal(logged(b.store).length, 1);
});
