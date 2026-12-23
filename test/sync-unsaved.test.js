// What the other computer sent and could not be saved here (a full disk, a locked database, damaged data). All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Store, savesLater } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { Notifier } from '../src/notify.js';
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
// A table of this computer refuses the change, as a number that is already taken does.
function clash(store) {
  const queue = store.cloud.queue; queue.note = () => { throw Object.assign(new Error('UNIQUE constraint failed: cloud_queue.sequence'), { code: 'ERR_SQLITE_ERROR', errcode: 1555 }); };
  return () => { delete queue.note; };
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

const MIN = 60000, told = store => store.events('', { visible: false, limit: 500 }).filter(event => /your other computers/i.test(event.message || '')).map(event => event.message);
const stuck = [['the disk is full', fullDisk, /drive \w: is full|disk is full/], ['the database is locked', lock, /virus scanner or a backup/], ['its own table is in the way', clash, /the Rex Desk database does not take them\. If this stays, restart Rex Desk\./]];
for (const [name, stop, why] of stuck) test(`saving that keeps failing while ${name} is said once in plain words, and once when it works again`, async t => {
  const { a, b } = await twoComputers(t), clock = t.mock.method(Date, 'now'), start = Date.now(), printed = t.mock.method(console, 'error', () => {}); let at = start; clock.mock.mockImplementation(() => at);
  a.store.put('pin', 'big', { id: 'big', text: 'x'.repeat(60000) }); await a.store.cloud.flush(); await b.store.cloud.flush();
  const free = stop(b.store), lines = () => [...told(b.store), ...printed.mock.calls.map(call => String(call.arguments[0])).filter(line => /your other computers/.test(line))];
  for (at = start; at < start + 4 * MIN; at += MIN) assert.equal(await b.peers.pullTurso(), false);
  assert.deepEqual(lines(), [], 'a short one is not worth a message');
  for (; at < start + 30 * MIN; at += MIN) await b.peers.pullTurso();
  assert.equal(new Set(lines().map(line => line.replace(/^\S+Z /, '').replaceAll('**', ''))).size, 1); assert.ok(told(b.store).length <= 1 && printed.mock.calls.filter(call => /your other computers/.test(call.arguments[0])).length <= 1); assert.match(lines()[0], why);
  free(); at += MIN; assert.equal(await b.peers.pullTurso(), true); at += MIN; await b.peers.pullTurso();
  assert.equal(b.store.get('pin', 'big').text.length, 60000);
  const said = told(b.store); assert.equal(said.length, 2, said.join('\n')); assert.match(said[0], /not been coming in since .*cannot save them/); assert.match(said[1], /Saving works again/);
});

test('small changes that still fit do not hide that a big one cannot be saved', async t => {
  const store = new Store(temporary('unsaved-small')), { peers } = deskOf(store), full = () => Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); t.after(() => store.close());
  const notice = peers.unsavedNotice, start = Date.now();
  for (let at = start; at <= start + 6 * MIN; at += MIN) { notice.failed('shared', full(), at); notice.saved('chat', at, at); }
  assert.equal(told(store).length, 1); notice.saved('shared', start + 6 * MIN, start + 7 * MIN); assert.equal(told(store).length, 1, 'a read that began before the last failure does not end it');
  notice.saved('shared', start + 7 * MIN, start + 7 * MIN + 1); assert.equal(told(store).length, 2);
  for (const at of [20, 60, 100]) notice.failed('shared', full(), start + at * MIN); assert.equal(told(store).length, 2, 'single failures far apart are not one stretch');
});

test('a stretch that was told goes on after a restart, and only on this computer', async t => {
  const directory = temporary('unsaved-restart'), full = Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }), start = Date.now(); let store = new Store(directory);
  for (const at of [0, 5]) deskNotice(store).failed('shared', full, start + at * MIN); assert.equal(told(store).length, 1);
  store.close(); store = new Store(directory); t.after(() => store.close());
  for (const at of [6, 12]) deskNotice(store).failed('shared', full, start + at * MIN); assert.equal(told(store).length, 1);
  deskNotice(store).saved('shared', start + 60 * MIN, start + 60 * MIN); assert.equal(told(store).length, 2);
  store.put('meta', 'sync-unsaved', { node: 'other', since: start, parts: ['shared'] }); notices.delete(store); deskNotice(store).saved('shared', start + 61 * MIN, start + 61 * MIN); assert.equal(told(store).length, 2);
});
const notices = new Map(), deskNotice = store => notices.get(store) || (notices.set(store, deskOf(store).peers.unsavedNotice), notices.get(store));

test('the line goes to the chat of the main agent when there is one', () => {
  const store = new Store(temporary('unsaved-main')); store.put('run', 'main-1', { id: 'main-1', role: 'coordinator', main: true });
  assert.equal(Desk.prototype.tellMain.call({ store }, 'Hello', { syncUnsaved: true }), true);
  assert.deepEqual(store.events('main-1', { visible: true }).map(event => [event.kind, event.text]), [['message', 'Hello']]); store.close();
});

const locked = () => Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 }), noRoom = () => Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
const HOUR = 60 * MIN, ended = store => told(store).filter(line => /Saving works again/.test(line)), begun = store => told(store).filter(line => /not been coming in/.test(line));
const fresh = (t, name) => { t.mock.method(console, 'error', () => {}); const store = new Store(temporary(name)), desk = deskOf(store); t.after(() => { if (!store.closed) store.close(); }); return { store, ...desk, notice: desk.peers.unsavedNotice }; };
const fileError = (code, syscall, file) => Object.assign(new Error(`${code}: made-up reason, ${syscall}${file ? ` '${file}'` : ''}`), { code, syscall, errno: -1, ...(file ? { path: file } : {}) });
const whole = (since, end) => `**New changes (tasks, group chats, agents) from your other computers have not been coming in since ${new Date(since).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}**, because this computer cannot save ${end} Nothing is lost: Rex Desk keeps trying by itself, and they come in once saving works.`;
const letter = process.platform === 'win32';
const FILE = 'a file that comes with them: ', PRIVATE = letter ? 'E:\\People\\Sokha Example\\secret plan.docx' : '/people/Sokha Example/secret plan.docx';
for (const [name, error, end] of [
  ['refused', () => fileError('EPERM', 'open', PRIVATE), `${FILE}another program has the file open, or Windows does not let Rex Desk change it. Close programs that may use it, like a virus scanner or a backup.`],
  ['on a full drive', () => fileError('ENOSPC', 'mkdir', PRIVATE), `${FILE}${letter ? 'drive E:' : 'the disk'} is full. Free some space, for example empty the Recycle Bin.`],
  ['on a drive that is gone', () => fileError('ENOENT', 'open', PRIVATE), `${FILE}${letter ? 'drive E:' : 'the disk'} or the folder for it cannot be reached. Check that the drive is connected.`],
  ['failing in a new way', () => fileError('EMFILE', 'open', PRIVATE), `${FILE}the file cannot be saved. If this stays, restart Rex Desk.`],
  ['not the cause at all', () => fileError('ENOENT', `spawn ${PRIVATE}`, PRIVATE), 'them: something on this computer stopped it. If this stays, restart Rex Desk.']
]) test(`a file that is ${name} gets its own words, without its path or a name in it`, t => {
  const { store, notice } = fresh(t, 'unsaved-file'), start = Date.now();
  for (const at of [0, 5]) notice.failed('shared', error(), start + at * MIN);
  assert.deepEqual(told(store), [whole(start, end)]);
});

test('a full drive is named by what is on it: the files or the database', t => {
  const { store, notice } = fresh(t, 'unsaved-drive'), start = Date.now(), files = letter ? 'E:\\Files' : '/files';
  store.filesFolder = () => files; notice.free = folder => folder === files ? 0 : 1e12;
  for (const at of [0, 5]) notice.failed('shared', fileError('ENOSPC', 'write'), start + at * MIN);
  assert.deepEqual(told(store), [whole(start, `${FILE}${letter ? 'drive E:' : 'the disk'} is full. Free some space, for example empty the Recycle Bin.`)]);
  notice.failed('shared', noRoom(), start + 6 * MIN); const own = letter ? `drive ${path.resolve(store.directory)[0].toUpperCase()}:` : 'the disk';
  assert.equal(told(store)[1], whole(start, `them: ${own} is full. Free some space, for example empty the Recycle Bin.`));
});

test('saving that fails 5 minutes and works 1, for 4 hours, is one line and its end; a new reason, or 6 hours later, is a new one', t => {
  const { store, notice } = fresh(t, 'unsaved-flood'), start = Date.now(); let at = start;
  const round = error => { for (let step = 0; step < 5; step++, at += MIN) notice.failed('shared', error(), at); notice.failed('shared', error(), at - 1000); notice.saved('shared', at, at); at += MIN; };
  while (at < start + 4 * HOUR) round(locked);
  assert.deepEqual([begun(store).length, ended(store).length], [1, 1], told(store).join('\n'));
  round(noRoom); assert.deepEqual([begun(store).length, ended(store).length], [2, 2]); assert.match(begun(store)[1], /is full/);
  round(locked); round(noRoom); assert.equal(begun(store).length, 2, 'two reasons in turn are not new each time');
  at = start + 6.2 * HOUR; round(locked); round(locked); assert.deepEqual([begun(store).length, ended(store).length], [3, 3]);
});

const packet = (id, stamp) => Array.from({ length: 3 }, (_, at) => ({ kind: 'pin', id: `${id}-${at}`, v: stamp, value: { id: `${id}-${at}`, text: id, _v: stamp } }));
function copying(t, name) {
  const made = fresh(t, name), start = Date.now(), apply = made.peers.applyPacket.bind(made.peers); let at = start; t.mock.method(Date, 'now', () => at);
  made.peers.applyPacket = (changes, options) => { if (made.fail) throw made.fail(); return apply(changes, options); };
  const send = async (id, error = null) => { made.fail = error; await made.peers.applyAll(packet(id, `${start.toString(36).padStart(9, '0')}.0000.other`)).catch(() => {}); await new Promise(resolve => { setImmediate(resolve); }); };
  return { ...made, start, send, go: minutes => { at = start + minutes * MIN; } };
}
test('two short locks far into a long first copy are no alarm', async t => {
  const { store, send, go } = copying(t, 'unsaved-long');
  await send('page-0', locked);
  for (let page = 0; page < 160; page++) { go(page / 32); await send(`page-${page}`); }
  go(5); await send('page-160', locked); assert.deepEqual(told(store), []);
  go(6); await send('page-160'); assert.deepEqual(told(store), []);
});
test('one big record that keeps failing is told, also while other pages are saved', async t => {
  const { store, send, go, peers } = copying(t, 'unsaved-big');
  for (let minute = 0; minute < 8; minute++) { go(minute); await send(`page-${minute}`); await send('big', noRoom); }
  assert.equal(begun(store).length, 1); go(9); await send('page-9'); assert.equal(ended(store).length, 0);
  go(10); await send('big'); assert.equal(store.get('pin', 'big-2').text, 'big'); assert.equal(ended(store).length, 1); assert.equal(peers.unsavedNotice.waits.size, 0);
});

test('"works again" waits for what failed, not for the other computer to go off', t => {
  const { store, notice, peers } = fresh(t, 'unsaved-off'), start = Date.now(); peers.save({ peers: [{ id: 'laptop', name: 'Laptop', url: 'http://example.invalid' }] });
  for (const at of [0, 5]) notice.failed('laptop', locked(), start + at * MIN); assert.equal(begun(store).length, 1);
  for (const at of [6, 30, 300]) notice.saved('shared', start + at * MIN, start + at * MIN); assert.equal(ended(store).length, 0, 'the laptop is only off');
  notice.saved('laptop', start + 301 * MIN, start + 301 * MIN); assert.equal(ended(store).length, 1);
  for (const at of [700, 705]) notice.failed('laptop', locked(), start + at * MIN); assert.equal(begun(store).length, 2);
  peers.save({ peers: [] }); for (const at of [730, 731]) notice.saved('shared', start + at * MIN, start + at * MIN); assert.equal(ended(store).length, 1, 'taken off the list: it ends without a line');
  assert.equal(store.get('meta', 'sync-unsaved').open, null);
});

test('when the line cannot be saved either, a Windows notice says it, once, also with the window in front', t => {
  const { store, notice, peers } = fresh(t, 'unsaved-toast'), shown = [], start = Date.now(); store.db.exec('PRAGMA busy_timeout=20');
  peers.desk.notifier = new Notifier(store, { show: (title, body) => { shown.push(`${title}. ${body}`); }, focused: () => true });
  const free = lock(store); for (let at = 0; at <= 30; at++) notice.failed('shared', locked(), start + at * MIN);
  assert.deepEqual(shown, ['Changes from your other computers are not coming in. This computer cannot save them: another program, like a virus scanner or a backup, keeps the Rex Desk database locked. Close it or let it finish. Nothing is lost.']);
  assert.deepEqual(told(store), []); free();
  notice.saved('shared', start + 31 * MIN, start + 31 * MIN); assert.deepEqual([begun(store).length, ended(store).length], [1, 1]); assert.equal(shown.length, 1);
});
