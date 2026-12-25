// A locked cloud copy when things go wrong around it: other marks, removals, entries that do not open, other addresses, a new start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { openKey, sealKey } from '../src/accounts.js';
import { Peers } from '../src/peers.js';
import { temporary } from './helpers.js';
import { accountApp, browser } from './fake-cloud.js';
import { GUARDS, lockCopy, nameUpThere, presenceLocked, sayLocked, writeLocked } from './locked-cloud.js';
import { KEY, LINE, NO_KEY, NO_MARK, WORKSPACE, authToken, cloud, computer, lockedDesk, store2, titles, until, url } from './locked-desk.js';

const FAR = 'zzzzzzzzz.0001.someone', junk = () => randomBytes(80), says = store => store.events('run-1').map(event => event.text);
const dropGuards = ({ remote }) => { for (const { name } of remote.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all()) remote.exec(`DROP TRIGGER ${name}`); };
const wipeMark = at => { dropGuards(at); at.remote.exec("UPDATE rex_workspaces SET lock=NULL; DELETE FROM rex_records WHERE kind='cloud-lock'"); };
const mark = (at, number) => at.remote.prepare('UPDATE rex_workspaces SET lock=?').run(number);

test('a number it does not know stops it for now, and the right one lets it read on', async t => {
  for (const [number, line] of [[5, LINE], [99, 'Your cloud copy is being locked on another computer. Your changes wait here until it is done.']]) {
    const { at, b, reopen } = await lockedDesk(t, { second: true, options: { hint: number } }), before = at.all(), one = await reopen(b);
    one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await one.cloud.retry();
    assert.deepEqual([one.cloud.status().error, one.cloud.ready, at.all() === before], [line, false, true]);
    mark(at, 1); await one.cloud.retry(); assert.deepEqual([one.cloud.status().error, one.cloud.ready, one.cloud.status().pending], ['', true, 0]);
  }
});

test('a number in a copy that is not locked is not kept: when it is gone, everything goes up again', async t => {
  const at = cloud(), a = await computer(t, at); at.remote.exec('ALTER TABLE rex_workspaces ADD COLUMN lock INTEGER'); mark(at, 1); for (const sql of GUARDS) if (!/rex_records_locked_delete/.test(sql)) at.remote.exec(sql);
  a.store.put('task', 'local:1', { id: 'local:1', title: 'Task 1' }); await a.cloud.flush(); await until(() => a.cloud.state === 'error', 'it did not stop'); assert.equal(a.cloud.status().error, NO_KEY);
  dropGuards(at); mark(at, null); await a.cloud.retry(); await a.cloud.flush();
  assert.deepEqual([a.cloud.status().state, a.cloud.status().pending, at.remote.prepare("SELECT count(*) AS n FROM rex_records WHERE id='local:1'").get().n], ['connected', 0, 1]);
});

test('only removals wait when the copy gets locked: the lock is noticed, and they go up as locked ones', async t => {
  for (const how of ['delete', 'many', 'forget']) {
    const at = cloud(), a = await computer(t, at), b = await computer(t, at);
    a.store.put('specialist', 'app-agent', { id: 'app-agent', name: 'App Agent', runId: 'run-1' }); a.store.put('run', 'run-1', { id: 'run-1', state: 'finished', specialistId: 'app-agent' }); a.store.event('run-1', 'human-message', { text: 'Build it' }, true);
    for (const n of [1, 2]) a.store.put('pin', `p${n}`, { id: `p${n}`, agentId: 'app-agent', text: `Pin ${n}` }); await a.cloud.flush(); await b.pull(); await b.cloud.flush();
    lockCopy(at.remote, a.store); const source = store2(a.store); writeLocked(at.remote, source, 'pin', 'p2', { id: 'p2', agentId: 'app-agent', text: 'Newer', node: source.nodeId, _v: source.stamp() });
    if (how === 'delete') { b.store.delete('pin', 'p1'); b.store.delete('pin', 'p2'); } else if (how === 'many') b.store.deleteMany('pin', ['p1', 'p2']);
    else b.cloud.enqueue('DELETE FROM rex_chat WHERE workspace=? AND run_id=?', [WORKSPACE, 'run-1']);
    await b.cloud.flush(); await until(() => b.cloud.lock && b.cloud.status().state === 'connected' && !b.cloud.status().pending, `it did not notice (${how})`); await b.cloud.opening;
    // The newer one stays, whoever removed it before.
    const pins = at.remote.prepare("SELECT id FROM rex_records WHERE kind='pin'").all().map(row => row.id), left = how === 'forget' ? ['p1', 'p2'] : ['p2'];
    assert.deepEqual([pins.sort(), at.remote.prepare('SELECT count(*) AS n FROM rex_chat').get().n], [left.map(id => nameUpThere(source, 'pin', id)).sort(), how === 'forget' ? 0 : 1], how); await a.close(); await b.close();
  }
});

test('its own line about who is there is enough to notice the lock', async t => {
  const at = cloud(), a = await computer(t, at), b = await computer(t, at); await b.cloud.presence('B', {}); lockCopy(at.remote, a.store);
  await assert.rejects(b.cloud.presence('B', {})); await until(() => b.cloud.lock && b.cloud.status().state === 'connected', 'it did not notice'); await b.cloud.opening; await b.cloud.presence('B', {}); assert.doesNotMatch(at.all(), /"name":"B"/);
});

test('the same computer set up again keeps its name in a locked copy, another one gets its own', async t => {
  const { at, source } = await lockedDesk(t); presenceLocked(at.remote, source, 'Home', {}); const again = await computer(t, at); assert.equal(again.store.nodeId, source.nodeId);
  presenceLocked(at.remote, source, 'Home', {}, 'another-host'); const other = await computer(t, at); assert.notEqual(other.store.nodeId, source.nodeId); assert.equal(other.store.list('task').length, 3);
});

test('a desk key locked in a way this version does not know asks for the update, not for another password', async t => {
  const sealed = sealKey(KEY, 'a good long passphrase'), sentence = 'Update Rex Desk to use your cloud copy.';
  assert.deepEqual(openKey(sealed, 'a good long passphrase'), KEY); assert.throws(() => openKey({ ...sealed, kdf: { ...sealed.kdf, name: 'recovery-1' } }, 'a good long passphrase'), { message: sentence });
  const at = cloud(); await computer(t, at); at.remote.prepare('UPDATE rex_workspaces SET kdf=?').run('{"name":"recovery-1"}');
  const work = await accountApp(temporary('lock-work'), { cloudClientFactory: at.clientFactory, ownDatabase: true });
  try { assert.equal((await browser(work)('/api/auth/cloud', { method: 'POST', data: { url, authToken, email: 'owner@example.com', passphrase: 'a good long passphrase' } })).body.error, sentence); } finally { await work.close(); }
});

test('an entry that does not open does not move the place it reads from', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b); await one.peers.pullTurso(); await one.peers.pullChats();
  for (const node of ['someone', one.store.nodeId]) {
    at.remote.prepare('INSERT INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES(?,?,?,0,?,?,?)').run('task', `junk-${node}`, junk(), FAR, node, WORKSPACE);
    at.remote.prepare("INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,'run-1','human-message',1,?,'now',?,?,0)").run(WORKSPACE, `junk-${node}`, junk(), FAR, node);
  }
  await one.peers.pullTurso(); await one.peers.pullChats();
  writeLocked(at.remote, source, 'task', 'local:late', { id: 'local:late', title: 'Written after it', node: source.nodeId, _v: source.stamp() }); sayLocked(at.remote, source, { uid: 'x.9', run_id: 'run-1' }, '{"text":"Said after it"}');
  await one.peers.pullTurso(); await one.peers.pullChats(); assert.ok(titles(one.store).includes('Written after it')); assert.ok(says(one.store).includes('Said after it'));
});

test('a new computer that cannot read the copy yet still brings the whole desk later, also after a restart', async t => {
  const { at, source, reopen } = await lockedDesk(t, { options: { hint: 5 } }), chats = 2; let one = await computer(t, at);
  assert.deepEqual([one.cloud.ready, one.store.fresh, existsSync(path.join(one.directory, 'turso.restore-pending'))], [false, true, true]); one.store.put('config', 'other', { word: 'made meanwhile' });
  writeLocked(at.remote, source, 'config', 'other', { word: 'the real one' }, { shared: false });
  await one.close(); mark(at, 1); one = await reopen(one); assert.deepEqual([says(one.store).filter(Boolean).length, titles(one.store).length, one.store.get('config', 'other').word], [chats, 3, 'the real one']);
});

// Removed on this computer without a network, and still waiting to go up.
async function removedWhile(t, count) {
  const at = cloud(), a = await computer(t, at), ids = Array.from({ length: count }, (_, n) => `agent:app:n${n}`); a.store.putMany(ids.map(id => ({ kind: 'memnote', id, value: { id, name: id, body: 'x', version: 1 } }))); await a.cloud.flush();
  await a.close(); lockCopy(at.remote, store2(a.store)); const reopen = () => computer(t, at, { directory: a.directory }); let one = await reopen(); one.store.deleteMany('memnote', ids); await one.close(); one = await reopen();
  return { one, at, ids };
}
test('thousands removed here while it was locked do not hold up the start', async t => {
  // Four times as many take about four times as long, on a fast computer and on a busy one. Going through all of them for each would take sixteen times.
  const measure = async count => { const { one } = await removedWhile(t, count), times = []; for (let turn = 0; turn < 3; turn++) { const start = performance.now(); await one.cloud.pullLocked(); times.push(performance.now() - start); } assert.equal(one.store.list('memnote').length, 0); await one.close(); return Math.min(...times); };
  const few = await measure(1000), many = await measure(4000); t.diagnostic(`1000: ${Math.round(few)} ms, 4000: ${Math.round(many)} ms`); assert.ok(many < few * 8, `${many} ms for four times as many, ${few} ms before`);
});

test('another address for the same desk does not make it an open one', async t => {
  const { at, b, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b); wipeMark(at); const before = at.all();
  one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await one.cloud.disconnect(); await one.cloud.connect({ url: 'libsql://moved.example.invalid', authToken }); await one.cloud.flush();
  assert.deepEqual([one.cloud.status().error, at.all() === before], [NO_MARK, true]);
});

test('entries that are bytes and do not open stop a computer that has not seen the lock', async t => {
  const { at } = await lockedDesk(t); wipeMark(at); for (let n = 0; n < 20; n++) at.remote.prepare("INSERT INTO rex_records(workspace,kind,id,value,v) VALUES(?,'aaa',?,?,'1')").run(WORKSPACE, `junk-${n}`, junk());
  const before = at.all(), one = await computer(t, at); one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await one.cloud.retry(); await one.cloud.flush();
  assert.equal(one.cloud.status().error, NO_KEY); assert.deepEqual([one.cloud.ready, at.remote.prepare('SELECT count(*) AS n FROM rex_records').get().n], [false, JSON.parse(before).find(([name]) => name === 'rex_records')[2].length]);
});

test('a message that is sent again opens', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }); sayLocked(at.remote, source, { uid: 'x.1', run_id: 'run-1', created_at: '2027-01-01T00:00:01.000Z' }, '{"text":"First"}'); sayLocked(at.remote, source, { uid: 'x.1', run_id: 'run-1', kind: 'assistant-message', created_at: '2027-01-02T00:00:01.000Z' }, '{"text":"Again"}');
  const one = await reopen(b); assert.ok((await one.cloud.pullChat('')).some(row => row.value === '{"text":"Again"}')); assert.deepEqual(one.lines, []);
});

test('an older entry that is put back is not taken in', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b), id = nameUpThere(source, 'config', 'other'), { remote } = at;
  writeLocked(remote, source, 'config', 'other', { word: 'old' }, { shared: false }); await one.cloud.pullLocked(); const old = remote.prepare('SELECT value,v FROM rex_records WHERE id=?').get(id);
  writeLocked(remote, source, 'config', 'other', { word: 'new' }, { shared: false }); await one.cloud.pullLocked(); assert.equal(one.store.get('config', 'other').word, 'new');
  remote.prepare('UPDATE rex_records SET value=?,v=? WHERE id=?').run(old.value, old.v, id); await one.cloud.pullLocked(); await one.cloud.pullLocked();
  assert.equal(one.store.get('config', 'other').word, 'new'); assert.deepEqual([one.lines.length, /1 entry was older than what this computer has read before/.test(one.lines[0])], [1, true]);
  // A removed task and a removed message.
  sayLocked(remote, source, { uid: 'x.1', run_id: 'run-1' }, '{"text":"Taken back"}'); const said = remote.prepare("SELECT * FROM rex_chat WHERE uid='x.1'").get(), task = remote.prepare("SELECT * FROM rex_shared WHERE id=?").get(nameUpThere(source, 'task', 'local:2'));
  one.store.applyChatEvents(await one.cloud.pullChat('')); writeLocked(remote, source, 'task', 'local:2', null, { deleted: true }); sayLocked(remote, source, { uid: 'x.1', run_id: 'run-1', deleted: 1 }, ''); await one.pull(); one.store.applyChatEvents(await one.cloud.pullChat(''));
  remote.prepare('UPDATE rex_shared SET value=?,deleted=0,v=? WHERE id=?').run(task.value, task.v, task.id); remote.prepare("UPDATE rex_chat SET value=?,deleted=0,v=?,kind=?,visible=1,created_at=? WHERE uid='x.1'").run(said.value, said.v, said.kind, said.created_at);
  await one.pull(); one.store.applyChatEvents(await one.cloud.pullChat('')); assert.deepEqual([titles(one.store), says(one.store).includes('Taken back')], [['Task 1', 'Task 3'], false]);
});

test('a change made here is newer than what was read, also of a kind without a stamp of its own and from a clock an hour ahead', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b), v = `${(Date.now() + 3600000).toString(36).padStart(9, '0')}.0001.${source.nodeId}`, id = nameUpThere(source, 'config', 'other');
  writeLocked(at.remote, source, 'config', 'other', { word: 'by the fast clock' }, { shared: false, v }); await one.cloud.pullLocked(); assert.equal(one.store.get('config', 'other').word, 'by the fast clock');
  one.store.put('config', 'other', { word: 'changed here' }); await one.cloud.flush(); assert.ok(at.remote.prepare('SELECT v FROM rex_records WHERE id=?').get(id).v > v);
  const other = await computer(t, at); assert.equal(other.store.get('config', 'other').word, 'changed here');
});

test('an entry from a clock that is years ahead is put right by the next change, here and on the others', async t => {
  const { at, a, b, source, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b); let two = await reopen(a);
  writeLocked(at.remote, source, 'config', 'other', { word: 'year 2099' }, { shared: false, v: FAR }); await one.cloud.pullLocked(); await two.cloud.pullLocked(); assert.deepEqual([one, two].map(({ store }) => store.get('config', 'other').word), ['year 2099', 'year 2099']);
  assert.ok(one.store.stamp() < FAR.slice(0, 5), 'its clock does not follow'); one.store.put('config', 'other', { word: 'put right' }); await one.cloud.flush();
  await two.cloud.pullLocked(); assert.equal(two.store.get('config', 'other').word, 'put right'); await two.close(); two = await reopen(a); assert.equal(two.store.get('config', 'other').word, 'put right');
  two.store.put('config', 'other', { word: 'and again' }); await two.cloud.flush(); await one.cloud.pullLocked(); assert.equal(one.store.get('config', 'other').word, 'and again'); assert.deepEqual([...one.lines, ...two.lines], []);
});

test('stop using the database and come back: what waits is still there, in its order, and nothing else', async t => {
  const { at, source, b, reopen } = await lockedDesk(t, { second: true }), one = await reopen(b), line = () => one.store.db.prepare('SELECT args FROM cloud_outbox ORDER BY sequence').all().map(row => row.args);
  at.state.down = true; one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); one.store.delete('task', 'local:2'); one.store.put('config', 'mine', { word: 'mine' }); const before = line(), waiting = one.cloud.status().pending;
  await one.cloud.disconnect(); one.store.put('pin', 'away', { id: 'away', agentId: 'app-agent', text: 'Made while away' }); const after = line();
  assert.deepEqual(after.slice(0, before.length), before); assert.ok(after.length > before.length); await one.cloud.connect({ url: 'libsql://moved.example.invalid', authToken });
  assert.deepEqual([line(), one.cloud.status().pending], [after, waiting + after.length - before.length]); at.state.down = false; await one.cloud.retry(); assert.deepEqual([one.cloud.status().pending, one.cloud.status().state], [0, 'connected']);
  const up = (kind, id) => Boolean(at.remote.prepare('SELECT 1 FROM rex_records WHERE kind=? AND id=?').get(kind, nameUpThere(source, kind, id))); assert.deepEqual([up('task', 'local:mine'), up('task', 'local:2'), up('pin', 'away')], [true, false, true]);
});

test('a new computer says how many entries are missing, and never sends its whole desk up', async t => {
  const { at } = await lockedDesk(t); dropGuards(at); at.remote.prepare("UPDATE rex_records SET value=? WHERE kind IN ('task','memnote')").run(junk()); at.remote.prepare('UPDATE rex_events SET value=?').run(junk());
  const rows = () => at.remote.prepare('SELECT count(*) AS n FROM rex_records').get().n, before = rows(), one = await computer(t, at), { error, unopened } = one.cloud.status(); assert.deepEqual([error, unopened, titles(one.store), rows() - before < 4], ['6 entries could not be opened and stayed out.', 6, [], true]);
  assert.ok(existsSync(path.join(one.directory, 'turso.migrated')));
});

test('the ids up there say nothing', async t => {
  const { at, source } = await lockedDesk(t), ids = ['rex_records', 'rex_shared'].flatMap(table => at.remote.prepare(`SELECT id FROM ${table}`).all().map(row => row.id));
  assert.ok(ids.length > 8); for (const id of ids) assert.match(id, /^[\w-]{43}$/); assert.ok(ids.includes(nameUpThere(source, 'memnote', 'user::likes'))); assert.notEqual(nameUpThere({ copyKey: Buffer.alloc(32, 9) }, 'memnote', 'user::likes'), nameUpThere(source, 'memnote', 'user::likes'));
});

test('an order for an agent on another computer is not carried out after a day, an answer still is', async t => {
  const one = await computer(t, cloud()), did = [], told = [], { store } = one;
  const desk = { store, rooms: { tasksIn: () => [], async deliver() {} }, vaultCopies: null, specialistTurn: async id => { did.push(id); return {}; }, assignTask: async () => { did.push('assign'); return {}; }, answer: () => { did.push('answer'); return {}; }, team: { remote: async action => { did.push(action); return {}; }, send: (...said) => told.push(said) } }, peers = new Peers(desk);
  const days = n => new Date(Date.now() - n * 86400000).toISOString(), order = async (id, action, at, input = {}) => { store.put('peercmd', id, { id, target: peers.self.id, action, agentId: 'app-agent', input, at, node: 'other' }); await peers.runCommand(store.get('peercmd', id)); return store.get('peercmd', id); };
  assert.match((await order('1', 'say', days(3), { text: 'Go' })).error, /waited more than a day/); assert.match((await order('2', 'assign', days(3), { taskId: 'x' })).error, /waited more than a day/); assert.match((await order('3', 'team-start', days(3), { id: 'job' })).error, /waited more than a day/);
  assert.deepEqual([did, told.map(([node, action, , { id, state }]) => [node, action, id, state])], [[], [['other', 'team-result', 'job', 'failed']]]);
  assert.equal((await order('4', 'say', days(0.5), { text: 'Go' })).error, ''); await order('5', 'answer', days(3), { interactionId: 'q', answer: {} }); await order('6', 'team-result', days(3), { id: 'job' }); assert.deepEqual(did, ['app-agent', 'answer', 'team-result']);
});
