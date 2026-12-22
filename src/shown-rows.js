// Which rows of a chat are messages, kept as a small list next to them. A chat that worked for hours has thousands of hidden rows
// between its messages, and finding the newest messages read every one of them: 43 to 147 seconds on a slow disk.
// An index would lock the desk while SQLite reads the whole table for it. This list is filled in the background instead: triggers
// add every new message at once, and a worker adds the old ones in small steps, with rests, from two indexes that hold no text.
// It goes on where it was after a stop. The list may name a row that is gone or hidden: a read always checks the row itself.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const STEP = 2000, STOP = 0, STATE = 1, OPEN = 1, CLOSED = 2, TRIES = 20;
const SCHEMA = `CREATE TABLE IF NOT EXISTS event_shown (run_id TEXT NOT NULL, sequence INTEGER NOT NULL, PRIMARY KEY(run_id, sequence)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS event_shown_state (id INTEGER PRIMARY KEY CHECK(id=1), run_id TEXT NOT NULL, sequence INTEGER NOT NULL, done INTEGER NOT NULL);
  CREATE TRIGGER IF NOT EXISTS event_shown_new AFTER INSERT ON events WHEN new.visible=1 AND new.run_id IS NOT NULL BEGIN INSERT OR IGNORE INTO event_shown VALUES(new.run_id, new.sequence); END;
  CREATE TRIGGER IF NOT EXISTS event_shown_changed AFTER UPDATE OF run_id, visible, sequence ON events WHEN new.visible=1 AND new.run_id IS NOT NULL BEGIN INSERT OR IGNORE INTO event_shown VALUES(new.run_id, new.sequence); END;
  CREATE TRIGGER IF NOT EXISTS event_shown_gone AFTER DELETE ON events WHEN old.visible=1 BEGIN DELETE FROM event_shown WHERE run_id=old.run_id AND sequence=old.sequence; END;`;
const stateOf = db => db.prepare('SELECT run_id, sequence, done FROM event_shown_state WHERE id=1').get();

// The list is whole for every chat before the one the worker is at, and for all of them once it is done.
const covers = (state, runId) => Boolean(state && (state.done || runId < state.run_id));
export function shownReady(db, runId) { try { return covers(stateOf(db), runId); } catch { return false; } }
// The part of a query after FROM: the messages of one chat, `e` the row and `s.sequence` or `e.sequence` its place. Takes the chat's id once.
export const messagesFrom = ready => (ready
  ? 'event_shown AS s CROSS JOIN events AS e ON e.sequence=s.sequence AND e.run_id=s.run_id AND e.visible=1 WHERE s.run_id=?'
  : 'events AS e WHERE e.run_id=? AND e.visible=1');
export const placeIn = ready => (ready ? 's.sequence' : 'e.sequence');

export class ShownRows {
  constructor(store) {
    this.store = store; this.flags = new Int32Array(new SharedArrayBuffer(8)); store.db.exec(SCHEMA);
    if (store.fresh) store.db.exec("INSERT OR IGNORE INTO event_shown_state VALUES(1, '', 0, 1)");
    this.state = stateOf(store.db);
  }
  ready(runId) { return covers(this.state, runId); }
  // Fills in the old messages. Its rests are longer than its reads, so the desk keeps most of a slow disk for itself.
  fill({ wait = 5000, step = STEP, rest = 2, log = () => {} } = {}) {
    if (this.state?.done || this.worker) return Promise.resolve(Boolean(this.state?.done));
    const began = Date.now(), worker = this.worker = new Worker(new URL(import.meta.url), { workerData: { shown: true, file: path.join(this.store.directory, 'desk.sqlite'), flags: this.flags, wait, step, rest } });
    worker.unref();
    worker.on('message', state => { this.state = state; if (state.done) log(`The list of messages is ready after ${Math.round((Date.now() - began) / 1000)} s.`); });
    worker.on('error', error => console.error('list of messages:', error.message));
    return new Promise(resolve => { worker.once('exit', () => { if (this.worker === worker) this.worker = null; resolve(Boolean(this.state?.done)); }); });
  }
  // Returns once the worker has let go of the file, so it can be replaced.
  close() {
    if (!this.worker) return;
    Atomics.store(this.flags, STOP, 1); Atomics.notify(this.flags, STOP);
    if (Atomics.load(this.flags, STATE) === OPEN) Atomics.wait(this.flags, STATE, OPEN, 10000);
    void this.worker.terminate(); this.worker = null;
  }
}

function fillIn({ file, flags, wait, step, rest }) {
  const nap = ms => Atomics.wait(flags, STOP, 0, Math.max(1, ms)) !== 'timed-out';
  if (nap(wait)) return;
  // Taken before the stop flag is looked at again, so a close that started in between waits for this.
  Atomics.store(flags, STATE, OPEN);
  let db;
  try {
    if (Atomics.load(flags, STOP)) return;
    db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout=2000; PRAGMA synchronous=NORMAL; PRAGMA wal_autocheckpoint=0; PRAGMA cache_size=-8192');
    // Made once by db-tidy.js at the start. Without it every row would have to be read, so the desk reads as before until it is there.
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='event_hidden'").get()) return;
    // One small piece of work, then a rest twice as long. Returns false when the desk closes.
    let failed = 0;
    const piece = work => {
      for (;;) {
        const at = performance.now(); let result;
        try { result = work(); failed = 0; } catch (error) { if (++failed >= TRIES) throw error; if (nap(1000)) return null; continue; }
        return nap((performance.now() - at) * rest) ? null : result;
      }
    };
    // Rows made from here on are in the list already.
    const top = Number(db.prepare('SELECT max(sequence) AS top FROM events').get().top || 0);
    // Kept as a sorted list of numbers, 8 bytes each: a desk can have millions of hidden rows.
    let hidden = new Float64Array(1 << 16), count = 0;
    const hiddenRows = db.prepare('SELECT created_at, kind, sequence FROM events INDEXED BY event_hidden WHERE visible=0 AND (created_at, kind, sequence) > (?,?,?) ORDER BY created_at, kind, sequence LIMIT ?');
    for (let from = ['', '', 0]; ;) {
      const rows = piece(() => hiddenRows.all(...from, step)); if (!rows) return;
      for (const row of rows) { if (count === hidden.length) { const more = new Float64Array(hidden.length * 2); more.set(hidden); hidden = more; } hidden[count++] = Number(row.sequence); }
      if (rows.length < step) break;
      const last = rows.at(-1); from = [last.created_at, last.kind, last.sequence];
    }
    hidden = hidden.subarray(0, count).sort();
    const isHidden = sequence => { let low = 0, high = count - 1; while (low <= high) { const mid = (low + high) >> 1; if (hidden[mid] === sequence) return true; if (hidden[mid] < sequence) low = mid + 1; else high = mid - 1; } return false; };
    const inChat = db.prepare('SELECT sequence FROM events INDEXED BY event_run WHERE run_id=? AND sequence>? AND sequence<=? ORDER BY sequence LIMIT ?'), nextChat = db.prepare('SELECT run_id FROM events INDEXED BY event_run WHERE run_id>? ORDER BY run_id LIMIT 1');
    const add = db.prepare('INSERT OR IGNORE INTO event_shown VALUES(?,?)'), keep = db.prepare('INSERT INTO event_shown_state VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET run_id=excluded.run_id, sequence=excluded.sequence, done=excluded.done');
    let state = stateOf(db) || { run_id: '', sequence: 0, done: 0 };
    while (!state.done) {
      const next = piece(() => {
        const rows = inChat.all(state.run_id, state.sequence, top, step), last = rows.length < step, chat = last ? nextChat.get(state.run_id)?.run_id : state.run_id;
        const after = { run_id: chat ?? state.run_id, sequence: last ? 0 : Number(rows.at(-1).sequence), done: chat === undefined ? 1 : 0 };
        db.exec('BEGIN IMMEDIATE');
        try { for (const { sequence } of rows) if (!isHidden(Number(sequence))) add.run(state.run_id, sequence); keep.run(after.run_id, after.sequence, after.done); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
        return after;
      });
      if (!next) return;
      state = next; parentPort.postMessage(state);
    }
  } finally { try { db?.close(); } catch { /* it never opened */ } Atomics.store(flags, STATE, CLOSED); Atomics.notify(flags, STATE); }
}
if (!isMainThread && workerData?.shown) fillIn(workerData);
