// Database tidy before a desk opens. Databases made before auto_vacuum=INCREMENTAL never give space back:
// one customer file was 2.1 GB with 700 MB empty, on a hard disk, and every start read through it for up to 2 minutes.
// This copies the live data into a fresh compact file (the old file is untouched until the swap), switches it to
// incremental so storage.js can give space back from then on, and builds the indexes that keep the minute checks from reading
// every message. It runs in a worker thread, so the server keeps answering /api/boot with progress while it works.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { closeSync, existsSync, fsyncSync, openSync, readSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { freeMemory } from './free-memory.js';
import { fileJob } from './before-stop.js';

const MB = 1024 * 1024;
// The share of the progress bar the warm-up read takes, when there is one.
const WARM_SHARE = 30;
// The desk stays closed while this works, and on a slow hard disk it writes about 1.5 MB a second: 3.3 GB took 36 minutes.
// So only a file up to this size is tidied. A bigger one opens as it is: it works the same, uses its empty pages again, and in
// incremental mode storage.js gives them back in small steps while the desk is open.
const MOST_MB = 64;
const RETRY_MS = 7 * 86400000;
const LEFTOVERS = ['', '-journal', '-wal', '-shm'];
const clearCopy = file => { for (const end of LEFTOVERS) rmSync(`${file}.tidy${end}`, { force: true }); };
const failedLately = file => { try { return Date.now() - statSync(`${file}.tidy-failed`).mtimeMs < RETRY_MS; } catch { return false; } };

// VACUUM walks the tables in key order, and in an old file those pages lie all over it: on a hard disk that is one seek per
// page, about 1 MB/s (25 minutes for a 2 GB file on a busy laptop disk). Reading the file once front to back first runs at
// 15 MB/s or more on that same disk, and the walk then reads from memory: 4 minutes in all. Only when the memory is free;
// otherwise the walk just reads from disk.
function warmUp(file, size, say, memory) {
  if (freeMemory(memory) < size * 1.25 + 512 * MB) return false;
  const chunk = Buffer.allocUnsafe(8 * MB), fd = openSync(file, 'r');
  try {
    let at = 0, told = 0;
    say({ stage: 'warm', total: size });
    while (at < size) {
      const read = readSync(fd, chunk, 0, chunk.length, at);
      if (!read) break;
      at += read;
      if (at - told >= 64 * MB) { told = at; say({ warmed: at }); }
    }
  } finally { closeSync(fd); }
  return true;
}
// Built once here on an existing database (each is a full read of the events), at once by store.js on a new one.
export const TIDY_INDEXES = `CREATE INDEX IF NOT EXISTS event_unsent_kind ON events(run_id, sequence, uid, kind, created_at) WHERE visible=1 AND pushed IS NULL;
  CREATE INDEX IF NOT EXISTS event_hidden ON events(created_at, kind) WHERE visible=0;`;

// What a database needs, read from its header and schema only (no table reads).
function tidyPlan(db, file, { freeBytes } = {}) {
  const number = sql => Number(Object.values(db.prepare(sql).get() || {})[0] || 0);
  const pageSize = number('PRAGMA page_size'), pages = number('PRAGMA page_count'), free = number('PRAGMA freelist_count');
  const autoVacuum = number('PRAGMA auto_vacuum'), big = pages * pageSize > MOST_MB * MB;
  const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row => row.name));
  const used = (pages - free) * pageSize;
  let room = Infinity; try { const disk = statfsSync(path.dirname(file)); room = Number(disk.bavail) * Number(disk.bsize); } catch {}
  room = freeBytes ?? room;
  const missing = ['event_unsent_kind', 'event_hidden'].filter(name => !names.has(name)), old = pages > 0 && autoVacuum !== 2;
  return { pageSize, pages, free, autoVacuum, used, room, leftBig: big && (old || missing.length > 0), compact: old && !big && !failedLately(file), roomForCopy: room > used * 1.2 + 64 * MB,
    indexes: big ? [] : missing };
}

// Writes a compact copy of the database to next, the way VACUUM INTO does, with one change: records are written grouped by
// kind. Records of every kind were stored mixed in the order they were made, between 600 MB of chat files on one customer
// desk, so each start read its few thousand runs, tasks and states with one disk seek apiece: over a minute on a hard
// disk with the file not in memory. Grouped, they sit in a few MB of neighbouring pages. Every table is copied with its
// keys, the indexes are built after, and the row counts must match before the copy may replace the original.
function buildCompact(file, next, pageSize, maxPages = 0) {
  const out = new DatabaseSync(next), quote = name => `"${String(name).replace(/"/g, '""')}"`;
  try {
    out.exec(`PRAGMA page_size=${Number(pageSize) || 4096}; PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE; ${maxPages ? `PRAGMA max_page_count=${Number(maxPages)};` : ''}`);
    out.prepare('ATTACH DATABASE ? AS src').run(file);
    const schema = out.prepare("SELECT type, name, sql FROM src.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
    const tables = schema.filter(item => item.type === 'table');
    out.exec('BEGIN');
    for (const table of tables) {
      out.exec(table.sql);
      const columns = out.prepare(`PRAGMA src.table_info(${quote(table.name)})`).all().map(column => column.name);
      const grouped = table.name === 'records' && columns.includes('kind') && columns.includes('id');
      out.exec(`INSERT INTO main.${quote(table.name)} SELECT * FROM src.${quote(table.name)}${grouped ? ' ORDER BY kind, id' : ''}`);
    }
    if (out.prepare("SELECT 1 FROM src.sqlite_master WHERE name='sqlite_sequence'").get()) out.exec('DELETE FROM main.sqlite_sequence; INSERT INTO main.sqlite_sequence SELECT name, seq FROM src.sqlite_sequence;');
    for (const item of schema) if (item.type !== 'table') out.exec(item.sql);
    out.exec('COMMIT');
    for (const table of tables) {
      const count = name => Number(out.prepare(`SELECT count(*) AS n FROM ${name}.${quote(table.name)}`).get().n);
      if (count('main') !== count('src')) throw new Error(`the copy of ${table.name} is missing rows`);
    }
    out.exec('DETACH DATABASE src');
    if (Number(out.prepare('PRAGMA auto_vacuum').get().auto_vacuum) !== 2) throw new Error('the copy did not switch to incremental');
  } catch (error) {
    try { out.close(); } catch {}
    clearCopy(file);
    throw error;
  }
  out.close();
  // The copy is written without syncing, so it goes to the disk in full before the swap: a power cut right after the rename
  // would otherwise leave a database with missing pages and no original.
  const fd = openSync(next, 'r+'); try { fsyncSync(fd); } finally { closeSync(fd); }
}

function work({ file, options }) {
  return Promise.resolve().then(() => {
    const say = message => parentPort.postMessage(message);
    const open = () => { const db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout=5000; PRAGMA temp_store=FILE;'); return db; };
    let db = open();
    const hasEvents = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='events'").get();
    if (!hasEvents) { db.close(); return say({ done: true, skipped: 'new database' }); }
    const plan = tidyPlan(db, file, options), before = statSync(file).size; let warmed = false;
    say({ plan });
    if (plan.compact && plan.roomForCopy) {
      const next = `${file}.tidy`;
      clearCopy(file);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      warmed = warmUp(file, statSync(file).size, say, options.memory);
      say({ stage: 'compact', total: plan.used, afterWarm: warmed });
      db.close();
      try {
        buildCompact(file, next, plan.pageSize, options.maxPages);
        // Closing the last connection empties the log into the database; a log still holding data means something else has it open.
        let log = 0; try { log = statSync(`${file}-wal`).size; } catch {}
        if (log) throw new Error('another program is using the database');
      } catch (error) { clearCopy(file); writeFileSync(`${file}.tidy-failed`, error.message); throw error; }
      for (const extra of ['-wal', '-shm']) rmSync(file + extra, { force: true });
      renameSync(next, file);
      rmSync(`${file}.tidy-failed`, { force: true });
      db = open();
    } else if (plan.compact) say({ warn: `Not enough free disk space to make the database smaller (needs ${Math.round(plan.used / MB)} MB).` });
    if (plan.indexes.length) { say({ stage: 'indexes' }); db.exec(TIDY_INDEXES); }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    say({ done: true, before, after: statSync(file).size, compacted: plan.compact && plan.roomForCopy, warmed, indexes: plan.indexes });
  });
}

// Read only after the window shows the chats: notes, their versions and the agents' notebooks are not on its first page, and
// on a desk with thousands of copied notes they were most of a start that took minutes on a hard disk. Their pages read later
// go in small steps (vault-copies.js), and a second read-ahead warms them in the background. Files in chats are never read ahead.
const LATER_KINDS = ['memnote', 'memversion', 'memcheck', 'memsource', 'agentnote', 'agentnotehist', 'handover', 'babysit'];
// Reads what opening a desk reads into Windows' memory, so a cold disk keeps this thread waiting instead of the one that
// answers the page.
function readAhead(file) {
  const db = new DatabaseSync(file), skip = ['chatfile', ...LATER_KINDS].map(() => '?').join(',');
  try {
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare(`SELECT sum(length(value)) FROM records WHERE kind IN (SELECT DISTINCT kind FROM records WHERE kind NOT IN (${skip}))`).get('chatfile', ...LATER_KINDS);
  } finally { db.close(); }
}
// The kinds above, one at a time in steps of 256 rows: a stop (the desk closing) lands between two steps, where one long query
// would hold the file and the disk until it ended. Notes go first, and the desk hears when they are warm.
function readLater(file, stop) {
  const db = new DatabaseSync(file), stopped = new Int32Array(stop);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const step = db.prepare('SELECT id, length(value) AS size FROM records WHERE kind=? AND id>? ORDER BY id LIMIT 256');
    for (const kind of LATER_KINDS) {
      for (let after = '', rows; !Atomics.load(stopped, 0) && (rows = step.all(kind, after)).length;) after = rows.at(-1).id;
      if (Atomics.load(stopped, 0)) return;
      if (kind === 'memnote') parentPort.postMessage('notes');
    }
  } finally { db.close(); }
}
// `later`: the read after the window has its chats. Its `notes` settles once the notes are warm (or the read ended), and
// `stop()` ends it between two steps and settles once its handle is closed, so the file can be moved or replaced.
// Only a database this big is read ahead; a smaller one is quick to read where it is needed.
export function readsAhead(file, fromBytes = 64 * MB) { try { return statSync(file).size >= fromBytes; } catch { return false; } }
export function warmDatabase(file, { fromBytes = 64 * MB, later = false } = {}) {
  const none = Object.assign(Promise.resolve(false), { notes: Promise.resolve(), stop: () => Promise.resolve() });
  if (!readsAhead(file, fromBytes)) return none;
  const stop = new SharedArrayBuffer(4);
  let worker, warm;
  const notes = new Promise(resolve => { warm = resolve; });
  const read = new Promise(resolve => {
    worker = new Worker(new URL(import.meta.url), { workerData: { warm: true, file, later, stop } });
    worker.once('error', () => resolve(false)); worker.once('exit', code => resolve(code === 0));
  });
  worker.on('message', message => { if (message === 'notes') warm(); });
  void read.finally(warm);
  if (later) worker.unref();
  // A step that hangs past 10 s (a disk that stopped answering) is cut off: the thread is ended, as before.
  const end = () => { Atomics.store(new Int32Array(stop), 0, 1); const cut = setTimeout(() => void worker.terminate().catch(() => {}), 10000); cut.unref?.(); return read.then(() => { clearTimeout(cut); }); };
  return Object.assign(read, { notes, stop: end });
}

// Thousands of writes in a row: SQLite would move its log into the database on the thread that answers the page, over a second
// at a time on a hard disk. During `task` a worker does that instead.
export async function logElsewhere(db, file, task) {
  const worker = new Worker(new URL(import.meta.url), { workerData: { log: true, file } }), gone = new Promise(resolve => { worker.once('exit', resolve); });
  let alive = true; const back = () => { if (alive) { alive = false; try { db.exec('PRAGMA wal_autocheckpoint=1000'); } catch { /* closed */ } } };
  worker.once('error', error => { console.error('database log:', error.message); back(); });
  db.exec('PRAGMA wal_autocheckpoint=0');
  try { return await task(); } finally { worker.postMessage('stop'); await gone; back(); }
}
// The same for as long as the desk is open. The worker has its own connection and SQLite's own locks, so a crash or a quit at
// any moment leaves what SQLite always leaves: the log stays until the next open has moved all of it. This connection still
// moves the log itself past 64 MB, or as before when the worker ends.
const LOG_PAGES = 1000, LOG_PAGES_MOST = 16000, STOP = 0, STATE = 1, ASKED = 2, DONE = 3, OPEN = 1, CLOSED = 2;
export function logMover(db, file, { every = 5000, calm = 30000 } = {}) {
  const flags = new Int32Array(new SharedArrayBuffer(16)), worker = new Worker(new URL(import.meta.url), { workerData: { mover: true, file, flags, every, calm } });
  let stopped = false; const back = () => { if (!stopped) { stopped = true; try { db.exec(`PRAGMA wal_autocheckpoint=${LOG_PAGES}`); } catch { /* closed */ } Atomics.notify(flags, DONE); } };
  const ask = () => { const asked = Atomics.add(flags, ASKED, 1) + 1; Atomics.notify(flags, ASKED); return asked; };
  worker.once('error', error => { console.error('database log:', error.message); back(); }); worker.once('exit', back); worker.unref();
  db.exec(`PRAGMA wal_autocheckpoint=${LOG_PAGES_MOST}`);
  // Returns once the worker has let go of the file, so the desk's own close is the last one and the file can be replaced.
  return { worker,
    // Asks for a move at once, without waiting for it: work that writes a lot. owed(): pages still to be moved (0 once this connection moves them itself).
    now() { ask(); },
    owed() { if (stopped) return 0; const { log, checkpointed } = db.prepare('PRAGMA wal_checkpoint(NOOP)').get(); return Number(log) - Number(checkpointed); },
    // Settles once what is written so far is moved (or the disk takes over 30 s): many big writes in a row wait for it, or the
    // log passes 64 MB and this connection has to move it all.
    async moved() {
      if (stopped) return;
      const asked = ask();
      for (let done; !stopped && (done = Atomics.load(flags, DONE)) < asked;) if (await Atomics.waitAsync(flags, DONE, done, 30000).value === 'timed-out') return;
    },
    stop() { back(); Atomics.store(flags, STOP, 1); ask(); if (Atomics.load(flags, STATE) === OPEN) Atomics.wait(flags, STATE, OPEN, 10000); } };
}
function keepMoving({ file, flags, every, calm }) {
  if (Atomics.load(flags, STOP)) return;
  Atomics.store(flags, STATE, OPEN);
  let db;
  try {
    db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout=5000');
    // Each move costs the desk one short disk write when its log starts over, so a quiet desk moves it less often.
    for (let wait = every, seen = 0; ;) {
      Atomics.wait(flags, ASKED, seen, wait); if (Atomics.load(flags, STOP)) break;
      seen = Atomics.load(flags, ASKED); wait = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get().log >= LOG_PAGES ? every : calm;
      Atomics.store(flags, DONE, seen); Atomics.notify(flags, DONE);
    }
  } finally { db?.close(); Atomics.store(flags, STATE, CLOSED); Atomics.notify(flags, STATE); }
}
function moveLog(file) {
  const db = new DatabaseSync(file), move = () => db.exec('PRAGMA wal_checkpoint(PASSIVE)'), timer = setInterval(move, 5000);
  db.exec('PRAGMA busy_timeout=5000'); parentPort.once('message', () => { clearInterval(timer); move(); db.close(); });
}

if (!isMainThread && workerData?.warm) { if (workerData.later) readLater(workerData.file, workerData.stop); else readAhead(workerData.file); }
if (!isMainThread && workerData?.log) moveLog(workerData.file);
if (!isMainThread && workerData?.mover) keepMoving(workerData);
if (!isMainThread && workerData?.tidy) work(workerData).catch(error => parentPort.postMessage({ error: error.message }));

// Runs the tidy for a database file. stage(text) gets plain progress lines for the boot page; log(text) a summary line.
export function tidyDatabase(file, { stage = () => {}, log = () => {}, options = {} } = {}) {
  if (!existsSync(file)) return Promise.resolve({ skipped: 'no database yet' });
  // A copy cut off by a closed app or a power cut goes first: left there, it takes the room the next try needs.
  try { clearCopy(file); } catch (error) { return Promise.resolve({ skipped: error.message }); }
  // Header and schema reads only, a few milliseconds: a desk that needs nothing never starts the worker.
  try {
    const db = new DatabaseSync(file), plan = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='events'").get() ? tidyPlan(db, file, options) : null; db.close();
    if (!plan || ((!plan.compact || !plan.roomForCopy) && !plan.indexes.length)) {
      if (plan?.compact) log(`Not enough free disk space to make the database smaller (needs ${Math.round(plan.used / MB)} MB).`);
      if (plan?.leftBig) log(`The database is ${Math.round(plan.pages * plan.pageSize / MB)} MB, too big to tidy before the desk opens, so it stays as it is.`);
      return Promise.resolve({ skipped: 'nothing to do', plan });
    }
  } catch (error) { return Promise.resolve({ skipped: error.message }); }
  const started = Date.now();
  return fileJob('database tidy', () => new Promise(resolve => {
    let total = 0, timer = null, result = {}, warm = null, offset = 0;
    const worker = new Worker(new URL(import.meta.url), { workerData: { tidy: true, file, options } });
    // Never backwards: the copy file is gone for a moment after the swap, and that tick would read 0.
    let shown = 0;
    const say = share => { shown = Math.max(shown, Math.min(99, Math.round(share))); stage(`Making your database smaller and faster: ${shown}%`); };
    const progress = () => {
      let made = 0; try { made = statSync(`${file}.tidy`).size; } catch {}
      say(total ? offset + made / total * (100 - offset) : offset);
    };
    worker.on('message', message => {
      if (message.plan) result.plan = message.plan;
      if (message.stage === 'warm') { warm = message.total; say(0); }
      if (message.warmed && warm) say(message.warmed / warm * WARM_SHARE);
      if (message.stage === 'compact') { total = message.total; offset = message.afterWarm ? WARM_SHARE : 0; progress(); timer = setInterval(progress, 1000); timer.unref?.(); }
      if (message.stage === 'indexes') { clearInterval(timer); stage('Making your database faster'); }
      if (message.warn) log(message.warn);
      if (message.error) result.error = message.error;
      if (message.done) result = { ...result, ...message };
    });
    const finish = () => {
      clearInterval(timer);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (result.error) log(`Database tidy failed after ${seconds} s, the database was left as it was: ${result.error}`);
      else if (result.compacted || result.indexes?.length) log(`Database tidy took ${seconds} s: ${Math.round((result.before || 0) / MB)} MB to ${Math.round((result.after || 0) / MB)} MB${result.indexes?.length ? `, built ${result.indexes.join(', ')}` : ''}.`);
      try { clearCopy(file); } catch { /* cleared at the next start */ }
      resolve({ ...result, seconds: Number(seconds) });
    };
    worker.once('error', error => { result.error = error.message; });
    worker.once('exit', finish);
  }));
}

