// What the desk keeps in memory of its chats, so a change in a chat never reads the old messages again (L1053): the last
// messages (for the copy other computers get and the "said" line of a task) and every link with the places it was shared.
// Only new rows are read here. A first read, or a long gap, is done by a worker thread: on a busy hard disk one read of a
// whole long chat held the server for 46 seconds.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export const TAIL = 400;
const HERE = 200, STEP = 500, CHATS = 24, SAVE_MS = 120000, RUN = 0, IDLE = 0, READING = 1, STOP = 1;
export const LINK_KINDS = ['human-message', 'app-message', 'message', 'agent-text'];
const marks = LINK_KINDS.map(() => '?').join(','), pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()"'`\]]+[^\s<>()"'`\].,;:!?]/g;
const local = url => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/(api|artifacts)\//.test(url);
const parsed = text => { try { return JSON.parse(text) || {}; } catch { return null; } };

// The links in one message, in order, each once. Links to this desk's own files are left out.
export function urlsIn(text) { return [...new Set([...String(text || '').matchAll(URL_PATTERN)].map(match => match[0]).filter(url => !local(url)))]; }

// Rows after `after`, up to and with `top`. The range is cut by the index alone, so one step never reads more than `size` rows.
function edge(db, runId, after, top, size) { return Number(db.prepare('SELECT sequence FROM events WHERE run_id=? AND sequence>? AND sequence<=? ORDER BY sequence LIMIT 1 OFFSET ?').get(runId, after, top, size - 1)?.sequence || top); }
function linkRows(db, runId, after, upTo) {
  const found = [];
  for (const row of db.prepare(`SELECT sequence, kind, value, created_at FROM events WHERE run_id=? AND sequence>? AND sequence<=? AND visible=1 AND kind IN (${marks}) AND value LIKE '%http%' ORDER BY sequence`).all(runId, after, upTo, ...LINK_KINDS)) {
    const event = parsed(row.value); if (!event) continue;
    const you = row.kind === 'human-message' || row.kind === 'app-message';
    urlsIn(event.text || event.message).forEach((url, index) => found.push([url, Number(row.sequence), String(row.created_at || ''), you, index]));
  }
  return found;
}
const TAIL_ROWS = 'SELECT sequence, uid, kind, visible, value, created_at FROM events WHERE run_id=? AND sequence>? AND sequence<=? AND visible=1 ORDER BY sequence DESC LIMIT ?';
// Work output deep in a chat is hidden rows; the newest visible ones are looked for backwards, a step at a time.
function* tailSteps(db, runId, after, top) {
  let rows = [], end = top;
  while (rows.length < TAIL && end > after) {
    const start = Number(db.prepare('SELECT sequence FROM events WHERE run_id=? AND sequence>? AND sequence<=? ORDER BY sequence DESC LIMIT 1 OFFSET ?').get(runId, after, end, STEP)?.sequence || after);
    rows = [...rows, ...db.prepare(TAIL_ROWS).all(runId, start, end, TAIL - rows.length)]; end = start; yield rows;
  }
  return rows;
}

export class ChatReads {
  constructor(store) {
    Object.assign(this, { store, tails: new Map(), links: new Map(), jobs: new Map(), number: 0, flags: new Int32Array(new SharedArrayBuffer(8)) });
    // Every way a message can go (unsent, taken back on another computer, a split chat, history kept for a while) passes here,
    // in the same transaction. The saved list of a chat that lost a link goes with it, so a crash can't leave the link listed.
    store.db.exec(`CREATE TEMP TABLE IF NOT EXISTS chat_gone (run_id TEXT PRIMARY KEY);
      CREATE TEMP TABLE IF NOT EXISTS link_gone (run_id TEXT, sequence INTEGER);
      CREATE TEMP TRIGGER IF NOT EXISTS chat_row_gone AFTER DELETE ON main.events WHEN old.visible=1 BEGIN INSERT OR IGNORE INTO chat_gone VALUES(old.run_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS chat_link_gone AFTER DELETE ON main.events WHEN old.visible=1 AND old.value LIKE '%http%' BEGIN
        INSERT INTO link_gone VALUES(old.run_id, old.sequence); DELETE FROM records WHERE kind='chatlinks' AND id=old.run_id; END;`);
  }
  get db() { return this.store.db; }
  top(runId) { return Number(this.db.prepare('SELECT max(sequence) AS top FROM events WHERE run_id=?').get(runId)?.top || 0); }
  far(runId, after) { return Boolean(this.db.prepare('SELECT 1 FROM events WHERE run_id=? AND sequence>? ORDER BY sequence LIMIT 1 OFFSET ?').get(runId, after, HERE)); }
  drain() {
    const gone = this.db.prepare('SELECT run_id FROM chat_gone').all(); if (!gone.length) return;
    for (const { run_id: runId } of gone) this.tails.delete(runId);
    for (const { run_id: runId, sequence } of this.db.prepare('SELECT run_id, sequence FROM link_gone').all()) {
      const kept = this.links.get(runId); if (!kept) continue;
      for (const [url, places] of kept.places) { const left = places.filter(place => place[0] !== Number(sequence)); if (left.length === places.length) continue; if (left.length) kept.places.set(url, left); else kept.places.delete(url); }
      kept.savedAt = 0;
    }
    // A read under way may still carry a message that just went: its answer is thrown away and asked again.
    for (const job of this.jobs.values()) if (gone.some(row => row.run_id === job.runId)) job.stale = true;
    this.db.exec('DELETE FROM chat_gone; DELETE FROM link_gone');
  }

  // The last visible messages, oldest first, or null while a worker reads them; `ready` is called once they are there, or with
  // the reason when they can't be read. The array is shared: never change it.
  tail(runId, ready) {
    this.drain();
    const kept = this.tails.get(runId), after = kept?.through || 0, top = this.top(runId);
    if (top > after) {
      if (this.far(runId, after)) { this.ask('tail', runId, after, top, ready); return null; }
      this.addTail(runId, top, this.db.prepare(TAIL_ROWS).all(runId, after, top, TAIL));
    } else if (kept) { this.tails.delete(runId); this.tails.set(runId, kept); }
    return this.tails.get(runId)?.events || [];
  }
  addTail(runId, top, rows) {
    const kept = this.tails.get(runId), fresh = rows.reverse().map(row => ({ sequence: Number(row.sequence), uid: row.uid, kind: row.kind, visible: true, ...(parsed(row.value) || {}), createdAt: row.created_at }));
    this.tails.delete(runId); this.tails.set(runId, { through: top, events: [...(kept?.events || []), ...fresh].slice(-TAIL) });
    while (this.tails.size > CHATS) this.tails.delete(this.tails.keys().next().value);
  }

  // Every link of a chat with where it was shared, or null while a worker reads them.
  places(runId, ready) {
    this.drain();
    let kept = this.links.get(runId);
    if (!kept) { const saved = this.store.get('chatlinks', runId); kept = { through: Number(saved?.through) || 0, places: new Map(saved?.places || []), savedAt: saved ? Date.now() : 0 }; this.links.set(runId, kept); }
    const top = this.top(runId);
    if (top > kept.through) {
      if (this.far(runId, kept.through)) { this.ask('links', runId, kept.through, top, ready); return null; }
      this.addLinks(runId, top, linkRows(this.db, runId, kept.through, top));
    }
    if (Date.now() - kept.savedAt > SAVE_MS && kept.through) this.save(runId, kept);
    return kept.places;
  }
  addLinks(runId, top, found) {
    const kept = this.links.get(runId);
    for (const [url, ...place] of found) { const places = kept.places.get(url); if (places) places.push(place); else kept.places.set(url, [place]); }
    kept.through = top;
  }
  save(runId, kept) { kept.savedAt = Date.now(); this.store.put('chatlinks', runId, { id: runId, through: kept.through, places: [...kept.places] }); }
  whenLinks(runId) {
    return new Promise((resolve, reject) => {
      const look = failed => { if (failed) return reject(new Error('The links could not be read. Try again.')); const places = this.places(runId, look); if (places) resolve(places); };
      look();
    });
  }

  // One read per chat and kind at a time; everyone who asked is called when it is in.
  ask(what, runId, after, top, ready) {
    const key = `${what}:${runId}`, open = [...this.jobs.values()].find(job => job.key === key);
    if (open) { if (ready) open.ready.add(ready); return; }
    const id = ++this.number, job = { key, what, runId, after, top, ready: new Set(ready ? [ready] : []), stale: false };
    this.jobs.set(id, job); this.send({ id, what, runId, after, top });
  }
  send(message) {
    if (!this.worker) {
      const worker = this.worker = new Worker(new URL(import.meta.url), { workerData: { chats: true, file: path.join(this.store.directory, 'desk.sqlite'), flags: this.flags } });
      worker.unref();
      worker.on('message', answer => this.answered(answer));
      worker.on('error', error => console.error('chat reader:', error.message));
      // A reader that ended owes its answers: the next request starts a new one.
      worker.on('exit', () => { if (this.worker !== worker) return; this.worker = null; const owed = [...this.jobs.values()]; this.jobs.clear(); for (const job of owed) this.settle(job, 'the reader stopped'); });
    }
    this.worker.postMessage(message);
  }
  settle(job, failed = '') { if (job.hidden) return job.hidden(failed ? null : []); for (const ready of job.ready) { try { ready(failed); } catch { /* the next change asks again */ } } }
  answered({ id, rows, error }) {
    // First what went while the worker read: this answer may still carry it, and only a job on the list is marked for that.
    if (this.store.closed) return; this.drain();
    const job = this.jobs.get(id); this.jobs.delete(id); if (!job) return;
    if (error) console.error('chat reader:', error);
    if (job.hidden) return job.hidden(error ? null : rows || []);
    const kept = this[job.what === 'tail' ? 'tails' : 'links'].get(job.runId);
    // Only an answer that starts where the kept part ends is added.
    if (!error && !job.stale && (kept?.through || 0) === job.after) { if (job.what === 'tail') this.addTail(job.runId, job.top, rows); else { this.addLinks(job.runId, job.top, rows); this.save(job.runId, this.links.get(job.runId)); } }
    this.settle(job, error);
  }
  // Old hidden rows to remove, found and read into Windows' memory by the worker, so removing them doesn't wait for the disk. null: they could not be read.
  hidden(raw, old, from, limit) { return new Promise(resolve => { const id = ++this.number; this.jobs.set(id, { key: `hidden:${id}`, runId: '', hidden: resolve }); this.send({ id, what: 'hidden', raw, old, from, limit }); }); }
  // The first rows of a chat that is to be removed, read the same way.
  oldest(runId, limit) {
    return new Promise(resolve => {
      const id = ++this.number;
      this.jobs.set(id, { key: `oldest:${id}`, runId: '', hidden: resolve });
      this.send({ id, what: 'oldest', runId, limit });
    });
  }

  // This computer's own messages of a chat (kind and time, never the text): the ones not shared yet, or every one.
  own(runId, node, whole = false) { return new Promise(resolve => { const id = ++this.number; this.jobs.set(id, { key: `own:${id}`, runId: '', hidden: resolve }); this.send({ id, what: 'own', runId, node, whole }); }); }

  clear() { this.tails.clear(); this.links.clear(); for (const job of this.jobs.values()) job.stale = true; }
  // Returns once the worker has let go of the file, so it can be replaced.
  close() {
    const { worker } = this, owed = [...this.jobs.values()]; this.worker = null; this.jobs.clear(); for (const job of owed) this.settle(job, 'closed');
    if (!worker) return;
    Atomics.store(this.flags, RUN, STOP); worker.postMessage(null);
    if (Atomics.load(this.flags, 1) === READING) Atomics.wait(this.flags, 1, READING, 10000);
    void worker.terminate();
  }
}

function findHidden(db, { raw, old, from, limit }) {
  const indexed = db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='event_hidden'").get();
  const rows = db.prepare(`SELECT sequence, created_at FROM events ${indexed ? 'INDEXED BY event_hidden' : ''} WHERE visible=0 AND created_at>=? AND created_at<? AND (kind='agent-operation' OR created_at<?) ${indexed ? 'ORDER BY created_at' : ''} LIMIT ?`).all(indexed ? from : '', raw, old, limit);
  return touched(db, rows);
}
const findOldest = (db, { runId, limit }) => touched(db, db.prepare('SELECT sequence FROM events WHERE run_id=? ORDER BY sequence LIMIT ?').all(runId, limit));
function touched(db, rows) {
  const whole = db.prepare('SELECT run_id, uid, created_at, length(value) AS size FROM events WHERE sequence=?');
  for (const { sequence } of rows) {
    const row = whole.get(sequence); if (!row) continue;
    db.prepare('SELECT 1 FROM events INDEXED BY event_run WHERE run_id=? AND sequence=?').get(row.run_id, sequence);
    db.prepare('SELECT 1 FROM events INDEXED BY event_run_time WHERE run_id=? AND created_at=?').get(row.run_id, row.created_at);
    if (row.uid) db.prepare('SELECT 1 FROM events INDEXED BY event_uid WHERE uid=?').get(row.uid);
  }
  return rows;
}
// event_unsent_kind answers the first alone, but a big database never gets it. event_unsent is on every desk and still leaves out other computers' rows without reading them.
function ownRows(db, { runId, node, whole }) {
  const index = !whole && (db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='event_unsent_kind'").get() ? 'event_unsent_kind' : 'event_unsent');
  return db.prepare(`SELECT sequence, kind, created_at FROM events ${index ? `INDEXED BY ${index}` : ''} WHERE run_id=? AND visible=1 ${index ? 'AND pushed IS NULL' : ''} AND uid LIKE ? || '.%' ORDER BY sequence`).all(runId, node);
}
async function read({ file, flags }) {
  let last = Promise.resolve();
  const stopped = () => Atomics.load(flags, RUN) === STOP;
  const work = async job => {
    if (stopped()) return;
    let db, rows = [], error = '';
    // Taken before the stop flag is looked at again, so a close that started in between waits for this read.
    Atomics.store(flags, 1, READING);
    try {
      if (stopped()) return;
      db = new DatabaseSync(file, { readOnly: true }); db.exec('PRAGMA busy_timeout=5000');
      if (job.what === 'hidden') rows = findHidden(db, job);
      else if (job.what === 'oldest') rows = findOldest(db, job);
      else if (job.what === 'own') rows = ownRows(db, job);
      else if (job.what === 'tail') { for (const found of tailSteps(db, job.runId, job.after, job.top)) { rows = found; if (stopped()) return; await pause(5); } }
      else for (let after = job.after; after < job.top;) { const upTo = edge(db, job.runId, after, job.top, STEP); for (const row of linkRows(db, job.runId, after, upTo)) rows.push(row); after = upTo; if (stopped()) return; await pause(5); }
    } catch (problem) { error = problem.message; } finally {
      try { db?.close(); } catch { /* it never opened */ }
      Atomics.store(flags, 1, IDLE); Atomics.notify(flags, 1);
    }
    if (!stopped()) parentPort.postMessage({ id: job.id, rows, error });
  };
  parentPort.on('message', job => { if (job) last = last.then(() => work(job)); });
}
if (!isMainThread && workerData?.chats) void read(workerData);
