import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { plainName } from './prices.js';
import { allTokens, claudeLog, codexLog, keyOf, ownLog, promptSize, readOn } from './read.js';
import { whose } from './who.js';

const LOGS = { claude: claudeLog, codex: codexLog, own: ownLog };
const NUMBERS = ['in', 'out', 'read', 'w5', 'w1'], WHAT = ['chat', 'task', 'project', 'ai', 'model', 'account', 'pay', 'over', 'fast'];
// One line of a day's record: what it was for, then the tokens and the number of answers.
export const FIELDS = [...WHAT, ...NUMBERS, 'answers'];
const names = keys => keys.map(key => `"${key}"`).join(','), marks = keys => keys.map(() => '?').join(',');
const TABLES = `CREATE TABLE IF NOT EXISTS about(name TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS file(path TEXT PRIMARY KEY, at INTEGER, state TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS seen(key INTEGER PRIMARY KEY, ${NUMBERS.map(key => `"${key}" INTEGER`).join(',')}, session TEXT, at TEXT, model TEXT);
CREATE INDEX IF NOT EXISTS seen_at ON seen(session, at);
CREATE TABLE IF NOT EXISTS sum(key INTEGER PRIMARY KEY, session TEXT, start TEXT, stop TEXT, file TEXT, value TEXT);
CREATE TABLE IF NOT EXISTS total(key INTEGER PRIMARY KEY, start TEXT, at TEXT, value TEXT);
CREATE INDEX IF NOT EXISTS total_at ON total(start, at);
CREATE TABLE IF NOT EXISTS turn(session TEXT, at TEXT, value TEXT, PRIMARY KEY(session, at)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS owner(session TEXT, at TEXT, account TEXT, PRIMARY KEY(session, at)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS used(day TEXT, agent TEXT, ${WHAT.map(key => `"${key}"`).join(',')}, ${[...NUMBERS, 'answers'].map(key => `"${key}" INTEGER`).join(',')}, PRIMARY KEY(day, agent, ${names(WHAT)})) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS changed(day TEXT, agent TEXT, mark INTEGER, PRIMARY KEY(day, agent)) WITHOUT ROWID;`;
// SQLite says so when the file is malformed (11) or no database at all (26).
export const damaged = error => [11, 26].includes(error?.errcode & 255);
// The key claudeSum gives it.
const totalKey = ({ start, used }) => keyOf(`claude sum ${start} ${JSON.stringify(used)}`);
const two = number => String(number).padStart(2, '0');
export const dayOf = at => { const date = new Date(at); return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`; };

// The sums of this computer, in a small database of their own. How far a log was read, which answers were counted and the sums are
// saved together, so nothing is counted twice, whatever stops it.
export class Counter {
  constructor(file, { book, who = {}, rest, notes = '', most = 16 * 1024 * 1024 } = {}) {
    Object.assign(this, { book, who, rest, notes, most, owners: new Map() });
    const db = this.db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA wal_autocheckpoint=8000; PRAGMA busy_timeout=5000; ${TABLES}`);
    const priced = book.empty ? '' : '1', about = Object.fromEntries(db.prepare('SELECT name, value FROM about').all().map(row => [row.name, row.value]));
    // Counted before any price list was known: which answers were long, and so dearer, was not known either.
    if (about.id && priced && !about.priced) db.exec('DELETE FROM file; DELETE FROM seen; DELETE FROM sum; DELETE FROM total; DELETE FROM turn; DELETE FROM owner; DELETE FROM used; DELETE FROM changed; DELETE FROM about');
    if (!about.id || (priced && !about.priced)) { const add = db.prepare('INSERT INTO about VALUES (?, ?)'); this.id = randomUUID().slice(0, 8); add.run('id', this.id); add.run('priced', priced); } else this.id = about.id;
    // Logs read before the totals were kept: the last one of each is in its state.
    if (!db.prepare("SELECT 1 FROM about WHERE name = 'totals'").get()) {
      const add = db.prepare('INSERT OR IGNORE INTO total VALUES (?, ?, ?, ?)');
      for (const row of db.prepare('SELECT state FROM file').all()) { const { sum, last } = JSON.parse(row.state); if (sum?.start) add.run(totalKey(sum), sum.start, last || '', JSON.stringify(sum.used)); }
      db.exec("INSERT INTO about VALUES ('totals', '1')");
    }
    this.sql = {
      file: db.prepare('SELECT at, state FROM file WHERE path = ?'), saveFile: db.prepare('INSERT OR REPLACE INTO file VALUES (?, ?, ?)'),
      seen: db.prepare(`SELECT ${names(NUMBERS)}, session FROM seen WHERE key = ?`), see: db.prepare(`INSERT OR REPLACE INTO seen VALUES (?, ${marks(NUMBERS)}, ?, ?, ?)`),
      sum: db.prepare('INSERT INTO sum VALUES (?, ?, ?, ?, ?, ?)'), ends: db.prepare("UPDATE sum SET stop = ? WHERE session = ? AND stop = ''"), sums: db.prepare('SELECT * FROM sum'), summed: db.prepare('DELETE FROM sum WHERE key = ?'),
      saveTotal: db.prepare('INSERT OR IGNORE INTO total VALUES (?, ?, ?, ?)'), totals: db.prepare('SELECT at, value FROM total WHERE start = ? AND at <= ? AND key <> ?'),
      between: db.prepare(`SELECT model, ${NUMBERS.map(key => `SUM("${key}") AS "${key}"`).join(', ')} FROM seen WHERE session = ? AND at >= ? AND at < ? GROUP BY model`),
      turn: db.prepare('SELECT value FROM turn WHERE session = ? AND at <= ? ORDER BY at DESC LIMIT 1'), saveTurn: db.prepare('INSERT OR REPLACE INTO turn VALUES (?, ?, ?)'),
      owner: db.prepare('SELECT account FROM owner WHERE session = ? AND at <= ? ORDER BY at DESC LIMIT 1'), saveOwner: db.prepare('INSERT OR REPLACE INTO owner VALUES (?, ?, ?)'),
      use: db.prepare(`INSERT INTO used VALUES (?, ?, ${marks(FIELDS)}) ON CONFLICT DO UPDATE SET ${[...NUMBERS, 'answers'].map(key => `"${key}" = "${key}" + excluded."${key}"`).join(', ')}`),
      change: db.prepare('INSERT INTO changed VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET mark = mark + 1'),
      changed: db.prepare('SELECT day, agent, mark FROM changed WHERE day IN (SELECT DISTINCT day FROM changed ORDER BY day DESC LIMIT ?) ORDER BY day DESC'), rows: db.prepare(`SELECT ${names(FIELDS)} FROM used WHERE day = ? AND agent = ?`),
      sent: db.prepare('DELETE FROM changed WHERE day = ? AND agent = ? AND mark = ?'),
    };
  }
  close() { this.db.close(); }
  take(answer, file, state) {
    if (answer.turn) { this.sql.saveTurn.run(answer.turn, answer.at, JSON.stringify(answer)); return; }
    if (answer.ends && !file.helper) this.sql.ends.run(answer.ends, answer.session);
    if (answer.sum) {
      if (this.sql.seen.get(answer.key)) return;
      this.sql.see.run(answer.key, 0, 0, 0, 0, 0, '', '', '');
      this.sql.saveTotal.run(totalKey(answer.all), answer.all.start, answer.at, JSON.stringify(answer.all.used));
      this.sql.sum.run(answer.key, answer.session, answer.from, '', file.path, JSON.stringify({ ...answer, file: { folder: file.folder, ai: file.ai, pay: file.pay }, state })); return;
    }
    if (!allTokens(answer)) return;
    const day = dayOf(answer.at); if (!day) return;
    // Only the log of the chat itself says whose account it runs on, and that can change on the way.
    if (state.account && !file.helper && this.owners.get(answer.session) !== state.account) { this.owners.set(answer.session, state.account); this.sql.saveOwner.run(answer.session, answer.at, state.account); }
    // The same answer again. Its first copy can be written before it is finished; then only what came on top counts.
    const before = this.sql.seen.get(answer.key), more = Object.fromEntries(NUMBERS.map(key => [key, Math.max(0, answer[key] - (before?.[key] || 0))]));
    // Known from a copy of this chat: noted for this one too, so its own sums (settle) are not taken for more than its answers.
    if (before && before.session !== answer.session) this.sql.see.run(keyOf(`${answer.key} ${answer.session}`), ...NUMBERS.map(key => answer[key]), answer.session || '', answer.at, answer.model);
    if (before && !allTokens(more)) return;
    this.sql.see.run(answer.key, ...NUMBERS.map(key => Math.max(answer[key], before?.[key] || 0)), answer.extra ? '' : before?.session || answer.session || '', answer.at, answer.model);
    const noted = !answer.used && this.sql.turn.get(answer.session, answer.at), turn = noted ? JSON.parse(noted.value) : null;
    const of = answer.used ? answer : whose(answer, file.folder, this.who, turn), ai = turn?.ai || of.ai || file.ai;
    const row = { ...of, ai: file.ai === 'openrouter' ? file.ai : ai, model: answer.model, account: (answer.used ? answer.account : state.account || this.sql.owner.get(answer.session, answer.at)?.account) || '',
      pay: ai === 'local' ? 'free' : answer.pay || (state.key ? 'key' : '') || turn?.pay || file.pay || 'plan', over: this.book.stepOf(answer.model, promptSize(answer)), fast: answer.fast ? 1 : 0, ...more, answers: before || answer.extra ? 0 : 1 };
    this.sql.use.run(day, of.agent || '', ...FIELDS.map(key => row[key] ?? '')); this.sql.change.run(day, of.agent || '');
  }
  // One log, from where it was left; saved every 16 MB, so a stop in a log of a gigabyte loses little.
  async log(file, log) {
    const saved = this.sql.file.get(file.path); let at = saved?.at || 0, state = saved ? JSON.parse(saved.state) : {};
    // Shorter than it was: written anew. What was counted of it stays known.
    if (file.size < at) { at = 0; state = {}; }
    while (at < file.size) {
      const found = [], next = await readOn(file.path, log, { at, state, most: this.most, rest: this.rest, answer: (answer, now) => found.push([answer, { account: now.account, key: now.key }]) });
      this.saved(() => { for (const [answer, now] of found) this.take(answer, file, now); this.sql.saveFile.run(file.path, next.at, JSON.stringify(state)); });
      if (next.end) break;
      at = next.at;
    }
  }
  // A chat that goes on from a copy takes the total along: its first one holds what the log before had used. All logs are read by now, whichever came first.
  carried({ all, at }) {
    if (!all?.first) return null;
    const size = used => Object.values(used).reduce((sum, item) => sum + allTokens(item), 0);
    // Shortening a chat adds to the total and writes no answer, so two totals can have the same time: the larger is the later one.
    return this.sql.totals.all(all.start, at, totalKey(all)).map(row => ({ at: row.at, used: JSON.parse(row.value) }))
      .filter(({ used }) => Object.entries(used).every(([model, sum]) => NUMBERS.every(key => sum[key] <= (all.used[model]?.[key] || 0))))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : size(b.used) - size(a.used)))[0] || null;
  }
  // What Claude Code used beyond its answers. Only for a part that ended before this pass began: by then every helper's answer in it is
  // counted, so none can come later and count twice.
  settle(files, began) {
    const written = new Map(files.map(file => [file.path, file.at])), start = new Date(began).toISOString();
    for (const row of this.sql.sums.all()) {
      const quiet = !row.stop && began - (written.get(row.file) || 0) > 10 * 60000, stop = row.stop || (quiet ? start : ''); if (!stop || stop > start) continue;
      const { sum, file, state, ...answer } = JSON.parse(row.value), before = this.carried(answer);
      const known = {}; for (const part of this.sql.between.all(row.session, before?.at ? [row.start, `${before.at}~`].sort().at(-1) : row.start, stop)) { const sum = known[plainName(part.model)] ||= {}; for (const key of NUMBERS) sum[key] = (sum[key] || 0) + part[key]; }
      this.saved(() => {
        for (const [model, used] of Object.entries(sum)) this.take({ ...answer, ends: '', extra: true, key: keyOf(`${row.key} ${model}`), model, ...Object.fromEntries(NUMBERS.map(key => [key, Math.max(0, used[key] - (before?.used[model]?.[key] || 0) - (known[plainName(model)]?.[key] || 0))])) }, { ...file, helper: true }, state);
        this.sql.summed.run(row.key);
      });
    }
  }
  saved(work) { this.db.exec('BEGIN IMMEDIATE'); try { work(); this.db.exec('COMMIT'); } catch (error) { try { this.db.exec('ROLLBACK'); } catch { /* the first error is the one that counts */ } throw error; } }
  // Reads what is new in all logs, the newest first. after() is called now and then, to hand on the days that changed.
  async pass(files, after = async () => {}, began = Date.now()) {
    const own = this.notes && await stat(this.notes).catch(() => null); let problems = 0, missed = false;
    for (const file of [...own ? [{ path: this.notes, size: own.size, log: 'own' }] : [], ...files]) {
      try { await this.log(file, LOGS[file.log]); } catch (error) { if (damaged(error)) throw error; problems += 1; missed ||= began - file.at < 86400000; }
      await after();
    }
    if (!missed) this.settle(files, began);
    return { problems };
  }
  // Whole days, not what was added: handing the same day on twice changes nothing.
  changed(limit = 20) { return this.sql.changed.all(limit).map(({ day, agent, mark }) => ({ day, agent, mark, by: this.id, rows: this.sql.rows.all(day, agent).map(row => FIELDS.map(key => row[key])) })); }
  bytes() { return this.db.prepare('SELECT SUM(at) AS read FROM file').get().read || 0; }
  sent({ day, agent, mark }) { this.sql.sent.run(day, agent, mark); }
}
