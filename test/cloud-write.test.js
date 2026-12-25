// Writing into a locked cloud copy: nothing goes up open, the computers end up the same, and only a removal that opens removes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Storage } from '../src/storage.js';
import { cloudKey, idKey, openEntry, openRecord } from '../src/cloud-lock.js';
import { lockWithRecovery, newRecoveryKey, openWithRecovery, recoveryFromLine } from '../src/cloud-key.js';
import { COPY, deleteLocked, lockCopy, nameUpThere, sealRecord, writeLocked } from './locked-cloud.js';
import { KEY, WORKSPACE, authToken, cloud, computer, lockedDesk, store2, titles, until, url } from './locked-desk.js';

const HOUR = 3600000, KINDS = ['specialist', 'task', 'pin', 'memnote', 'notice', 'config', 'room', 'roommsg', 'babysit', 'schedmsg', 'artifact', 'run'];
const says = store => store.events('run-1').map(event => event.text).sort();
const desk = store => Object.fromEntries(KINDS.map(kind => [kind, store.db.prepare('SELECT id,value FROM records WHERE kind=? ORDER BY id').all(kind).map(row => `${row.id} ${row.value}`)]));
const sync = async one => { await one.cloud.flush(); await one.pull(); one.store.applyChatEvents(await one.cloud.pullChat('')); };
// This computer goes off and comes back, as at the next start.
const restart = async (t, at, one) => { await one.close(); return computer(t, at, { directory: one.directory }); };
// The next change of this computer is later than all that both have done.
const later = (one, other) => { one.store.stampAt = Math.max(one.store.stampAt || 0, other.store.stampAt || 0, Date.now()) + 1; };
const dropGuards = ({ remote }) => { for (const { name } of remote.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all()) remote.exec(`DROP TRIGGER ${name}`); };
const count = (at, table, where = '1', ...args) => Number(at.remote.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...args).n);
const keys = { entry: cloudKey(COPY), id: idKey(COPY) };
const removalUp = (at, kind, id) => { const row = at.remote.prepare('SELECT * FROM rex_shared WHERE kind=? AND id=?').get(kind, nameUpThere({}, kind, id)); return row && openRecord(keys, 'rex_shared', WORKSPACE, row) ? Number(row.deleted) : null; };
// Everything the cloud was given or has, as one text: a word of the person may stand nowhere in it.
const seenUpThere = at => [...at.sent, ...at.given.map(value => (ArrayBuffer.isView(value) ? Buffer.from(value).toString('latin1') : String(value))), at.all().replace(/\{"type":"Buffer"[^}]*\}/g, '')].join('\n');
const inTime = async (shift, work) => { const real = Date.now; Date.now = () => real() + shift; try { return await work(); } finally { Date.now = real; } };
async function two(t, options) { const made = await lockedDesk(t, { second: true, options }); made.at.sent.length = made.at.given.length = 0; return { ...made, a: await made.reopen(made.a), b: await made.reopen(made.b) }; }

test('no word and no id of the person goes up open, from any place that sends', async t => {
  const { at, a, b } = await two(t), { store } = a, zebra = 'local:zebra';
  store.put('task', zebra, { id: zebra, title: 'Zebra task' }); store.put('memnote', 'user::zebra', { id: 'user::zebra', name: 'Zebra', body: 'Zebra note', version: 1 });
  store.put('room', 'zebra', { id: 'zebra', name: 'Zebra room' }); store.put('roommsg', 'zebra-1', { id: 'zebra-1', roomId: 'zebra', text: 'Zebra said in a room' }); store.put('config', 'zebra', { word: 'Zebra setting' });
  store.put('babysit', 'zebra', { id: 'zebra', name: 'Zebra sitter', open: [{ id: 'e', agent: 'app-agent', text: 'Zebra words' }] }); store.put('schedmsg', 'zebra', { id: 'zebra', agentId: 'app-agent', text: 'Zebra later' });
  store.putMany([1, 2, 3].map(n => ({ kind: 'memnote', id: `agent:app-agent:zebra ${n}`, value: { id: `agent:app-agent:zebra ${n}`, name: `zebra ${n}`, body: 'x', version: 1 } })));
  store.event('run-1', 'human-message', { text: 'Zebra said' }, true); store.event('run-1', 'human-message', { text: 'Zebra taken back' }, true);
  await a.cloud.flush(); assert.equal(a.cloud.status().pending, 0); await b.pull(); assert.equal(b.store.get('memnote', 'user::zebra').body, 'Zebra note');
  await a.cloud.presence('Zebra computer', { 'app-agent': { state: 'idle', doing: 'Zebra work' } }); assert.deepEqual((await b.cloud.presence('B', {})).map(row => [row.name, row.agents['app-agent'].doing]), [['Zebra computer', 'Zebra work']]);
  assert.equal(await a.cloud.claimNumber('task', zebra), 1); await a.cloud.claimTaken('task', [{ number: 7, id: 'local:1' }]); assert.deepEqual([...await a.cloud.numberOwners('task')], [[1, zebra], [7, 'local:1']]);
  store.put('task', zebra, { ...store.get('task', zebra), title: 'Zebra task, changed' }); await a.cloud.flush(); store.delete('task', zebra); store.deleteMany('memnote', [1, 2, 3].map(n => `agent:app-agent:zebra ${n}`)); store.delete('config', 'zebra');
  store.unsendEvent('run-1', store.db.prepare('SELECT max(sequence) AS n FROM events').get().n); await a.cloud.flush();
  // Clean-ups: notes of one agent, a part switched off and on, old history, a whole agent out of the cloud and back.
  a.cloud.forgetNotes('app-agent'); a.cloud.setParts({ rooms: false, chats: false }); await a.cloud.flush(); a.cloud.setParts({ rooms: true, chats: true }); await a.cloud.flush();
  store.saveConfig({ ...store.config(), keepHistory: 30 }); new Storage({ store }).dropOldHistory(); await a.cloud.flush(); a.cloud.forget('app-agent'); await a.cloud.flush(); a.cloud.restoreAgent('app-agent'); await a.cloud.flush();
  assert.equal((await a.cloud.verify()).matched, true); assert.deepEqual([a.lines, a.cloud.status().pending], [[], 0]); await a.close();
  const all = seenUpThere(at);
  for (const word of [/zebra/i, /local:\d/, /user::/, /agent:app/, /Task \d/]) { const found = all.replaceAll(/\S*memory\/agents\/home\/app-agent\/\S*/g, '').match(word); assert.equal(found && all.slice(Math.max(0, all.search(word) - 80), all.search(word) + 40), null); }
  // It is all there, for whoever has the key.
  const fresh = await computer(t, at); assert.deepEqual([fresh.store.get('memnote', 'user::zebra').body, fresh.store.get('room', 'zebra').name, fresh.store.get('task', zebra), fresh.store.get('config', 'zebra')], ['Zebra note', 'Zebra room', undefined, undefined]);
  assert.ok(says(fresh.store).includes('Zebra said') && !says(fresh.store).includes('Zebra taken back'));
});

test('two computers end up the same: new, changed, removed, both at once', async t => {
  let { at, a, b } = await two(t);
  a.store.put('task', 'local:new', { id: 'local:new', title: 'By A' }); b.store.put('task', 'local:b', { id: 'local:b', title: 'By B' }); a.store.put('config', 'one', { word: 'A' }); b.store.put('config', 'two', { word: 'B' });
  a.store.put('task', 'local:1', { ...a.store.get('task', 'local:1'), title: 'Changed by A' }); later(b, a); b.store.put('task', 'local:1', { ...b.store.get('task', 'local:1'), title: 'Changed by B, later' });
  a.store.delete('task', 'local:2'); later(b, a); b.store.put('task', 'local:2', { ...b.store.get('task', 'local:2'), title: 'Kept: B changed it after A removed it' }); b.store.put('pin', 'pin-1', { ...b.store.get('pin', 'pin-1'), text: 'Old' }); later(a, b); a.store.delete('pin', 'pin-1');
  b.store.deleteMany('memnote', ['user::likes']); a.store.delete('notice', 'n-1'); b.store.event('run-1', 'human-message', { text: 'Said by B', from: b.store.nodeId }, true);
  await b.cloud.flush(); await a.cloud.flush(); await sync(a); await sync(b); await sync(a);
  a = await restart(t, at, a); b = await restart(t, at, b); a = await restart(t, at, a);
  assert.deepEqual(desk(a.store), desk(b.store)); assert.deepEqual(titles(a.store), ['By A', 'By B', 'Changed by B, later', 'Kept: B changed it after A removed it', 'Task 3']);
  assert.deepEqual([a.store.get('pin', 'pin-1'), a.store.get('memnote', 'user::likes'), b.store.get('notice', 'n-1'), b.store.get('config', 'one').word, a.store.get('config', 'two').word], [undefined, undefined, undefined, 'A', 'B']); assert.ok(says(b.store).includes('Said by B'));
  assert.deepEqual([removalUp(at, 'pin', 'pin-1'), removalUp(at, 'notice', 'n-1'), removalUp(at, 'memnote', 'user::likes'), removalUp(at, 'task', 'local:2')], [1, 1, 1, 0]);
  // One made again after it was removed stays, also of a kind that has no stamp of its own.
  a.store.put('notice', 'n-1', { id: 'n-1', text: 'Again' }); a.store.put('pin', 'pin-1', { id: 'pin-1', agentId: 'app-agent', text: 'Again' }); a = await restart(t, at, a); b = await restart(t, at, b);
  assert.deepEqual([b.store.get('notice', 'n-1').text, b.store.get('pin', 'pin-1').text], ['Again', 'Again']); assert.deepEqual(desk(a.store), desk(b.store)); assert.deepEqual([...a.lines, ...b.lines], []);
});

test('a clock that is wrong by hours changes nothing in who wins', async t => {
  for (const shift of [-5 * HOUR, 5 * HOUR]) {
    let { at, a, b } = await two(t); const wrong = work => inTime(shift, work);
    await wrong(async () => { b.store.put('task', 'local:1', { ...b.store.get('task', 'local:1'), title: 'First, by the wrong clock' }); b.store.put('config', 'c', { word: 'first' }); await sync(b); });
    await sync(a); a = await restart(t, at, a); a.store.put('task', 'local:1', { ...a.store.get('task', 'local:1'), title: 'Second' }); a.store.put('config', 'c', { word: 'second' }); a.store.delete('task', 'local:3'); await sync(a);
    await wrong(async () => { b = await restart(t, at, b); assert.deepEqual([titles(b.store), b.store.get('config', 'c').word], [['Second', 'Task 2'], 'second'], `${shift}`); b.store.put('task', 'local:1', { ...b.store.get('task', 'local:1'), title: 'Third' }); b.store.put('config', 'c', { word: 'third' }); b.store.delete('task', 'local:2'); b.store.put('task', 'local:3', { id: 'local:3', title: 'Made again' }); await sync(b); });
    a = await restart(t, at, a); assert.deepEqual([titles(a.store), a.store.get('config', 'c').word], [['Made again', 'Third'], 'third'], `${shift}`); assert.deepEqual(desk(a.store), desk(b.store)); await a.close(); await b.close();
  }
});

test('what is missing up there takes nothing away on a computer, and a removal that opens does', async t => {
  let { at, a, b } = await two(t); const lost = (kind, id) => { for (const table of ['rex_records', 'rex_shared']) deleteLocked(at.remote, table, 'kind=? AND id=?', [kind, nameUpThere(a.store, kind, id)]); };
  a.store.put('config', 'c', { word: 'here' }); await sync(a); b = await restart(t, at, b); assert.equal(b.store.get('config', 'c').word, 'here');
  lost('task', 'local:1'); lost('config', 'c'); lost('pin', 'pin-1'); a.store.delete('task', 'local:2'); a.store.delete('notice', 'n-1'); await sync(a);
  b = await restart(t, at, b); await b.pull(); assert.deepEqual([titles(b.store), b.store.get('config', 'c').word, b.store.get('pin', 'pin-1').text, b.store.get('notice', 'n-1')], [['Task 1', 'Task 3'], 'here', 'Keep the header', undefined]);
  // A removal written by hand, and an old one put back after the record was made again.
  const row = at.remote.prepare("SELECT * FROM rex_shared WHERE kind='notice'").get(); a.store.put('notice', 'n-1', { id: 'n-1', text: 'Again' }); await sync(a); b = await restart(t, at, b); assert.equal(b.store.get('notice', 'n-1').text, 'Again');
  at.remote.prepare("UPDATE rex_shared SET deleted=1, v=? WHERE kind='task' AND id=?").run(a.store.stamp(), nameUpThere(a.store, 'task', 'local:3')); deleteLocked(at.remote, 'rex_records', "kind='notice'", []); assert.equal(Number(row.deleted), 1);
  b = await restart(t, at, b); await b.pull(); assert.deepEqual([titles(b.store), b.store.get('notice', 'n-1').text], [['Task 1', 'Task 3'], 'Again']);
  // The check sends what is missing.
  assert.equal((await b.cloud.verify()).matched, true); a = await restart(t, at, a); assert.deepEqual([titles(a.store).includes('Task 1'), count(at, 'rex_records', "kind='config' AND id=?", nameUpThere(a.store, 'config', 'c'))], [true, 1]);
});

test('what the released 0.0.221 left waiting goes up locked, as the desk is now', async t => {
  const { at, a, b, reopen } = await lockedDesk(t, { second: true }), left = JSON.parse(readFileSync(new URL('./fixtures/waiting-0.0.221.json', import.meta.url), 'utf8')); at.sent.length = at.given.length = 0;
  // The same lines, by this computer and from a moment ago.
  const soon = Date.now() + 2000, fresh = text => text.replace(new RegExp(`[0-9a-z]{9}\\.([0-9a-z]{4})\\.${left.nodeId}`, 'g'), (_, n) => `${soon.toString(36).padStart(9, '0')}.${n}.${b.store.nodeId}`).replaceAll(left.nodeId, b.store.nodeId);
  const one = await computer(t, at, { directory: b.directory, open: false }), { db } = one.store;
  for (const [kind, id] of [['task', 'local:2'], ['memnote', 'user::likes'], ['notice', 'n-1']]) db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, id);
  for (const row of left.records) db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run(row.kind, row.id, fresh(row.value));
  for (const line of left.lines) {
    db.prepare('INSERT INTO cloud_outbox(sequence,destination,sql,args) VALUES(?,?,?,?)').run(line.sequence + 1000, url, line.sql, fresh(line.args));
    db.prepare('INSERT INTO cloud_queue(sequence,destination,lane,kind,run,size,mark,v) VALUES(?,?,?,?,?,?,?,?)').run(line.sequence + 1000, url, line.lane, line.kind, line.run, line.size, line.mark && fresh(line.mark), fresh(line.v || ''));
  }
  await one.close(); assert.ok(left.lines.length >= 20); const now = await reopen(b); assert.deepEqual([now.cloud.status().state, now.cloud.status().pending, now.lines], ['connected', 0, []]);
  assert.doesNotMatch(seenUpThere(at), /zebra|local:\d|user::/i);
  const other = await reopen(a), { store } = other; await sync(other);
  assert.deepEqual([titles(store), store.get('memnote', 'user::likes'), store.get('notice', 'n-1'), store.get('config', 'zebra').word, store.get('room', 'zebra-room').name, store.get('babysit', 'sit').open[0].text], [['Task 3', 'Zebra, by 0.0.221'], undefined, undefined, 'Zebra setting', 'Zebra room', 'Zebra words']);
  assert.ok((await other.cloud.pullChat('')).some(row => /Zebra, said to 0\.0\.221/.test(row.value))); assert.ok(store.get('pin', 'pin-1'), 'taken out of the cloud is not removed');
});

test('a line nobody knows never goes up open, and one record that cannot be sent holds up nothing', async t => {
  const { at, a } = await two(t); a.cloud.enqueue('INSERT INTO rex_records(workspace,kind,id,value) SELECT ?,?,?,?', [WORKSPACE, 'task', 'local:zebra', '{"title":"Zebra"}']); a.cloud.enqueue('UPDATE rex_records SET value=? WHERE kind=?', ['Zebra', 'task']);
  a.store.put('task', 'local:after', { id: 'local:after', title: 'After it' }); await a.cloud.flush(); assert.deepEqual([a.cloud.status().pending, a.cloud.status().state, count(at, 'rex_records', 'id=?', nameUpThere(a.store, 'task', 'local:after'))], [0, 'connected', 1]);
  assert.doesNotMatch(seenUpThere(at), /zebra/i); assert.equal(a.lines.length, 1); assert.match(a.lines[0], /2 waiting changes were in a form this version does not know/);
  at.remote.exec("CREATE TRIGGER no_pins BEFORE INSERT ON rex_records WHEN NEW.kind='pin' BEGIN SELECT RAISE(ABORT,'Update Rex Desk to use your cloud copy'); END"); a.store.put('pin', 'p', { id: 'p', agentId: 'app-agent', text: 'x' }); a.store.put('task', 'local:last', { id: 'local:last', title: 'Last' }); await a.cloud.flush();
  assert.deepEqual([a.cloud.status().pending, a.cloud.ready, count(at, 'rex_records', 'id=?', nameUpThere(a.store, 'task', 'local:last'))], [1, true, 1]);
});

test('an entry that does not open is written over by the next change of that record, only while it is still that one', async t => {
  let { at, a, b } = await two(t); const FAR = 'zzzzzzzzz.0001.someone', bad = randomBytes(80); dropGuards(at);
  const spoil = (id, value = bad) => { for (const table of ['rex_records', 'rex_shared']) at.remote.prepare(`UPDATE ${table} SET value=?, v=? WHERE kind='task' AND id=?`).run(value, FAR, nameUpThere(a.store, 'task', id)); };
  const opens = id => ['rex_records', 'rex_shared'].map(table => { const row = at.remote.prepare(`SELECT * FROM ${table} WHERE kind='task' AND id=?`).get(nameUpThere(a.store, 'task', id)); return row ? JSON.parse(openRecord(keys, table, WORKSPACE, row)?.value || '{}').title : null; });
  spoil('local:1'); spoil('local:2'); spoil('local:3'); a = await restart(t, at, a); await a.pull(); assert.match(a.cloud.status().error, /^\d entries could not be opened and stayed out\.$/); assert.equal(titles(a.store).length, 3);
  spoil('local:2', randomBytes(80)); // Another one stands there now.
  for (const n of [1, 2]) a.store.put('task', `local:${n}`, { ...a.store.get('task', `local:${n}`), title: `Mine ${n}` }); a.store.delete('task', 'local:3'); await a.cloud.flush();
  assert.deepEqual([opens('local:1'), opens('local:2'), opens('local:3')[0], removalUp(at, 'task', 'local:3')], [['Mine 1', 'Mine 1'], [undefined, undefined], null, 1]);
  b = await restart(t, at, b); await b.pull(); assert.deepEqual(titles(b.store), ['Mine 1', 'Task 2']);
});

test('cleaning up takes entries out of the copy and is no removal', async t => {
  let { at, a, b } = await two(t); const { store } = a, old = '2020-01-01T00:00:00.000Z';
  store.importEvents('run-1', [{ kind: 'human-message', text: 'Long ago', createdAt: old }]); store.put('room', 'r', { id: 'r', name: 'Room' }); store.put('roommsg', 'm', { id: 'm', roomId: 'r', text: 'In it' }); await sync(a); await sync(b);
  const before = [count(at, 'rex_events'), count(at, 'rex_chat')]; store.saveConfig({ ...store.config(), keepHistory: 30 }); new Storage({ store }).dropOldHistory(); await a.cloud.flush(); assert.deepEqual([count(at, 'rex_events'), count(at, 'rex_chat'), count(at, 'rex_events', "kind='-'")], [before[0] - 1, before[1] - 1, 0]);
  a.cloud.setParts({ rooms: false }); await a.cloud.flush(); assert.deepEqual([count(at, 'rex_records', "kind='roommsg'"), count(at, 'rex_shared', "kind='roommsg'")], [0, 0]);
  a.cloud.takeOut('pin', 'pin-1', '0'); await a.cloud.flush(); assert.equal(count(at, 'rex_records', "kind='pin'"), 1, 'the one up there is newer'); a.cloud.forgetNotes('app-agent'); await a.cloud.flush(); assert.deepEqual([count(at, 'rex_records', "kind='pin'"), removalUp(at, 'pin', 'pin-1')], [0, null]);
  a.cloud.forget('app-agent'); await a.cloud.flush(); assert.deepEqual([count(at, 'rex_events', "run_id='run-1'"), count(at, 'rex_chat'), removalUp(at, 'run', 'run-1')], [0, 0, null]);
  b = await restart(t, at, b); assert.deepEqual([b.store.get('pin', 'pin-1').text, b.store.get('run', 'run-1')?.id, b.store.get('roommsg', 'm').text], ['Keep the header', 'run-1', 'In it']); assert.deepEqual([...a.lines, ...b.lines], []);
});

test('the words of one agent leave a babysitter up there, and its newer settings stay', async t => {
  const { at, a, b } = await two(t), open = ['app-agent', 'other'].map(agent => ({ id: `e-${agent}`, agent, text: agent })), save = ({ store }, note, more = {}) => store.put('babysit', 'main', { id: 'main', on: true, note, open, ...more }), row = () => at.remote.prepare("SELECT * FROM rex_records WHERE kind='babysit'").get(), up = () => JSON.parse(openRecord(keys, 'rex_records', WORKSPACE, row()).value);
  save(a, 'Old'); await a.cloud.flush(); later(b, a); save(b, 'Newer'); await b.cloud.flush(); a.cloud.forgetNotes('app-agent'); await a.cloud.flush(); assert.deepEqual([up().note, up().open.map(event => event.agent)], ['Newer', ['other']]);
  const { v } = row(); a.cloud.forgetNotes('app-agent'); await a.cloud.flush(); assert.equal(row().v, v, 'nothing to take out: not written again');
  // No network in between: it waits and is done later.
  later(b, a); save(b, 'Newest'); await b.cloud.flush(); at.state.down = true; a.cloud.forgetNotes('app-agent'); await a.cloud.flush(); assert.ok(a.cloud.status().pending); at.state.down = false; a.store.db.exec('UPDATE cloud_queue SET held=0'); await a.cloud.retry(); await a.cloud.flush();
  assert.deepEqual([a.cloud.status().pending, up().note, up().open.map(event => event.agent)], [0, 'Newest', ['other']]);
});

test('the copy is locked while this computer has changes waiting: they go up locked by themselves', async t => {
  const at = cloud(), a = await computer(t, at), b = await computer(t, at); a.store.put('task', 'local:1', { id: 'local:1', title: 'Task 1' }); await a.cloud.flush(); await b.pull(); await b.cloud.flush(); await a.close();
  at.state.down = true; b.store.put('task', 'local:zebra', { id: 'local:zebra', title: 'Zebra' }); b.store.delete('task', 'local:1'); await b.cloud.flush(); at.state.down = false; lockCopy(at.remote, store2(a.store)); at.refused = 0; const told = []; b.cloud.onUploaded = info => told.push(info);
  await b.cloud.flush(); await until(() => b.cloud.status().state === 'connected' && !b.cloud.status().pending, 'it did not go up'); await b.cloud.opening;
  assert.deepEqual([count(at, 'rex_records', 'id=?', nameUpThere(b.store, 'task', 'local:zebra')), removalUp(at, 'task', 'local:1'), b.cloud.status().error], [1, 1, '']); assert.doesNotMatch(at.all(), /zebra/i);
  // What the other computers are told straight away is what went up.
  assert.deepEqual(told.flatMap(info => info.records.map(row => [row.id, row.deleted, row.value?.title])).sort(), [['local:1', true, undefined], ['local:zebra', false, 'Zebra']]);
});

test('an old desk with the key of a copy that holds another desk sends nothing and loses nothing', async t => {
  const { b, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b), before = desk(one.store), other = await lockedDesk(t); // It knows that its own copy was locked.
  other.at.remote.prepare('UPDATE rex_workspaces SET workspace=?').run('another-desk'); for (const table of ['rex_records', 'rex_shared', 'rex_chat', 'rex_events']) other.at.remote.exec(`UPDATE ${table} SET workspace='another-desk'`);
  const all = other.at.all(); one.cloud.clientFactory = other.at.clientFactory; one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await one.cloud.connect({ url: 'libsql://new.example.invalid', authToken }); await one.cloud.retry(); await one.cloud.flush(); await one.cloud.pullLatest(); await one.cloud.presence('Old', {});
  assert.equal(other.at.all(), all); assert.deepEqual([one.cloud.status().error, one.cloud.ready], ['Your account has a new desk. This computer still has the old one, only here.', false]);
  one.store.delete('task', 'local:mine'); assert.deepEqual(desk(one.store), before);
});

test('a desk that never saw a lock sends nothing into a copy that holds another, locked desk', async t => {
  const own = cloud(), one = await computer(t, own, { workspace: 'old-desk', key: Buffer.alloc(32, 9), copyKey: null }), { at } = await lockedDesk(t); one.store.put('task', 'local:zebra', { id: 'local:zebra', title: 'Zebra' }); one.store.put('config', 'zebra', { word: 'Zebra' }); await one.cloud.flush();
  const before = at.all(), had = desk(one.store); at.sent.length = 0; one.cloud.clientFactory = at.clientFactory; await one.cloud.connect({ url: 'libsql://new.example.invalid', authToken }); await one.cloud.retry(); await one.cloud.flush(); await one.cloud.pullLatest(); assert.equal(await one.cloud.presence('Old', {}), null);
  assert.deepEqual([one.cloud.status().error, one.cloud.ready, one.cloud.lock], ['Your account has a new desk. This computer still has the old one, only here.', false, 0]); assert.deepEqual(desk(one.store), had);
  assert.equal(at.all(), before); one.store.put('task', 'local:zebra', { id: 'local:zebra', title: 'Zebra, later' }); await one.cloud.flush(); assert.equal(at.all(), before);
});

test('what arrives late or is put back does not win over what is newer, in the copy and on a computer', async t => {
  let { at, a, b } = await two(t); const { store } = a, pin = id => count(at, 'rex_records', "kind='pin' AND id=?", nameUpThere(store, 'pin', id)), drop = ids => a.cloud.enqueue(`DELETE FROM rex_records WHERE workspace=? AND kind=? AND id IN (${ids.map(() => '?').join(',')})`, [WORKSPACE, 'pin', ...ids]);
  // Changed here without internet, removed later on the other one: the late change does not bring it back.
  at.state.down = true; store.put('pin', 'pin-1', { ...store.get('pin', 'pin-1'), text: 'Changed before' }); at.state.down = false; later(b, a); b.store.delete('pin', 'pin-1'); await b.cloud.flush(); await a.cloud.retry(); await a.cloud.flush(); assert.equal(pin('pin-1'), 0);
  // Made again up there after it was removed: an older removal that still waits leaves it.
  store.put('pin', 'pin-2', { id: 'pin-2', agentId: 'app-agent', text: 'One' }); await a.cloud.flush(); store.delete('pin', 'pin-2'); await a.cloud.flush(); assert.deepEqual([pin('pin-2'), removalUp(at, 'pin', 'pin-2')], [0, 1]);
  writeLocked(at.remote, store2(store), 'pin', 'pin-2', { id: 'pin-2', agentId: 'app-agent', text: 'Made again', _v: `${(Date.now() + 60000).toString(36).padStart(9, '0')}.0001.x` }, { shared: false }); drop(['pin-2']); await a.cloud.flush(); assert.equal(pin('pin-2'), 1);
  // The removal of a kind without a stamp is written once, however often it is sent.
  store.put('config', 'gone', { word: 'x' }); await a.cloud.flush(); store.delete('config', 'gone'); await a.cloud.flush(); const said = () => at.remote.prepare("SELECT v FROM rex_shared WHERE kind='config' AND id=?").get(nameUpThere(store, 'config', 'gone')).v, first = said();
  a.cloud.enqueue('DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?', [WORKSPACE, 'config', 'gone']); await a.cloud.flush(); assert.equal(said(), first);
  // A message that was taken back stays so when an older line of it goes up.
  store.event('run-1', 'human-message', { text: 'Taken back later' }, true); await a.cloud.flush(); const row = at.remote.prepare('SELECT * FROM rex_chat ORDER BY v DESC LIMIT 1').get(); store.unsendEvent('run-1', store.db.prepare('SELECT max(sequence) AS n FROM events').get().n); await a.cloud.flush();
  a.cloud.enqueue('INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,0) ON CONFLICT(workspace,uid) DO UPDATE SET value=excluded.value', [WORKSPACE, row.uid, 'run-1', 'human-message', 1, '{"text":"Taken back later"}', row.created_at, row.v, store.nodeId]); await a.cloud.flush();
  assert.equal(at.remote.prepare('SELECT deleted FROM rex_chat WHERE uid=?').get(row.uid).deleted, 1);
  // On a computer: an older record, an older removal and a record its removal left behind are put back up there.
  await sync(b); const old = { task: at.remote.prepare("SELECT * FROM rex_records WHERE kind='task' AND id=?").get(nameUpThere(store, 'task', 'local:1')) }, early = store2(store).stamp().replace(/^.{9}/, (Date.now() - HOUR).toString(36).padStart(9, '0'));
  store.put('task', 'local:1', { ...store.get('task', 'local:1'), title: 'Newer' }); store.put('pin', 'pin-3', { id: 'pin-3', agentId: 'app-agent', text: 'Newer' }); const left = b.store.get('task', 'local:3'); b.store.delete('task', 'local:3'); await b.cloud.flush(); await a.cloud.flush(); await a.close();
  at.remote.prepare("UPDATE rex_records SET value=?,v=? WHERE kind='task' AND id=?").run(old.task.value, old.task.v, old.task.id);
  deleteLocked(at.remote, 'rex_records', "kind='pin' AND id=?", [nameUpThere(store, 'pin', 'pin-3')]); deleteLocked(at.remote, 'rex_shared', "kind='pin' AND id=?", [nameUpThere(store, 'pin', 'pin-3')]); const gone = sealRecord(store2(store), 'rex_shared', { kind: 'pin', id: 'pin-3', v: early, deleted: 1 }, '');
  at.remote.prepare('INSERT INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES(?,?,?,1,?,?,?)').run('pin', gone.id, gone.value, early, 'x', WORKSPACE); writeLocked(at.remote, store2(store), 'task', 'local:3', left, { shared: false });
  a = await computer(t, at, { directory: a.directory }); assert.deepEqual([a.store.get('task', 'local:1').title, a.store.get('pin', 'pin-3')?.text, a.store.get('task', 'local:3')], ['Newer', 'Newer', undefined]);
});

test('what belongs to an agent that was kept off the cloud meanwhile does not go up, and the others are told what did', async t => {
  const { at, a } = await two(t), { store } = a, told = []; a.cloud.onUploaded = (...given) => told.push(JSON.stringify(given));
  at.state.down = true; store.put('pin', 'pin-9', { id: 'pin-9', agentId: 'app-agent', text: 'Mine alone' }); store.put('task', 'local:1', { ...store.get('task', 'local:1'), title: 'As it is now' });
  const line = store.db.prepare("SELECT sequence,args FROM cloud_outbox WHERE sql LIKE 'INSERT INTO rex_shared%' AND args LIKE '%As it is now%'").get(); store.db.prepare('UPDATE cloud_outbox SET args=? WHERE sequence=?').run(line.args.replaceAll('As it is now', 'As it was'), line.sequence);
  store.put('specialist', 'app-agent', { ...store.get('specialist', 'app-agent'), noCloud: true }); at.state.down = false; await a.cloud.retry(); await a.cloud.flush();
  assert.deepEqual([count(at, 'rex_records', "kind='pin' AND id=?", nameUpThere(store, 'pin', 'pin-9')), a.cloud.status().pending], [0, 0]); assert.match(told.join(), /As it is now/); assert.doesNotMatch(told.join(), /As it was|Mine alone/);
});

test('the lock of the recovery key: rubbish, an old one or nothing in its place is put right, and the right key opens it', async t => {
  const make = n => { const key = newRecoveryKey(); return { key, at: '2027-01-01T00:00:00.000Z', ...lockWithRecovery(key, { desk: WORKSPACE, n, deskKey: KEY, copyKey: COPY }) }; }, first = make(1), second = make(2), said = ({ n, at, lock }) => ({ n, at, lock });
  const { at, a, b, source, reopen } = await lockedDesk(t, { second: true, options: { recovery: said(first) } }), { remote } = at, told = [], line = () => remote.prepare('SELECT * FROM rex_workspaces').all(), marked = () => remote.prepare("SELECT * FROM rex_records WHERE kind='cloud-lock'").get();
  const start = async one => { const back = await reopen(one); back.cloud.onRepaired = text => told.push(text); await back.cloud.retry(); return back; }, again = async one => { one.cloud.markAt = 0; await one.cloud.retry(); }, opens = made => { const [row] = line(); return openWithRecovery(made.key, WORKSPACE, recoveryFromLine(row.kdf, row.sealed_key)); };
  const one = await start(b), good = line(); assert.deepEqual([one.cloud.lockHere.recovery, told], [said(first), []]); at.sent.length = 0; await again(one); assert.equal(at.sent.filter(sql => !/^SELECT/.test(sql)).length, 0, 'nothing is written while all is right');
  const damage = { rubbish: "UPDATE rex_workspaces SET kdf='{}',sealed_key='rubbish'", 'the lock of a password': `UPDATE rex_workspaces SET kdf='{"name":"scrypt"}',sealed_key='y'`, nothing: 'DELETE FROM rex_workspaces', 'the number gone': 'UPDATE rex_workspaces SET lock=NULL' };
  for (const [what, sql] of Object.entries(damage)) { told.length = 0; one.store.delete('meta', 'cloud-key-told'); remote.exec(sql); await again(one); const [row] = line(); assert.deepEqual([row.kdf, row.sealed_key, row.lock, row.name, line().length], [good[0].kdf, good[0].sealed_key, 1, good[0].name, 1], what); assert.deepEqual(opens(first), { deskKey: KEY, copyKey: COPY }, what); assert.deepEqual(told, what === 'the number gone' ? [] : ['Your recovery key was damaged in the cloud. This computer repaired it.'], what); }
  told.length = 0; one.store.put('meta', 'cloud-key-told', { at: Date.now() }); remote.exec(damage.rubbish); await again(one); assert.deepEqual([told, line()[0].sealed_key], [[], first.lock], 'said once, repaired every time');
  // A new recovery key was made on another computer, and then the older state of both is put back.
  const old = marked(), v = source.stamp(), next = sealRecord(source, 'rex_records', { kind: 'cloud-lock', id: 'main', v }, JSON.stringify({ method: 1, at: 'x', recovery: said(second) }));
  remote.prepare("UPDATE rex_records SET value=?,v=? WHERE kind='cloud-lock'").run(next.value, v); await again(one); assert.deepEqual([one.cloud.lockHere.recovery.n, line()[0].sealed_key], [2, second.lock]);
  remote.prepare("UPDATE rex_records SET value=?,v=? WHERE kind='cloud-lock'").run(old.value, old.v); remote.prepare('UPDATE rex_workspaces SET kdf=?,sealed_key=?').run(good[0].kdf, first.lock); await again(one);
  assert.deepEqual([one.cloud.lockHere.recovery.n, one.cloud.ready, line()[0].sealed_key, opens(first), opens(second)], [2, true, second.lock, null, { deskKey: KEY, copyKey: COPY }]);
  const two = await start(a); assert.deepEqual([two.cloud.lockHere.recovery, two.cloud.ready], [said(second), true], 'a computer that never saw the new one learns it from the entry');
  // Another computer makes a new one in the moment between looking and repairing: that one stays.
  const third = make(3), late = source.stamp(), newest = sealRecord(source, 'rex_records', { kind: 'cloud-lock', id: 'main', v: late }, JSON.stringify({ method: 1, at: 'x', recovery: said(third) })), look = one.cloud.lockUpThere.bind(one.cloud);
  one.cloud.lockUpThere = async () => { const found = await look(); remote.prepare("UPDATE rex_records SET value=?,v=? WHERE kind='cloud-lock'").run(newest.value, late); remote.prepare('UPDATE rex_workspaces SET kdf=?,sealed_key=?').run(JSON.stringify({ name: 'recovery-1', n: 3 }), third.lock); return found; };
  await again(one); assert.equal(line()[0].sealed_key, third.lock); one.cloud.lockUpThere = look; await again(one); assert.deepEqual([one.cloud.lockHere.recovery.n, line()[0].sealed_key], [3, third.lock]);
});

test('how many rows a change costs in a locked copy', async t => {
  const cost = async (one, at, work) => { const total = () => Number(at.remote.prepare('SELECT total_changes() AS n').get().n), before = total(); await work(one.store); await one.cloud.flush(); return total() - before; };
  const kinds = { 'a task changed': store => store.put('task', 'local:1', { ...store.get('task', 'local:1'), title: 'Again' }), 'a setting changed': store => store.put('config', 'c', { word: 'x' }), 'a message': store => store.event('run-1', 'human-message', { text: 'Hi' }, true),
    'a task removed': store => store.delete('task', 'local:2'), 'a notice removed': store => store.delete('notice', 'n-1') };
  const plain = cloud(), first = await computer(t, plain), rows = []; first.store.put('specialist', 'app-agent', { id: 'app-agent', name: 'App Agent', runId: 'run-1' }); first.store.put('run', 'run-1', { id: 'run-1', state: 'finished', specialistId: 'app-agent' }); for (const n of [1, 2]) first.store.put('task', `local:${n}`, { id: `local:${n}`, title: `Task ${n}` }); first.store.put('notice', 'n-1', { id: 'n-1' }); await first.cloud.flush();
  const { at, a } = await two(t);
  for (const [name, work] of Object.entries(kinds)) { const open = await cost(first, plain, work), locked = await cost(a, at, work); rows.push([name, open, locked]); t.diagnostic(`${name}: ${open} open, ${locked} locked`); }
  const by = Object.fromEntries(rows.map(([name, open, locked]) => [name, [open, locked]])); assert.deepEqual(by, { 'a task changed': [2, 2], 'a setting changed': [1, 1], 'a message': [2, 2], 'a task removed': [2, 3], 'a notice removed': [1, 3] });
  assert.equal(openEntry(keys.entry, 'rex_events', WORKSPACE, at.remote.prepare('SELECT * FROM rex_events ORDER BY sequence DESC').get()).includes('Hi'), true);
});
