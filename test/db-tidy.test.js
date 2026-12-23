import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tidyDatabase, warmDatabase } from '../src/db-tidy.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

// An old database: made before auto_vacuum=INCREMENTAL, half its events deleted, so a third of the file is empty pages.
function oldDatabase(directory) {
  const file = path.join(directory, 'desk.sqlite'), db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id));
    CREATE TABLE events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, kind TEXT, visible INTEGER, value TEXT, created_at TEXT, uid TEXT, pushed INTEGER);
    CREATE INDEX event_run ON events(run_id, sequence);`);
  const add = db.prepare('INSERT INTO events(run_id, kind, visible, value, created_at, uid) VALUES(?,?,?,?,?,?)'), text = 'x'.repeat(3000);
  db.exec('BEGIN'); for (let i = 0; i < 4000; i++) add.run(`run${i % 20}`, i % 3 ? 'agent-operation' : 'human-message', i % 2, JSON.stringify({ text }), new Date(1700000000000 + i * 1000).toISOString(), `node.${i + 1}`); db.exec('COMMIT');
  db.exec('DELETE FROM events WHERE sequence % 2 = 0');
  // Records of three kinds made mixed, with a big chat file between the small ones, as a real desk makes them.
  const put = db.prepare('INSERT INTO records(kind, id, value) VALUES(?,?,?)');
  db.exec('BEGIN'); for (let i = 0; i < 300; i++) put.run(['run', 'chatfile', 'task'][i % 3], `item${i}`, JSON.stringify({ id: `item${i}`, ...(i % 3 === 1 ? { body: 'f'.repeat(20000) } : {}) })); db.exec('COMMIT');
  db.exec("UPDATE sqlite_sequence SET seq = 9000 WHERE name = 'events'");
  db.close();
  return file;
}

test('an old database is made smaller, switched to incremental and indexed, with every row kept', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'rex-tidy-'));
  try {
    const file = oldDatabase(directory), before = statSync(file).size, lines = [], stages = [];
    const result = await tidyDatabase(file, { stage: text => stages.push(text), log: line => lines.push(line) });
    assert.equal(result.error, undefined);
    assert.equal(result.compacted, true);
    const after = statSync(file).size;
    assert.ok(after < before * 0.7, `file should shrink: ${before} -> ${after}`);
    assert.equal(existsSync(`${file}.tidy`), false);
    const db = new DatabaseSync(file);
    assert.equal(Number(db.prepare('PRAGMA auto_vacuum').get().auto_vacuum), 2);
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM events').get().n), 2000);
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM records').get().n), 300);
    // Each kind of record now sits together, so a start reads its runs and tasks from neighbouring pages.
    for (const row of db.prepare('SELECT kind, min(rowid) AS low, max(rowid) AS high, count(*) AS n FROM records GROUP BY kind').all()) assert.equal(row.high - row.low + 1, row.n, row.kind);
    assert.equal(Number(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'events'").get().seq), 9000, 'new events never reuse an old number');
    assert.equal(db.prepare("SELECT value FROM events WHERE sequence = 1").get().value, JSON.stringify({ text: 'x'.repeat(3000) }), 'keys are kept');
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row => row.name);
    for (const name of ['event_run', 'event_unsent_kind', 'event_hidden']) assert.ok(indexes.includes(name), name);
    db.close();
    assert.ok(stages.some(text => /smaller/.test(text)), 'the boot page is told what happens');
    assert.match(lines.join('\n'), /Database tidy took/);
    // A second start has nothing to do and starts no worker.
    const again = await tidyDatabase(file);
    assert.equal(again.skipped, 'nothing to do');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a new desk needs no tidy and has the indexes from the start', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'rex-tidy-'));
  try {
    const store = new Store(directory, { key: Buffer.alloc(32, 1) });
    assert.ok(store.hasIndex('event_unsent_kind') && store.hasIndex('event_hidden'));
    store.db.close();
    const result = await tidyDatabase(path.join(directory, 'desk.sqlite'));
    assert.equal(result.skipped, 'nothing to do');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

// Every table's rows in key order, so two databases with the same data give the same answer however their pages lie.
function dataOf(file) {
  const db = new DatabaseSync(file), hash = createHash('sha256');
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    for (const row of db.prepare('SELECT * FROM records ORDER BY kind, id').iterate()) hash.update(JSON.stringify(row));
    for (const row of db.prepare('SELECT * FROM events ORDER BY sequence').iterate()) hash.update(JSON.stringify(row));
    hash.update(JSON.stringify(db.prepare('SELECT * FROM sqlite_sequence').all()));
    return hash.digest('hex');
  } finally { db.close(); }
}
const bytesOf = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const inFolder = async body => { const directory = mkdtempSync(path.join(tmpdir(), 'rex-tidy-')); try { await body(directory, oldDatabase(directory)); } finally { rmSync(directory, { recursive: true, force: true, maxRetries: 5 }); } };

test('a compact cut off by a killed app loses nothing, and the next start clears the half copy and finishes', () => inFolder(async (directory, file) => {
  const before = dataOf(file), code = `import { tidyDatabase } from ${JSON.stringify(new URL('../src/db-tidy.js', import.meta.url).href)}; await tidyDatabase(${JSON.stringify(file)});`, script = path.join(directory, 'compact.mjs');
  writeFileSync(script, code);
  const child = spawn(process.execPath, [script], { stdio: 'ignore' }), gone = new Promise(resolve => child.once('exit', resolve));
  const until = Date.now() + 20000;
  while (!existsSync(`${file}.tidy`) && child.exitCode === null && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 1));
  child.kill('SIGKILL'); await gone;
  assert.ok(existsSync(`${file}.tidy`), 'the kill landed while the copy was being written');
  assert.equal(dataOf(file), before, 'every row is still there after the kill');
  await tidyDatabase(file);
  assert.equal(dataOf(file), before, 'every row is there after the finished compact');
  assert.deepEqual(readdirSync(directory).filter(name => /tidy/.test(name)), []);
}));

test('a nearly full disk skips the compact and leaves nothing behind', () => inFolder(async (directory, file) => {
  const before = dataOf(file), lines = [];
  const result = await tidyDatabase(file, { log: line => lines.push(line), options: { freeBytes: 1024 * 1024 } });
  assert.ok(!result.compacted);
  assert.match(lines.join('\n'), /Not enough free disk space/);
  assert.equal(dataOf(file), before);
  assert.deepEqual(readdirSync(directory).filter(name => /tidy/.test(name)), []);
}));

test('a disk that fills up halfway leaves the database as it was, and the compact is not tried again at every start', () => inFolder(async (directory, file) => {
  const data = dataOf(file), bytes = bytesOf(file), lines = [];
  const result = await tidyDatabase(file, { log: line => lines.push(line), options: { maxPages: 200 } });
  assert.match(result.error, /full/);
  assert.match(lines.join('\n'), /left as it was/);
  assert.equal(bytesOf(file), bytes, 'not one byte changed');
  assert.equal(existsSync(`${file}.tidy`), false);
  assert.ok(!(await tidyDatabase(file)).compacted);
  assert.equal(dataOf(file), data);
}));

// A table of its own that only makes the file bigger.
const grow = (file, mb, table = 'filler') => { const db = new DatabaseSync(file); db.exec(`CREATE TABLE IF NOT EXISTS ${table} (n INTEGER PRIMARY KEY, body BLOB)`); const put = db.prepare(`INSERT INTO ${table}(body) VALUES(zeroblob(1048576))`); db.exec('BEGIN'); for (let i = 0; i < mb; i++) put.run(); db.exec('COMMIT'); db.close(); };

test('a big old database is not rewritten before the desk opens: the app opens on it at once, with every row', async () => {
  const directory = temporary('tidy-big'), file = oldDatabase(directory); grow(file, 80); const before = dataOf(file), lines = [], told = [], real = console.error, stages = [];
  const result = await tidyDatabase(file, { stage: text => stages.push(text), log: line => lines.push(line) });
  assert.equal(result.skipped, 'nothing to do'); assert.deepEqual(stages, [], 'the boot page is not told to wait'); assert.match(lines.join('\n'), /too big to tidy before the desk opens/);
  assert.equal(dataOf(file), before);
  console.error = line => told.push(String(line));
  let app; try { app = await createApp({ dataDirectory: directory, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }); } finally { console.error = real; }
  try {
    assert.equal((await fetch(`${app.address}/api/boot`)).ok, true); assert.doesNotMatch(told.join('\n'), /Database tidy/);
    assert.equal(Number(app.store.db.prepare('SELECT count(*) AS n FROM events WHERE sequence < 9000').get().n), 2000); assert.equal(app.store.get('run', 'item0').id, 'item0');
  } finally { await app.close(); }
});

test('a desk that has grown, and one whose long waiting line has emptied, start without a rewrite', () => inFolder(async (directory, file) => {
  const options = { regroupMb: 2 }, quiet = async why => { const at = bytesOf(file), result = await tidyDatabase(file, { options }); assert.ok(!result.compacted, why); assert.equal(result.skipped, 'nothing to do', why); assert.equal(bytesOf(file), at, why); };
  await tidyDatabase(file); await quiet('just tidied');
  grow(file, 20, 'waiting'); await quiet('ten times as big');
  const db = new DatabaseSync(file); db.exec('DELETE FROM waiting'); assert.ok(Number(db.prepare('PRAGMA freelist_count').get().freelist_count) > 4000); db.close(); await quiet('nearly all of it empty');
}));

test('the notes read after start warms the notes first and stops between two steps when the desk closes', () => inFolder(async directory => {
  const file = path.join(directory, 'notes.sqlite'), db = new DatabaseSync(file), body = 'x'.repeat(2000);
  db.exec('CREATE TABLE records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id))');
  const put = db.prepare('INSERT INTO records VALUES (?, ?, ?)');
  db.exec('BEGIN'); for (let i = 0; i < 2000; i++) put.run('memnote', `n${i}`, body); for (let i = 0; i < 60000; i++) put.run('memversion', `v${i}`, body); db.exec('COMMIT'); db.close();
  const reading = warmDatabase(file, { fromBytes: 1, later: true });
  await reading.notes;
  const at = Date.now(); await reading.stop();
  assert.ok(Date.now() - at < 3000, `stopped in ${Date.now() - at} ms`);
  renameSync(file, `${file}.moved`); renameSync(`${file}.moved`, file);
}));

test('reading ahead changes nothing and leaves a small or missing database alone', () => inFolder(async (directory, file) => {
  const before = dataOf(file);
  assert.equal(await warmDatabase(path.join(directory, 'none.sqlite')), false);
  assert.equal(await warmDatabase(file), false, 'small');
  assert.equal(await warmDatabase(file, { fromBytes: 1 }), true);
  assert.equal(await warmDatabase(file, { fromBytes: 1, later: true }), true, 'the notes, after the window shows the chats');
  // Stopped when the desk closes (it may have finished first): no handle is left, so the file can be moved.
  const stopped = warmDatabase(file, { fromBytes: 1, later: true }); await stopped.stop(); await stopped;
  renameSync(file, `${file}.moved`); renameSync(`${file}.moved`, file);
  await warmDatabase(file).stop();
  assert.equal(dataOf(file), before);
}));
