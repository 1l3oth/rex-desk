import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { logMover } from '../src/db-tidy.js';
import { Store } from '../src/store.js';

const folder = () => mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-db-log-'));
const gone = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold it a moment */ } };
const settings = 'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL';
const until = async (done, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 20))) if (done()) return true; return false; };

// A desk that saves without a pause while the worker moves the log without a pause. Each save is told to the parent only
// after it is committed, straight to the pipe, so what was told must be there after any end.
const DESK = `
  import { DatabaseSync } from 'node:sqlite'; import { writeSync } from 'node:fs';
  import { logMover } from ${JSON.stringify(new URL('../src/db-tidy.js', import.meta.url).href)};
  const file = process.argv[1], end = Number(process.argv[2]), db = new DatabaseSync(file); db.exec(${JSON.stringify(settings)});
  db.exec('CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, text TEXT)');
  const mover = logMover(db, file, { every: 1, calm: 1 }), add = db.prepare('INSERT INTO rows (text) VALUES (?)'), text = 'x'.repeat(6000), until = Date.now() + end;
  const write = () => { for (let i = 0; i < 20; i++) { const { lastInsertRowid } = add.run(text); writeSync(1, lastInsertRowid + '\\n'); if (end && Date.now() > until) process.exit(0); } setImmediate(write); }; write();`;
async function life(file, { killAfter = 0, exitAfter = 0 }) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', DESK, file, String(exitAfter)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', errors = ''; child.stdout.on('data', data => { out += data; }); child.stderr.on('data', data => { errors += data; });
  const ended = new Promise(resolve => { child.once('close', resolve); });
  if (killAfter) { assert.ok(await until(() => out.includes('\n'), 20000), errors); await new Promise(r => setTimeout(r, killAfter)); child.kill('SIGKILL'); }
  await ended;
  return Number(out.slice(0, out.lastIndexOf('\n')).split('\n').at(-1));
}
function check(file, last) {
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const { count, most } = db.prepare('SELECT count(*) count, max(id) most FROM rows WHERE length(text)=6000').get();
    assert.ok(most >= last, `saved up to ${last}, found up to ${most}`); assert.equal(count, most, 'no gap');
  } finally { db.close(); }
}

test('killed or ended in the middle of moving the log, over and over: every save told as done is there and the database is whole', async () => {
  const dir = folder(), file = path.join(dir, 'desk.sqlite');
  try {
    for (let round = 0; round < 10; round++) check(file, await life(file, { killAfter: 40 + round * 37 }));
    for (let round = 0; round < 3; round++) check(file, await life(file, { exitAfter: 200 + round * 90 }));
  } finally { gone(dir); }
});

test('the worker moves the log, the desk itself does not, and closing lets go of the file', async () => {
  const dir = folder(), file = path.join(dir, 'desk.sqlite');
  try {
    const store = new Store(dir); store.moveLogElsewhere({ every: 50, calm: 50 });
    assert.equal(store.db.prepare('PRAGMA wal_autocheckpoint').get().wal_autocheckpoint, 16000);
    const before = statSync(file).size;
    for (let i = 0; i < 1500; i++) store.put('note', `n${i}`, { id: `n${i}`, text: 'y'.repeat(5000) });
    assert.ok(await until(() => statSync(file).size > before + 5e6), 'the saves reached the database file without the desk doing it');
    store.close();
    assert.equal(existsSync(`${file}-wal`), false, 'the last close moved everything');
    renameSync(file, `${file}.moved`); renameSync(`${file}.moved`, file);
    const again = new Store(dir); assert.equal(again.get('note', 'n1499').text.length, 5000); again.close();
  } finally { gone(dir); }
});

test('when the worker ends, the desk moves the log itself again', async () => {
  const dir = folder(), file = path.join(dir, 'desk.sqlite'), db = new DatabaseSync(file);
  try {
    db.exec(settings); const mover = logMover(db, file); await new Promise(resolve => { mover.worker.once('online', resolve); });
    await mover.worker.terminate();
    assert.ok(await until(() => db.prepare('PRAGMA wal_autocheckpoint').get().wal_autocheckpoint === 1000));
  } finally { db.close(); gone(dir); }
});

test('whoever writes a lot can ask for the log to be moved now, and an ask ends when the desk closes', async () => {
  const dir = folder(), store = new Store(dir), file = path.join(dir, 'desk.sqlite');
  store.moveLogElsewhere({ every: 600000, calm: 600000 });
  for (let round = 1; round <= 2; round++) {
    const before = statSync(file).size;
    store.put('note', `n${round}`, { id: `n${round}`, text: 'x'.repeat(500000) });
    assert.equal(statSync(file).size, before, 'still in the log only');
    await store.mover.moved();
    assert.ok(statSync(file).size > before + 400000, 'moved because it was asked, not by the clock');
  }
  const { mover } = store, asked = mover.moved(); store.close(); await asked; await mover.moved(); gone(dir);
});
