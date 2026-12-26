import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { UploadQueue, markOf, isWide } from '../src/upload-queue.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';

const URL_ = 'libsql://rex-queue.example.invalid', until = async (check, why, ms = 15000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) assert.fail(why); await new Promise(resolve => setTimeout(resolve, 20)); } };
// A desk joined to a fake cloud. slow says, for the statements of one write, how the cloud answers: '' takes it, a text is the error.
async function desk(t, slow = () => '', options = {}) {
  const lines = [], sizes = [], turso = fakeTurso(), store = new Store(temporary('queue'));
  const clientFactory = connection => { const client = turso.clientFactory(connection); return { ...client, async execute(one) { await options.pause?.(); const why = slow([one], connection); if (why) throw new Error(why); return client.execute(one); }, async batch(statements, mode) { await options.pause?.(); const why = slow(statements, connection); if (typeof statements[0] !== 'string' && /INSERT INTO rex_(shared|records|chat|events)/.test(statements[0].sql)) sizes.push({ rows: statements.length, bytes: JSON.stringify(statements.map(one => one.args)).length, ok: !why }); if (why) throw new Error(why); try { return await client.batch(statements, mode); } finally { options.answered?.(); } } }; };
  store.cloud = new TursoSync(store, { clientFactory, retryMs: 3600000, queue: { log: line => lines.push(line) }, ...options });
  await store.cloud.connect({ url: URL_, authToken: 'secret-key-1' });
  t.after(async () => { await store.cloud.close(); store.close(); });
  const count = sql => Number(turso.remote.prepare(sql).get().n), waiting = () => store.cloud.status().pending;
  return { store, cloud: store.cloud, turso, lines, sizes, count, waiting, value: id => JSON.parse(turso.remote.prepare("SELECT value FROM rex_records WHERE kind='task' AND id=?").get(`local:${id}`)?.value || 'null') };
}
const put = (d, id, extra = {}) => d.store.put('task', `local:${id}`, { id: `local:${id}`, title: id, ...extra });

test('a batch the cloud is too slow for gets smaller until it goes through, in the same go', async t => {
  let heavy = false;
  const d = await desk(t, statements => (heavy && JSON.stringify(statements).length > 60000 ? 'The operation was aborted due to timeout' : ''));
  heavy = true; for (let at = 0; at < 60; at++) put(d, `t${at}`, { text: 'x'.repeat(9000) });
  await d.cloud.flush(); assert.equal(d.waiting(), 0); assert.equal(d.cloud.state, 'connected'); assert.equal(d.cloud.error, '');
  assert.equal(d.count("SELECT COUNT(*) n FROM rex_records WHERE kind='task'"), 60); assert.ok(d.sizes.some(one => !one.ok) && d.sizes.at(-1).ok);
});

test('one change that never goes through waits aside, is told, and holds up nothing', async t => {
  const bad = statements => (JSON.stringify(statements).includes('poison') ? 'SQLite error: row too big' : ''), d = await desk(t, bad);
  put(d, 'bad', { text: 'poison' }); for (let at = 0; at < 120; at++) put(d, `t${at}`);
  await d.cloud.flush(); assert.equal(d.count("SELECT COUNT(*) n FROM rex_records WHERE kind='task'"), 120, 'the rest is up'); assert.equal(d.waiting(), 2, 'both copies of it are kept');
  assert.equal(d.cloud.state, 'connected'); assert.equal(d.cloud.status().stuck, 0, 'tried again first');
  for (let again = 0; again < 2; again++) { d.store.db.exec('UPDATE cloud_queue SET held=1 WHERE held IS NOT NULL'); put(d, `more${again}`); await d.cloud.flush(); }
  assert.equal(d.cloud.status().stuck, 2, 'then the person is told');
  put(d, 'bad', { text: 'fine now' }); await d.cloud.flush(); assert.equal(d.value('bad').text, 'fine now'); assert.equal(d.waiting(), 0, 'a newer state takes the place of the one that waits');
});

test('a change that waits aside does not bring back what was deleted after it', async t => {
  let block = true; const d = await desk(t, statements => (block && JSON.stringify(statements).includes('poison') ? 'SQLite error: row too big' : ''));
  put(d, 'bad', { text: 'poison' }); put(d, 'kept', { text: 'poison' }); put(d, 'fine'); await d.cloud.flush(); assert.equal(d.waiting(), 4);
  d.cloud.enqueue('DELETE FROM rex_records WHERE workspace=? AND kind=? AND id IN (?)', [d.cloud.workspace, 'task', 'local:bad']); await d.cloud.flush(); assert.equal(d.waiting(), 3);
  block = false; d.store.db.exec('UPDATE cloud_queue SET held=1 WHERE held IS NOT NULL'); await d.cloud.flush(); assert.equal(d.waiting(), 0); assert.equal(d.value('bad'), null); assert.ok(d.value('kept'));
});

const tasks = d => d.count("SELECT COUNT(*) n FROM rex_records WHERE kind='task' AND value NOT LIKE '%poison%'");
const again = d => d.store.db.exec('UPDATE cloud_queue SET held=1 WHERE held IS NOT NULL');

test('three and more changes in a row that never go through do not hold up the good ones behind them', async t => {
  const d = await desk(t, statements => (JSON.stringify(statements).includes('poison') ? 'SQLite error: row too big' : ''));
  for (const id of ['x', 'y', 'z']) put(d, id, { text: 'poison' }); for (let at = 0; at < 50; at++) put(d, `t${at}`);
  await d.cloud.flush(); assert.equal(tasks(d), 50, 'all good ones in one go'); assert.equal(d.waiting(), 6, 'the bad ones are kept'); assert.equal(d.cloud.state, 'connected');
});

test('many bad changes, in a row and between good ones: every good one goes up, and every bad one is kept', async t => {
  const d = await desk(t, statements => (JSON.stringify(statements).includes('poison') ? 'SQLite error: row too big' : ''));
  for (let at = 0; at < 100; at++) put(d, `bad${at}`, { text: 'poison' }); for (let at = 0; at < 90; at++) put(d, `t${at}`, at % 3 ? {} : { text: 'poison' });
  let goes = 0; do { await d.cloud.flush(); goes++; } while (tasks(d) < 60 && goes < 6);
  t.diagnostic(`${goes} goes`); assert.equal(tasks(d), 60); assert.ok(goes <= 5, `${goes} goes`); assert.equal(d.waiting(), 260);
});

test('a record that is edited again and again while it cannot go up is told all the same', async t => {
  const d = await desk(t, statements => (JSON.stringify(statements).includes('poison') ? 'SQLite error: row too big' : ''));
  for (let at = 0; at < 4; at++) { put(d, 'bad', { text: 'poison', at }); await d.cloud.flush(); }
  assert.equal(d.cloud.status().stuck, 2); put(d, 'bad', { text: 'poison', at: 9 }); assert.equal(d.cloud.status().stuck, 2, 'the new edit keeps the count');
  put(d, 'bad', { text: 'fine' }); await d.cloud.flush(); assert.equal(d.waiting(), 0); assert.equal(d.cloud.status().stuck, 0);
});

test('an edit made while the failing one is on its way keeps the count too', () => {
  const queue = new UploadQueue(new DatabaseSync(':memory:')), sql = 'INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value';
  queue.add('u', sql, ['w', 'k', 'a', '1']); const sent = queue.get('SELECT * FROM cloud_queue WHERE sequence>0').get(); queue.add('u', sql, ['w', 'k', 'a', '2']); queue.aside('u', { ...sent, tries: 2 });
  assert.equal(queue.stuck('u'), 1); assert.equal(queue.due('u'), true, 'and goes up at once');
});

test('a change that was set aside does not go up behind a half-done clean-up that covers it', async t => {
  let block = true, stretches = 0, d; d = await desk(t, statements => {
    if (block && JSON.stringify(statements).includes('poison')) return 'SQLite error: row too big';
    if (/^DELETE FROM rex_events/.test(statements[0].sql || '') && ++stretches === 3) { block = false; again(d); } return '';
  });
  const old = d.turso.remote.prepare("INSERT INTO rex_events(workspace,sequence,run_id,kind,visible,value,created_at) VALUES(?,?,'r','message',1,'x','2020-01-01')"); d.turso.remote.exec('BEGIN'); for (let at = 1; at <= 40000; at++) old.run(d.cloud.workspace, -at); d.turso.remote.exec('COMMIT');
  const sql = 'INSERT INTO rex_events(workspace,sequence,run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,sequence) DO UPDATE SET value=excluded.value';
  d.cloud.enqueue(sql, [d.cloud.workspace, 7, 'r', 'message', 1, 'poison', '2020-01-01']); d.cloud.enqueue(sql, [d.cloud.workspace, 8, 'r', 'message', 1, 'poison', '2030-01-01']); put(d, 'fine'); await d.cloud.flush(); assert.equal(d.waiting(), 2);
  d.cloud.enqueue("DELETE FROM rex_events WHERE workspace=? AND created_at < ? AND kind IN (?)", [d.cloud.workspace, '2026-01-01', 'message']); await d.cloud.flush(); await d.cloud.flush();
  assert.ok(stretches > 3); assert.equal(d.count('SELECT COUNT(*) n FROM rex_events WHERE sequence<8'), 0, 'nothing of the removed comes back'); assert.equal(d.count('SELECT COUNT(*) n FROM rex_events WHERE sequence=8'), 1, 'what it does not cover goes up'); assert.equal(d.waiting(), 0);
});

test('closing takes 5 seconds at most with a slow cloud, also while it is still connecting, and loses nothing', async t => {
  let ms = 0; const pause = () => new Promise(resolve => { setTimeout(resolve, ms); }), late = []; const caught = error => late.push(error); process.on('unhandledRejection', caught); t.after(() => process.off('unhandledRejection', caught));
  const make = async before => {
    const turso = fakeTurso(), store = new Store(temporary('queue-close')), clientFactory = connection => { const client = turso.clientFactory(connection); return { ...client, async batch(...all) { await pause(); return client.batch(...all); }, async execute(one) { await pause(); return client.execute(one); } }; };
    store.cloud = new TursoSync(store, { clientFactory, retryMs: 3600000, queue: { log() {} } }); ms = 0; await store.cloud.connect({ url: URL_, authToken: 'k' }); store.cloud.queue.pace = { rows: 1, bytes: 4096 }; store.cloud.queue.faster = () => {};
    for (let at = 0; at < 40; at++) store.put('task', `local:t${at}`, { id: `local:t${at}`, title: 't' });
    ms = 1000; before(store.cloud); const start = performance.now(); await store.cloud.close(); const took = performance.now() - start;
    const left = store.db.prepare('SELECT args FROM cloud_outbox').all().map(row => row.args).join('\n'); store.close();
    for (let at = 0; at < 40; at++) assert.ok(left.includes(`"local:t${at}"`) || turso.remote.prepare("SELECT 1 FROM rex_records WHERE id=?").get(`local:t${at}`), `t${at} is up or waits`);
    return took;
  };
  const sending = await make(cloud => { void cloud.flush(); }), connecting = await make(cloud => { cloud.ready = false; void cloud.open(); });
  await new Promise(resolve => { setTimeout(resolve, 2500); }); t.diagnostic(`${Math.round(sending)} and ${Math.round(connecting)} ms`);
  assert.ok(sending < 5500 && connecting < 5500, `${sending} and ${connecting} ms`); assert.deepEqual(late, [], 'nothing goes on with a closed desk');
});

test('a cloud that answers nothing sets nothing aside: all changes wait and go up later', async t => {
  let down = false; const d = await desk(t, () => (down ? 'The operation was aborted due to timeout' : ''));
  down = true; for (let at = 0; at < 90; at++) put(d, `t${at}`);
  await d.cloud.flush(); assert.equal(d.cloud.state, 'offline'); assert.match(d.cloud.error, /too long to answer\. Your changes wait/); assert.equal(d.waiting(), 180);
  assert.equal(d.store.db.prepare('SELECT COUNT(*) n FROM cloud_queue WHERE held IS NOT NULL').get().n, 0);
  down = false; await d.cloud.flush(); assert.equal(d.waiting(), 0); assert.equal(d.cloud.state, 'connected');
});

test('a record changed many times while the cloud is away goes up once, in its newest state, also from an older queue', async t => {
  let down = false; const d = await desk(t, () => (down ? 'fetch failed' : ''));
  down = true; for (let at = 1; at <= 300; at++) put(d, 'busy', { at }); put(d, 'gone'); d.store.delete('task', 'local:gone'); put(d, 'back'); d.store.delete('task', 'local:back'); put(d, 'back', { again: true });
  assert.equal(d.waiting(), 6, 'two each: the shared copy and the backup copy'); d.sizes.length = 0; down = false; await d.cloud.flush();
  assert.equal(d.value('busy').at, 300); assert.equal(d.value('gone'), null); assert.equal(d.value('back').again, true); assert.equal(d.sizes.reduce((sum, one) => sum + one.rows, 0) <= 6, true);
  // The queue 0.0.216 left behind has no names on its rows and holds every state.
  const add = d.store.db.prepare('INSERT INTO cloud_outbox(destination,sql,args) VALUES(?,?,?)'), sql = 'INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value';
  for (let at = 1; at <= 400; at++) add.run(URL_, sql, JSON.stringify([d.cloud.workspace, 'task', `local:old"${at % 4}`, JSON.stringify({ at })])); d.sizes.length = 0; d.cloud.queue.look();
  await d.cloud.flush(); assert.equal(d.sizes.reduce((sum, one) => sum + one.rows, 0), 4); assert.deepEqual([0, 1, 2, 3].map(at => d.value(`old"${at}`).at), [400, 397, 398, 399]);
});

test('an older stamp never takes the place of a newer one, and a removed message stays removed', () => {
  const db = new DatabaseSync(':memory:'), queue = new UploadQueue(db), shared = v => ['INSERT INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES(?,?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value', ['task', 'a', '', 0, v, 'n', 'w']];
  const waits = () => db.prepare('SELECT v FROM cloud_queue ORDER BY sequence').all().map(row => row.v);
  queue.add('u', ...shared('5')); queue.add('u', ...shared('3')); assert.deepEqual(waits(), ['5', '3']); queue.add('u', ...shared('7')); assert.deepEqual(waits(), ['7']);
  assert.equal(markOf('INSERT INTO rex_chat(workspace,uid,run_id,kind,visible) VALUES(?,?,?,?,?)', ['w', 'm1', 'r', 'k', 1]).mark, markOf('INSERT INTO rex_chat(workspace,uid,run_id,v,node,deleted) VALUES(?,?,?,?,?,1)', ['w', 'm1', 'r', 'v', 'n']).mark);
  for (const [sql, wide] of [['DELETE FROM rex_events WHERE workspace=? AND visible=0 AND created_at < ?', true], ['DELETE FROM rex_events WHERE workspace=? AND run_id=?', true], ['DELETE FROM rex_records WHERE workspace=? AND kind=?', true], ['DELETE FROM rex_chat WHERE workspace=? AND run_id=?', true],
    ['DELETE FROM rex_records WHERE workspace=? AND kind=? AND id IN (?,?)', false], ['DELETE FROM rex_events WHERE workspace=? AND sequence=?', false], ['DELETE FROM rex_files WHERE workspace=? AND path=?', false], ['DELETE FROM rex_files WHERE workspace=? AND path LIKE ?', false], ['DELETE FROM rex_shared WHERE (workspace=? OR workspace IS NULL) AND kind=? AND id=?', false]]) assert.equal(isWide(sql), wide, sql);
});

test('a clean-up of the whole cloud table goes in stretches, and holds up neither sync nor later changes', async t => {
  const reads = []; let whole = false;
  const d = await desk(t, statements => { const wide = statements.find(one => /^DELETE FROM rex_events/.test(one.sql || '')); if (!wide) return ''; if (!/rowid>\? AND rowid<=\?/.test(wide.sql) || wide.args[1] - wide.args[0] > 500) { whole = true; return 'The operation was aborted due to timeout'; } reads.push(wide.args.slice(0, 2)); return ''; });
  const old = d.turso.remote.prepare('INSERT INTO rex_events(workspace,sequence,run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?,?,?)');
  d.turso.remote.exec('BEGIN'); for (let at = 1; at <= 6000; at++) old.run(d.cloud.workspace, -at, 'r', 'agent-operation', at % 2, '{}', at % 3 ? '2020-01-01' : '2030-01-01'); old.run('someone-else', -1, 'r', 'agent-operation', 0, '{}', '2020-01-01'); d.turso.remote.exec('COMMIT');
  const left = d.count("SELECT COUNT(*) n FROM rex_events WHERE NOT (visible=0 AND created_at<'2026') OR workspace='someone-else'"); let arrived = -1;
  d.cloud.onUploaded = () => { if (arrived < 0) arrived = reads.length; };
  d.cloud.enqueue('DELETE FROM rex_events WHERE workspace=? AND visible=0 AND created_at < ?', [d.cloud.workspace, '2026-01-01']); put(d, 'chatting');
  await d.cloud.flush(); assert.equal(whole, true, 'the first stretches were too wide'); assert.ok(reads.length > 10); assert.equal(arrived, 0, 'the sync went first');
  assert.equal(d.count('SELECT COUNT(*) n FROM rex_events'), left, 'exactly the rows it names'); assert.equal(d.waiting(), 0); assert.ok(d.store.get('meta', 'cloud-hidden-swept').at);
});

test('a change that comes after a clean-up of its table is not removed by it, also when the clean-up has to wait', async t => {
  let block = true; const d = await desk(t, statements => (block && /^DELETE FROM rex_events/.test(statements[0].sql || '') ? 'The operation was aborted due to timeout' : ''));
  d.store.event('run-1', 'message', { text: 'one' }, true); await d.cloud.flush(); const row = d.store.db.prepare('SELECT * FROM events ORDER BY sequence DESC LIMIT 1').get();
  d.cloud.enqueue('DELETE FROM rex_events WHERE workspace=?', [d.cloud.workspace]); d.cloud.event(row); put(d, 'other');
  await d.cloud.flush(); assert.ok(d.value('other'), 'another table goes on'); assert.equal(d.waiting(), 2, 'the clean-up and what comes after it wait');
  await d.cloud.flush(); assert.equal(d.waiting(), 2, 'in that order');
  block = false; d.store.db.exec('UPDATE cloud_queue SET held=1 WHERE held IS NOT NULL'); await d.cloud.flush(); assert.equal(d.waiting(), 0); assert.equal(d.count('SELECT COUNT(*) n FROM rex_events'), 1);
});

// A cloud that reads 50,000 rows in the time one request has; asked for a whole big table it is cut off.
const reads = found => statements => { for (const one of statements) if (/^DELETE FROM rex_(events|chat) /.test(one.sql || '') && !/ (uid|sequence)=\?/.test(one.sql)) { found.push(one); if (!/rowid>\? AND rowid<=\?/.test(one.sql) || one.args[1] - one.args[0] > 50000) return 'The operation was aborted due to timeout'; } return ''; };

test('the chats of removed clones leave a cloud table of 600,000 rows, also from a line an older version left blocked, and nothing newer goes with them', async t => {
  const found = [], d = await desk(t, reads(found)), w = d.cloud.workspace, { remote } = d.turso;
  remote.exec("BEGIN; WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<600000) INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) SELECT '" + w + "','u'||i,'run-'||(i%1000),'message',1,'text','2026-01-01','1','n',0 FROM n; INSERT INTO rex_chat(workspace,uid,run_id,v,node,deleted) VALUES('someone-else','x','run-1','1','n',0); COMMIT");
  const add = d.store.db.prepare('INSERT INTO cloud_outbox(destination,sql,args) VALUES(?,?,?)'), put_ = (sql, ...args) => add.run(URL_, sql, JSON.stringify(args)), forget = run => { put_('DELETE FROM rex_events WHERE workspace=? AND run_id=?', w, run); put_('DELETE FROM rex_chat WHERE workspace=? AND run_id=?', w, run); };
  const chat = (uid, run) => put_('INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,0) ON CONFLICT(workspace,uid) DO UPDATE SET run_id=excluded.run_id,kind=excluded.kind,visible=excluded.visible,value=excluded.value,created_at=excluded.created_at,v=excluded.v,node=excluded.node,deleted=0', w, uid, run, 'message', 1, 'new', '2026-12-23', '2', 'n');
  d.store.db.exec('BEGIN'); chat('early', 'run-1');
  for (let clone = 0; clone < 150; clone++) { forget(`run-${clone}`); for (let at = 0; at < 20; at++) chat(`new-${clone}-${at}`, `run-${500 + clone}`); }
  chat('late', 'run-1'); chat('u5', 'run-900'); d.store.db.exec('COMMIT'); d.cloud.queue.look(); d.cloud.enqueue('DELETE FROM rex_chat WHERE workspace=? AND run_id=?', [w, 'run-200']);
  let first = -1; d.cloud.onUploaded = () => { if (first < 0) first = found.length; };
  await d.cloud.flush(); assert.equal(d.waiting(), 0); assert.equal(d.cloud.state, 'connected');
  assert.equal(first, 0, 'the chats of other agents do not wait for it');
  assert.equal(d.count("SELECT COUNT(*) n FROM rex_chat WHERE uid LIKE 'u%'"), 600000 - 151 * 600 + 1, 'the removed chats and nothing else'); assert.equal(d.count("SELECT COUNT(*) n FROM rex_chat WHERE uid LIKE 'new-%'"), 3000);
  assert.deepEqual(['late', 'u5', 'early', 'x'].map(uid => remote.prepare('SELECT run_id FROM rex_chat WHERE uid=?').get(uid)?.run_id), ['run-1', 'run-900', undefined, 'run-1']);
  t.diagnostic(`${found.length} requests for 151 removed chats`); assert.ok(found.length < 80, `${found.length} requests`);
});

test('a line that does not move is told in plain words, once', async t => {
  let down = false; const d = await desk(t, () => (down ? 'The operation was aborted due to timeout' : '')), heard = []; d.cloud.onSpace = (level, more) => heard.push([level, more.waiting]);
  down = true; for (const id of ['a', 'b', 'c']) put(d, id); await d.cloud.flush(); assert.equal(d.cloud.status().still, 0, 'not at once'); assert.match(d.cloud.error, /sent again by themselves/);
  d.cloud.queue.since = Date.now() - 6 * 60000; assert.equal(d.cloud.status().still, 6); d.cloud.tellStill(); assert.deepEqual(heard, []);
  d.cloud.queue.since = Date.now() - 11 * 60000; d.cloud.tellStill(); d.cloud.tellStill(); assert.deepEqual(heard, [['still', 6]]);
  down = false; await d.cloud.flush(); assert.equal(d.cloud.status().still, 0); assert.equal(d.waiting(), 0);
});

test('23,000 waiting changes go up in under a minute, and the app never stops for long', async t => {
  let longest = 0, last = 0; const d = await desk(t, () => { beat(); return ''; }, { answered: () => { last = performance.now(); } });
  function beat() { const now = performance.now(); if (last) longest = Math.max(longest, now - last - 5); last = now; }
  const add = d.store.db.prepare('INSERT INTO cloud_outbox(destination,sql,args) VALUES(?,?,?)'), chat = 'INSERT INTO rex_events(workspace,sequence,run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,sequence) DO UPDATE SET value=excluded.value', record = 'INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value';
  d.store.db.exec('BEGIN'); for (let at = 0; at < 23000; at++) add.run(URL_, ...(at % 2 ? [chat, JSON.stringify([d.cloud.workspace, at, 'r', 'message', 1, 'x'.repeat(at % 50 ? 800 : 60000), 'now'])] : [record, JSON.stringify([d.cloud.workspace, 'run', `r${at % 6000}`, JSON.stringify({ at, text: 'y'.repeat(6000) })])])); d.store.db.exec('COMMIT');
  d.cloud.queue.look();
  // The time the stand-in cloud itself takes, in this same process, does not count.
  last = performance.now(); const timer = setInterval(beat, 5);
  const start = performance.now(); d.store.moveLogElsewhere(); await d.cloud.flush(); clearInterval(timer); const took = performance.now() - start;
  t.diagnostic(`${Math.round(took)} ms, longest pause ${Math.round(longest)} ms, ${d.sizes.length} writes`);
  assert.equal(d.waiting(), 0); assert.equal(d.count("SELECT COUNT(*) n FROM rex_events WHERE kind='message'"), 11500); assert.equal(d.count("SELECT COUNT(*) n FROM rex_records WHERE kind='run'"), 3000);
  assert.ok(took < 60000 && longest < 3000, `${took} ms, ${longest} ms`); assert.ok(d.sizes.length < 400, `${d.sizes.length} writes`);
});

test('every failed upload is in the log with reason, size and time, and without key or content; the same one is not repeated', async t => {
  let why = ''; const d = await desk(t, () => why); d.lines.length = 0;
  why = 'SQLite error: busy, key secret-key-1 eyJabc.def.ghi'; put(d, 'a', { text: 'private words' }); put(d, 'b'); await d.cloud.flush(); const first = d.lines.length; assert.ok(first > 0); await d.cloud.flush(); await d.cloud.flush();
  assert.match(d.lines[0], /^\d{4}-\S+Z Cloud upload failed: 2 changes \(2 shared\), 1 KB, after \d+\.\d s: SQLite error: busy/); assert.doesNotMatch(d.lines.join('\n'), /secret-key-1|eyJabc|private words/); assert.ok(d.lines.length <= first + 1, d.lines.join('\n'));
});

test('a key the cloud refuses is renewed at once, without a restart, and the changes go up', async t => {
  let good = 'secret-key-1'; const d = await desk(t, (_, connection) => (connection.authToken === good ? '' : 'Server returned HTTP status 401'));
  let asked = 0; d.cloud.account = { signedIn: true, saved: { url: URL_ }, summary: () => null, due: (_, { failing } = {}) => Boolean(failing), freshKey: async () => { asked++; return 'secret-key-2'; } };
  good = 'secret-key-2'; put(d, 'late'); await d.cloud.flush();
  await until(() => d.waiting() === 0 && d.cloud.state === 'connected', 'the changes did not go up'); assert.equal(asked, 1); assert.equal(d.cloud.connection.authToken, 'secret-key-2'); assert.ok(d.value('late'));
});

test('a write gets more time than a read, over real requests', async t => {
  const times = [], real = AbortSignal.timeout; const server = http.createServer((request, response) => { request.resume(); request.on('end', () => { response.writeHead(500); response.end('{}'); }); }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { AbortSignal.timeout = real; server.closeAllConnections(); server.close(); });
  const store = new Store(temporary('queue-real')); store.cloud = new TursoSync(store, { retryMs: 3600000, queue: { log() {} } }); t.after(async () => { store.cloud.ready = false; await store.cloud.close(); store.close(); });
  await store.cloud.connect({ url: 'https://localhost.invalid', authToken: 'k' }); const base = store.cloud.connection.url; assert.ok(base);
  const { createClient } = await import('@libsql/client/web'); AbortSignal.timeout = ms => { times.push(ms); return real(ms); };
  // The app's own request function, on a server of this test.
  let taken; const probe = new TursoSync(store, { clientFactory: options => { taken = options.fetch; return createClient({ url: `http://127.0.0.1:${server.address().port}`, authToken: 'k', fetch: options.fetch }); }, retryMs: 3600000, queue: { log() {} } });
  probe.connection = { url: 'https://localhost.invalid', authToken: 'k' }; await probe.open(); assert.ok(taken); times.length = 0;
  await probe.client.execute('SELECT 1').catch(() => {}); assert.ok(times.length && times.every(ms => ms === 15000), String(times)); times.length = 0;
  probe.enqueue('DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?', ['w', 'k', 'i']); probe.ready = true; await probe.flush(); assert.ok(times.includes(120000), String(times)); probe.closed = true;
});

test('chats and settings over their cloud space are told once, in plain words', async t => {
  const d = await desk(t), heard = []; let used = 2611; d.cloud.onSpace = (level, space) => heard.push([level, space.database.used]);
  d.cloud.account = { summary: () => null, signedIn: true, saved: { token: 'k' }, due: () => false, base: 'https://api.example', fetcher: async () => ({ ok: true, status: 200, json: async () => ({ plan: 'cloud', space: { paid: true, files: { used: 1, limit: 1000 }, database: { used, limit: 768 } } }) }) };
  const look = async value => { used = value; d.cloud.spaceAt = 0; await d.cloud.checkSpace(); }; await look(2611); await look(2700); await look(500); await look(900); assert.deepEqual(heard, [['database', 2611], ['database', 900]]);
  d.cloud.fail(new Error('SQL write operations are forbidden (writes are blocked, do you need to upgrade your plan?)')); assert.equal(d.cloud.state, 'full'); assert.match(d.cloud.error, /cloud space is full/);
});

test('a leftover line under the number of a new change is replaced, and nothing that waits is lost', async t => {
  let down = false; const d = await desk(t, () => (down ? 'fetch failed' : '')); down = true;
  put(d, 'before'); await d.cloud.flush(); const waited = d.waiting(), next = Number(d.store.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='cloud_outbox'").get().seq) + 1;
  const add = d.store.db.prepare("INSERT INTO cloud_queue(sequence,destination,lane,kind,run,size,mark,v,tries,held,done,top) VALUES(?,?,'events','run','r',1,'old','',5,?,1,9)");
  for (let step = 0; step < 6; step++) add.run(next + step, step % 2 ? URL_ : 'somewhere else', Date.now() + 3600000);
  for (const id of ['one', 'two', 'three']) put(d, id);
  assert.equal(d.waiting(), waited + 6, 'all of them wait');
  assert.equal(d.store.db.prepare('SELECT COUNT(*) AS n FROM cloud_outbox o LEFT JOIN cloud_queue q ON q.sequence=o.sequence AND q.destination=o.destination AND q.tries IS NULL AND q.mark IS NOT NULL WHERE q.sequence IS NULL').get().n, 0, 'each change has a line of its own');
  down = false; await d.cloud.flush(); assert.equal(d.waiting(), 0);
  for (const id of ['before', 'one', 'two', 'three']) assert.equal(d.value(id)?.title, id);
});

test('a clean-up that was half done starts again at another address, where every row has another place', async t => {
  let down = false, sweeps = 0; const d = await desk(t, statements => { if (down) return 'fetch failed'; if (/^DELETE FROM rex_chat/.test(statements[0].sql) && ++sweeps > 1) { down = true; return 'fetch failed'; } return ''; }), { cloud } = d, other = await desk(t), next = 'libsql://rex-next.example.invalid';
  const fill = (at, from, to) => { const add = at.turso.remote.prepare("INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,'human-message',1,'{}','2027-01-01','1','n',0)"); at.turso.remote.exec('BEGIN'); for (let n = from; n <= to; n++) add.run(cloud.workspace, `m${n}`, n <= 300 ? 'stays' : 'goes'); at.turso.remote.exec('COMMIT'); };
  fill(d, 1, 6000); cloud.enqueue('DELETE FROM rex_chat WHERE workspace=? AND run_id=?', [cloud.workspace, 'goes']); await cloud.flush();
  const { done } = d.store.db.prepare("SELECT done FROM cloud_queue WHERE kind='run'").get(); assert.ok(done > 300 && done < 6000, `half done: ${done}`); assert.equal(d.count('SELECT count(*) AS n FROM rex_chat'), 6300 - done);
  // What is left was copied to the other one, in its order.
  const left = d.turso.remote.prepare('SELECT * FROM rex_chat ORDER BY rowid').all(), copy = other.turso.remote.prepare(`INSERT INTO rex_chat(${Object.keys(left[0]).join(',')}) VALUES(${Object.keys(left[0]).map(() => '?').join(',')})`); for (const row of left) copy.run(...Object.values(row));
  cloud.queue.move(URL_, next); assert.equal(cloud.queue.count(next), 1); await cloud.queue.drain(other.turso.clientFactory({}), next); assert.equal(cloud.queue.count(next), 0);
  assert.deepEqual(other.turso.remote.prepare('SELECT run_id, count(*) AS n FROM rex_chat GROUP BY run_id').all().map(row => [row.run_id, Number(row.n)]), [['stays', 300]]);
});

test('what one address refused several times is sent to another one at once; what is kept back on purpose is not', async t => {
  const d = await desk(t), { queue, workspace } = d.cloud, next = 'libsql://rex-next.example.invalid', later = Date.now() + 3600000;
  for (const id of ['refused', 'kept back']) queue.add(URL_, 'DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?', [workspace, 'task', id]);
  const lines = d.store.db.prepare('SELECT sequence FROM cloud_queue WHERE sequence>0 ORDER BY sequence').all().slice(-2); d.store.db.prepare('UPDATE cloud_queue SET held=?').run(later); d.store.db.prepare('UPDATE cloud_queue SET tries=3 WHERE sequence=?').run(lines[0].sequence);
  assert.equal(queue.due(URL_), false); queue.move(URL_, next); assert.deepEqual(lines.map(line => d.store.db.prepare('SELECT held FROM cloud_queue WHERE sequence=?').get(line.sequence).held), [null, later]); assert.equal(queue.stuck(next), 0);
});
