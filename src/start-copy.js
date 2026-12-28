// The records a desk reads to open, in one small file of their own beside the database.
//
// On an old desk the agents, chats, tasks and settings lie all over a file of gigabytes, and on a hard disk each one is a seek
// of its own: 1 to 10 minutes at every start. In the copy they lie together and are read in one go.
//
// The database stays the only truth. Triggers in it write down every record that changed since the copy was made, whoever wrote
// it, so an older version of Rex Desk cannot make the copy wrong either. A record on that list is read from the database, every
// other one from the copy. Both carry the same mark, so a copy of another moment or another database is never used.
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const MB = 1024 * 1024;
// The files of the chats stay in the database alone: they are what makes it big, and no start reads them.
const BIG = 'chatfile';
export const startCopyOf = file => `${file}.start`;
const parts = name => [name, `${name}-wal`, `${name}-shm`, `${name}-journal`];
// A copy nobody reads any more goes: it would keep for good what the person deleted since.
const clear = file => { for (const name of [startCopyOf(file), `${startCopyOf(file)}.new`]) for (const part of parts(name)) try { rmSync(part, { force: true }); } catch { /* Another program holds it; the next start tries again. */ } };
const note = row => `DELETE FROM start_changed WHERE kind IS ${row}.kind AND id IS ${row}.id; INSERT INTO start_changed(kind,id) VALUES(${row}.kind,${row}.id);`;
// The list has its own two steps instead of OR REPLACE: a trigger takes over the conflict rule of the statement that fired it,
// and under INSERT OR IGNORE a record would keep its old number and count as copied.
const SETUP = `CREATE TABLE IF NOT EXISTS start_copy (one INTEGER PRIMARY KEY CHECK (one=1), mark TEXT);
  CREATE TABLE IF NOT EXISTS start_changed (n INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, id TEXT, UNIQUE(kind,id));
  CREATE TRIGGER IF NOT EXISTS start_added AFTER INSERT ON records WHEN new.kind IS NOT '${BIG}' BEGIN ${note('new')} END;
  CREATE TRIGGER IF NOT EXISTS start_written AFTER UPDATE ON records WHEN new.kind IS NOT '${BIG}' OR old.kind IS NOT '${BIG}' BEGIN ${note('old')} ${note('new')} END;
  CREATE TRIGGER IF NOT EXISTS start_removed AFTER DELETE ON records WHEN old.kind IS NOT '${BIG}' BEGIN ${note('old')} END;`;

const markIn = db => { try { return db.prepare('SELECT mark FROM start_copy').get()?.mark || ''; } catch { return ''; } };
const open = file => { const db = new DatabaseSync(file); try { db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL'); return db; } catch (error) { db.close(); throw error; } };
// Up to 0.1.4 the values stood inside the tree of names (WITHOUT ROWID): finding one record read about eight others whole, from the disk
// each time, because SQLite never keeps long values in memory. A busy desk read 1 GB a minute that way.
const LAYOUT = 'CREATE TABLE records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id))';
const oldLayout = copy => /WITHOUT ROWID/i.test(copy.prepare("SELECT sql FROM sqlite_master WHERE name='records'").get()?.sql || '');
export const changedSince = db => { try { return Number(db.prepare('SELECT count(*) AS n FROM start_changed').get().n); } catch { return 0; } };

// The copy as the desk reads it. It can be brought up to date meanwhile (see refresh): at every moment each record that differs
// is still on the list, because the list is only shortened after the copy has the new records. So the list is always read first
// and the copy after it: a record that leaves the list in between is in the copy by then.
export class StartCopy {
  constructor(db, copy) {
    this.db = db; this.copy = copy; this.old = oldLayout(copy);
    this.all = copy.prepare('SELECT id, value FROM records WHERE kind=?'); this.one = copy.prepare('SELECT value FROM records WHERE kind=? AND id=?');
    this.main = db.prepare('SELECT value FROM records WHERE kind=? AND id IS ?');
    this.isChanged = db.prepare('SELECT 1 FROM start_changed WHERE kind=? AND id=?'); this.changed = db.prepare('SELECT id FROM start_changed WHERE kind=?');
    this.newKinds = db.prepare('SELECT DISTINCT kind FROM start_changed'); this.oldKinds = copy.prepare('SELECT DISTINCT kind FROM records');
  }
  // Null when there is no copy that belongs to this database as it is now.
  static open(db, file) {
    const name = startCopyOf(file); if (!existsSync(name)) return null;
    let copy;
    try { copy = open(name); const mark = markIn(db); if (mark && mark === markIn(copy)) return new StartCopy(db, copy); } catch { /* A damaged copy is no copy. */ }
    try { copy?.close(); } catch { /* It never opened. */ }
    return null;
  }
  has(kind) { return kind !== BIG; }
  get(kind, key) { return (this.isChanged.get(kind, key) ? this.main : this.one).get(kind, key)?.value; }
  // All records of a kind, in the order of their ids; `more` when new ones stand at the end.
  list(kind) {
    const changed = this.changed.all(kind), rows = new Map(this.all.all(kind).map(row => [row.id, row.value])); let more = false;
    for (const { id } of changed) { const row = this.main.get(kind, id); if (!row) rows.delete(id); else { more ||= !rows.has(id); rows.set(id, row.value); } }
    return { rows, more };
  }
  // The kinds there are, those of the chats' files too.
  kinds() { return [...new Set([...this.newKinds.all(), ...this.oldKinds.all()].map(row => row.kind).concat(BIG))]; }
  // Whether the copy alone says everything about a kind, for a query of its own.
  whole(kind) { return this.has(kind) && !this.changed.get(kind); }
  close() { this.copy.close(); }
}

// ---- The work on the disk, in a thread of its own.
const stopped = flags => Atomics.load(flags, 0) === 1;
// As long as the step took, so the disk stays free for the desk half of the time.
const rest = (flags, since) => { const took = Math.min(2000, performance.now() - since); if (took > 5) Atomics.wait(flags, 0, 0, took); };

// Front to back, into the memory of the system.
function readThrough(name) {
  const chunk = Buffer.allocUnsafe(4 * MB), fd = openSync(name, 'r');
  try { for (let at = 0, read; (read = readSync(fd, chunk, 0, chunk.length, at)); at += read); } finally { closeSync(fd); }
}
const sound = copy => copy.prepare('PRAGMA quick_check').get().quick_check === 'ok';
// Whether an error came from a bad spot in the copy, and not from the database or from a lock.
function broken(file, { errcode }) {
  if (![10, 11, 26].includes(errcode & 255)) return false; // SQLite: cannot read, malformed, not a database.
  let copy; try { copy = open(startCopyOf(file)); return !sound(copy); } catch { return true; } finally { copy?.close(); }
}
// Reads the copy, and says whether it can be used: it belongs to this database and is not damaged.
function look(file) {
  const name = startCopyOf(file); if (!existsSync(name)) return false;
  const db = open(file); let mark; try { mark = markIn(db); } finally { db.close(); }
  if (!mark) return false;
  readThrough(name);
  const copy = open(name); try { return markIn(copy) === mark && sound(copy); } finally { copy.close(); }
}

const newest = db => Number(db.prepare('SELECT max(n) AS n FROM start_changed').get().n || 0);
// From here on the copy counts for all that changed up to `upto`. What changed after that keeps its place on the list.
function agree(db, mark, upto) {
  db.exec('BEGIN IMMEDIATE');
  try { db.prepare('INSERT INTO start_copy(one,mark) VALUES(1,?) ON CONFLICT(one) DO UPDATE SET mark=excluded.mark').run(mark); db.prepare('DELETE FROM start_changed WHERE n<=?').run(upto); db.exec('COMMIT'); }
  catch (error) { try { db.exec('ROLLBACK'); } catch { /* Rolled back already. */ } throw error; }
}
// A new copy of everything, in small steps. A record that changes meanwhile is on the list with a later number.
function make(db, file, flags) {
  const name = startCopyOf(file), next = `${name}.new`, step = db.prepare('SELECT id, value FROM records WHERE kind=? AND id>=? ORDER BY id LIMIT 128');
  for (const part of parts(next)) rmSync(part, { force: true });
  db.exec(SETUP);
  if (db.prepare('SELECT 1 FROM records WHERE kind IS NULL OR id IS NULL LIMIT 1').get()) throw new Error('a record without a name');
  const upto = newest(db), mark = randomUUID(), kinds = db.prepare('SELECT DISTINCT kind FROM records').all().map(row => row.kind).filter(kind => kind !== BIG);
  let copy = new DatabaseSync(next);
  try {
    copy.exec(`PRAGMA page_size=8192; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; ${LAYOUT}; CREATE TABLE start_copy (one INTEGER PRIMARY KEY CHECK (one=1), mark TEXT);`);
    const add = copy.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)');
    for (const kind of kinds) for (let last, rows; ;) {
      if (stopped(flags)) return false;
      const at = performance.now(); let size = 0; rows = [];
      // A step ends after about a megabyte: only between two of them can a closing desk stop this.
      for (const row of step.iterate(kind, last ?? '')) { if (row.id === last) continue; rows.push(row); if ((size += row.value.length) > MB) break; }
      if (!rows.length) break;
      const room = statfsSync(path.dirname(file)); if (Number(room.bavail) * Number(room.bsize) < 256 * MB) throw new Error('not enough free disk space');
      copy.exec('BEGIN'); for (const row of rows) add.run(kind, row.id, row.value); copy.exec('COMMIT');
      last = rows.at(-1).id; rest(flags, at);
    }
    copy.prepare('INSERT INTO start_copy(one,mark) VALUES(1,?)').run(mark);
    copy.close(); copy = null;
    const fd = openSync(next, 'r+'); try { fsyncSync(fd); } finally { closeSync(fd); }
    // A log left beside the old copy would be read into the new one.
    for (const part of parts(name)) rmSync(part, { force: true });
    renameSync(next, name);
    agree(db, mark, upto); return true;
  } finally { copy?.close(); for (const part of parts(next)) rmSync(part, { force: true }); }
}
// Brings the copy up to date with what changed. The copy has it, safe on the disk, before the list gets shorter.
function refresh(db, file, flags) {
  const copy = open(startCopyOf(file));
  try {
    // Another mark after a step that broke off: the desk that is open may read on, and the next start makes a new copy.
    const mark = markIn(db); if (!mark || mark !== markIn(copy)) return false;
    const upto = newest(db); if (!upto) return true;
    const rows = db.prepare('SELECT kind, id FROM start_changed WHERE n<=? ORDER BY kind, id').all(upto), read = db.prepare('SELECT value FROM records WHERE kind IS ? AND id IS ?');
    copy.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    const put = copy.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value'), drop = copy.prepare('DELETE FROM records WHERE kind=? AND id=?'), next = randomUUID();
    copy.exec('BEGIN IMMEDIATE');
    try {
      for (const { kind, id } of rows) { if (stopped(flags)) { copy.exec('ROLLBACK'); return true; } const row = read.get(kind, id); if (row) put.run(kind, id, row.value); else drop.run(kind, id); }
      copy.prepare('UPDATE start_copy SET mark=?').run(next); copy.exec('COMMIT');
    } catch (error) { try { copy.exec('ROLLBACK'); } catch { /* Rolled back already. */ } throw error; }
    agree(db, next, upto);
    copy.exec('PRAGMA wal_checkpoint(PASSIVE)');
    return true;
  } finally { copy.close(); }
}
function work({ task, file, flags }) {
  if (task === 'look') return look(file);
  // A big write of the desk may hold the database for a while; waiting here holds up nobody.
  const db = open(file); db.exec('PRAGMA busy_timeout=60000');
  try { return task === 'make' ? make(db, file, flags) : refresh(db, file, flags); } catch (error) { error.damaged = task === 'refresh' && broken(file, error); throw error; } finally { db.close(); }
}
if (!isMainThread && workerData?.startCopy) { let good = false; try { good = work(workerData.startCopy); } catch (error) { parentPort.postMessage({ error: error.message, damaged: error.damaged }); } parentPort.postMessage({ good }); }

function run(startCopy) {
  const flags = new Int32Array(new SharedArrayBuffer(4)), worker = new Worker(new URL(import.meta.url), { workerData: { startCopy: { ...startCopy, flags } } });
  const done = new Promise(resolve => {
    let good = false, error = '', damaged = false;
    worker.on('message', message => { if (message.error) ({ error, damaged } = message); else good = message.good; });
    worker.once('error', problem => { error = problem.message; }); worker.once('exit', () => resolve({ good, error, damaged }));
  });
  worker.unref();
  // Somebody waits for it now, so the program must not end before it.
  const ended = () => { worker.ref(); return done; };
  // It may go on for `grace`, then it is asked to stop, and after `limit` nobody waits any more: one reading of a slow disk can
  // take a minute. The thread then ends by itself, or with the program, which both files stand like a power cut.
  function stop(grace, limit) {
    let cut; const ask = setTimeout(() => { Atomics.store(flags, 0, 1); Atomics.notify(flags, 0); }, grace);
    const enough = new Promise(resolve => { cut = setTimeout(() => { worker.unref(); resolve(); }, limit); });
    return Promise.race([ended(), enough]).finally(() => { clearTimeout(ask); clearTimeout(cut); });
  }
  return { ...startCopy, done, ended, stop };
}
const bigEnough = (file, fromBytes) => { try { return statSync(file).size >= fromBytes; } catch { return false; } };
// Before a desk opens: true when its copy is good, and then it is in memory. Any other copy is taken away, so a new one is made.
export async function lookAtStartCopy(file, { fromBytes = 64 * MB } = {}) {
  const good = bigEnough(file, fromBytes) && existsSync(startCopyOf(file)) && (await run({ task: 'look', file }).ended()).good;
  if (!good) clear(file); return good;
}

// Keeps the copy of an open desk: made when there is none, then brought up to date every few minutes while something changes.
// `store.start` is the copy the desk reads from now; it cannot be replaced then, only brought up to date or left (leaveStart).
export function keepStartCopy(store, file, { after = Promise.resolve(), first = 90000, every = 120000, fromBytes = 64 * MB, log = () => {} } = {}) {
  let timer = null, job = null, over = false, off = false, made = false, left = false, told = '';
  // Only a copy that was found good before the desk opened, or that was made since, is brought up to date.
  const have = () => Boolean(store.start) || (made && existsSync(startCopyOf(file)));
  const again = wait => { if (over || off) return; timer = setTimeout(() => void turn().catch(error => log(`Start copy: ${error.message}`)), wait); timer.unref?.(); };
  async function turn() {
    timer = null; if (over || store.closed) return;
    try {
      if (!bigEnough(file, fromBytes)) { if (made) clear(file); made = false; return; }
      // One of the old layout is good for a quick start and too slow to work with: it is left, and made anew in the new one.
      if (store.start?.old) { store.leaveStart('it has the old layout'); left = true; }
      const anew = !have(); if (!anew && !changedSince(store.db)) return;
      const at = Date.now(); job = run({ task: anew ? 'make' : 'refresh', file }); const { good, error, damaged } = await job.done; job = null;
      if (over) return;
      if (good) { if (anew) { made = true; log(`Start copy: made in ${((Date.now() - at) / 1000).toFixed(1)} s, ${Math.round(statSync(startCopyOf(file)).size / MB)} MB`); } return; }
      // The next turn makes a new one, once: a disk that spoils that one too is not written to all day.
      if (damaged && store.start) { store.leaveStart(error); return; }
      // It did not work: the desk goes on as it is. A step that was held up is tried again, everything else by the next start.
      // The one of the old layout stays then: it is slow to work with, and still a quick start.
      off = anew || damaged || !error; if (off && !store.start && !left) clear(file);
      const why = `Start copy: ${error || 'it does not fit this database any more'}. ${off ? 'The next start makes a new one' : 'It is tried again in a while'}.`; if (why !== told) log(why); told = why;
    } finally { again(every); }
  }
  void after.then(() => again(first));
  // The desk closes: what changed since the last time goes in too when that takes only a moment, so the next start finds all of
  // it in one place. A copy that is still being made is left.
  async function stop() {
    over = true; clearTimeout(timer);
    if (!job && !off && have() && changedSince(store.db)) job = run({ task: 'refresh', file });
    // An update gets longer: cut off in its last moment, it costs the next start its copy.
    if (job) await (job.task === 'make' ? job.stop(0, 3000) : job.stop(2000, 12000));
  }
  return { turn, stop };
}
