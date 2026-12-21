import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { LinkedMemory, mergeNotes } from '../src/linked-memory.js';
import { VaultCopies } from '../src/vault-copies.js';
import { Peers } from '../src/peers.js';
import { uploadedOf } from '../src/turso.js';
import { temporary } from './helpers.js';

const COPY = { by: 'Rex Desk', why: 'Copied from the old memory' };
// A desk with many vault copies, notes of every other kind, and the copies that must stay.
function desk(count = 450) {
  const store = new Store(temporary('vault-copies')), linked = new LinkedMemory(store), fake = { store, linked, closed: false };
  store.mergeNote = mergeNotes;
  for (let n = 0; n < count; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Vault text ${n}. See [[Page ${(n + 1) % count}]].`, source: 'vault' }, COPY);
  linked.save({ layer: 'user', name: 'Page 7', body: 'I changed this one.', source: 'vault', status: 'confirmed' }, { by: 'person' });
  // Changed by an agent, then copied over again: the earlier version still says an agent wrote it.
  linked.save({ layer: 'user', name: 'Page 8', body: 'An agent wrote this.', source: 'vault' }, { by: 'Shop agent' }); linked.save({ layer: 'user', name: 'Page 8', body: 'Copied again.', source: 'vault' }, COPY);
  linked.save({ layer: 'agent', scope: 'a-shop', name: 'My plan', body: 'Follow [[Page 20]].' }, { by: 'Shop agent' });
  linked.save({ layer: 'agent', scope: 'a-shop', name: 'A lesson', body: 'Test first.', kind: 'lesson', source: 'person' });
  linked.save({ layer: 'project', scope: 'shop', name: 'A rule', body: 'Never push on Friday.', kind: 'safety', source: 'person' });
  linked.save({ layer: 'manager', scope: 'shop', name: 'Rhythm', body: 'Weekly.' });
  linked.save({ layer: 'user', name: 'Likes tea', body: 'Green tea.', source: 'person' });
  const copies = new VaultCopies(fake, { wait: 0 }), others = () => linked.notes().filter(note => note.source !== 'vault').map(note => `${note.id}|${note.version}|${note._v}`).sort();
  const names = () => linked.notes().filter(note => note.source === 'vault').map(note => note.name).sort(), texts = () => new Map(linked.notes().map(note => { const { _v, ...rest } = note; void _v; return [note.id, JSON.stringify(rest)]; }));
  return { store, linked, fake, copies, others, names, texts };
}

test('the vault copies come out after a checked backup; changed ones, linked ones and every other note stay; and all of it can be put back', async () => {
  const { store, linked, copies, others, names, texts } = desk(), before = others(), all = texts();
  assert.deepEqual([copies.status().left, copies.status().kept], [447, { changed: 2, linked: 1 }]);
  assert.equal(names().length, 450, 'looking changes nothing');
  copies.start('remove'); assert.throws(() => copies.start('remove'), /still working/); await copies.job;
  const done = copies.status();
  assert.equal(done.state, 'done', done.problem); assert.equal(done.removed, 447); assert.equal(done.left, 0);
  assert.deepEqual(names(), ['Page 20', 'Page 7', 'Page 8']); assert.deepEqual(others(), before, 'no other note was touched');
  assert.ok(statSync(done.backup).size > 0); assert.equal(path.dirname(done.backup), path.join(store.directory, 'memory-backups'));
  linked.save({ layer: 'user', name: 'Page 30', body: 'Written after the clean-up.' }, { by: 'person' });
  copies.start('restore'); await copies.job;
  assert.equal(copies.status().state, 'restored'); assert.equal(copies.status().restored, 446);
  const back = texts(); assert.equal(back.size, all.size);
  for (const [id, text] of all) if (!id.endsWith(':page-30')) assert.equal(back.get(id), text, id);
  assert.equal(linked.notes().find(note => note.name === 'Page 30').body, 'Written after the clean-up.', 'a newer note is never written over');
});

test('stopped halfway it says so, goes on later with its first backup, and that backup holds everything', async () => {
  const { store, linked, copies, others, names, texts, fake } = desk(), before = others(), all = texts();
  const drop = store.deleteMany.bind(store); let batches = 0; store.deleteMany = (...args) => { drop(...args); if (++batches === 2) copies.start('stop'); };
  copies.start('remove'); await copies.job; store.deleteMany = drop;
  const half = copies.status(); assert.equal(half.state, 'stopped'); assert.ok(half.removed > 0 && half.left > 0); assert.equal(half.removed + half.left, 447); assert.equal(names().length, 450 - half.removed);
  // Between the two halves an agent links one copy: it stays.
  linked.save({ layer: 'agent', scope: 'a-shop', name: 'New link', body: 'See [[Page 449]].' });
  const again = new VaultCopies(fake, { wait: 0 }); again.start('remove'); await again.job;
  assert.equal(again.status().state, 'done'); assert.equal(again.status().removed, 446); assert.equal(again.status().backup, path.dirname(half.backup), 'both backups count, so it names their folder');
  assert.deepEqual(names(), ['Page 20', 'Page 449', 'Page 7', 'Page 8']); assert.deepEqual(others().filter(item => !item.includes('new-link')), before);
  assert.equal(readdirSync(path.join(store.directory, 'memory-backups')).length, 2);
  again.start('restore'); await again.job; const back = texts(); for (const [id, text] of all) assert.equal(back.get(id), text, id);
});

test('nothing goes when the backup does not read back, and it never starts by itself', async () => {
  const { copies, names, store } = desk(120);
  assert.equal(copies.status().state, ''); assert.throws(() => copies.start('restore'), /no backup/); assert.throws(() => copies.start('anything'), /Pick/);
  const rows = copies.rows; copies.rows = async function* (file) { let n = 0; for await (const item of rows.call(copies, file)) if (n++ !== 5) yield item; };
  const log = console.error; console.error = () => {}; try { copies.start('remove'); await copies.job; } finally { console.error = log; }
  assert.equal(copies.status().state, 'stopped'); assert.match(copies.status().problem, /did not read back/); assert.equal(names().length, 120); assert.equal(store.list('memnote').length, 125);
});

test('sync: the removal is a few statements, reaches the other computer, and old copies sent back by an older version stay out', async () => {
  const here = desk(300), there = desk(300), sent = [];
  here.store.cloud.connection = { url: 'libsql://made-up' }; Object.defineProperty(here.store.cloud, 'enabled', { get: () => true }); here.store.cloud.schedule = () => {}; here.store.cloud.enqueue = (sql, args) => sent.push({ sql, args: JSON.stringify(args) });
  here.copies.start('remove'); await here.copies.job;
  const notes = sent.filter(item => /memnote/.test(item.args)); assert.ok(notes.length <= 24, 'a few statements for hundreds of notes, not two for each note');
  const { records, shared } = uploadedOf(notes); assert.equal(records.length, 297); assert.ok(shared && records.every(item => item.deleted && item.v >= shared));
  // The other computer changed one of them; it keeps that one and sends it again.
  there.linked.save({ layer: 'user', name: 'Page 50', body: 'Changed over there.', source: 'vault' }, { by: 'person' });
  const echoed = []; there.store.cloud.removeMany = (kind, ids) => echoed.push(...ids);
  Peers.prototype.applyAll.call({ store: there.store, desk: {}, saveUpload() {}, runCommand() {} }, records, { cloud: true });
  assert.deepEqual(there.names(), ['Page 20', 'Page 50', 'Page 7', 'Page 8']); assert.equal(echoed.length, 0, 'what came from the cloud is not sent back to it');
  const old = desk(5).linked.notes().find(note => note.name === 'Page 1');
  assert.equal(here.store.applyRemote('memnote', old.id, old).changed, false); assert.equal(here.linked.get(old.id), null);
  const changed = there.linked.notes().find(note => note.name === 'Page 50'); assert.equal(here.store.applyRemote('memnote', changed.id, changed).changed, true, 'a changed one still comes in');
});

test('a second removal later keeps the first backup too, and putting back returns the notes of both; odd line breaks in a note do no harm', async () => {
  const { linked, copies, names, texts } = desk(60);
  linked.save({ layer: 'user', name: 'Pasted', body: 'One\u2028two\u2029three\u0085four', source: 'vault' }, COPY); const all = texts();
  copies.start('remove'); await copies.job; assert.equal(copies.status().state, 'done', copies.status().problem); assert.deepEqual(names(), ['Page 20', 'Page 7', 'Page 8']);
  linked.save({ layer: 'agent', scope: 'a-shop', name: 'My plan', body: 'No link any more.' }, { by: 'Shop agent' });
  assert.equal(copies.status().left, 1); copies.start('remove'); await copies.job; assert.deepEqual(names(), ['Page 7', 'Page 8']); assert.equal(copies.status().removed, 59);
  copies.start('restore'); await copies.job; assert.equal(copies.status().restored, 59);
  const back = texts(); for (const [id, text] of all) if (!id.endsWith(':my-plan')) assert.equal(back.get(id), text, id);
});

test('sync: a copy linked only from a note that never leaves this computer stays; a removal and a put-back in one packet end as put back', () => {
  const { store, linked, names } = desk(30), apply = changes => Peers.prototype.applyAll.call({ store, desk: {}, saveUpload() {}, runCommand() {} }, changes, { cloud: true });
  const gone = note => ({ kind: 'memnote', id: note.id, value: null, deleted: true, v: 'z' }), find = name => linked.notes().find(note => note.name === name);
  linked.save({ layer: 'agent', scope: 'a-private', name: 'Secret plan', body: 'Uses [[Page 12]].' });
  const page = find('Page 3'); apply([gone(find('Page 12')), gone(find('Page 13')), gone(page), { kind: 'memnote', id: page.id, value: { ...page, _v: store.stamp() }, deleted: false }]);
  assert.ok(names().includes('Page 12')); assert.ok(!names().includes('Page 13')); assert.ok(names().includes('Page 3'));
});

test('catching up at start does not bring removed copies back, keeps what must stay, and what this computer did stays on it', async () => {
  const { store, linked, copies, names } = desk(20), cloud = store.cloud, old = linked.notes().find(note => note.name === 'Page 5'), written = [];
  const enqueue = cloud.enqueue; cloud.enqueue = (sql, args) => written.push(JSON.stringify(args)); Object.defineProperty(cloud, 'enabled', { get: () => true, configurable: true }); cloud.schedule = () => {};
  copies.start('remove'); await copies.job; cloud.enqueue = enqueue; assert.ok(!written.some(item => item.includes('vaultcopies')), 'the state and the backup path are not sent');
  const kept = names(); assert.deepEqual(kept, ['Page 20', 'Page 7', 'Page 8'].filter(name => kept.includes(name)));
  // The cloud still holds an old copy, and lacks one that must stay here.
  const rows = store.db.prepare('SELECT kind,id,value FROM records').all().filter(row => !row.id.endsWith(':page-7') && row.kind !== 'vaultcopies');
  cloud.flush = async () => {}; cloud.state = 'connected'; cloud.status = () => ({ pending: 0 }); cloud.cloudRecords = async () => [...rows, { kind: 'memnote', id: old.id, value: JSON.stringify(old) }];
  const result = await cloud.pullLatest(); assert.equal(result.pulled, true, result.reason); assert.deepEqual(names(), kept); assert.equal(copies.status().state, 'done');
});

test('what arrives while catching up at start counts at once: a copy that a new note links to, or that a person changed before, stays', async () => {
  const { store, linked, copies, names } = desk(30), cloud = store.cloud; await copies.load(); assert.equal(copies.status().left, 27);
  const find = name => linked.notes().find(note => note.name === name), row = (kind, value) => ({ kind, id: value.id, value: JSON.stringify(value) }), a = find('Page 14'), b = find('Page 15'), c = find('Page 16');
  const link = { ...find('My plan'), id: 'agent:a-far:far-plan', scope: 'a-far', name: 'Far plan', body: 'See [[Page 14]] and [[Page 16]].' };
  // The cloud lacks page 16, so catching up would drop it, but the note arriving with it links to it.
  const rows = [...store.db.prepare('SELECT kind,id,value FROM records').all().filter(item => item.id !== c.id), row('memnote', link), row('memversion', { id: `${b.id}|old`, noteId: b.id, body: 'Mine', by: 'person', at: b.updatedAt, replacedAt: b.updatedAt })];
  cloud.flush = async () => {}; cloud.state = 'connected'; cloud.status = () => ({ pending: 0 }); cloud.cloudRecords = async () => rows;
  assert.equal((await cloud.pullLatest()).pulled, true); assert.ok(names().includes(c.name)); assert.ok(linked.links().back.get(a.id).includes(link.id), 'the links between notes are fresh too');
  assert.deepEqual(copies.status().kept, { changed: 3, linked: 3 }); copies.start('remove'); await copies.job;
  assert.deepEqual(names(), ['Page 14', 'Page 15', 'Page 16', 'Page 20', 'Page 7', 'Page 8']);
});

test('three computers: one that never pressed the button, and a new one, do not take in copies an older version sends again; putting back reaches both', async () => {
  const here = desk(30), third = desk(30), apply = (store, changes) => Peers.prototype.applyAll.call({ store, desk: {}, saveUpload() {}, runCommand() {} }, changes, { cloud: true });
  const mark = () => ({ kind: 'memgone', id: 'vault', value: here.store.get('memgone', 'vault'), deleted: false }), before = here.linked.notes().filter(note => note.source === 'vault');
  here.copies.start('remove'); await here.copies.job; const kept = here.names();
  apply(third.store, [mark(), ...before.filter(note => !here.linked.get(note.id)).map(note => ({ kind: 'memnote', id: note.id, value: null, deleted: true, v: 'z' }))]); assert.deepEqual(third.names(), kept);
  // An older version finds its copies gone and copies the vault again.
  await new Promise(resolve => { setTimeout(resolve, 5); });
  const again = desk(30).linked.notes().filter(note => note.source === 'vault' && !here.linked.get(note.id)); assert.ok(again.length > 20);
  apply(third.store, again.map(note => ({ kind: 'memnote', id: note.id, value: note, deleted: false }))); assert.deepEqual(third.names(), kept, 'they stay out of the third computer');
  const cloud = third.store.cloud; cloud.flush = async () => {}; cloud.state = 'connected'; cloud.status = () => ({ pending: 0 });
  const rows = [...third.store.db.prepare('SELECT kind,id,value FROM records').all(), ...again.map(note => ({ kind: 'memnote', id: note.id, value: JSON.stringify(note) }))];
  cloud.cloudRecords = async () => rows; assert.equal((await cloud.pullLatest()).pulled, true); assert.deepEqual(third.names(), kept, 'nor when it catches up at start');
  const fresh = new Store(temporary('new-computer')), names = () => new LinkedMemory(fresh).notes().filter(note => note.source === 'vault').map(note => note.name).sort();
  Object.assign(fresh.cloud, { connection: { url: 'libsql://made-up' }, cloudRecords: async () => rows.filter(row => row.kind.startsWith('mem') || row.kind === 'secret').filter(row => row.kind !== 'secret'), cloudEvents: async () => [], adoptIdentity: async () => ({}) });
  await fresh.cloud.restoreIfAvailable(); assert.deepEqual(names(), kept, 'a new computer gets only what stayed');
  here.copies.start('restore'); await here.copies.job;
  apply(third.store, [mark(), ...here.linked.notes().filter(note => note.source === 'vault').map(note => ({ kind: 'memnote', id: note.id, value: note, deleted: false }))]);
  assert.equal(third.names().length, before.length, 'put back on one computer, they come back on the other');
});

test('a copy that is sent again comes in when a person changed it before, on either side of a merge, or when another note links to it', async () => {
  const here = desk(30), find = (where, name) => where.linked.notes().find(note => note.name === name), row = (kind, value) => ({ kind, id: value.id, value: JSON.stringify(value) });
  const cloudOf = (store, rows) => Object.assign(store.cloud, { flush: async () => {}, state: 'connected', status: () => ({ pending: 0 }), cloudRecords: async () => rows });
  here.copies.start('remove'); await here.copies.job; const kept = here.names(); await new Promise(resolve => { setTimeout(resolve, 5); });
  // Two computers changed page 3 (one of them the person) and it was merged; page 5 is linked from a project note; page 6 is only copied again.
  const far = desk(30), base = find(far, 'Page 3'); far.linked.save({ layer: 'user', name: 'Page 3', body: 'Mine, here.', source: 'vault' }, { by: 'person' });
  far.store.applyRemote('memnote', base.id, { ...base, body: 'Copied elsewhere.', version: 'other', lineage: [base.version], _v: far.store.stamp() });
  far.linked.save({ layer: 'project', scope: 'shop', name: 'Far rule', body: 'See [[Page 5]].' });
  const merged = find(far, 'Page 3'), linking = find(far, 'Far rule'), versions = far.store.list('memversion').filter(item => item.noteId === merged.id);
  assert.equal(merged.by, 'merge'); assert.ok(versions.some(item => item.by === 'person'));
  const notes = [merged, find(far, 'Page 5'), find(far, 'Page 6')], expected = [...kept, 'Page 3', 'Page 5'].sort(), mark = here.store.get('memgone', 'vault');
  const base0 = here.store.db.prepare('SELECT kind,id,value FROM records').all().filter(item => item.kind !== 'vaultcopies'), rows = [...notes.map(note => row('memnote', note)), ...base0, row('memnote', linking), ...versions.map(item => row('memversion', item))];
  // The computer that took them out, and one that only heard of it: running, the copies come before what speaks for them.
  const heard = desk(30), changes = [...notes.map(note => ({ kind: 'memnote', id: note.id, value: note })), { kind: 'memnote', id: linking.id, value: linking }, ...versions.map(item => ({ kind: 'memversion', id: item.id, value: item }))], apply = (store, list) => Peers.prototype.applyAll.call({ store, desk: {}, saveUpload() {}, runCommand() {} }, list, { cloud: true });
  apply(heard.store, [{ kind: 'memgone', id: 'vault', value: mark }, ...heard.linked.notes().filter(note => note.source === 'vault' && !kept.includes(note.name)).map(note => ({ kind: 'memnote', id: note.id, value: null, deleted: true, v: 'z' }))]); assert.deepEqual(heard.names(), kept);
  apply(heard.store, changes); assert.deepEqual(heard.names(), expected, 'while running');
  // Catching up at start, on the one that took them out.
  cloudOf(here.store, rows); assert.equal((await here.store.cloud.pullLatest()).pulled, true); assert.deepEqual(here.names(), expected, 'catching up at start');
  assert.equal((await here.store.cloud.pullLatest()).pulled, true); assert.deepEqual(here.names(), expected, 'and at the next start');
  // A new computer.
  const fresh = new Store(temporary('new-computer-kept')); cloudOf(fresh, rows.filter(item => item.kind.startsWith('mem'))); Object.assign(fresh.cloud, { connection: { url: 'libsql://made-up' }, cloudEvents: async () => [], adoptIdentity: async () => ({}) });
  await fresh.cloud.restoreIfAvailable(); assert.deepEqual(new LinkedMemory(fresh).notes().filter(note => note.source === 'vault').map(note => note.name).sort(), expected, 'a new computer');
});

test('a computer that took the copies out before there was a shared record tells the others only after it heard what they did', async () => {
  const { store, copies } = desk(10), { cloud } = store; copies.start('remove'); await copies.job; store.delete('memgone', 'vault');
  Object.defineProperty(cloud, 'enabled', { get: () => true, configurable: true }); cloud.schedule = () => {}; cloud.enqueue = () => {};
  await copies.look(); assert.ok(!copies.mark(), 'not before the first catch-up');
  const rows = store.db.prepare('SELECT kind,id,value FROM records').all().filter(row => row.kind !== 'vaultcopies'), back = { kind: 'memgone', id: 'vault', value: JSON.stringify({ id: 'vault', removed: false, _v: store.stamp() }) };
  Object.assign(cloud, { flush: async () => {}, state: 'connected', status: () => ({ pending: 0 }), cloudRecords: async () => [...rows, back] });
  assert.equal((await cloud.pullLatest()).pulled, true); await copies.look(); assert.equal(copies.mark().removed, false, 'a put-back elsewhere stands');
  store.delete('memgone', 'vault'); await copies.look(); assert.equal(copies.mark().removed, true, 'nobody said anything: now it tells them');
});
