import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { Storage } from '../src/storage.js';
import { temporary } from './helpers.js';

const at = days => new Date(Date.now() - days * 86400000).toISOString();
// A desk with old raw output between its messages, and some that is not old enough.
function filled(rows, { old = false } = {}) {
  const directory = temporary('raw-output'), file = path.join(directory, 'desk.sqlite');
  if (old) { const db = new DatabaseSync(file); db.exec('PRAGMA auto_vacuum=NONE; CREATE TABLE before_it (n INTEGER)'); db.close(); }
  const store = new Store(directory), add = store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)'), raw = JSON.stringify({ text: 'x'.repeat(20000) });
  store.db.exec('BEGIN'); for (let i = 0; i < rows; i++) { add.run('r', 'agent-raw', 0, raw, at(60), `a.${i}`); add.run('r', 'human-message', 1, JSON.stringify({ text: `message ${i}` }), at(60), `b.${i}`); }
  for (let i = 0; i < 5; i++) add.run('r', 'agent-operation', 0, raw, at(20), `c.${i}`); store.db.exec('COMMIT');
  const storage = new Storage({ store }); storage.runHere = async () => ({ total: 1e9 }); storage.noWorker = true;
  return { directory, file, store, storage };
}
const count = (db, where) => Number(db.prepare(`SELECT count(*) AS n FROM events WHERE ${where}`).get().n);
const whole = (db, rows) => { assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert.equal(count(db, "visible=1 AND json_extract(value,'$.text') LIKE 'message %'"), rows, 'every message stays'); assert.equal(count(db, "kind='agent-operation'"), 5, 'what is not 30 days old stays'); };

test('raw output is cleared in small steps: the desk goes on working in between, and the space comes back', async () => {
  const { store, storage } = filled(1500), ran = [], exec = store.db.exec.bind(store.db); store.db.exec = sql => { ran.push(sql); return exec(sql); };
  store.moveLogElsewhere(); let turns = 0, half = 0; const timer = setInterval(() => { turns++; store.put('note', `n${turns}`, { id: `n${turns}` }); const left = count(store.db, "kind='agent-raw'"); if (left && left < 1500) half++; }, 5);
  const done = await storage.clean('raw-output'); clearInterval(timer);
  assert.ok(turns > 20 && half > 3, `${turns} turns, ${half} while part of it was gone`); assert.deepEqual(ran.filter(sql => /VACUUM\b/.test(sql) && !/incremental_vacuum/.test(sql)), [], 'the file is never written anew');
  assert.equal(count(store.db, "kind='agent-raw'"), 0); whole(store.db, 1500); assert.ok(store.get('note', `n${turns}`));
  assert.ok(done.freed > 25e6 && done.kept < 1e6, JSON.stringify(done)); assert.equal(done.running, false); assert.equal(Number(store.db.prepare('PRAGMA freelist_count').get().freelist_count) < 50, true); store.close();
});

test('a database from before incremental mode keeps its size, says so, and uses the room again', async () => {
  const { store, storage } = filled(300, { old: true }); assert.equal(store.db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 0); const pages = () => Number(store.db.prepare('PRAGMA page_count').get().page_count), before = pages();
  const done = await storage.clean('raw-output'); assert.equal(count(store.db, "kind='agent-raw'"), 0); whole(store.db, 300); assert.equal(done.freed, 0); assert.ok(done.kept > 5e6, JSON.stringify(done));
  for (let i = 0; i < 200; i++) store.put('note', `n${i}`, { id: `n${i}`, text: 'y'.repeat(20000) }); assert.ok(pages() <= before + 5, `${before} pages, then ${pages()}`); store.close();
});

test('closed in the middle, the clean-up stops, nothing else is lost, and the next one does the rest', async () => {
  const { directory, store, storage } = filled(800); const work = storage.clean('raw-output'); while (count(store.db, "kind='agent-raw'") === 800) await new Promise(resolve => { setTimeout(resolve, 5); });
  store.close(); await work; const again = new Store(directory), left = count(again.db, "kind='agent-raw'"); assert.ok(left > 0 && left < 800, `${left} left`); whole(again.db, 800);
  const rest = new Storage({ store: again }); rest.runHere = async () => ({ total: 1e9 }); rest.noWorker = true; await rest.clean('raw-output'); assert.equal(count(again.db, "kind='agent-raw'"), 0); whole(again.db, 800); again.close();
});

test('killed in the middle, nothing else is lost', async () => {
  const { directory, store } = filled(1500); store.close();
  const code = `import { Store } from ${JSON.stringify(new URL('../src/store.js', import.meta.url).href)}; import { Storage } from ${JSON.stringify(new URL('../src/storage.js', import.meta.url).href)};
    const store = new Store(${JSON.stringify(directory)}), storage = new Storage({ store }); storage.runHere = async () => ({ total: 1 }); storage.noWorker = true; store.moveLogElsewhere(); setInterval(() => { const { n } = store.db.prepare("SELECT count(*) AS n FROM events WHERE kind='agent-raw'").get(); if (n < 1200) console.log('half'); }, 5); await storage.clean('raw-output');`;
  const script = path.join(directory, 'clear.mjs'); writeFileSync(script, code); const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] }), gone = new Promise(resolve => { child.once('close', resolve); }); await Promise.race([new Promise(resolve => { child.stdout.once('data', resolve); }), gone]);
  child.kill('SIGKILL'); await gone; const again = new Store(directory), left = count(again.db, "kind='agent-raw'"); assert.ok(left > 0 && left < 1500, `${left} left`); whole(again.db, 1500); again.close();
});

test('when the old output cannot be read, the click says so instead of saying it is done', async () => {
  const { store, storage } = filled(10); store.chats.hidden = async () => null; await assert.rejects(storage.clean('raw-output'), /could not be read/); assert.equal(count(store.db, "kind='agent-raw'"), 10); assert.equal(storage.clearing, null); store.close();
});

test('on a very big desk the click gets its answer and the work goes on; a second click joins it', async () => {
  const { store, storage } = filled(400), first = await storage.clean('raw-output', Date.now(), { answerMs: 30 }); assert.equal(first.running, true); assert.ok(count(store.db, "kind='agent-raw'") > 0);
  const work = storage.clearing, second = await storage.clean('raw-output'); assert.ok(work); assert.equal(second.running, false); assert.ok(second.freed > 5e6); assert.equal(count(store.db, "kind='agent-raw'"), 0); assert.equal(storage.clearing, null); store.close();
});
