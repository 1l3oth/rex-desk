import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { changedSince, keepStartCopy, lookAtStartCopy, startCopyOf } from '../src/start-copy.js';
import { Notifier } from '../src/notify.js';
import { Store } from '../src/store.js';
import { VaultCopies } from '../src/vault-copies.js';
import { temporary } from './helpers.js';

const KINDS = ['run', 'task', 'specialist', 'meta', 'chatcopy', 'memnote', 'chatfile'];
// What the database itself says, asked past the store.
const truth = file => { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare('SELECT kind, id, value FROM records ORDER BY kind, id').all().map(row => ({ ...row })); } finally { db.close(); } };
const sorted = rows => rows.map(({ kind, id, value }) => `${kind} ${id} ${value}`).sort();
function same(store, file, what) {
  const rows = truth(file); store.clearListCache();
  assert.deepEqual(sorted(store.everyRecord()), sorted(rows), `${what}: all records`);
  for (const kind of new Set([...KINDS, ...rows.map(row => row.kind)])) {
    const mine = rows.filter(row => row.kind === kind);
    assert.deepEqual(store.list(kind).map(value => JSON.stringify(value)).sort(), mine.map(row => row.value).sort(), `${what}: the list of ${kind}`);
    for (const row of mine) assert.equal(store.text(kind, row.id), row.value, `${what}: ${kind} ${row.id}`);
    assert.equal(store.get(kind, 'nobody'), undefined, what);
  }
}
const keep = (store, file, more) => keepStartCopy(store, file, { first: 1e8, every: 1e8, fromBytes: 1, ...more });
function desk(name) {
  const directory = temporary(name), file = path.join(directory, 'desk.sqlite'), store = new Store(directory);
  for (let n = 0; n < 300; n += 1) store.put(KINDS[n % KINDS.length], `r${n}`, { id: `r${n}`, n, text: 'x'.repeat(n * 7) });
  return { directory, file, store };
}
// A bad spot on the disk: the records after the first pages, so the mark stays good. In place, so a program that has the file open meets it too.
const damage = file => { const name = startCopyOf(file), from = 8192 * 4, size = statSync(name).size - from, disk = openSync(name, 'r+'); try { writeSync(disk, Buffer.alloc(size, 7), 0, size, from); } finally { closeSync(disk); } };
const again = async (directory, file) => { const good = await lookAtStartCopy(file, { fromBytes: 1 }); return { good, store: new Store(directory, { startCopy: good }) }; };

test('a start from the small copy finds what the database has, whatever was written since and by whom', async () => {
  const { directory, file, store } = desk('start-same');
  await keep(store, file).turn(); assert.ok(existsSync(startCopyOf(file)));
  assert.equal(changedSince(store.db), 0);
  assert.equal(new DatabaseSync(startCopyOf(file)).prepare("SELECT count(*) AS n FROM records WHERE kind='chatfile'").get().n, 0, 'the files of the chats stay where they are');
  let seed = 11; const some = most => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
  const write = at => {
    const kind = KINDS[some(KINDS.length)], id = `r${some(360)}`, value = { id, at, text: 'y'.repeat(some(9000)) }, text = JSON.stringify(value);
    [() => store.put(kind, id, value), () => store.delete(kind, id), () => store.putMany([{ kind, id, value }, { kind, id: `${id}b`, value: { ...value, id: `${id}b` } }]), () => store.deleteMany(kind, [id]), () => store.keepCopy(kind, id, value),
      () => store.db.prepare('INSERT OR REPLACE INTO records(kind,id,value) VALUES(?,?,?)').run(kind, id, text), () => store.db.prepare('INSERT OR IGNORE INTO records(kind,id,value) VALUES(?,?,?)').run(kind, `${id}c`, text),
      () => store.db.prepare('UPDATE records SET value=? WHERE kind=? AND id=?').run(text, kind, id), () => store.db.prepare('UPDATE OR IGNORE records SET id=? WHERE kind=? AND id=?').run(`${id}d`, kind, id),
      () => { try { store.transaction(() => { store.put(kind, id, value); throw new Error('undone'); }); } catch { /* Meant. */ } }][some(10)]();
  };
  let open = store; const keeper = keep(store, file); await keeper.turn();
  for (let round = 0; round < 5; round += 1) {
    for (let at = 0; at < 60; at += 1) { write(at); store.clearListCache(); }
    if (round % 2 === 1) await keeper.turn();
    const next = await again(directory, file); assert.equal(next.good, true); assert.ok(next.store.start);
    same(next.store, file, `round ${round}`); next.store.close();
  }
  open.close();
});

test('a desk that reads from the copy reads right while the copy is brought up to date and it writes itself', async () => {
  const { directory, file, store } = desk('start-meanwhile'); await keep(store, file).turn(); store.close();
  const { store: open } = await again(directory, file), keeper = keep(open, file); assert.ok(open.start);
  for (let round = 0; round < 5; round += 1) {
    for (let n = 0; n < 40; n += 1) open.put('task', `r${(round * 37 + n * 11) % 300}`, { round, n, text: 'z'.repeat(n * 90) });
    open.put('specialist', 'still', { round }); // Written before the step and not again: it moves into the copy while the desk reads it.
    const busy = keeper.turn(); let wrote = 0;
    for (let done = false; !done;) { done = await Promise.race([busy.then(() => true), new Promise(resolve => setTimeout(resolve, 1, false))]); open.put('task', `r${wrote % 90}`, { round, wrote }); open.delete('meta', `r${wrote % 60}`); wrote += 1; assert.equal(open.get('task', `r${(wrote - 1) % 90}`).wrote, wrote - 1); assert.equal(open.get('specialist', 'still').round, round); }
    same(open, file, `round ${round}`);
  }
  open.close();
  const next = await again(directory, file); assert.equal(next.good, true); same(next.store, file, 'the next start'); next.store.close();
});

test('a list that is read at the very moment the copy is brought up to date has every change', async () => {
  const { directory, file, store } = desk('start-between'); await keep(store, file).turn(); store.close();
  const { store: open } = await again(directory, file), keeper = keep(open, file), hold = new Int32Array(new SharedArrayBuffer(4));
  // The whole step of the worker falls between the first and the second look into the two files.
  const read = async what => {
    const kept = {}; let busy = null;
    const step = () => { if (busy) return; busy = keeper.turn(); const until = Date.now() + 20000; while (changedSince(open.db) && Date.now() < until) Atomics.wait(hold, 0, 0, 5); assert.equal(changedSince(open.db), 0, 'the step came in between'); };
    for (const part of ['all', 'changed', 'newKinds', 'oldKinds']) { const real = kept[part] = open.start[part]; open.start[part] = { all: (...given) => { const rows = real.all(...given); step(); return rows; } }; }
    try { return what(); } finally { Object.assign(open.start, kept); await busy; }
  };
  open.put('task', 'r1', { now: 1 }); open.delete('task', 'r8'); open.put('task', 'added', { now: 1 }); open.clearListCache();
  const tasks = await read(() => open.texts('task').rows); assert.equal(tasks.get('r1'), '{"now":1}'); assert.equal(tasks.has('r8'), false); assert.equal(tasks.get('added'), '{"now":1}');
  open.put('brandnew', 'b1', { now: 2 });
  assert.deepEqual(sorted(await read(() => open.everyRecord())), sorted(truth(file)));
  open.close();
});

test('an older version of Rex Desk that knows nothing of the copy cannot make it wrong', async () => {
  const { directory, file, store } = desk('start-older'); await keep(store, file).turn(); store.close();
  const older = new DatabaseSync(file);
  older.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run('task', 'r1', '{"older":1}');
  older.exec("DELETE FROM records WHERE kind='run'"); older.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('newkind', 'n1', '{"new":1}'); older.close();
  const next = await again(directory, file); assert.equal(next.good, true); same(next.store, file, 'after it');
  assert.deepEqual(next.store.list('newkind'), [{ new: 1 }]); assert.deepEqual(next.store.list('run'), []); next.store.close();
});

test('a copy that is damaged, of another moment or of another desk is not used, and the desk opens as before', async () => {
  const { directory, file, store } = desk('start-refused'), name = startCopyOf(file); await keep(store, file).turn(); store.close();
  const good = readFileSync(name), refused = async why => { const next = await again(directory, file); assert.equal(next.good, false, why); assert.equal(next.store.start, null); assert.equal(existsSync(name), false, `${why}: taken away`); same(next.store, file, why); next.store.close(); };
  writeFileSync(name, good.subarray(0, good.length / 2)); await refused('cut off');
  const bent = Buffer.from(good); bent.fill(7, 8192 * 2, 8192 * 4); writeFileSync(name, bent); await refused('damaged');
  for (const page of [0.3, 0.6, 0.9].map(part => Math.floor(good.length / 8192 * part))) { const hurt = Buffer.from(good); hurt.fill(7, 8192 * page, 8192 * (page + 1)); writeFileSync(name, hurt); await refused(`page ${page} of the records is damaged`); }
  writeFileSync(name, 'not a database'); await refused('something else');
  const other = desk('start-other'); await keep(other.store, other.file).turn(); other.store.close();
  writeFileSync(name, readFileSync(startCopyOf(other.file))); await refused('of another desk');
  await refused('gone');
  writeFileSync(name, good); const next = await again(directory, file); assert.equal(next.good, true); next.store.close();
});

test('broken off after the copy and before the list: the open desk reads right, and the next start makes a new copy', async () => {
  const { directory, file, store } = desk('start-broken'); await keep(store, file).turn(); store.close();
  const { store: open } = await again(directory, file), said = []; open.put('task', 'r1', { now: 1 }); open.put('task', 'fresh', { now: 2 });
  const copy = new DatabaseSync(startCopyOf(file)); copy.exec('BEGIN'); copy.prepare("INSERT INTO records VALUES('task','r1','{\"now\":1}') ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value").run(); copy.prepare("UPDATE start_copy SET mark='another'").run(); copy.exec('COMMIT'); copy.close();
  same(open, file, 'the open desk'); await keep(open, file, { log: text => said.push(text) }).turn(); same(open, file, 'after a try'); assert.match(said.join(), /next start makes a new one/);
  open.close();
  const next = await again(directory, file); assert.equal(next.good, false); same(next.store, file, 'the next start');
  await keep(next.store, file).turn(); next.store.close();
  const last = await again(directory, file); assert.equal(last.good, true); same(last.store, file, 'and the one after'); last.store.close();
});

test('a damaged copy is made anew by itself, and the start after that uses it', async () => {
  const { directory, file, store } = desk('start-healed'); await keep(store, file).turn(); store.close(); damage(file);
  const { good, store: open } = await again(directory, file); assert.equal(good, false); const keeper = keep(open, file); await keeper.turn(); await keeper.stop(); open.close();
  const next = await again(directory, file); assert.equal(next.good, true); assert.ok(next.store.start); same(next.store, file, 'the next start'); next.store.close();
});

// How often this program read from a file. macOS does not say.
const reads = () => (process.platform === 'win32' ? process.resourceUsage().fsRead : Number(/syscr: (\d+)/.exec(readFileSync('/proc/self/io', 'utf8'))[1]));
// The copy as versions up to 0.1.4 made it.
function madeOld(file) {
  const db = new DatabaseSync(startCopyOf(file));
  db.exec('ALTER TABLE records RENAME TO was; CREATE TABLE records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id)) WITHOUT ROWID; INSERT INTO records SELECT kind, id, value FROM was; DROP TABLE was'); db.close();
}

test('looking up a record in the copy reads that record and not the ones around it', { skip: process.platform === 'darwin' }, async () => {
  const { directory, file, store } = desk('start-reads');
  store.transaction(() => { for (let n = 0; n < 1500; n += 1) store.put('task', `big${n}`, { id: `big${n}`, text: 'x'.repeat(2000 + (n % 9) * 2000) }); });
  await keep(store, file).turn(); store.close(); const { store: open } = await again(directory, file); assert.ok(open.start);
  const look = () => { const before = reads(); for (let n = 0; n < 1000; n += 1) open.get('task', `big${(n * 37) % 1500}`); return (reads() - before) / 1000; };
  look(); const each = look(); open.close();
  assert.ok(each < 5, `${each} reads for each record`);
});

test('a copy of the old layout still opens the desk, then a new one is made', async () => {
  const { directory, file, store } = desk('start-layout'); await keep(store, file).turn(); store.close(); madeOld(file);
  const { good, store: open } = await again(directory, file); assert.equal(good, true); assert.equal(open.start.old, true); same(open, file, 'the old layout');
  const keeper = keep(open, file); await keeper.turn(); assert.equal(open.start, null, 'it is left'); same(open, file, 'after it was left'); await keeper.stop(); open.close();
  const next = await again(directory, file); assert.equal(next.good, true); assert.equal(next.store.start.old, false); same(next.store, file, 'the new layout'); next.store.close();
});

test('a copy of the old layout stays when no new one can be made: the next start is quick too', async () => {
  const { directory, file, store } = desk('start-layout-stays'); await keep(store, file).turn(); store.close(); madeOld(file);
  // A folder in the way of the new one, as good as a full disk.
  const wall = `${startCopyOf(file)}.new`; mkdirSync(path.join(wall, 'in'), { recursive: true });
  const { store: open } = await again(directory, file), keeper = keep(open, file); await keeper.turn(); assert.equal(open.start, null, 'it is left'); open.put('task', 'late', { id: 'late' }); await keeper.stop(); open.close();
  const next = await again(directory, file); assert.equal(next.good, true, 'the good copy is still there'); same(next.store, file, 'the next start');
  rmSync(wall, { recursive: true }); const later = keep(next.store, file); await later.turn(); await later.stop(); next.store.close();
  const last = await again(directory, file); assert.equal(last.good, true); assert.equal(last.store.start.old, false, 'made anew once there is room'); same(last.store, file, 'the new layout'); last.store.close();
});

test('a copy that gets damaged while the desk is open: every reading goes on from the database, and a new copy is made', async () => {
  const pages = async store => { const rows = []; for await (const page of VaultCopies.prototype.pages.call({ store, wait: 0 }, 'memnote')) rows.push(...page.map(row => row.id)); return rows; };
  const ways = { get: store => [5, 68, 194, 292].map(n => store.get('memnote', `r${n}`)), list: store => store.list('memnote').map(note => note.id), 'a query': store => store.listBy('memnote', 'id', 'r5'), 'every record': store => sorted(store.everyRecord()), 'page by page': pages, 'the bell': store => new Notifier(store, {}).start().asked.size };
  const { directory, file, store } = desk('start-hurt'); store.put('chatcopy', 'r4', { id: 'r4', asks: [{ id: 'q1' }] }); await keep(store, file).turn(); store.close(); const name = startCopyOf(file), sound = readFileSync(name), whole = new Store(directory);
  const right = {}; for (const [way, read] of Object.entries(ways)) right[way] = await read(whole); whole.close();
  for (const [way, read] of Object.entries(ways)) {
    for (const end of ['', '-wal', '-shm']) rmSync(name + end, { force: true }); writeFileSync(name, sound);
    const { store: open } = await again(directory, file); assert.ok(open.start, way);
    open.clearListCache(); for (const kind of ['run', 'interaction', 'roommsg']) open.list(kind); damage(file);
    assert.deepEqual(await read(open), right[way], way); assert.equal(open.start, null, `${way}: the copy is left`); same(open, file, way); open.close();
  }
  await keep(new Store(directory), file).turn(); const { store: open } = await again(directory, file), keeper = keep(open, file); assert.ok(open.start);
  damage(file); for (let n = 0; n < 300; n += 1) open.put('task', `r${n}`, { n }); // Bringing it up to date meets the bad spot.
  await keeper.turn(); assert.equal(open.start, null); same(open, file, 'after the step'); await keeper.turn(); await keeper.stop(); open.close();
  const next = await again(directory, file); assert.equal(next.good, true); same(next.store, file, 'the next start'); next.store.close();
});

test('a copy nobody uses any more is taken away: it still has what was deleted since', async () => {
  const { directory, file, store } = desk('start-unused'), name = startCopyOf(file), gone = why => assert.deepEqual(readdirSync(directory).filter(entry => entry.startsWith(path.basename(name))), [], why);
  await keep(store, file).turn(); writeFileSync(`${name}.new`, 'half'); assert.equal(await lookAtStartCopy(file, { fromBytes: 1e12 }), false); gone('the desk is small now');
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); const keeper = keep(store, file, { fromBytes: statSync(file).size }); await keeper.turn(); assert.ok(existsSync(name));
  store.db.exec("DELETE FROM records WHERE kind='chatfile'; VACUUM; PRAGMA wal_checkpoint(TRUNCATE)"); await keeper.turn(); gone('it got small while it was open'); store.close();
});

test('notes read page by page are the ones of that moment, also when one changes between two pages', async () => {
  const { directory, file, store } = desk('start-pages'); store.putMany(Array.from({ length: 700 }, (_, n) => ({ kind: 'memnote', id: `s${n}`, value: { id: `s${n}` } }))); await keep(store, file).turn(); store.close();
  const { store: open } = await again(directory, file), read = new Map(); let page = 0;
  for await (const rows of VaultCopies.prototype.pages.call({ store: open, wait: 0 }, 'memnote')) {
    for (const row of rows) read.set(row.id, row.value);
    if (++page === 6) { const last = open.list('memnote').map(note => note.id).sort(); open.put('memnote', last.at(-1), { id: last.at(-1), now: 1 }); open.delete('memnote', last.at(-2)); }
  }
  assert.ok(page > 7); assert.deepEqual([...read].sort(), truth(file).filter(row => row.kind === 'memnote').map(row => [row.id, row.value]).sort());
  open.close();
});

test('a record with an empty id, or one that became a chat file, is there once like every other', async () => {
  const { directory, file, store } = desk('start-odd'); store.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('task', '', '{"odd":1}');
  for (const n of [1, 2, 3, 4]) store.put('chatcopy', `big${n}`, { n, text: 'b'.repeat(700000) });
  await keep(store, file).turn(); store.db.exec("UPDATE records SET kind='chatfile' WHERE kind='task' AND id='r1'"); store.close();
  const next = await again(directory, file); assert.equal(next.good, true); same(next.store, file, 'the next start'); next.store.close();
});

test('a step that was held up is made up for later, and not only by the next start', { timeout: 60000 }, async () => {
  const { directory, file, store } = desk('start-held'); await keep(store, file).turn(); store.close();
  const { store: open } = await again(directory, file), said = [], until = async (what, done) => { for (let n = 0; !done(); n += 1) { assert.ok(n < 1500, what); await new Promise(resolve => setTimeout(resolve, 20)); } }; open.put('task', 'r1', { now: 1 });
  const holder = new DatabaseSync(startCopyOf(file)); holder.exec('BEGIN IMMEDIATE'); const keeper = keep(open, file, { first: 1, every: 50, log: text => said.push(text) });
  await until('it says why', () => said.length); assert.match(said[0], /locked/); assert.equal(changedSince(open.db), 1);
  holder.exec('ROLLBACK'); holder.close(); await until('it is made up for', () => changedSince(open.db) === 0); await keeper.stop(); same(open, file, 'after it'); open.close();
});

test('a program that waits for the copy does not end before it is done', () => {
  const file = path.join(temporary('start-wait'), 'desk.sqlite'), program = `${file}.mjs`, copy = new URL('../src/start-copy.js', import.meta.url).href;
  const code = `import { DatabaseSync } from 'node:sqlite'; import { keepStartCopy, lookAtStartCopy } from ${JSON.stringify(copy)};
    const file = ${JSON.stringify(file)}, db = new DatabaseSync(file); db.exec("CREATE TABLE records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id)); INSERT INTO records VALUES('task','a','1')");
    const keeper = keepStartCopy({ db }, file, { fromBytes: 1, first: 1e8 }), hold = setTimeout(() => {}, 1e8); await keeper.turn(); clearTimeout(hold);
    console.log('good', await lookAtStartCopy(file, { fromBytes: 1 })); db.exec("UPDATE records SET value='2'"); await keeper.stop(); console.log('closed');`;
  writeFileSync(program, code); const { stdout, stderr, status } = spawnSync(process.execPath, [program], { encoding: 'utf8' });
  assert.match(stdout, /good true\s+closed/, stderr); assert.equal(status, 0);
});

test('closing puts what changed last into the copy', async () => {
  const { directory, file, store } = desk('start-closing'), keeper = keep(store, file); await keeper.turn();
  store.put('task', 'last', { last: 1 }); assert.equal(changedSince(store.db), 1); await keeper.stop(); assert.equal(changedSince(store.db), 0); store.close();
  const next = await again(directory, file); assert.equal(next.good, true); same(next.store, file, 'the next start'); next.store.close();
});

test('closing does not wait for a disk that holds up the first copy', { timeout: 120000 }, async () => {
  const { directory, file, store } = desk('start-slow'), holder = new DatabaseSync(file); holder.exec('BEGIN IMMEDIATE'); // The step now hangs for up to a minute.
  const keeper = keep(store, file), making = keeper.turn(), began = Date.now(); await new Promise(resolve => setTimeout(resolve, 1500));
  await keeper.stop(); assert.ok(Date.now() - began < 15000, `closed after ${Date.now() - began} ms`); store.close(); holder.exec('ROLLBACK'); holder.close(); await making;
  const next = await again(directory, file); assert.equal(next.good, false); await keep(next.store, file).turn(); next.store.close();
  const last = await again(directory, file); assert.equal(last.good, true); same(last.store, file, 'after it'); last.store.close();
});

test('closing while the copy is being made leaves no half of it', async () => {
  const { directory, file, store } = desk('start-stopped'), keeper = keep(store, file), making = keeper.turn();
  await keeper.stop(); await making; store.close();
  const next = await again(directory, file); same(next.store, file, 'after it'); next.store.close();
  assert.equal(existsSync(`${startCopyOf(file)}.new`), false);
});

test('a big desk opens from the copy the second time, and shows the same', { timeout: 120000 }, async () => {
  const directory = temporary('start-desk'), file = path.join(directory, 'desk.sqlite'), open = () => createApp({ dataDirectory: directory, port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const shown = async app => { const { agents, runs, tasks } = await (await fetch(`${app.address}/api/state`, { headers: { 'x-rex-desk': '1' } })).json(); return JSON.parse(JSON.stringify({ agents, runs, tasks })); };
  let app = await open();
  const agent = app.desk.specialists.create({ name: 'Builder', purpose: 'Tests' });
  for (let n = 0; n < 40; n += 1) { app.store.put('run', `run${n}`, { id: `run${n}`, role: 'worker', specialistId: agent.id, title: `Run ${n}`, state: 'finished', createdAt: new Date(n * 1000).toISOString(), cwd: directory, taskIds: [] }); app.store.put('chatfile', `f${n}`, { id: `f${n}`, data: 'q'.repeat(1800000) }); }
  assert.equal(app.store.start, null); const before = await shown(app); assert.equal(before.runs.length, 40);
  await keepStartCopy(app.store, file, { first: 1e8 }).turn(); await app.close();
  assert.ok(statSync(file).size > 64 * 1048576); assert.ok(statSync(startCopyOf(file)).size < 2 * 1048576);
  app = await open();
  try { assert.ok(app.store.start, 'from the copy'); assert.equal(app.desk.notesPending, false); assert.deepEqual(await shown(app), before); }
  finally { await app.close(); }
});
