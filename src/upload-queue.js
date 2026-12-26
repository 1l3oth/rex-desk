// The changes that wait to go to the cloud database, and how they are sent: small enough to get through, one table never holding up another.
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { refusedAsOpen } from './cloud-lock.js';

const MB = 1024 * 1024, MOST = { rows: 200, bytes: 2 * MB }, START = { rows: 50, bytes: MB };
const WAITS = [60000, 10 * 60000, 3600000, 6 * 3600000, 24 * 3600000];
const FAST_MS = 2000, SLOW_MS = 8000, SLICE_MS = 12, MOST_ASIDE = 60, WINDOW = 2000, WIDEST = 200000;
export const FULL = /size limit|SQLITE_FULL|database or disk is full|storage (quota|limit)|exceeded.*(storage|size)|writes? (are|is) blocked|write operations are forbidden/i;
export const REJECTED = /HTTP status 40[13]\b|unauthori[sz]ed|\bjwt\b|(auth\w*|token|key)\b.{0,30}\b(invalid|expired|revoked|rejected)|(invalid|expired|revoked) (auth\w* )?(token|key)/i;
export const NO_NETWORK = /fetch failed|network|ENOTFOUND|EAI_AGAIN|ECONN|ENET|EHOST|socket|offline|HTTP status 429/i;
export const TIMEOUT = /timed? ?out|did not answer|abort/i;

// How long one request to the cloud may take: a write says so itself, everything else keeps the short limit.
const limit = new AsyncLocalStorage();
export const requestLimit = () => limit.getStore() || 15000;
export const withLimit = (ms, work) => limit.run(ms, work);

export const laneOf = sql => /\brex_(\w+)/.exec(sql)?.[1] || '';
const ONE_SHARED = /^INSERT INTO rex_shared\([^)]*\) VALUES\((?:\?,){6}\?\) ON/;
const ONE_ROW = /\b(?:id|sequence|path|uid)(?:=\?| IN ?\(| LIKE \?)/;
const RUN = /^DELETE FROM rex_(?:events|chat) WHERE workspace=\? AND run_id=\?$/;
// A clean-up that has no index to go by ("everything older than", "everything of this chat"): the cloud reads the whole table for it.
export const isWide = sql => /^DELETE FROM /.test(sql) && !ONE_ROW.test(sql.slice(sql.indexOf(' WHERE ')));
// What a change is. kind: row (one record), delete (some records by name), run (all of one chat), cut (all older than a day; later changes are
// newer, so they may pass it), wide (all of a part; later changes of the table wait for it).
// mark: what it writes, by name. A later change with the same name says it all, so the earlier one need not be sent. v: the stamp the cloud compares.
export function markOf(sql, args) {
  const lane = laneOf(sql), about = (kind, parts, more = {}) => ({ lane, kind, run: null, mark: parts && JSON.stringify([lane, ...parts]), v: '', ...more });
  if (ONE_SHARED.test(sql)) return about('row', [args[0], args[1]], { v: String(args[4] || '') });
  if (/^INSERT INTO rex_records\(/.test(sql) || /^DELETE FROM rex_records WHERE workspace=\? AND kind=\? AND id=\?$/.test(sql)) return about('row', [args[0], args[1], args[2]]);
  if (/^INSERT INTO rex_events\(/.test(sql)) return about('row', [args[0], Number(args[1])], { run: String(args[2]) });
  if (/^DELETE FROM rex_events WHERE workspace=\? AND sequence=\?$/.test(sql)) return about('row', [args[0], Number(args[1])]);
  if (/^INSERT INTO rex_chat\(/.test(sql)) return about('row', [args[0], args[1]], { run: String(args[2]) });
  if (RUN.test(sql)) return about('run', ['run', args[0], args[1]], { run: String(args[1]) });
  if (!isWide(sql)) return about('delete', null);
  return /^DELETE FROM rex_(events|chat) .*created_at </.test(sql) ? about('cut', ['cut', sql, args[0]]) : about('wide', null);
}
// The same from the two ends of the saved text.
function markFrom(sql, head, tail) {
  const first = /^\[("(?:[^"\\]|\\.)*"),("(?:[^"\\]|\\.)*"|-?\d+)(?:,("(?:[^"\\]|\\.)*"))?/.exec(head), args = first ? first.slice(1).map(part => (part === undefined ? '' : JSON.parse(part))) : [];
  if (!first && !isWide(sql)) return { ...markOf(sql, args), mark: null, run: null };
  if (ONE_SHARED.test(sql)) args[4] = /,"([^"]+)","[^"]*","[^"]*"\]$/.exec(tail)?.[1] || '';
  return markOf(sql, args);
}
// A folder of files is named by where its paths start, which the cloud finds by its key.
function statement(row) {
  const args = JSON.parse(row.args), folder = row.sql === 'DELETE FROM rex_files WHERE workspace=? AND path LIKE ?' && /^(.+)\/%$/.exec(args[1])?.[1];
  return folder ? { sql: 'DELETE FROM rex_files WHERE workspace=? AND path>=? AND path<?', args: [args[0], `${folder}/`, `${folder}0`] } : { sql: row.sql, args };
}
const kb = bytes => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);
const breath = () => new Promise(resolve => { setImmediate(resolve); });

export class UploadQueue {
  constructor(db, { log = line => console.error(line), waits = { many: 45000, one: 120000 } } = {}) {
    this.db = db; this.log = log; this.waits = waits; this.pace = { ...START }; this.span = WINDOW; this.widest = WIDEST; this.logged = new Map(); this.since = 0;
    // cloud_outbox holds the changes themselves. cloud_queue holds one short line about each, so that looking through a long queue never reads the changes.
    db.exec(`CREATE TABLE IF NOT EXISTS cloud_outbox (sequence INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT NOT NULL, sql TEXT NOT NULL, args TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cloud_queue (sequence INTEGER PRIMARY KEY, destination TEXT NOT NULL, lane TEXT, kind TEXT, run TEXT, size INTEGER, mark TEXT, v TEXT, tries INTEGER, held INTEGER, done INTEGER, top INTEGER);
      CREATE INDEX IF NOT EXISTS cloud_queue_mark ON cloud_queue(destination, mark) WHERE mark IS NOT NULL;
      CREATE INDEX IF NOT EXISTS cloud_queue_run ON cloud_queue(destination, lane, run, kind) WHERE run IS NOT NULL;`);
    this.look();
  }
  get(sql) { return (this.prepared ||= new Map()).get(sql) || (this.prepared.set(sql, this.db.prepare(sql)), this.prepared.get(sql)); }
  // A version without cloud_queue wrote last: its changes, from the newest down to the first, still have to be looked at. Line 0 remembers how far that is.
  look() {
    const top = Number(this.get('SELECT max(sequence) AS top FROM cloud_outbox').get().top || 0);
    if (top && !this.get('SELECT 1 FROM cloud_queue WHERE sequence=?').get(top)) this.mark(top + 1);
    this.unread = Number(this.get('SELECT size FROM cloud_queue WHERE sequence=0').get()?.size || 0); this.since = top ? Date.now() : 0;
  }
  mark(at) { this.unread = at; this.get("INSERT INTO cloud_queue(sequence,destination,size) VALUES(0,'',?) ON CONFLICT(sequence) DO UPDATE SET size=excluded.size").run(at); }
  // The number is that of the change itself, so a line already under it is a leftover of one that is gone: it is replaced.
  note(sequence, destination, { lane, kind, run, mark, v }, size) { this.get('INSERT OR REPLACE INTO cloud_queue(sequence,destination,lane,kind,run,size,mark,v) VALUES(?,?,?,?,?,?,?,?)').run(sequence, destination, lane, kind, run, size, mark, v); }
  forget(sequence) { this.get('DELETE FROM cloud_outbox WHERE sequence=?').run(sequence); this.get('DELETE FROM cloud_queue WHERE sequence=?').run(sequence); }
  write(work) { const own = !this.db.isTransaction; if (own) this.db.exec('BEGIN IMMEDIATE'); try { work(); if (own) this.db.exec('COMMIT'); } catch (error) { if (own) this.db.exec('ROLLBACK'); throw error; } }
  add(destination, sql, args) {
    this.write(() => {
      const about = markOf(sql, args), text = JSON.stringify(args); let tries = 0;
      if (about.mark) for (const row of this.get("SELECT sequence, tries FROM cloud_queue WHERE destination=? AND mark=? AND (v='' OR v<?)").all(destination, about.mark, about.v)) { tries = Math.max(tries, Number(row.tries || 0)); this.forget(row.sequence); }
      // What still waits of a chat that is removed need not go up first.
      if (about.kind === 'run') for (const row of this.get('SELECT sequence FROM cloud_queue WHERE destination=? AND lane=? AND run=?').all(destination, about.lane, about.run)) this.forget(row.sequence);
      const sequence = Number(this.get('INSERT INTO cloud_outbox(destination,sql,args) VALUES(?,?,?)').run(destination, sql, text).lastInsertRowid);
      this.note(sequence, destination, about, Buffer.byteLength(text));
      // Sent at once, but the times this record did not get through still count: else one that is edited often would never be told.
      if (tries) this.get('UPDATE cloud_queue SET tries=? WHERE sequence=?').run(tries, sequence);
    });
    this.since ||= Date.now();
  }
  clear(destination) { this.write(() => { for (const table of ['cloud_outbox', 'cloud_queue']) this.db.prepare(`DELETE FROM ${table} WHERE destination=? AND sequence>0`).run(destination); }); this.since = 0; }
  // The same changes in the same order, for another address. How far a clean-up came counts places in the old database: in the other one it starts again. What the old one refused is tried there at once.
  move(from, to) {
    this.write(() => {
      this.db.prepare('UPDATE cloud_outbox SET destination=? WHERE destination=? AND sequence>0').run(to, from);
      this.db.prepare('UPDATE cloud_queue SET destination=?, done=NULL, top=NULL, held=CASE WHEN tries>0 THEN NULL ELSE held END, tries=NULL WHERE destination=? AND sequence>0').run(to, from);
    });
  }
  count(destination) {
    const known = Number(this.get('SELECT COUNT(*) AS total FROM cloud_queue WHERE destination=?').get(destination).total);
    return known + (this.unread ? Math.max(0, this.unread - Number(this.get('SELECT min(sequence) AS low FROM cloud_outbox').get().low || this.unread)) : 0);
  }
  // Changes that could not go up several times, while others did.
  stuck(destination) { return Number(this.get('SELECT COUNT(*) AS total FROM cloud_queue WHERE destination=? AND tries>=3').get(destination).total); }
  due(destination, now = Date.now()) { return Boolean(this.get('SELECT 1 FROM cloud_queue WHERE destination=? AND (held IS NULL OR held<=?) LIMIT 1').get(destination, now)); }
  remove(rows) { this.write(() => { for (const row of rows) this.forget(row.sequence); }); }
  onItsWay(destination, mark) { return this.get('SELECT sequence FROM cloud_queue WHERE destination=? AND mark=?').all(destination, mark).some(row => this.going?.has(row.sequence)); }
  // Keeps what waits under this name from going up for a while. The answer ends that: true drops it, false lets it go as before.
  hold(destination, mark, ms = 30000) {
    const rows = this.get('SELECT sequence, held FROM cloud_queue WHERE destination=? AND mark=?').all(destination, mark); if (!rows.length) return null;
    const until = (row, held) => this.get('UPDATE cloud_queue SET held=? WHERE sequence=?').run(held, row.sequence); this.write(() => { for (const row of rows) until(row, Date.now() + ms); });
    return drop => { if (drop) this.remove(rows); else this.write(() => { for (const row of rows) until(row, row.held); }); };
  }
  // Looks at the queue of an older version, which holds the same record many times: only its newest state stays. In short slices, so the app stays quick, and it goes on where it was after a restart.
  async tidy(stop = () => false) {
    const read = this.get('SELECT sequence, destination, sql, octet_length(args) AS size, substr(args,1,600) AS head, substr(args,-300) AS tail FROM cloud_outbox WHERE sequence<? ORDER BY sequence DESC LIMIT 1');
    const known = this.get('SELECT 1 FROM cloud_queue WHERE sequence=?');
    // Read in slices, written down in a few larger steps: every save can wait for a busy hard disk.
    let at = this.unread, lines = [], names = new Map(), gone = new Set();
    const save = () => {
      this.write(() => {
        for (const { row, about } of lines) if (!about) this.get('DELETE FROM cloud_outbox WHERE sequence=?').run(row.sequence);
          // A change made in the meantime may already say the same, newer.
          else if (this.covered(row, about)) this.forget(row.sequence); else this.note(row.sequence, row.destination, about, row.size);
        this.mark(at);
      });
      lines = []; names = new Map(); gone = new Set(); this.since = Date.now();
    };
    while (at && !stop()) {
      const until = performance.now() + SLICE_MS;
      while (at && performance.now() < until && lines.length < 1000) {
        const row = read.get(at); at = row ? row.sequence : 0; if (!row || known.get(at)) continue;
        const { head, tail, ...line } = row, about = markFrom(row.sql, head, tail), name = `${row.destination} ${about.mark}`, chat = `${row.destination} ${about.lane} ${about.run}`;
        const newer = names.get(name), old = (about.mark && newer !== undefined && (!about.v || about.v < newer)) || (about.run !== null && gone.has(chat)) || this.covered(row, about);
        lines.push({ row: line, about: old ? null : about }); if (old) continue;
        if (about.mark && newer === undefined) names.set(name, about.v);
        if (about.kind === 'run') gone.add(chat);
      }
      if (!at || lines.length >= 1000) save();
      await breath();
    }
  }
  covered({ sequence, destination }, { lane, run, mark, v }) {
    return Boolean((mark && this.get("SELECT 1 FROM cloud_queue WHERE destination=? AND mark=? AND +sequence>? AND (?='' OR v>?) LIMIT 1").get(destination, mark, sequence, v, v))
      || (run !== null && this.get("SELECT 1 FROM cloud_queue WHERE destination=? AND lane=? AND run=? AND kind='run' AND +sequence>? LIMIT 1").get(destination, lane, run, sequence)));
  }
  // Failures are written to the log with their reason, size and time; never a key or what a change says. The same one is written once in 10 minutes, with how often.
  report(error, rows, ms, redact) {
    const lanes = {}; for (const row of rows) { const lane = row.lane || laneOf(row.sql); lanes[lane] = (lanes[lane] || 0) + 1; }
    const reason = redact(String(error?.message || error)).replace(/\s+/g, ' ').slice(0, 160), what = Object.entries(lanes).map(([lane, count]) => `${count} ${lane}`).join(', ');
    const key = `${reason}|${rows.length}|${what}`, now = Date.now(), before = this.logged.get(key);
    if (before && now - before.at < 600000) { before.more += 1; return; }
    if (this.logged.size > 200) this.logged.clear();
    this.logged.set(key, { at: now, more: 0 });
    this.log(`${new Date(now).toISOString()} Cloud upload failed: ${rows.length} change${rows.length === 1 ? '' : 's'} (${what}), ${kb(rows.reduce((sum, row) => sum + Number(row.size || 0), 0))}, after ${(ms / 1000).toFixed(1)} s: ${reason}${before?.more ? ` (and ${before.more} more like it)` : ''}`);
  }
  // The next changes to send. What other computers wait for goes first, then the backup copy.
  // Order: after a clean-up of a whole part, later changes of that table wait for it; after the clean-up of one chat, only later changes of that chat.
  next(destination, state) {
    const { sweeps, behind, runs, skip } = state, now = Date.now();
    for (const part of ['sync', 'all']) {
      const heads = this.get(`SELECT * FROM cloud_queue WHERE destination=? AND sequence>? AND (held IS NULL OR held<=?)${part === 'sync' ? " AND lane IN ('shared','chat')" : ''} ORDER BY sequence LIMIT 200`);
      for (;;) {
        const rows = heads.all(destination, state.from[part], now), picked = []; let bytes = 0;
        for (const row of rows) {
          const { lane, kind, sequence } = row, chat = `${lane} ${row.run}`;
          if (sequence > (behind.get(lane) ?? Infinity) || (kind === 'row' && row.run !== null && sequence > (runs.get(chat) ?? Infinity))) continue;
          if (kind === 'run' || kind === 'cut' || kind === 'wide') {
            if (!sweeps.has(sequence)) sweeps.set(sequence, row);
            if (kind === 'run') runs.set(chat, sequence); else if (kind === 'wide') behind.set(lane, sequence);
            continue;
          }
          if (skip.has(sequence)) { if (kind === 'delete') behind.set(lane, sequence); continue; }
          if (picked.length && (picked.length >= this.pace.rows || bytes + Number(row.size) > this.pace.bytes)) break;
          picked.push(row); bytes += Number(row.size);
        }
        if (picked.length) { state.from[part] = picked[0].sequence - 1; return picked; }
        if (rows.length) state.from[part] = rows.at(-1).sequence;
        if (rows.length < 200) break;
      }
    }
    return [];
  }
  faster(ms, rows) {
    if (ms < FAST_MS) this.pace = { rows: Math.min(MOST.rows, this.pace.rows * 2), bytes: Math.min(MOST.bytes, this.pace.bytes * 2) };
    else if (ms > SLOW_MS && rows > 1) this.slower(2);
  }
  slower(by = 4) { this.pace = { rows: Math.max(1, Math.floor(this.pace.rows / by)), bytes: Math.max(4096, Math.floor(this.pace.bytes / by)) }; }
  // Set aside for a while, never dropped. A newer state of the same record takes its place as soon as there is one.
  aside(destination, row) {
    const saved = this.get('SELECT tries FROM cloud_queue WHERE sequence=?').get(row.sequence);
    // It was changed while it was on its way: the newer state goes up at once, and this time counts for it too.
    if (!saved) { if (row.mark) this.get('UPDATE cloud_queue SET tries=max(COALESCE(tries,0),?) WHERE destination=? AND mark=?').run(Number(row.tries || 0) + 1, destination, row.mark); return; }
    const tries = Number(saved.tries || 0) + 1;
    this.get('UPDATE cloud_queue SET tries=?, held=? WHERE sequence=?').run(tries, Date.now() + WAITS[Math.min(tries, WAITS.length) - 1], row.sequence);
  }
  // Older changes of the same table that a delete covers need not go up any more, and later they would bring back what it removed.
  // In short slices: thousands may wait.
  async overtaken(destination, rows, stop = () => false) {
    for (const row of rows) {
      if (row.kind === 'row') continue;
      const older = this.get("SELECT sequence FROM cloud_queue WHERE destination=? AND lane=? AND sequence<? AND kind='row' ORDER BY sequence").all(destination, row.lane, row.sequence); if (!older.length) continue;
      const scratch = new DatabaseSync(':memory:'), forms = new Map(), args = JSON.parse(row.args), read = this.get('SELECT sequence, sql, args FROM cloud_outbox WHERE sequence=?');
      const covers = one => {
        let form = forms.get(one.sql);
        if (form === undefined) {
          const [, table, columns, values] = /^INSERT INTO (\w+)\(([^)]*)\) VALUES(\([?,\d]*\))(?: ON|$)/.exec(one.sql) || [];
          // A delete that looks at something this change does not say leaves it.
          try { if (table) { scratch.exec(`DROP TABLE IF EXISTS ${table}; CREATE TABLE ${table}(${columns})`); form = { table, put: scratch.prepare(`INSERT INTO ${table}(${columns}) VALUES${values}`), drop: scratch.prepare(row.sql) }; forms.clear(); } } catch { form = null; }
          forms.set(one.sql, form ||= null);
        }
        if (!form) return false;
        try { form.put.run(...JSON.parse(one.args)); const covered = Number(form.drop.run(...args).changes) > 0; if (!covered) scratch.exec(`DELETE FROM ${form.table}`); return covered; } catch { return false; }
      };
      try {
        for (let at = 0; at < older.length && !stop();) {
          const until = performance.now() + SLICE_MS, gone = [];
          do { const one = read.get(older[at++].sequence); if (one && covers(one)) gone.push(one); } while (at < older.length && performance.now() < until);
          if (gone.length) this.remove(gone);
          await breath();
        }
      } finally { scratch.close(); }
    }
  }
  // What these lines are in a locked copy, made in short slices. A line that cannot be made now waits; one in a form nobody knows never goes up open: it goes away here, and the log says so.
  async locked(destination, rows, lock, stop) {
    const out = []; let strange = 0, until = performance.now() + SLICE_MS;
    for (const row of [...rows]) {
      if (performance.now() > until) { await breath(); if (stop()) return out; until = performance.now() + SLICE_MS; }
      if (row.lane === 'files') { out.push(statement(row)); continue; }
      let made; try { made = lock.write(row); if (made instanceof Promise) made = await made; } catch (error) { this.log(`${new Date().toISOString()} Cloud copy: a waiting change could not be locked and is tried again later (${error.name}).`); this.aside(destination, row); rows.splice(rows.indexOf(row), 1); continue; }
      row.said = made?.said || { records: [], rows: [] }; if (made) out.push(...made.statements); else strange += 1;
    }
    if (strange) this.log(`${new Date().toISOString()} Cloud copy: ${strange} waiting ${strange === 1 ? 'change was' : 'changes were'} in a form this version does not know and stayed out.`);
    return out;
  }
  timed(client, statements, ms) {
    let timer; const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The cloud did not answer in time; the changes are kept and sent again.')), ms + 1000); timer.unref?.(); });
    return Promise.race([limit.run(ms, () => client.batch(statements, 'write')), late]).finally(() => clearTimeout(timer));
  }
  // The clean-ups that go through the table together: all removed chats of one table at once, so many of them cost one reading.
  together(destination, first, { behind }) {
    const text = this.get('SELECT sql, args FROM cloud_outbox WHERE sequence=?').get(first.sequence); if (!text) { this.forget(first.sequence); return { rows: [first], gone: true }; }
    const args = JSON.parse(text.args), one = { ...first, sql: text.sql, args: text.args }, table = /^DELETE FROM (\w+)/.exec(text.sql)[1];
    if (first.kind !== 'run') return { rows: [one], table, where: text.sql.slice(text.sql.indexOf(' WHERE ') + 7), args, row: one };
    const rows = [];
    for (const row of this.get("SELECT * FROM cloud_queue WHERE destination=? AND lane=? AND kind='run' AND sequence<? AND (held IS NULL OR held<=?) AND done IS ? AND top IS ? ORDER BY sequence LIMIT 200").all(destination, first.lane, behind.get(first.lane) ?? Number.MAX_SAFE_INTEGER, Date.now(), first.done, first.top)) if (JSON.parse(row.mark)[2] === args[0]) rows.push(row);
    return { rows: rows.map(row => ({ ...row, sql: text.sql, args: '' })), table, where: `workspace=? AND run_id IN (${rows.map(() => '?').join(',')})`, args: [args[0], ...rows.map(row => row.run)], row: one };
  }
  // One stretch of a clean-up: the cloud reads a piece of the table at a time instead of all of it in one request.
  async sweep(client, { rows, table, where, args, row, gone }, lock = null) {
    if (gone) return true;
    if (row.top == null) {
      const [ends] = (await client.execute({ sql: `SELECT (SELECT min(rowid) FROM ${table}) AS low, (SELECT max(rowid) FROM ${table}) AS top`, args: [] })).rows;
      row.done = Number(ends?.low ?? 1) - 1; row.top = Number(ends?.top ?? 0);
    }
    if (row.done < row.top) {
      const to = Math.min(row.top, Number(row.done) + this.span), start = performance.now();
      await this.timed(client, lock?.sweep(table, where, args, Number(row.done), to) || [{ sql: `DELETE FROM ${table} NOT INDEXED WHERE rowid>? AND rowid<=? AND (${where})`, args: [Number(row.done), to, ...args] }], this.waits.many);
      row.done = to; const ms = performance.now() - start;
      this.span = ms < FAST_MS ? Math.min(this.widest, this.span * 2) : ms > SLOW_MS ? Math.max(1, Math.floor(this.span / 2)) : this.span;
    }
    this.since = Date.now();
    if (row.done >= row.top) { this.remove(rows); return true; }
    this.write(() => { for (const one of rows) this.get('UPDATE cloud_queue SET done=?, top=? WHERE sequence=?').run(row.done, row.top, one.sequence); }); return false;
  }
  // Sends everything that is due. Throws when the cloud itself is the trouble (no network, full, key refused); one bad change is set aside instead.
  // lock: makes what goes to a locked copy (LockedWriter). Without it every line goes up as it waits.
  async drain(client, destination, { stop = () => false, sent = () => {}, slow = () => {}, swept = () => {}, redact = text => text, lock = null } = {}) {
    await this.tidy(stop);
    const state = { from: { sync: 0, all: 0 }, sweeps: new Map(), behind: new Map(), runs: new Map(), skip: new Set() }, suspects = [], begun = new Set();
    // A delete that waits after failing still keeps the later changes it is about behind it.
    const waiting = () => { for (const row of this.get("SELECT sequence, lane, kind, run FROM cloud_queue WHERE destination=? AND held>? AND kind IN ('delete','wide','run') ORDER BY sequence DESC").all(destination, Date.now())) if (row.kind === 'run') state.runs.set(`${row.lane} ${row.run}`, row.sequence); else state.behind.set(row.lane, Math.min(row.sequence, state.behind.get(row.lane) ?? Infinity)); };
    // Asked when nothing got through: does the cloud answer at all?
    const answers = () => limit.run(this.waits.many, () => client.execute({ sql: 'SELECT 1', args: [] })).then(() => true, () => false);
    const putAside = () => { for (const row of suspects.splice(0)) this.aside(destination, row); waiting(); };
    waiting();
    let last = null, misses = 0, lost = 0, moved = false;
    while (!stop()) {
      await breath(); if (stop()) break;
      const rows = this.next(destination, state);
      if (rows.length) {
        const read = this.get('SELECT sql, args FROM cloud_outbox WHERE sequence=?'), full = [], start = performance.now();
        for (const row of rows) { const text = read.get(row.sequence); if (text) full.push({ ...row, ...text }); else this.forget(row.sequence); }
        if (!full.length) continue;
        this.going = new Set(full.map(row => row.sequence));
        try {
          const statements = lock ? await this.locked(destination, full, lock, stop) : full.map(statement); if (stop()) return;
          if (statements.length) await this.timed(client, statements, full.length > 1 ? this.waits.many : this.waits.one);
        } catch (error) {
          this.going = null; if (stop()) return;
          const reason = String(error?.message || error); this.report(error, full, performance.now() - start, redact); last = error;
          if (FULL.test(reason) || REJECTED.test(reason)) throw error;
          const away = NO_NETWORK.test(reason) && !TIMEOUT.test(reason), few = full.length === 1;
          this.slower();
          if (away && !few) throw error;
          slow(error);
          if (!few) continue;
          // One change alone failed. It is the change when another one gets through after it, or when three in a row fail and the
          // cloud still answers a simple question. After very many in a row this go ends; the next one goes on behind them.
          suspects.push(full[0]); state.skip.add(full[0].sequence);
          if (suspects.length < 3) continue;
          if (!await answers()) throw error;
          if (stop()) return;
          lost += suspects.length; putAside(); last = null;
          if (lost >= MOST_ASIDE) throw error;
          continue;
        } finally { this.going = null; }
        if (stop()) return;
        this.remove(full); moved = true; this.since = Date.now(); this.faster(performance.now() - start, full.length); last = null; lost = 0;
        if (suspects.length) putAside();
        try { sent(full); } catch {}
        await this.overtaken(destination, full, stop); if (stop()) return;
      }
      const [, first] = state.sweeps.entries().next().value || [];
      if (!first) { if (rows.length) continue; break; }
      const start = performance.now(), group = this.together(destination, { ...first, ...this.get('SELECT done, top FROM cloud_queue WHERE sequence=?').get(first.sequence) }, state);
      const settled = () => { for (const row of group.rows) { state.sweeps.delete(row.sequence); state.runs.delete(`${row.lane} ${row.run}`); if (state.behind.get(row.lane) === row.sequence) state.behind.delete(row.lane); } state.from = { sync: 0, all: 0 }; };
      try {
        if (first.kind !== 'run' && group.row && !begun.has(first.sequence)) { await this.overtaken(destination, [group.row], stop); if (stop()) return; begun.add(first.sequence); }
        if (await this.sweep(client, group, lock)) {
          if (group.row) swept(group.row.sql); settled(); waiting();
        }
        misses = 0; moved = true;
      } catch (error) {
        if (stop()) return;
        const reason = String(error?.message || error); this.report(error, group.rows.map(row => ({ ...row, size: 0 })), performance.now() - start, redact);
        if ((!lock && refusedAsOpen(reason)) || FULL.test(reason) || REJECTED.test(reason) || (NO_NETWORK.test(reason) && !TIMEOUT.test(reason))) throw error;
        // Not that wide again soon: every try that is cut off costs the full time.
        this.widest = Math.max(1, Math.floor(this.span / 2)); this.span = Math.max(1, Math.floor(this.span / 4));
        if (++misses >= 4) { for (const row of group.rows) this.aside(destination, row); settled(); waiting(); misses = 0; }
      }
    }
    // Nothing else to compare with: the change that failed alone waits too, unless the cloud was the trouble.
    if (last && suspects.length && !stop()) {
      if (!await answers()) throw last;
      if (stop()) return;
      putAside();
    }
    // Nothing went up and something still waits: the line has not moved, also when what failed was set aside.
    if (!stop() && (moved || !this.due(destination, Infinity))) this.since = 0;
  }
}
