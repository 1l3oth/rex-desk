import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tidyDatabase } from '../src/db-tidy.js';
import { Store } from '../src/store.js';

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
  db.exec('BEGIN'); for (let i = 0; i < 300; i++) put.run(['run', 'chatfile', 'task'][i % 3], `item${i}`, i % 3 === 1 ? 'f'.repeat(20000) : JSON.stringify({ id: `item${i}` })); db.exec('COMMIT');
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
