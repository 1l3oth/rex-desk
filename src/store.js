import { TIDY_INDEXES, logMover } from './db-tidy.js';
import { StartCopy } from './start-copy.js';
import { ChatReads } from './chat-reads.js';
import { aiProvider } from './codex.js';
import { connector, defaultBase, currentBase } from './connectors.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';
import { issueBranch } from './branches.js';
import { validateFlowRuntime } from './flow-runtime.js';
import { validateElectronRuntime } from './electron-runtime.js';
import { DESK_KINDS, TursoSync } from './turso.js';
const writeLog = new AsyncLocalStorage();

const deskStatuses = [['new', 'New'], ['investigating', 'Investigating'], ['waiting', 'Waiting'], ['ready', 'Ready to fix'],
  ['fixing', 'Fixing'], ['review', 'In review'], ['done', 'Done here'], ['parked', 'Parked']];
export const deskStatusLabels = Object.fromEntries(deskStatuses);
export const deskStatus = value => (deskStatusLabels[String(value || '').trim().toLowerCase()] ? String(value).trim().toLowerCase() : '');
export const now = () => new Date().toISOString();
// A chat row from another computer does not say typed here.
const notTypedHere = text => { const { typed, ...value } = JSON.parse(text) || {}; return typed === undefined ? text : JSON.stringify(value); };
// The computer that wrote a copy last is in its stamp: time.count.computer.
const savedBy = copy => String(copy._v || '').split('.')[2] || copy.node || '';
// Windows is slow to tell the computer's name and its network cards, and one page load asks hundreds of times: an answer holds for 10 s.
const held = ask => { let answer, at = -Infinity; return () => { if (performance.now() - at >= 10_000) { answer = ask(); at = performance.now(); } return answer; }; };
export const hostName = held(() => os.hostname()), networkCards = held(() => os.networkInterfaces());
export const thisComputer = () => process.env.REX_COMPUTER_NAME || hostName();
const isLocalMain = run => run?.role === 'coordinator' && Boolean(run.main) && !run.roomAgent && run.computer === thisComputer();
export const latestLocalMain = runs => runs.filter(isLocalMain).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0];
export const keepLines = text => String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
export const SHARED = new Set(['room', 'roommsg', 'specialist', 'peercmd', 'chatcopy', 'chatfile', 'chatsplit', 'task', 'pin', 'agentnote', 'agentnotehist', 'handover', 'memnote', 'memversion', 'memcheck', 'aiday', 'sideboard', 'sidegift', 'widget', 'news']);
// What never leaves this computer; why stands in isPrivate.
const STAYS = new Set(['widgetyes', 'livepage', 'livepageyes', 'mcpauth', 'copymark', 'chatlinks', 'blocksent', 'cli', 'vaultcopies', 'cloudkept', 'unwritten', 'schedwait']);
// Linked memory notes, their versions and check questions: the ones a new computer downloads before chats.
export const MEMORY_KINDS = new Set(['memnote', 'memversion', 'memcheck']);
export const projectOwner = slug => `project:${String(slug || '').toLowerCase()}`;
const memoryScope = (kind, value) => { const id = kind === 'memnote' ? value.id : value.noteId || String(value.id || '').split('|')[0]; const [layer, scope] = String(id || '').split(':'); return layer === 'agent' ? scope : ['project', 'manager'].includes(layer) && scope ? projectOwner(scope) : ''; };
export const BACKUP_PARTS = { chats: true, rooms: true, tasks: true, files: true };
const BACKUP_PART = { roommsg: 'rooms', task: 'tasks', priority: 'tasks', chatfile: 'files', artifact: 'files' };
export const shared = (kind, key) => SHARED.has(kind) && !(kind === 'specialist' && key === 'main') && !(kind === 'task' && !String(key).startsWith('local:')) && !(kind.startsWith('agentnote') && String(key).startsWith('main:'));
export const id = () => randomUUID();
// What is wrong with the record itself, by SQLite's own numbers: too big, a broken rule, a wrong type, a value out of range.
const RECORD_FAULTS = new Set([18, 20, 25]);
// Of the broken rules (19) only a missing value (1299) is the record's own. "Already exists" comes from a table of this computer, like the upload queue.
const VALUE_MISSING = 1299;
// Saving failed because of this computer (a full disk, a locked or closed database), so the same record can be saved later.
export const savesLater = error => error?.code === 'ERR_SQLITE_ERROR' ? Number(error.errcode) !== VALUE_MISSING && !RECORD_FAULTS.has(Number(error.errcode) & 255) : error?.code === 'ERR_INVALID_STATE' || Boolean(error?.syscall);
const commentKey = item => `${item?.at}\u001f${item?.by}\u001f${item?.text}`;
function mergeComments(base, other) {
  const known = new Set((base.comments || []).map(commentKey)), extra = (other.comments || []).filter(item => !known.has(commentKey(item)));
  if (!extra.length) return null;
  return [...(base.comments || []), ...extra].sort((left, right) => String(left.at).localeCompare(String(right.at))).slice(-200);
}
export const defaults = {
  name: 'Rex', notify: true, provider: 'claude', concurrency: 2, branchPrefix: 'rex-desk',
  syncMinutes: 5, reportToOrbit: false, autoPrLowRisk: false, sources: [], repositories: [],
  models: { claude: '' }, agentProfiles: { claude: null }, tourDismissed: false, execution: 'headless', defaultMode: 'auto', handoffTokens: 120000,
  clonesPerAgent: 3, clonesOnComputer: 5,
  schedule: { enabled: false, time: '09:00', days: [1, 2, 3, 4, 5], fix: true, maxRuns: 6 }, testAccounts: [],
  control: { enabled: true, confirm: true, agents: false, language: 'en', allow: ['quit_app'] },
  autonomy: true,
};
// Claude Code accepts family aliases (opus, sonnet, haiku, fable) or full IDs with a version. Typed shorthand is normalized.
export function modelName(provider, value) {
  const text = String(value || '').trim();
  if (!text || provider !== 'claude') return text;
  const shorthand = text.toLowerCase().match(/^(?:claude[\s-]*)?(opus|sonnet|haiku|fable)(?:[\s-]*(\d+)(?:[.\s-]+(\d+))?)?$/);
  if (!shorthand) return text;
  const [, family, major, minor] = shorthand;
  return major ? `claude-${family}-${major}${minor ? `-${minor}` : ''}` : family;
}
function scheduleSettings(input = {}) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ? input.time : defaults.schedule.time;
  const days = [...new Set((Array.isArray(input.days) ? input.days : defaults.schedule.days).map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
  const maxRuns = Number.isInteger(Number(input.maxRuns)) ? Math.min(20, Math.max(1, Number(input.maxRuns))) : defaults.schedule.maxRuns;
  return { enabled: Boolean(input.enabled), time, days, fix: input.fix !== false, maxRuns };
}
function agentProfile(value, name, previous) {
  if (value === undefined || value === null) return null;
  const folder = String(value).trim();
  if (!folder) return '';
  if (!path.isAbsolute(folder)) throw new Error(`${name} profile must be an absolute folder.`);
  const resolved = path.resolve(folder);
  const unchanged = typeof previous === 'string' && previous.trim() !== '' && path.resolve(previous.trim()) === resolved;
  try { if (!statSync(resolved).isDirectory()) throw new Error(); }
  catch { if (!unchanged) throw new Error(`${name} profile folder does not exist: ${folder}`); }
  return resolved;
}

const sizeWords = new Set(['max', 'min', 'num', 'count', 'total', 'used', 'usage', 'budget', 'limit', 'remaining', 'input', 'output', 'cache', 'per', 'size', 'length']);
const keyWords = key => String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const secretKey = key => /api.?key|secret|password|passphrase|authorization|credential|token/i.test(key)
  && !keyWords(key).some(word => sizeWords.has(word));
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, secretKey(key) ? '[redacted]' : redact(item)]));
}

const cloneLimit = (value, fallback, most) => { const number = value === null || value === '' ? NaN : Number(value); return Number.isFinite(number) ? Math.min(most, Math.max(1, Math.round(number))) : fallback; };
export const handoffTokens = value => value === 0 || value === '0' ? 0 : Math.min(2000000, Math.max(50000, Math.round(Number(value) || 120000)));
const reachPlatforms = (saved = {}) => Object.fromEntries(['youtube', 'github', 'reddit', 'web'].map(id => [id, (saved || {})[id] !== false]));

export function sealText(key, text) {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce), sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [nonce, cipher.getAuthTag(), sealed].map(item => item.toString('base64')).join('.');
}
export function openText(key, text) {
  const [nonce, tag, data] = text.split('.').map(item => Buffer.from(item, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', key, nonce);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
}
export class Store extends EventEmitter {
  // startCopy: the small file with the records a start reads was looked at and is good (start-copy.js).
  constructor(directory, { key, auth, cloud, startCopy = false } = {}) {
    super(); this.setMaxListeners(30); // One for each part of the desk that follows changes.
    this.directory = path.resolve(directory);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    mkdirSync(path.join(this.directory, 'artifacts'), { recursive: true });
    if (key) this.key = Buffer.from(key);
    else {
      const keyPath = path.join(this.directory, 'vault.key');
      if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' });
      this.key = readFileSync(keyPath);
    }
    this.auth = auth;
    this.db = new DatabaseSync(path.join(this.directory, 'desk.sqlite'));
    // On a busy hard disk synchronous FULL stalled every save and the 2 MB cache sent reads to disk, so the server froze for minutes.
    // In WAL mode NORMAL is still safe from corruption (a power cut loses only the last moments).
    this.db.exec(`PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-65536; PRAGMA temp_store=MEMORY;
      CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, kind TEXT, visible INTEGER, value TEXT, created_at TEXT);
      CREATE INDEX IF NOT EXISTS event_run ON events(run_id, sequence);
      CREATE INDEX IF NOT EXISTS event_run_time ON events(run_id, created_at);`);
    this.start = startCopy ? StartCopy.open(this.db, path.join(this.directory, 'desk.sqlite')) : null;
    this.fresh = !this.get('config', 'main');
    if (this.fresh) this.put('config', 'main', defaults);
    let token = this.get('secret', 'mcp-token');
    if (!token) { token = this.encrypt(randomBytes(32).toString('base64url')); this.put('secret', 'mcp-token', token); }
    this.token = this.decrypt(token);
    this.migrateConfig();
    this.cloud = new TursoSync(this, cloud);
    const nodeFile = path.join(this.directory, 'node.id');
    if (!existsSync(nodeFile)) writeFileSync(nodeFile, this.fresh ? randomUUID() : this.cloud.workspace, { mode: 0o600 });
    this.nodeId = readFileSync(nodeFile, 'utf8').trim() || this.cloud.workspace; this.clock = 0;
    // How far the cloud was read before: what is written now must come after it, or the other computers read past it.
    const read = this.get('peers', 'main'); this.sawStamp(read?.chatAt); if (Number(read?.tursoAt)) this.stampAt = Math.max(this.stampAt || 0, Number(read.tursoAt) + 1);
    this.db.exec('CREATE TABLE IF NOT EXISTS changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)');
    const columns = this.db.prepare('PRAGMA table_info(events)').all().map(column => column.name);
    if (!columns.includes('uid')) this.db.exec('ALTER TABLE events ADD COLUMN uid TEXT');
    if (!columns.includes('pushed')) this.db.exec('ALTER TABLE events ADD COLUMN pushed INTEGER');
    this.db.prepare("UPDATE events SET uid = ? || '.' || sequence WHERE uid IS NULL").run(this.nodeId);
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS event_uid ON events(uid)');
    this.db.exec('CREATE INDEX IF NOT EXISTS event_unsent ON events(run_id, sequence, uid) WHERE visible=1 AND pushed IS NULL');
    if (this.fresh) this.db.exec(TIDY_INDEXES);
    this.chats = new ChatReads(this);
    if (!this.get('meta', 'changes-backfilled')) {
      this.transaction(() => {
        for (const kind of SHARED) for (const row of this.db.prepare('SELECT id, value FROM records WHERE kind=?').all(kind)) {
          if (!shared(kind, row.id)) continue;
          const value = JSON.parse(row.value);
          this.db.prepare('UPDATE records SET value=? WHERE kind=? AND id=?').run(JSON.stringify({ ...value, node: value.node || this.nodeId, _v: value._v || this.stamp() }), kind, row.id);
          this.db.prepare('INSERT INTO changes(kind,id) VALUES(?,?)').run(kind, row.id);
        }
        this.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('meta', 'changes-backfilled', JSON.stringify({ at: now() }));
      });
    }
    if (!this.get('meta', 'tasks-shared')) {
      this.transaction(() => {
        for (const task of this.list('task')) if (shared('task', task.id)) this.put('task', task.id, task);
        this.put('meta', 'tasks-shared', { at: now() });
      });
    }
    const reattached = new Set();
    for (const run of this.list('run')) {
      if (!['running', 'queued', 'waiting', 'verifying', 'starting'].includes(run.state)) continue;
      if (run.host && ['running', 'waiting', 'starting'].includes(run.state)) { this.put('run', run.id, { ...run, state: 'running', reattach: 'host' }); reattached.add(run.id); }
      else this.put('run', run.id, { ...run, state: 'interrupted', endedAt: now(), error: 'Server restarted. Resume this run to continue.' });
    }
    for (const key of this.list('token')) if (!reattached.has(key.runId)) this.delete('token', key.id);
    for (const prompt of this.list('interaction')) {
      if (prompt.state === 'pending' && !prompt.parked) this.put('interaction', prompt.id, { ...prompt, state: 'expired' });
    }
  }

  // Reads a kind from the small file, or from the database when that has it alone. A small file that cannot be read any more (a bad spot on the disk)
  // is left at once: the database has all of it. When the database cannot answer either, its error is the one that counts.
  either(kind, small, big) {
    if (!this.start?.has(kind)) return big();
    try { return small(this.start); } catch (error) { const found = big(); this.leaveStart(error.message); return found; }
  }
  leaveStart(why) {
    const copy = this.start; if (!copy) return; this.start = null; try { copy.close(); } catch { /* Closed already. */ }
    console.error(`${now()} Start copy: ${why}. The desk reads from its database now, and a new copy is made later.`);
  }
  // A record as it was written.
  text(kind, key) { const big = () => (this.readOne ||= this.db.prepare('SELECT value FROM records WHERE kind=? AND id=?')).get(kind, key)?.value; return this.either(kind, start => start.get(kind, key), big); }
  get(kind, key) { const text = this.text(kind, key); return text === undefined ? undefined : JSON.parse(text); }
  // Every record of a kind as it was written: id to text.
  texts(kind) { const big = () => ({ rows: new Map(this.db.prepare('SELECT id, value FROM records WHERE kind=?').all(kind).map(row => [row.id, row.value])), more: false }); return this.either(kind, start => start.list(kind), big); }
  // The answer to a query of one kind: from the small file, as long as none of its records changed since.
  rowsOf(kind, sql, ...given) { const big = () => this.db.prepare(sql).all(...given); return this.either(kind, start => (start.whole(kind) ? start.copy.prepare(sql).all(...given) : big()), big); }
  // Every record there is, as "SELECT kind,id,value FROM records" gives them.
  everyRecord() { const kinds = this.either('', start => start.kinds(), () => null); return kinds ? kinds.flatMap(kind => [...this.texts(kind).rows].map(([id, value]) => ({ kind, id, value }))) : this.db.prepare('SELECT kind,id,value FROM records').all(); }
  list(kind) {
    this.lists ??= new Map();
    let cached = this.lists.get(kind);
    if (!cached) { const { rows, more } = this.texts(kind); cached = { rows: new Map([...rows].map(([id, text]) => [id, JSON.parse(text)])), sorted: !more }; this.lists.set(kind, cached); }
    if (!cached.sorted) { cached.rows = new Map([...cached.rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))); cached.sorted = true; }
    return [...cached.rows.values()];
  }
  cacheSet(kind, key, text) {
    const cached = this.lists?.get(kind); if (!cached) return;
    if (!cached.rows.has(key)) cached.sorted = false;
    cached.rows.set(key, JSON.parse(text));
  }
  cacheDrop(kind, key) { this.lists?.get(kind)?.rows.delete(key); }
  clearListCache() { this.lists?.clear(); }
  // After rows were written straight into the table: whoever keeps something worked out from memory notes works it out again.
  rewritten() { this.clearListCache(); this.chats?.clear(); for (const kind of ['memversion', 'memnote']) this.emit('change', { kind, id: '' }); }
  listBy(kind, field, value) { return this.rowsOf(kind, `SELECT value FROM records WHERE kind=? AND json_extract(value, '$.' || ?)=?`, kind, field, value).map(row => JSON.parse(row.value)); }
  // Indexes db-tidy.js builds once in the background on an existing database; code uses them only when they are there.
  // One record from the kept list, for code that reads the same many records on every page request. Never change what it returns.
  peek(kind, key) { if (!this.lists?.has(kind)) this.list(kind); return this.lists.get(kind).rows.get(key); }
  hasIndex(name) { this.indexes ??= new Set(this.db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row => row.name)); return this.indexes.has(name); }
  field(kind, key, field) { return this.db.prepare(`SELECT json_extract(value, '$.' || ?) AS field FROM records WHERE kind=? AND id=?`).get(field, kind, key)?.field; }
  transaction(callback) {
    if (this.inTransaction) return callback();
    this.db.exec('BEGIN IMMEDIATE'); this.inTransaction = true;
    try { const result = callback(); this.inTransaction = false; this.db.exec('COMMIT'); return result; }
    catch (error) { this.inTransaction = false; this.lists?.clear();
      // On a full disk SQLite may have rolled back by itself; the first error is the one that counts.
      try { this.db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }
  // Every shared change carries a stamp, and the newest stamp wins on every computer and in the cloud. So a stamp made here is
  // always later than every one this computer has seen, whatever its clock says: a change made after reading another one
  // used to lose to it when both fell in one millisecond, or when this computer's clock was behind.
  stamp() {
    this.stampAt = Math.max(Date.now(), this.stampAt || 0); this.clock += 1;
    if (this.clock >= 1679616) { this.clock = 0; this.stampAt += 1; }
    return `${this.stampAt.toString(36).padStart(9, '0')}.${this.clock.toString(36).padStart(4, '0')}.${this.nodeId}`;
  }
  sawStamp(version) {
    const [, time, count] = /^([0-9a-z]{9})\.([0-9a-z]{4})(?:\.|$)/.exec(String(version || '')) || []; if (!time) return;
    const at = parseInt(time, 36), clock = parseInt(count, 36);
    if (at > (this.stampAt || 0)) { this.stampAt = at; this.clock = Math.max(this.clock, clock); } else if (at === this.stampAt) this.clock = Math.max(this.clock, clock);
  }
  // The copy held here can be from before the last start, so its stamp is looked at again before it is changed or removed.
  sawRecord(kind, key) { this.sawStamp((this.versionRead ||= this.db.prepare("SELECT json_extract(value,'$._v') AS v FROM records WHERE kind=? AND id=?")).get(kind, key)?.v); }
  // Is the copy here newer than this stamp? A removal straight from another computer has no stamp: then it is not.
  newerThan(kind, key, version) { return Boolean(version) && String(this.get(kind, key)?._v || '') > String(version); }
  logChange(kind, key, deleted = false) {
    if (!shared(kind, key) || !this.nodeId) return;
    this.db.prepare('DELETE FROM changes WHERE kind=? AND id=?').run(kind, key);
    this.db.prepare('INSERT INTO changes(kind,id,deleted) VALUES(?,?,?)').run(kind, key, deleted ? 1 : 0);
  }
  // The same for many: the list of changes has no index, so it is read once for all of them instead of once for each.
  logChanges(kind, keys, deleted = false) {
    const sent = this.nodeId ? keys.filter(key => shared(kind, key)) : [];
    for (let at = 0; at < sent.length; at += 500) { const part = sent.slice(at, at + 500); this.db.prepare(`DELETE FROM changes WHERE kind=? AND id IN (${part.map(() => '?').join(',')})`).run(kind, ...part); }
    const add = this.db.prepare('INSERT INTO changes(kind,id,deleted) VALUES(?,?,?)'); for (const key of sent) add.run(kind, key, deleted ? 1 : 0);
  }
  // A clash on a memory note: both copies stay as versions and the merged text is saved. It becomes an "is this right?" question
  // only when the two disagree about the person. `ask` names the disagreement, so two computers joining the same copies share one question and a second disagreement gets its own.
  keepClash(local, remote, merged, ask) {
    for (const copy of [local, remote]) this.put('memversion', `${copy.id}|${copy.version}`, { id: `${copy.id}|${copy.version}`, noteId: copy.id, body: copy.body, summary: copy.summary, by: copy.by, at: copy.updatedAt, replacedAt: now(), replacedBy: 'merge' });
    this.put('memnote', merged.id, merged);
    if (!ask) return;
    const check = `merge|${merged.id}|${ask}`;
    this.put('memcheck', check, { id: check, noteId: merged.id, kind: 'merge', question: `Two computers changed "${merged.name}" at the same time. Which one is right?`, choices: [local.body, remote.body], nodes: [local, remote].map(savedBy), sure: true, state: 'open', at: now() });
  }
  applyRemote(kind, key, value, deleted = false, version = '') {
    if (kind === 'artifact' && deleted) { const had = Boolean(this.get(kind, key)); if (had) this.delete(kind, key, version); return { changed: had }; }
    if (!shared(kind, key)) return { changed: false };
    this.sawStamp(version); this.sawStamp(value?._v);
    const local = this.get(kind, key);
    if (kind === 'memnote') {
      // Copies of the notes vault that were taken out stay out, and one changed here is not lost to another computer's removal: it is sent again.
      if (!deleted && !local && value && this.refuseNote?.(value)) return { changed: false };
      if (deleted && local && this.keepsNote?.(local)) { this.put(kind, key, local); return { changed: false }; }
    }
    this.remote = true;
    try {
      // An old removal arriving again never takes away a newer copy. One that counts is passed on with the stamp it was removed with: a new one could beat the same record made again meanwhile.
      if (deleted && this.newerThan(kind, key, version)) return { changed: false };
      if (deleted) { if (local) this.delete(kind, key, version); return { changed: Boolean(local) }; }
      if (!value) return { changed: false };
      if (kind === 'memnote' && local) {
        const plan = this.mergeNote?.(local, value);
        if (plan?.take === 'local') return { changed: false };
        if (plan?.take === 'merged') { this.remote = false; this.keepClash(local, value, plan.note, plan.ask); return { changed: true }; }
        if (plan?.take === 'remote') { this.put(kind, key, value); return { changed: true }; }
      }
      if (local && String(local._v || '') >= String(value._v || '')) {
        const merged = kind === 'task' && mergeComments(local, value);
        if (!merged) return { changed: false };
        this.remote = false; this.put(kind, key, { ...local, comments: merged }); return { changed: true };
      }
      // Out of the cloud and back before this computer heard of it: what it has goes up again too.
      if (kind === 'specialist' && local && !value.noCloud && (local.noCloud || (value.outAt && local.outAt !== value.outAt)) && !this.get('cloudkept', key)) for (const name of [key, ...(value.projectSlug ? [projectOwner(value.projectSlug)] : [])]) if (!this.get('cloudkept', name)) this.put('cloudkept', name, { id: name, at: now() });
      const merged = kind === 'task' && local && mergeComments(value, local);
      this.put(kind, key, merged ? { ...value, comments: merged } : value);
      if (merged) { this.remote = false; this.put(kind, key, this.get(kind, key)); }
      return { changed: true, isNew: !local };
    } finally { this.remote = false; }
  }
  privateAgent(agentId) {
    if (!agentId || agentId === 'main') return false;
    if (!this.privateAgents) {
      const agents = this.list('specialist').filter(agent => agent.kind !== 'main'), manned = new Set(agents.map(agent => projectOwner(agent.projectSlug)));
      // A project whose last agent was removed stays as it was set, and so does an agent that is gone.
      this.privateAgents = new Set([...agents.filter(agent => agent.noCloud).flatMap(agent => [agent.id, ...(agent.projectSlug ? [projectOwner(agent.projectSlug)] : [])]), ...this.list('cloudkept').map(done => done.id).filter(id => id.startsWith('project:') ? !manned.has(id) : !this.get('specialist', id))]);
    }
    return this.privateAgents.has(agentId);
  }
  // What is out of the cloud when it is deleted stays out: its folders, and records that name its chat, are still here.
  keepOut(agentId, runId = '') {
    if (!this.privateAgent(agentId)) return;
    const done = this.get('cloudkept', agentId); if (done && !runId) return;
    this.put('cloudkept', agentId, { ...done, id: agentId, ...(runId ? { runs: [...new Set([...(done?.runs || []), runId])] } : {}) });
  }
  deletedRun(runId) { return this.list('cloudkept').filter(done => done.runs?.includes(runId)).map(done => done.id); }
  privateOwners() { this.privateAgent('-'); return [...this.privateAgents]; }
  syncedChat(runId) {
    if (!runId || this.backupOff('chats')) return false;
    const run = this.get('run', runId);
    const agent = run?.specialistId ? this.get('specialist', run.specialistId) : this.list('specialist').find(item => item.runId === runId);
    return Boolean(agent && agent.kind !== 'main' && agent.id !== 'main' && agent.runId === runId && !agent.noCloud);
  }
  sharesEvent(row) {
    if (!row?.uid || !Number(row.visible) || !this.syncedChat(row.run_id)) return false;
    const run = this.get('run', row.run_id), agent = run?.specialistId ? this.get('specialist', run.specialistId) : this.list('specialist').find(item => item.runId === row.run_id);
    if (agent?.node === this.nodeId) return true;
    try { return JSON.parse(row.value || '{}').from === this.nodeId; } catch { return false; }
  }
  mainRun(runId) { const run = runId ? this.get('run', runId) : null; return Boolean(run && run.role === 'coordinator' && run.main && !run.roomAgent); }
  privateRun(runId) {
    if (!runId) return false;
    const run = this.get('run', runId);
    return Boolean(run?.sealed) || (run ? this.agentsOf('run', run) : this.deletedRun(runId)).some(id => this.privateAgent(id));
  }
  backupOff(part) { return this.get('backup', 'parts')?.[part] === false; }
  // The agents a record belongs to. Their cloud setting is the setting of the record.
  // Memory of a project belongs to "project:<name>", which is out of the cloud when its agents are.
  agentsOf(kind, value) {
    if (kind === 'run') return [value.specialistId, value.roomAgent].filter(Boolean);
    if (['chatcopy', 'peercmd', 'chatfile', 'schedmsg', 'schedgone', 'pin', 'agentnote', 'agentnotehist', 'chatsplit', 'handover', 'movesend', 'delivery', 'tginbox', 'report-state', 'aiday', 'widget', 'sidegift'].includes(kind)) return value.agentId ? [value.agentId] : [];
    if (MEMORY_KINDS.has(kind)) return [memoryScope(kind, value)].filter(Boolean);
    if (kind === 'notice') return [value.agentId, ...(value.about || [])].filter(Boolean);
    if (kind === 'babysit-log') return [value.agent, value.sitter].filter(Boolean);
    if (kind === 'team-task') return [value.managerId, value.workerId].filter(Boolean);
    if (kind === 'team-report') return [value.managerId, ...this.agentsOf('team-task', this.get('team-task', value.taskId) || {})].filter(Boolean);
    if (kind === 'interaction' || kind === 'artifact' || kind === 'wait') { const run = value.runId && this.get('run', value.runId); return [...(run ? this.agentsOf('run', run) : value.runId ? this.deletedRun(value.runId) : []), value.babysit?.agent].filter(Boolean); }
    return [];
  }
  // gone: false leaves out agents that were removed: what is left of them is cleared as for any other agent.
  isPrivate(kind, value, { gone = true } = {}) {
    if (!value) return false;
    // Sealed: the talk with an AI from outside, and the connections to them.
    if (value.sealed) return true;
    // cloudkept says what this computer itself took out of the cloud, also which schedules are its own to bring back.
    // unwritten names the chat files that are not on the disk of this computer yet.
    // schedwait names the schedules that were edited here while the computer of their agent was not linked.
    // blocksent keeps the last soul, memory and lessons an agent was sent, cli the versions installed here, widgetyes which switches a widget may use here, and livepage with livepageyes the running pages of this computer: they stay on this computer.
    if (STAYS.has(kind)) return true;
    if (BACKUP_PART[kind] && this.backupOff(BACKUP_PART[kind])) return true;
    // Rex Agent's own notes and widgets stay on this computer, like its board; its linked memory follows the person to every computer.
    if (['agentnote', 'agentnotehist', 'widget', 'sidegift'].includes(kind) && value.agentId === 'main') return true;
    // A running page is of this computer, so nobody has it on another one.
    if (kind === 'sidegift' && value.block?.data?.page) return true;
    return this.agentsOf(kind, value).some(id => this.privateAgent(id) && (gone || id.startsWith('project:') || Boolean(this.get('specialist', id))));
  }
  async trackWrites(kinds, work) { const log = { kinds: new Set(kinds), writes: new Map() }; return writeLog.run(log, () => work(log)); }
  noteWrite(kind, key) {
    const log = writeLog.getStore(); if (!log?.kinds.has(kind)) return null;
    const slot = `${kind}:${key}`; if (!log.writes.has(slot)) log.writes.set(slot, { kind, id: key, before: this.get(kind, key) ?? null, after: null });
    return log.writes.get(slot);
  }
  put(kind, key, value) {
    if (kind === 'specialist' || kind === 'cloudkept') this.privateAgents = null;
    const noted = this.noteWrite(kind, key);
    if (shared(kind, key) && !this.remote && this.nodeId) { this.sawRecord(kind, key); value = { ...value, node: value.node || this.nodeId, _v: this.stamp() }; }
    // Marking one as read here does not make it one of this computer.
    if (DESK_KINDS.has(kind) && this.nodeId) value = { ...value, node: (['notice', 'tginbox', 'babysit-log'].includes(kind) && value.node) || this.nodeId };
    this.transaction(() => {
      this.logChange(kind, key);
      const text = JSON.stringify(value);
      this.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run(kind, key, text);
      this.cloud?.record(kind, key, value);
      this.cacheSet(kind, key, text);
      if (noted) noted.after = text;
    });
    this.cloud?.schedule();
    this.emit('change', { kind, id: key });
    return value;
  }
  // What another computer answered, as it shows here: the cloud gets it from there.
  keepCopy(kind, key, value) {
    if (value) { const text = JSON.stringify(value); this.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run(kind, key, text); this.cacheSet(kind, key, text); }
    else { this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, key); this.cacheDrop(kind, key); }
    this.emit('change', { kind, id: key });
  }
  delete(kind, key, version = '') {
    if (kind === 'specialist') this.keepOut(key); else if (kind === 'run') for (const id of this.agentsOf(kind, this.get(kind, key) || {})) this.keepOut(id, key);
    if (kind === 'specialist' || kind === 'cloudkept') this.privateAgents = null; const noted = this.noteWrite(kind, key); if (noted) noted.after = null; if (shared(kind, key)) this.sawRecord(kind, key);
    const kept = kind === 'artifact' && this.agentsOf(kind, this.get(kind, key) || {}).some(id => this.privateAgent(id)), sealed = Boolean(this.get(kind, key)?.sealed);
    this.transaction(() => { this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, key); this.logChange(kind, key, true); if (!sealed) this.cloud?.remove(kind, key, version); if (kept) this.cloud?.noteRemoval?.(kind, key, version); this.cacheDrop(kind, key); });
    this.cloud?.schedule(); this.emit('change', { kind, id: key });
  }
  // Many records in one go, one transaction and one change notice: used for thousands of memory notes, where one by one would flood the app and the cloud.
  deleteMany(kind, keys, { cloud = true } = {}) {
    if (!keys.length) return;
    for (const key of keys) if (shared(kind, key)) this.sawRecord(kind, key);
    this.transaction(() => { const drop = this.db.prepare('DELETE FROM records WHERE kind=? AND id=?'); for (const key of keys) { drop.run(kind, key); this.cacheDrop(kind, key); } this.logChanges(kind, keys, true); if (cloud) this.cloud?.removeMany(kind, keys); });
    this.cloud?.schedule(); this.emit('change', { kind, id: '' });
  }
  putMany(items) {
    this.transaction(() => { for (const kind of new Set(items.map(item => item.kind))) this.logChanges(kind, items.filter(item => item.kind === kind).map(item => item.id)); for (const { kind, id: key, value: given } of items) {
      if (shared(kind, key) && this.nodeId) this.sawRecord(kind, key);
      const value = shared(kind, key) && this.nodeId ? { ...given, node: given.node || this.nodeId, _v: this.stamp() } : given, text = JSON.stringify(value);
      this.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run(kind, key, text);
      this.cloud?.record(kind, key, value); this.cacheSet(kind, key, text);
    } });
    this.cloud?.schedule(); for (const kind of new Set(items.map(item => item.kind))) this.emit('change', { kind, id: '' });
  }
  newUid(sequence) { return `${this.nodeId}.${sequence}.${randomBytes(4).toString('hex')}`; }
  event(runId, kind, value, visible = false) {
    let uid = '';
    this.transaction(() => {
      const result = this.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?)').run(runId ?? '', kind, visible ? 1 : 0, JSON.stringify(redact(value)), now());
      this.db.prepare('UPDATE events SET uid=? WHERE sequence=?').run(this.newUid(result.lastInsertRowid), result.lastInsertRowid);
      const row = this.db.prepare('SELECT * FROM events WHERE sequence=?').get(result.lastInsertRowid); uid = row.uid;
      this.cloud?.event(row); this.cloud?.chatEvent?.(row);
    });
    this.cloud?.schedule();
    this.emit('change', { kind: 'event', runId });
    return uid;
  }
  importEvents(runId, events) {
    this.transaction(() => {
      for (const event of events) {
        const { sequence, kind, visible, createdAt, uid, ...value } = event;
        if (uid && this.db.prepare('SELECT 1 FROM events WHERE uid=?').get(uid)) continue;
        const result = this.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?)').run(runId, kind, visible === false ? 0 : 1, JSON.stringify(value), createdAt || now());
        this.db.prepare('UPDATE events SET uid=? WHERE sequence=?').run(uid || this.newUid(result.lastInsertRowid), result.lastInsertRowid);
        const row = this.db.prepare('SELECT * FROM events WHERE sequence=?').get(result.lastInsertRowid);
        this.cloud?.event(row); if (!uid) this.cloud?.chatEvent?.(row);
      }
    });
    this.cloud?.schedule();
    this.emit('change', { kind: 'event', runId });
  }
  unsendEvent(runId, sequence) {
    const row = this.db.prepare("SELECT value, uid FROM events WHERE run_id=? AND sequence=? AND kind='human-message'").get(runId, Number(sequence));
    if (!row) return null;
    this.transaction(() => { this.db.prepare('DELETE FROM events WHERE run_id=? AND sequence=?').run(runId, Number(sequence)); this.cloud?.removeEvent(sequence); if (row.uid) this.cloud?.removeChatEvent?.(row.uid, runId); });
    this.cloud?.schedule();
    this.emit('change', { kind: 'event', runId });
    return JSON.parse(row.value);
  }
  events(runId, { visible = false, after = 0, limit = 500 } = {}) {
    return this.db.prepare(`SELECT * FROM events WHERE run_id=? AND sequence>? ${visible ? 'AND visible=1' : ''} ORDER BY sequence DESC LIMIT ?`)
      .all(runId, after, limit).reverse().map(row => ({ sequence: row.sequence, uid: row.uid, kind: row.kind, visible: Boolean(row.visible), ...JSON.parse(row.value), createdAt: row.created_at }));
  }
  // Every line of one kind since a moment, however many other lines came in between, in the order they were written: a line from another computer can arrive late.
  eventsSince(runId, kind, since) {
    return this.db.prepare('SELECT * FROM events INDEXED BY event_run_time WHERE run_id=? AND created_at>=? AND kind=? AND visible=1 ORDER BY created_at, sequence')
      .all(runId, since, kind).map(row => ({ sequence: row.sequence, uid: row.uid, kind: row.kind, visible: true, ...JSON.parse(row.value), createdAt: row.created_at }));
  }
  newestEventAt(runId) { return this.db.prepare('SELECT MAX(created_at) AS at FROM events INDEXED BY event_run_time WHERE run_id=?').get(runId)?.at || ''; }
  lastEvent(runId, kind, accept = () => true) {
    for (const row of this.db.prepare('SELECT * FROM events WHERE run_id=? AND kind=? ORDER BY sequence DESC').iterate(runId, kind)) {
      const event = { sequence: row.sequence, uid: row.uid, kind: row.kind, visible: Boolean(row.visible), ...JSON.parse(row.value), createdAt: row.created_at };
      if (accept(event)) return event;
    }
    return null;
  }
  reidentify() {
    const old = this.nodeId, fresh = randomUUID();
    this.transaction(() => { this.db.prepare("UPDATE events SET uid = ? || '.' || sequence, pushed = NULL WHERE uid LIKE ? || '.%'").run(fresh, old); });
    writeFileSync(path.join(this.directory, 'node.id'), fresh, { mode: 0o600 });
    this.nodeId = fresh;
    return fresh;
  }
  // damaged(row): told of each message that can never be saved, and the others still come in. Without it such a message fails them all.
  // told: a set that takes the chats that changed, for a caller that says so itself at the end.
  applyChatEvents(rows, { damaged = null, told = null } = {}) {
    for (const row of rows) this.sawStamp(row.v);
    const touched = told || new Set();
    this.transaction(() => {
      const known = this.db.prepare('SELECT 1 FROM events WHERE run_id=? AND created_at=? AND kind=? AND value=? LIMIT 1');
      const add = this.db.prepare('INSERT OR IGNORE INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)');
      const taken = this.db.prepare('SELECT run_id, created_at, kind FROM events WHERE uid=?');
      const ownId = (runId, kind, createdAt, uid, other) => { return other ? `${uid}~${createHash('sha1').update(`${runId}|${createdAt}|${kind}`).digest('hex').slice(0, 10)}` : uid; };
      // Most rows of a second look are here under their own id: that is one search instead of two.
      const insert = { run: (runId, kind, visible, value, createdAt, uid) => {
        const other = taken.get(uid);
        if (other && other.run_id === runId && other.created_at === createdAt && other.kind === kind) return { changes: 0 };
        return known.get(runId, createdAt, kind, value) ? { changes: 0 } : add.run(runId, kind, visible, value, createdAt, ownId(runId, kind, createdAt, uid, other));
      } };
      const remove = this.db.prepare('DELETE FROM events WHERE uid=?');
      for (const row of rows) {
        try {
          const value = Number(row.deleted) ? row.value : notTypedHere(row.value);
          const result = Number(row.deleted) ? remove.run(row.uid) : insert.run(row.run_id, row.kind, Number(row.visible) ? 1 : 0, value, row.created_at, row.uid);
          if (result.changes) touched.add(row.run_id);
        } catch (error) { if (!damaged || savesLater(error)) throw error; damaged(row); }
      }
    });
    if (!told) for (const runId of touched) this.emit('change', { kind: 'event', runId });
    return touched.size;
  }
  unsentEvents(runId, limit = 2000) {
    return this.db.prepare("SELECT * FROM events INDEXED BY event_unsent WHERE run_id=? AND visible=1 AND pushed IS NULL AND uid LIKE ? || '.%' ORDER BY sequence LIMIT ?").all(runId, this.nodeId, limit);
  }
  encrypt(text) { return sealText(this.key, text); }
  decrypt(text) { return openText(this.key, text); }
  encryptBytes(bytes) {
    const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  decryptBytes(text) {
    const data = Buffer.from(text, 'base64'), cipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
  }
  testAccounts() {
    return (this.config().testAccounts || []).map(account => {
      const saved = this.get('secret', `test-account:${account.id}`);
      return { ...account, password: saved ? this.decrypt(saved) : '' };
    });
  }
  migrateConfig() {
    const config = this.get('config', 'main');
    if (!config) return;
    if (config.execution !== 'headless') this.put('config', 'main', { ...config, execution: 'headless' });
    if (Array.isArray(config.testAccounts)) return;
    const legacy = config.testAccount || {}, accounts = [];
    const carry = (from, to) => { const saved = this.get('secret', from); if (saved) this.put('secret', `test-account:${to}`, saved); };
    if (legacy.username) { accounts.push({ id: 'site', site: '', username: legacy.username }); carry('test-account-password', 'site'); }
    if (legacy.localUsername) { accounts.push({ id: 'local', site: '127.0.0.1', username: legacy.localUsername }); carry('test-account-local-password', 'local'); }
    const { testAccount, ...rest } = this.get('config', 'main');
    this.put('config', 'main', { ...rest, testAccounts: accounts });
  }
  credential(sourceId) {
    const saved = this.get('secret', `source:${sourceId}`);
    return saved ? this.decrypt(saved) : '';
  }
  media(folder) { const full = path.join(this.filesFolder(), folder); mkdirSync(full, { recursive: true }); return full; }
  filesFolder() {
    if (this.filesRoot === undefined) {
      const file = path.join(this.directory, 'files-folder.txt');
      let chosen = '';
      try { chosen = readFileSync(file, 'utf8').trim(); } catch {
        const legacy = this.get('config', 'main')?.mediaDirectory;
        if (legacy && existsSync(legacy)) { chosen = path.resolve(legacy); writeFileSync(file, chosen); }
      }
      this.filesRoot = chosen && existsSync(chosen) ? chosen : '';
    }
    return this.filesRoot || this.directory;
  }
  setFilesFolder(folder) {
    const chosen = folder && path.resolve(folder).toLowerCase() !== this.directory.toLowerCase() ? path.resolve(folder) : '';
    writeFileSync(path.join(this.directory, 'files-folder.txt'), chosen);
    this.filesRoot = chosen;
  }
  config() { const saved = this.get('config', 'main') || {}; return { ...defaults, ...saved, ...(Array.isArray(saved.sources) ? { sources: saved.sources.map(source => source.baseUrl ? { ...source, baseUrl: currentBase(source.type, source.baseUrl) } : source) } : {}), control: { ...defaults.control, ...(saved.control || {}) } }; }
  publicConfig() {
    const config = this.config();
    return { ...config, sources: config.sources.map(source => ({ ...source, hasKey: Boolean(this.credential(source.id)) })), testAccounts: (config.testAccounts || []).map(account => ({ ...account, hasPassword: Boolean(this.get('secret', `test-account:${account.id}`)) })) };
  }
  saveConnection(source) {
    const config = this.publicConfig();
    const connection = { ...source, id: source.id || id() };
    return this.saveConfig({ ...config, sources: [...config.sources.filter(item => item.id !== connection.id), connection] }).sources.find(item => item.id === connection.id);
  }
  saveConfig(input) {
    const secretUpdates = [];
    if (!Number.isInteger(input.concurrency) || input.concurrency < 1 || input.concurrency > 6) throw new Error('Concurrency must be 1–6.');
    if (!Number.isFinite(input.syncMinutes) || input.syncMinutes < 0 || input.syncMinutes > 1440) throw new Error('Sync interval must be 0–1440 minutes.');
    if (!Array.isArray(input.sources) || !Array.isArray(input.repositories)) throw new Error('Sources and repositories must be lists.');
    const sources = input.sources.map(source => {
      const sourceId = source.id || id();
      const kind = connector(source.type);
      if (!kind?.ready || !kind.gives.includes('tasks')) throw new Error('Unknown source type.');
      const base = new URL(source.baseUrl || defaultBase(source.type));
      if (base.protocol !== 'https:') throw new Error('Source APIs must use HTTPS.');
      if (source.apiKey?.trim()) secretUpdates.push({ id: sourceId, value: this.encrypt(source.apiKey.trim()) });
      if (source.clearKey) secretUpdates.push({ id: sourceId, remove: true });
      return { id: sourceId, name: source.name || source.type, type: source.type, baseUrl: base.origin,
        userId: [...new Set(String(source.userId || '').split(/[,;\n]/).map(value => value.trim()).filter(Boolean))].join(', '), projectIds: [...new Set((source.projectIds || []).map(String).filter(Boolean))],
        repositoryId: source.repositoryId || (input.repositories.length === 1 ? input.repositories[0].id || '' : ''), statusFilter: ['active', 'unfinished', 'all'].includes(source.statusFilter) ? source.statusFilter : 'active', statuses: [...new Set((Array.isArray(source.statuses) ? source.statuses : String(source.statuses || '').split('\n')).map(name => String(name).trim()).filter(Boolean))].slice(0, 100), statusMap: source.statusMap || {},
        ...(kind.gives.includes('report') ? { sendReport: source.sendReport === undefined ? Boolean(input.reportToOrbit) : Boolean(source.sendReport) } : {}),
        ...(source.enabled === false ? { enabled: false } : {}) };
    });
    const repositories = input.repositories.map(repository => {
      if (!path.isAbsolute(repository.path || '')) throw new Error('Give the full path of the project folder.');
      const commands = ['setupCommand', 'devCommand', 'testCommand'].reduce((result, key) => ({ ...result, [key]: String(repository[key] || '') }), {});
      if (repository.devCommand && !repository.devCommand.includes('{port}')) throw new Error('Dev command must contain {port}, so concurrent runs use separate ports.');
      const branchPattern = String(repository.branchPattern || '').trim();
      const workFolder = String(repository.workFolder || '').trim();
      if (workFolder && !path.isAbsolute(workFolder)) throw new Error('Give the full path of the work folder, or leave it empty for the folder next to the project.');
      const drive = folder => path.parse(path.resolve(folder)).root.toLowerCase();
      if (workFolder && drive(workFolder) !== drive(repository.path)) throw new Error(`Put the work folder on the same drive as the project (${path.parse(path.resolve(repository.path)).root}).`);
      issueBranch(branchPattern, { prefix: String(input.branchPrefix || 'rex-desk').replace(/^\/+|\/+$/g, '') });
      return { id: repository.id || id(), name: repository.name || path.basename(repository.path), path: path.resolve(repository.path),
        ...(repository.plain ? { plain: true, baseBranch: '', targetBranch: '' } : { baseBranch: repository.baseBranch || 'develop', targetBranch: repository.targetBranch || repository.baseBranch || 'develop' }),
        branchPattern, flowRuntime: validateFlowRuntime(repository.flowRuntime), electronRuntime: validateElectronRuntime(repository.electronRuntime), ...commands, browserPath: repository.browserPath || '/', push: repository.push === 'direct' ? 'direct' : 'pr', ...(workFolder ? { workFolder: path.resolve(workFolder) } : {}) };
    });
    const accounts = (Array.isArray(input.testAccounts) ? input.testAccounts : []).map(account => ({
      id: String(account.id || id()), site: String(account.site || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').slice(0, 200),
      username: String(account.username || '').trim().slice(0, 200) })).filter(account => account.username);
    const config = { ...defaults, name: String(input.name || 'Rex'), notify: input.notify !== false, autonomy: input.autonomy !== false, provider: aiProvider(input.provider || 'claude'),
      concurrency: input.concurrency, branchPrefix: String(input.branchPrefix || 'rex-desk').replace(/^\/+|\/+$/g, ''),
      syncMinutes: input.syncMinutes, reportToOrbit: sources.some(source => source.sendReport && source.enabled !== false), autoPrLowRisk: Boolean(input.autoPrLowRisk), saver: input.saver !== false, showChanges: input.showChanges !== false, showTaskProgress: input.showTaskProgress !== false, autoFree: input.autoFree !== false, shareUsage: (input.shareUsage ?? this.config().shareUsage) !== false, models: { claude: modelName('claude', input.models?.claude), codex: modelName('codex', input.models?.codex), gemini: modelName('gemini', input.models?.gemini), openrouter: modelName('openrouter', input.models?.openrouter) }, sources, repositories,
      agentProfiles: { claude: agentProfile(input.agentProfiles?.claude, 'Claude Code', this.config().agentProfiles?.claude), codex: agentProfile(input.agentProfiles?.codex, 'Codex', this.config().agentProfiles?.codex), gemini: agentProfile(input.agentProfiles?.gemini, 'Gemini', this.config().agentProfiles?.gemini) },
      tourDismissed: Boolean(input.tourDismissed), keepHistory: [0, 365, 180, 90, 30].includes(Number(input.keepHistory)) ? Number(input.keepHistory) : 0, execution: 'headless', testAccounts: accounts,
      agentBrowser: ['obscura', 'chromium', 'off'].includes(input.agentBrowser) ? input.agentBrowser : 'obscura',
      agentBrowserAt: (['obscura', 'chromium', 'off'].includes(input.agentBrowser) ? input.agentBrowser : 'obscura') === (this.config().agentBrowser || 'obscura') ? this.config().agentBrowserAt || '' : new Date().toISOString(),
      agentReach: reachPlatforms(input.agentReach ?? this.config().agentReach),
      agentReachAt: JSON.stringify(reachPlatforms(input.agentReach ?? this.config().agentReach)) === JSON.stringify(reachPlatforms(this.config().agentReach)) ? this.config().agentReachAt || '' : new Date().toISOString(),
      defaultMode: ['bypassPermissions', 'auto', 'acceptEdits', 'manual', 'plan'].includes(input.defaultMode) ? input.defaultMode : 'auto',
      autoHandoff: input.autoHandoff === false ? false : Math.min(0.98, Math.max(0.5, Number(input.autoHandoff) || 0.85)),
      autoCompact: input.autoCompact === false ? false : true,
      handoffTokens: handoffTokens(input.handoffTokens), handoffTokensV2: true,
      autoContinue: input.autoContinue !== false,
      schedule: scheduleSettings(input.schedule),
      clonesPerAgent: cloneLimit(input.clonesPerAgent, defaults.clonesPerAgent, 10), clonesOnComputer: cloneLimit(input.clonesOnComputer, defaults.clonesOnComputer, 20),
      control: { enabled: input.control?.enabled !== false, confirm: input.control?.confirm !== false, agents: input.control?.agents === true, language: ['km', 'en', 'ko'].includes(input.control?.language) ? input.control.language : 'en', allow: Array.isArray(input.control?.allow) ? [...new Set(input.control.allow.map(String).filter(item => /^[a-z_]{2,40}$/.test(item)))].slice(0, 60) : defaults.control.allow } };
    for (const account of accounts) {
      const password = String((input.testAccounts || []).find(item => item.id === account.id)?.password || '');
      if (password) this.put('secret', `test-account:${account.id}`, this.encrypt(password));
    }
    for (const row of this.db.prepare("SELECT id FROM records WHERE kind='secret' AND id LIKE 'test-account:%'").all())
      if (!accounts.some(account => `test-account:${account.id}` === row.id)) this.delete('secret', row.id);
    for (const update of secretUpdates) {
      if (update.remove) this.delete('secret', `source:${update.id}`);
      else this.put('secret', `source:${update.id}`, update.value);
      this.delete('directory', update.id);
    }
    for (const source of this.config().sources) if (!sources.some(item => item.id === source.id)) {
      this.delete('secret', `source:${source.id}`);
      this.delete('directory', source.id);
      this.delete('sync', source.id);
      for (const task of this.list('task').filter(task => task.sourceId === source.id)) this.put('task', task.id, { ...task, active: false });
    }
    if (config.schedule.enabled && !this.config().schedule?.enabled) {
      const date = new Date(), [hour, minute] = config.schedule.time.split(':').map(Number);
      const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      if (date.getHours() * 60 + date.getMinutes() >= hour * 60 + minute) this.put('schedule', 'last', { date: today, at: now(), state: 'armed' });
    }
    this.put('config', 'main', config);
    return this.publicConfig();
  }
  authenticate(token) {
    if (typeof token !== 'string') return false;
    const left = Buffer.from(token), right = Buffer.from(this.token);
    return left.length === right.length && timingSafeEqual(left, right);
  }
  moveLogElsewhere(options) { this.mover ||= logMover(this.db, path.join(this.directory, 'desk.sqlite'), options); }
  close() { this.closed = true; this.chats?.close(); this.mover?.stop(); this.mover = null; this.start?.close(); this.start = null; this.readOne = null; this.db.close(); }
}
