// Locks the cloud copy of a desk: a second, locked copy is written next to the open one, which stands still meanwhile, and then takes its place.
// The account is asked first at every end, so only one of two computers ever finishes or takes back a try. Until the end all of it can be taken back.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { shared as isShared } from './store.js';
import { BEING_LOCKED, LOCK_ID, LOCK_KIND, LOCK_METHOD, UPDATE_FIRST, cloudId, cloudKey, idKey, isBytes, openEntry, openRecord, sealEntry, sealRecord } from './cloud-lock.js';
import { copyPrint, copyWord, endsWithTyped, handProof, isCopyKey, isHandProof, lockWithRecovery, newCopyKey, newHandPair, newRecoveryKey, openCopyKey, openSmall, recoveryAsLine, sealCopyKey, sealSmall } from './cloud-key.js';
import { FILE_KIND, entryBefore } from './file-names.js';
import { FULL, withLimit } from './upload-queue.js';
import { HELP_MAIL } from '../public/help-mail.js';

const REQUEST_MS = 60000, PAGE = { rows: 200, bytes: 1024 * 1024 }, PAGES = 3, SLICE_MS = 12, PENDING_MS = 30 * 60000;
export const THROW_AWAY = 'The lock was not finished. Your cloud copy is as it was before, and nothing is lost. Throw that key away.';
const NOT_TAKEN = 'The new recovery key was not used. Your old key still works. Throw the new one away.';
const NOT_REPLACED = 'The new cloud copy was not finished. The one up there is as before.', FASTER = 'Another computer was faster. Throw the key you just saved away.';
// What the account says when it does not let a lock start. Nothing tries again by itself then.
const REFUSED = ['too_big', 'wait', 'needs_plan', 'not_offered', 'no_copy'], TOLD_MS = 24 * 3600000, ASK_STOPPED_MS = 30 * 60000;
// What a computer that can use a locked copy puts in front of its line about who is there: two spaces and a tab. An older version writes its line without it.
export const KNOWS_LOCK = '  \t';

const refuse = `BEGIN SELECT RAISE(ABORT,'${UPDATE_FIRST}'); END`, anyLocked = 'EXISTS (SELECT 1 FROM rex_workspaces WHERE lock IS NOT NULL)';
const MARKED_IN = { rex_records: 'v', rex_shared: 'v', rex_chat: 'v', rex_events: 'kind' };
// The copied tables, in this order, with the columns that find a row and all that are written.
const TABLES = {
  rex_records: { name: ['kind', 'id'], columns: ['workspace', 'kind', 'id', 'value', 'v'], unique: 'workspace,kind,id' },
  rex_shared: { name: ['kind', 'id'], columns: ['workspace', 'kind', 'id', 'value', 'deleted', 'v', 'node'], unique: 'kind,id' },
  rex_chat: { name: ['uid'], columns: ['workspace', 'uid', 'run_id', 'kind', 'visible', 'value', 'created_at', 'v', 'node', 'deleted'], unique: 'workspace,uid' },
  rex_events: { name: ['sequence'], columns: ['workspace', 'sequence', 'run_id', 'kind', 'visible', 'value', 'created_at'], unique: 'workspace,sequence' },
  rex_numbers: { name: ['kind', 'number'], columns: ['workspace', 'kind', 'number', 'id'], unique: 'workspace,kind,number' },
};
const KNOWN = new Set([...Object.keys(TABLES), 'rex_presence', 'rex_files', 'rex_workspaces']);
// A locked copy: every table with all its columns, and what refuses an entry that is not locked, one that goes without its mark, and a second desk.
const NEW_COPY = [
  "CREATE TABLE IF NOT EXISTS rex_records (workspace TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, v TEXT NOT NULL DEFAULT '', PRIMARY KEY(workspace,kind,id))",
  'CREATE TABLE IF NOT EXISTS rex_shared (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, v TEXT NOT NULL, node TEXT NOT NULL, workspace TEXT, PRIMARY KEY(kind,id))',
  'CREATE INDEX IF NOT EXISTS rex_shared_v ON rex_shared(v)',
  'CREATE INDEX IF NOT EXISTS rex_shared_workspace_v ON rex_shared(workspace, v)',
  'CREATE TABLE IF NOT EXISTS rex_presence (node TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL, agents TEXT NOT NULL, host TEXT, workspace TEXT)',
  'CREATE INDEX IF NOT EXISTS rex_presence_workspace ON rex_presence(workspace)',
  'CREATE TABLE IF NOT EXISTS rex_events (workspace TEXT NOT NULL, sequence INTEGER NOT NULL, run_id TEXT, kind TEXT, visible INTEGER, value TEXT, created_at TEXT, PRIMARY KEY(workspace,sequence))',
  'CREATE TABLE IF NOT EXISTS rex_chat (workspace TEXT NOT NULL, uid TEXT NOT NULL, run_id TEXT NOT NULL, kind TEXT, visible INTEGER, value TEXT, created_at TEXT, v TEXT NOT NULL, node TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(workspace,uid))',
  'CREATE INDEX IF NOT EXISTS rex_chat_v ON rex_chat(workspace, v)',
  'CREATE TABLE IF NOT EXISTS rex_files (workspace TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT, PRIMARY KEY(workspace,path))',
  'CREATE TABLE IF NOT EXISTS rex_workspaces (workspace TEXT PRIMARY KEY, name TEXT NOT NULL, kdf TEXT NOT NULL, sealed_key TEXT NOT NULL, updated_at TEXT, lock INTEGER, lock_id TEXT, lock_by TEXT, lock_done TEXT, lock_note TEXT)',
  'CREATE TABLE IF NOT EXISTS rex_numbers (workspace TEXT NOT NULL, kind TEXT NOT NULL, number INTEGER NOT NULL, id TEXT NOT NULL, PRIMARY KEY(workspace,kind,number))',
  'CREATE TABLE IF NOT EXISTS rex_keys (workspace TEXT NOT NULL, node TEXT NOT NULL, key TEXT NOT NULL, sealed TEXT NOT NULL, PRIMARY KEY(workspace,node))',
];
const GUARDS = [
  ...Object.entries(MARKED_IN).flatMap(([table, column]) => [
    ...['insert', 'update'].map(when => `CREATE TRIGGER IF NOT EXISTS ${table}_locked_${when} BEFORE ${when.toUpperCase()} ON ${table} WHEN typeof(NEW.value)<>'blob' AND ${anyLocked} ${refuse}`),
    `CREATE TRIGGER IF NOT EXISTS ${table}_locked_delete BEFORE DELETE ON ${table} WHEN OLD.${column} IS NOT '-' AND ${anyLocked} ${refuse}`]),
  `CREATE TRIGGER IF NOT EXISTS rex_presence_locked BEFORE INSERT ON rex_presence WHEN typeof(NEW.agents)<>'blob' AND ${anyLocked} ${refuse}`,
  `CREATE TRIGGER IF NOT EXISTS rex_workspaces_locked BEFORE INSERT ON rex_workspaces WHEN (NEW.lock IS NULL AND ${anyLocked}) OR EXISTS (SELECT 1 FROM rex_workspaces WHERE lock IS NOT NULL AND workspace<>NEW.workspace) ${refuse}`,
];
// The open copy stands still: nothing goes in, changes or goes, of whichever version.
const FREEZE = [...[...Object.keys(TABLES), 'rex_files'].flatMap(table => ['INSERT', 'UPDATE', 'DELETE'].map(when => [table, when])), ['rex_presence', 'INSERT'], ['rex_presence', 'UPDATE'], ['rex_workspaces', 'INSERT']]
  .map(([table, when]) => { const name = `${table}_frozen_${when.toLowerCase()}`; return { name, sql: `CREATE TRIGGER IF NOT EXISTS ${name} BEFORE ${when} ON ${table} ${refuse}` }; });

// Ends its batch as a whole, with an error, when the row of the desk does not say this any more. Else its answer is 1: the cloud's own client refuses a number as big as this one.
const only = (where, args) => ({ sql: `SELECT abs(-9223372036854775807-(NOT EXISTS (SELECT 1 FROM rex_workspaces WHERE ${where})))>0`, args });
const MISSING = /no such (column|table)/i, GONE = /HTTP status 40[14]\b/;
const isLost = error => /integer overflow/i.test(String(error?.message || error));
class Lost extends Error {} // The try is not in the hands of this computer any more.
class Stop extends Error {} // The desk closes.
class Twice extends Error { constructor(why) { super(`Not finished: ${why}`); this.why = why; } }
const breath = () => new Promise(resolve => { setImmediate(resolve); });

export class CloudSwitch {
  constructor(sync, { now = Date.now, renewMs = 30000, signMs = 2 * 60000, askMs = 3 * 60000, goneMs = 10 * 60000 } = {}) {
    Object.assign(this, { sync, now, renewMs, signMs, askMs, goneMs }); this.store = sync.store; this.file = path.join(this.store.directory, 'lock-job.json'); this.asked = -Infinity; this.state = null;
    try { this.job = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : null; } catch { this.job = null; }
  }
  get account() { return this.sync.account; }
  // Nothing says that the copy of this desk is this person's, not even the mail address: that account only knows where another copy is.
  get foreign() { const kept = this.account.saved; return Boolean(kept && !kept.url && String(kept.user?.email).toLowerCase() !== String(this.store.auth?.name).toLowerCase()); }
  // Unless one of its computers has shown that it holds the key of this desk. Only asked: that account hears nothing of this desk.
  async hers() {
    const { token } = this.account.saved, known = this.herAsk; if (known?.token === token && this.now() - known.at < this.askMs) return known.yes;
    const list = await this.account.computers().catch(() => null); this.stopped(); if (!list) return false;
    const yes = list.some(one => one.key && isHandProof(this.store.key, this.desk, one.node, one.key, one.proof)); this.herAsk = { token, at: this.now(), yes }; return yes && this.account.saved?.token === token;
  }
  get offered() { return typeof this.account?.lockStart === 'function' && Boolean(this.sync.offersLock?.()); }
  get me() { return this.store.nodeId; }
  get desk() { return this.sync.workspace; }
  say(state) { const { job } = this; this.state = job && ['locking', 'stopped'].includes(state?.is) ? { ...state, ...(job.again ? { again: true } : {}), ...(job.maker ? { maker: true } : {}) } : state; if (!state) this.beaten = false; this.sync.notify(); }
  // The key that was shown here is worth nothing: that is said for as long as the other computer is at it.
  wasFaster({ by }) { this.beaten = true; this.say({ is: 'faster', by: by || null }); }
  tell(text) { this.sync.onLock?.(text); }
  // Where the copy is, as the account says. The answer also says who took the last try back.
  async place() { return this.heard(await this.account.place()); }
  async heard(place) {
    if (place?.stopped === undefined) return place; const { stopped } = place, kept = this.sync.lockHere?.stopped;
    if (!stopped) { if (kept) { this.sync.noteLock({ stopped: null }); this.sync.notify(); } return place; }
    if (kept?.at === stopped.at && kept.id === stopped.id) return place;
    // Without knowing whether it was this computer nothing is said yet: the next answer says it again.
    const mine = kept?.at === stopped.at ? kept.mine : stopped.id ? await this.account.computers().then(list => list.some(one => one.this && one.id === stopped.id), () => null) : false; if (mine === null || this.sync.closed) return place;
    this.sync.noteLock({ stopped: { id: stopped.id, name: stopped.name, at: Number(stopped.at), mine, ended: stopped.ended === true } }); this.sync.notify(); return place;
  }
  // Who took the last try back, for a day. id: its sign-in, empty when that is gone or nobody has to be asked about. ended: the account had no plan then, so the app did it by itself.
  get stoppedBy() { const kept = this.sync.lockHere?.stopped; return kept && this.now() - kept.at < TOLD_MS ? { id: kept.mine || kept.ended ? '' : kept.id, name: kept.name, at: kept.at, mine: kept.mine, ended: Boolean(kept.ended) } : null; }
  save(job) { this.job = job; if (!job) { rmSync(this.file, { force: true }); return; } writeFileSync(`${this.file}.tmp`, JSON.stringify(job), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file); }
  copyKeyOf(job) { try { return Buffer.from(this.store.decrypt(job.key), 'base64url'); } catch { return null; } }
  stopped() { if (this.sync.closed || this.sync.closing) throw new Stop('The desk closes.'); }
  async rows(client, sql, args = []) { this.stopped(); const { rows } = await withLimit(REQUEST_MS, () => client.execute({ sql, args })); this.stopped(); return rows; }
  async batch(client, statements) { this.stopped(); try { await withLimit(REQUEST_MS, () => client.batch(statements, 'write')); } catch (error) { if (isLost(error)) throw new Lost('Another computer has it.'); throw error; } this.stopped(); }

  // The pair with which this computer is handed a copy key. The private half stays here, locked with the desk key.
  handPair() {
    const kept = this.sync.lockHere?.hand; if (kept) try { return JSON.parse(this.store.decrypt(kept)); } catch { /* made again */ }
    const pair = newHandPair(); this.sync.noteLock({ hand: this.store.encrypt(JSON.stringify(pair)) }); return pair;
  }
  async tellHand() {
    const token = `${this.me} ${this.account.saved?.token || ''}`; if (!this.offered || this.toldFor === token || typeof this.account.tellHandKey !== 'function') return;
    const { public: key } = this.handPair(); await this.account.tellHandKey({ desk: this.desk, node: this.me, key, proof: handProof(this.store.key, this.desk, this.me, key) }); this.toldFor = token;
  }

  // Is every computer of the desk ready, and who are they? Nothing is changed. ready: a key may be made.
  async check() {
    const { client } = this.sync, mine = this.desk;
    if (!this.offered || !this.sync.ready || this.sync.lock || !client || !this.sync.files.hosted()) return { ready: false, why: 'not_connected', computers: [], old: [], twice: [], stray: [], desks: [], files: 0, tables: [] };
    await this.tellHand();
    const signed = (await this.account.computers()).map(one => ({ ...one, good: Boolean(one.key) && isHandProof(this.store.key, mine, one.node, one.key, one.proof) }));
    const lines = await this.rows(client, 'SELECT node,name,agents FROM rex_presence WHERE workspace=? OR workspace IS NULL', [mine]), names = new Map(lines.map(row => [String(row.node), String(row.name || '')]));
    const keys = Map.groupBy(signed.filter(one => one.good), one => String(one.node)), different = list => new Set(list.map(one => one.key)).size > 1;
    const twice = [...keys].filter(([, list]) => different(list)).map(([node, list]) => ({ node, name: names.get(node) || '', signIns: list }));
    const stray = [...keys].filter(([node]) => !names.has(node) && node !== this.me).flatMap(([, list]) => list);
    const old = lines.filter(row => String(row.node) !== this.me && (!String(row.agents).startsWith(KNOWS_LOCK) || !keys.has(String(row.node)))).map(row => ({ node: String(row.node), name: String(row.name || '') }));
    const desks = new Map((await this.rows(client, 'SELECT workspace,name FROM rex_workspaces WHERE workspace<>?', [mine])).map(row => [String(row.workspace), String(row.name || '')]));
    for (const table of Object.keys(TABLES)) for (const row of await this.rows(client, `SELECT workspace FROM ${table} WHERE workspace<>? LIMIT 1`, [mine])) if (!desks.has(String(row.workspace))) desks.set(String(row.workspace), '');
    const { files, tables } = await this.unknown(client);
    const computers = [...keys].flatMap(([, list]) => list).map(({ good, proof, ...one }) => ({ ...one, name: names.get(String(one.node)) || one.name || '', mine: String(one.node) === this.me }));
    const theirs = desks.size ? await this.rows(client, 'SELECT workspace,name FROM rex_presence WHERE workspace IS NOT NULL AND workspace<>?', [mine]) : [];
    const others = [...desks].map(([workspace, name]) => ({ workspace, name, computers: theirs.filter(row => String(row.workspace) === workspace).map(row => String(row.name || '')).filter(Boolean) })), ready = !twice.length && !stray.length && !old.length && !others.length && !tables.length;
    return { ready, why: ready ? '' : tables.length ? 'table' : others.length ? 'desk' : twice.length || stray.length ? 'sign_in' : 'old', computers, old, twice, stray, desks: others, files, tables };
  }
  // What would be lost with the open copy: files that still lie in it, and tables this version does not know.
  async unknown(client) {
    const tables = (await this.rows(client, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'libsql_%' AND name NOT LIKE '_litestream%'")).map(row => String(row.name)).filter(name => !KNOWN.has(name));
    return { files: Number((await this.rows(client, 'SELECT count(*) AS n FROM rex_files'))[0].n), tables };
  }

  // The line of one computer goes, or everything of another desk. Only in an open copy, and never what is of this computer.
  async dropComputer(node) { if (this.sync.lock || node === this.me) return; await this.batch(this.sync.client, [{ sql: 'DELETE FROM rex_presence WHERE node=? AND (workspace=? OR workspace IS NULL)', args: [node, this.desk] }]); }
  async dropDesk(workspace) { if (this.sync.lock || !workspace || workspace === this.desk) return; await this.dropFiles(workspace); await this.batch(this.sync.client, [...KNOWN].map(table => ({ sql: `DELETE FROM ${table} WHERE workspace=?`, args: [workspace] }))); }
  // Files first: while the rows are there, the desk is still in the list and can be taken out once more.
  async dropFiles(workspace) { for (const { path: name } of await this.account.listFiles()) if (name.startsWith(`${workspace}/`)) { this.stopped(); await this.account.deleteFile(name); } }
  // Who can open the locked copy: the computers that have a line in it and are signed in. at: when it was there last.
  async openers() {
    const signed = (await this.account.computers()).filter(one => one.key && isHandProof(this.store.key, this.desk, one.node, one.key, one.proof)), lines = new Map((await this.sync.readPresence() || []).map(row => [String(row.node), row]));
    const handed = new Set((await this.rows(this.sync.client, 'SELECT node FROM rex_keys WHERE workspace=?', [this.desk]).catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; })).map(row => String(row.node)));
    return [...Map.groupBy(signed, one => String(one.node))].filter(([node]) => node === this.me || lines.has(node) || handed.has(node)).map(([node, list]) => ({ node, name: lines.get(node)?.name || list[0].name || '', this: node === this.me, at: new Date(Math.max(Number(lines.get(node)?.at) || 0, ...list.map(one => Date.parse(one.at) || Number(one.at) || 0))).toISOString() })).sort((a, b) => Number(b.this) - Number(a.this) || b.at.localeCompare(a.at));
  }

  // The set-up. The key is only in memory, and it opens nothing before its last 4 signs were typed.
  async prepare({ again = false } = {}) {
    const look = again ? { ready: true, computers: (await this.account.computers()).filter(one => one.key && isHandProof(this.store.key, this.desk, one.node, one.key, one.proof)) } : await this.check(); if (!look.ready) return look;
    if (again) { const bad = [...Map.groupBy(look.computers, one => one.node)].filter(([, list]) => new Set(list.map(one => one.key)).size > 1); if (bad.length) return { ...look, ready: false, why: 'sign_in', twice: bad.map(([node, signIns]) => ({ node, signIns })) }; }
    this.pending = { key: newRecoveryKey(), copyKey: newCopyKey(), computers: look.computers, again, at: this.now() }; return { ...look, key: this.pending.key };
  }
  forget() { this.pending = null; }
  // Locks the copy with the key that was shown. { ok } or { why }: typed, changed (look again), confirm_needed, faster, already_locked.
  async confirm(typed) {
    const { pending } = this; if (!pending || this.now() - pending.at > PENDING_MS) { this.pending = null; return { ok: false, why: 'gone' }; }
    if (!endsWithTyped(pending.key, typed)) return { ok: false, why: 'typed' };
    if (!pending.again) {
      const look = await this.check(), list = one => one.computers.map(({ id, node, key }) => `${id} ${node} ${key}`).sort().join('\n'); if (!look.ready || list(look) !== list(pending)) { this.pending = null; return { ok: false, why: 'changed', look }; }
      if (look.files) await this.moveFiles();
    }
    const n = pending.again ? Math.max(0, this.sync.lockHere?.recovery?.n || 0, ...this.kept(await this.place()).map(one => one.n)) + 1 : 1;
    const recovery = { ...lockWithRecovery(pending.key, { desk: this.desk, n, deskKey: this.store.key, copyKey: pending.copyKey }), at: new Date(this.now()).toISOString() };
    return this.begin({ copyKey: pending.copyKey, recovery, computers: pending.computers, again: pending.again });
  }
  kept(place) { return [...(place.recovery || [])].sort((a, b) => b.n - a.n); }
  // Once more from the desk on this computer, with the same keys: for a copy nobody can use.
  async startAgain() {
    const { copyKey } = this.sync, recovery = this.sync.lockHere?.recovery; if (!copyKey || !recovery) return { ok: false, why: 'key' };
    const computers = (await this.account.computers()).filter(one => one.key && isHandProof(this.store.key, this.desk, one.node, one.key, one.proof));
    return this.begin({ copyKey, recovery, computers: [...Map.groupBy(computers, one => one.node).values()].filter(list => new Set(list.map(one => one.key)).size === 1).map(list => list[0]), again: true, maker: false });
  }
  async begin({ copyKey, recovery, computers, signIns = null, again = false, tries = 0, maker = true }) {
    const free = () => !this.job || this.job.stuck || (this.job.restart && this.job.undo !== 'person'); if (!free()) return { ok: false, why: 'going' }; if (this.going) await this.going; if (!free()) return { ok: false, why: 'going' };
    const no = again ? Number((await this.place()).no || 0) : 0;
    const job = { id: randomBytes(16).toString('base64url'), by: this.me, key: this.store.encrypt(copyKey.toString('base64url')), recovery, computers: [...new Map(computers.map(({ node, key }) => [node, { node, key }])).values()], signIns: signIns || computers.map(one => one.id), again, no, tries, maker };
    this.save(job);
    const undone = () => this.job?.id !== job.id;
    try { await this.startThere(job); } catch (error) {
      if (undone()) return { ok: false, why: 'undone' };
      if (REFUSED.includes(error.code)) {
        // It may have begun there all the same, and nobody goes on with it.
        if (['wait', 'needs_plan'].includes(error.code)) await this.account.lockUndo(job.id).catch(() => {});
        this.pending = null; if (this.job?.id === job.id) this.save(null); if (['locking', 'stopped'].includes(this.state?.is)) this.say(null);
        return { ok: false, why: error.code, ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) };
      }
      if (!['confirm_needed', 'already_locking', 'already_locked', 'taken_back', 'not_locked'].includes(error.code)) { this.pending = null; this.say({ is: 'stopped', why: this.reason(error) }); return { ok: true }; }
      this.save(null); if (error.code !== 'confirm_needed') this.pending = null; if (error.code === 'already_locking') this.wasFaster(error);
      return { ok: false, why: error.code === 'already_locking' ? 'faster' : error.code, ...(error.ways ? { ways: error.ways } : {}), ...(error.by ? { by: error.by } : {}) };
    }
    if (undone()) return { ok: false, why: 'undone' };
    this.pending = null; this.say({ is: 'locking', percent: 0 }); void this.turn(); return { ok: true };
  }
  async startThere(job) {
    const place = await this.account.lockStart({ id: job.id, print: copyPrint(this.copyKeyOf(job)), recovery: { n: job.recovery.n, lock: job.recovery.lock }, computers: job.signIns, ...(job.again ? { again: true } : {}) }); if (this.job?.id === job.id && !this.job.begun) this.save({ ...this.job, begun: true });
    return place;
  }
  async moveFiles() { await this.sync.files.running?.catch(() => {}); const left = await this.sync.files.moveToFolder(this.sync.files.index() || { files: {} }, { now: true }); if (left) throw left; }
  reason(error) { const text = String(error?.message || error); return FULL.test(text) ? 'full' : 'offline'; }

  // One look at everything that has to do with the lock: goes on with a try of this computer, or watches one of another. The desk asks for it at every connect. Signed out there is nobody to ask, and Settings says so.
  turn() { return this.going ||= this.look().catch(error => { if (!(error instanceof Stop) && error.code !== 'signed_out' && !this.sync.closed) this.sync.queue.log(`${new Date().toISOString()} Cloud copy: the lock waits (${this.sync.redact(String(error.message || error))})`); }).finally(() => { this.going = null; }); }
  async look() {
    this.asker = this.account?.saved?.token || ''; // Before the first wait: somebody else may sign in during any of them.
    if (this.sync.closed || !this.sync.enabled || typeof this.account?.place !== 'function' || (this.foreign && !await this.hers())) return; if (this.sync.state === 'connected') this.missing = false;
    if (this.job?.restart) return this.startOver();
    if (this.job && !this.job.given) return !this.job.undo && this.now() < (this.notBefore || 0) ? undefined : this.work();
    if (this.sync.beingLocked) return this.watch(this.sync.beingLocked);
    if (this.job) return this.settled(await this.place());
    const watched = Boolean(this.since); this.since = null; if (this.state && !['closed', 'faster'].includes(this.state.is)) this.say(null);
    if (this.offered) {
      await this.tellHand().catch(() => {});
      if (watched || this.now() - (this.askedStopped ?? -Infinity) >= ASK_STOPPED_MS) { this.askedStopped = this.now(); await this.place().catch(() => {}); this.stopped(); }
    }
    if (this.missing && this.now() - this.asked >= this.askMs) { this.asked = this.now(); const place = await this.place(); this.stopped(); if (place.locked) await this.follow(place); }
    if (this.sync.lockHere?.nextRecovery) await this.finishRecovery();
    if (this.sync.ready && this.sync.lock && !this.sync.shut && !this.compared && this.account.signedIn) await this.compare();
  }
  // The copy is not where it was, or takes the key no more: the account knows where it is. Asked at once, and then every few minutes.
  gone() { if (!this.missing) { this.missing = true; this.asked = -Infinity; } }
  // Once in every start: what the account knows of the recovery key is what the copy says.
  async compare() {
    const place = await this.place(), { copyKey } = this.sync, known = this.sync.lockHere?.recovery; this.stopped(); if (!place.locked) { this.compared = true; return; }
    if (place.url !== this.sync.connection.url || !isCopyKey(copyKey, place.print)) { await this.follow(place); return; }
    const kept = this.kept(place);
    if (known && !place.locking && (kept.length !== 1 || kept[0].lock !== known.lock)) await this.sayRecovery(known, copyKey, true).catch(error => { if (!['older', 'already_locking'].includes(error.code)) throw error; });
    this.compared = true;
  }

  sayRecovery({ n, lock }, copyKey, only = false) { return this.account.keepRecovery({ n, lock, word: copyWord(copyKey), ...(only ? { only: true } : {}) }); }

  // Another recovery key for a copy that is locked already. The account has it next to the old one first, then the entry in the copy and the line of the desk get it, and then the account drops the old one.
  prepareRecovery() { if (!this.sync.ready || !this.sync.lock || this.sync.shut) return { ready: false, why: 'not_connected' }; this.pending = { key: newRecoveryKey(), recovery: true, at: this.now() }; return { ready: true, key: this.pending.key }; }
  async confirmRecovery(typed) {
    const { pending } = this; if (!pending?.recovery || this.now() - pending.at > PENDING_MS) { this.pending = null; return { ok: false, why: 'gone' }; }
    if (!endsWithTyped(pending.key, typed)) return { ok: false, why: 'typed' };
    const place = await this.place(); if (place.locking) return { ok: false, why: 'locking', by: place.locking.by }; const n = Math.max(this.sync.lockHere?.recovery?.n || 0, ...this.kept(place).map(one => one.n)) + 1;
    const nextRecovery = { ...lockWithRecovery(pending.key, { desk: this.desk, n, deskKey: this.store.key, copyKey: this.sync.copyKey }), at: new Date(this.now()).toISOString() }; this.pendingRecovery = nextRecovery.lock; this.sync.noteLock({ nextRecovery }); this.pending = null;
    const waits = () => { this.pendingRecovery = null; return { ok: true, waits: true }; };
    if (this.going) await this.going; if (!this.sync.lockHere?.nextRecovery) return this.sync.lockHere?.recovery?.lock === nextRecovery.lock ? { ok: true } : { ok: false, why: 'faster' };
    // From here on the account may have it: only what says for sure that it has not is a no. Everything else goes on by itself, and is told when it is done.
    try { const answer = await this.finishRecovery(); return answer.ok || answer.why === 'faster' ? answer : waits(); } catch (error) {
      if (error instanceof Stop) throw error; if (error.code !== 'confirm_needed') return waits();
      this.sync.noteLock({ nextRecovery: null }); this.pending = pending; return { ok: false, why: 'confirm_needed', ...(error.ways ? { ways: error.ways } : {}), ...(error.by ? { by: error.by } : {}) };
    }
  }
  async finishRecovery() {
    const { copyKey } = this.sync, next = this.sync.lockHere.nextRecovery, late = this.pendingRecovery !== next.lock; if (!this.sync.ready || this.sync.shut) return { ok: false, why: 'not_connected' };
    try { await this.sayRecovery(next, copyKey); } catch (error) { if (error.code === 'already_locking') return { ok: false, why: 'locking' }; if (error.code === 'confirm_needed' && late) return this.slower(NOT_TAKEN, 'confirm_needed'); if (!['refused', 'older'].includes(error.code)) throw error; return this.slower(); }
    this.stopped(); const right = await this.sync.putRecovery(next); if (!right) return this.slower();
    await this.sayRecovery(next, copyKey, true); this.sync.noteLock({ nextRecovery: null }); if (late) this.tell('Your new recovery key works now. The old one no longer does.'); return { ok: true };
  }
  slower(text = 'Another computer just made a new recovery key. Throw the one you just saved away.', why = 'faster') { this.sync.noteLock({ nextRecovery: null }); this.compared = false; this.tell(text); return { ok: false, why }; }

  // The try of this computer, from wherever it stands: that is asked, never remembered.
  async work() {
    let job = this.job, begun = job.begun;
    try {
      const place = await this.place(); this.stopped(); begun ||= place.locking?.id === job.id;
      if (place.locked && (!job.again || Number(place.no || 0) > job.no)) return await this.settled(place);
      if (job.begun && place.locking?.id !== job.id) return await this.over(job, job.undo);
      if (job.undo) return await this.takeBack(job.undo);
      const started = await this.startThere(job); job = this.job; begun = true; this.stopped(); this.renewed = job.again ? this.now() : -Infinity;
      const next = this.sync.clientFor(started);
      try { await this.build(next, job); if (!job.again) await this.freeze(job); await this.copy(next, job); await this.finish(next, job); if (!this.job.whole) this.save({ ...this.job, whole: true }); await this.turnOver(job); } finally { next.close?.(); }
    } catch (reason) {
      let error = reason; if (error instanceof Stop) throw error;
      if (REFUSED.includes(error.code) && !begun) return this.over(job, error.code);
      if (error.code === 'needs_plan') try { return await this.withoutPlan(job); } catch (next) { if (next instanceof Stop) throw next; error = next; }
      // Signed out and in again since: the account lets only the sign-ins go on that were on the page.
      if (error.code === 'not_on_the_page') try { return await (begun ? this.takeBack('signed') : this.over(job, 'signed')); } catch (next) { if (next instanceof Stop) throw next; error = next; }
      if (error instanceof Lost || error.code === 'taken_back') return this.lost(job);
      if (error.code === 'already_locked') return this.settled(await this.place());
      if (error.code === 'already_locking') { this.save(null); this.wasFaster(error); this.tell(FASTER); return undefined; }
      if ((error.code === 'confirm_needed' && !job.begun) || (error.code === 'not_locked' && job.again)) { this.save(null); this.say(null); this.tell(THROW_AWAY); return undefined; }
      if (error instanceof Twice) return this.takeBack(error.why);
      if (error.code === 'wait') { this.notBefore = this.now() + (Number(error.retryAfter) || 60) * 1000; this.say({ is: 'stopped', why: 'wait', until: this.notBefore, percent: this.state?.percent || 0 }); return undefined; }
      this.say({ is: 'stopped', why: this.reason(error), percent: this.state?.percent || 0 }); throw error;
    }
    return undefined;
  }
  // The plan ended while it was at it. A new copy that is whole already still takes its place, anything less is taken back.
  async withoutPlan(job) {
    if (this.job.whole) try { return await this.settled(await this.heard(await this.account.lockDone({ id: job.id, word: copyWord(this.copyKeyOf(job)) }))); } catch (error) { if (error.code !== 'not_locked') throw error; }
    return this.takeBack('needs_plan');
  }
  fence(job) { return only(`workspace=? AND lock=${BEING_LOCKED} AND lock_id=? AND lock_by=?`, [this.desk, job.id, this.me]); }
  async markOf(client) { return (await this.rows(client, 'SELECT lock,lock_id,lock_by,lock_done,lock_note FROM rex_workspaces WHERE workspace=?', [this.desk]).catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; }))[0] || null; }
  async oldRow() { return (await this.rows(this.old(), 'SELECT lock,lock_id,lock_by,lock_at FROM rex_workspaces WHERE workspace=?', [this.desk]).catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; }))[0] || null; }
  old() { if (this.oldClient?.url !== this.sync.connection.url || this.oldClient.key !== this.sync.connection.authToken) { this.oldClient?.client.close?.(); this.oldClient = { url: this.sync.connection.url, key: this.sync.connection.authToken, client: this.sync.clientFor(this.sync.connection) }; } return this.oldClient.client; }

  async build(next, job) {
    const there = await this.markOf(next); if (there) { 
      if (there.lock_id !== job.id) throw new Lost('Another computer has it.'); if (there.lock_by === this.me) return;
      // Who holds the open copy may always take the new one.
      const row = await this.oldRow(); if (row?.lock_id !== job.id || row.lock_by !== this.me) throw new Lost('Another computer has it.');
      await this.batch(next, [{ sql: 'UPDATE rex_workspaces SET lock_by=? WHERE workspace=? AND lock_id=?', args: [this.me, this.desk, job.id] }]); return;
    }
    const line = recoveryAsLine(job.recovery), copyKey = this.copyKeyOf(job);
    const keys = job.computers.map(({ node, key }) => ({ sql: 'INSERT OR IGNORE INTO rex_keys(workspace,node,key,sealed) VALUES(?,?,?,?)', args: [this.desk, node, key, sealCopyKey(copyKey, { deskKey: this.store.key, desk: this.desk, node, publicHalf: key })] }));
    // lock_note: the recovery lock for another computer that has to go on, which cannot tell a right one from rubbish by itself.
    await this.batch(next, [...NEW_COPY, { sql: `INSERT OR IGNORE INTO rex_workspaces(workspace,name,kdf,sealed_key,updated_at,lock,lock_id,lock_by,lock_note) VALUES(?,?,?,?,?,${BEING_LOCKED},?,?,?)`, args: [this.desk, this.store.auth?.name || '', line.kdf, line.sealedKey, new Date(this.now()).toISOString(), job.id, this.me, sealSmall(cloudKey(copyKey), ['rexdesk-lock-note', this.desk, job.id], Buffer.from(JSON.stringify(job.recovery)))] }, ...GUARDS, ...keys]);
  }

  async freeze(job) {
    const old = this.old(), row = await this.oldRow();
    if (!(row && Number(row.lock) === BEING_LOCKED && row.lock_id === job.id)) {
      if (row && Number(row.lock) !== BEING_LOCKED && row.lock != null) throw new Twice('locked');
      if (!row) for (const column of ['lock INTEGER', 'lock_id TEXT', 'lock_by TEXT', 'lock_at INTEGER']) await old.execute({ sql: `ALTER TABLE rex_workspaces ADD COLUMN ${column}`, args: [] }).catch(error => { if (!/duplicate column/i.test(String(error?.message))) throw error; });
      this.stopped(); if (job.frozen) throw new Lost('It was taken back.');
      // The account has this try and no other one, so a lock id of another try up there is over.
      const free = `workspace=? AND (lock IS NULL OR (lock=${BEING_LOCKED} AND lock_id IS NOT ?))`;
      await this.batch(old, [only(free, [this.desk, job.id]), { sql: `UPDATE rex_workspaces SET lock=${BEING_LOCKED},lock_id=?,lock_by=?,lock_at=? WHERE ${free}`, args: [job.id, this.me, this.now(), this.desk, job.id] }, ...FREEZE.map(one => one.sql)]);
    }
    const now = await this.oldRow(); if (now?.lock_id !== job.id || now.lock_by !== this.me) throw new Lost('Another computer has it.');
    this.renewed = this.now(); if (!job.frozen) this.save({ ...this.job, frozen: true });
    const { files, tables } = await this.unknown(old); if (tables.length) throw new Twice('table'); if (files) throw new Twice('files');
    if ((await this.rows(old, 'SELECT 1 FROM rex_workspaces WHERE workspace<>? LIMIT 1', [this.desk])).length) throw new Twice('desk');
  }
  // A sign of life in the open copy. Who gets no row has lost the try, before any other call.
  async renew(job, { force = false } = {}) {
    if (this.job?.undo) throw new Twice(this.job.undo);
    // Nothing stands still while a new copy is made from this computer, so the account hears that it is still at it.
    if (job.again) { if (this.now() - this.renewed >= this.signMs) { await this.startThere(job); this.renewed = this.now(); } return; }
    if ((!force && this.now() - this.renewed < this.renewMs)) return;
    const rows = await this.rows(this.old(), `UPDATE rex_workspaces SET lock_at=? WHERE workspace=? AND lock=${BEING_LOCKED} AND lock_id=? AND lock_by=? RETURNING workspace`, [this.now(), this.desk, job.id, this.me]); if (!rows.length) throw new Lost('Another computer has it.'); this.renewed = this.now();
  }

  // Up to three pages of a table after a place: { rows, last }. From the open copy, or from the desk itself.
  async pages(table, after, job) {
    if (job.again) return this.pagesHere(table, after);
    const old = this.old(), value = table === 'rex_numbers' ? 'id' : 'value', heads = await this.rows(old, `SELECT rowid AS place, length(CAST(${value} AS BLOB)) AS size FROM ${table} WHERE rowid>? ORDER BY rowid LIMIT ?`, [after, PAGE.rows * PAGES]);
    const parts = []; let from = after, count = 0, bytes = 0, to = after;
    const cut = () => { if (count) parts.push([from, to]); from = to; count = 0; bytes = 0; };
    for (const head of heads) { if (count && (count >= PAGE.rows || bytes + Number(head.size || 0) > PAGE.bytes)) cut(); if (parts.length === PAGES) break; to = Number(head.place); count += 1; bytes += Number(head.size || 0); }
    if (parts.length < PAGES) cut();
    return Promise.all(parts.map(async ([low, high]) => ({ rows: await this.rows(old, `SELECT * FROM ${table} WHERE rowid>? AND rowid<=? ORDER BY rowid`, [low, high]), last: high })));
  }
  // The same from the desk on this computer, also what belongs to the others.
  async pagesHere(table, after) {
    const { db } = this.store, seen = this.sync.seenHere().prepare('SELECT v,gone FROM cloud_seen WHERE kind=? AND id=?'), records = table === 'rex_records' || table === 'rex_shared', out = []; if (table === 'rex_numbers') return out;
    const heads = db.prepare(`SELECT rowid AS place, length(CAST(value AS BLOB)) AS size FROM ${records ? 'records' : 'events'} WHERE rowid>? ORDER BY rowid LIMIT ?`).all(after, PAGE.rows), read = db.prepare(`SELECT * FROM ${records ? 'records' : 'events'} WHERE rowid=?`), page = { rows: [], last: after }; let bytes = 0;
    for (const head of heads) {
      if (page.last !== after && bytes + Number(head.size || 0) > PAGE.bytes) break; bytes += Number(head.size || 0); page.last = Number(head.place); const row = read.get(head.place); if (!row) continue;
      if (records) {
        const one = this.sync.entryHere(row.kind, row.id, seen, true); if (!one) continue; const { text, v } = one;
        if (table === 'rex_records') page.rows.push({ kind: row.kind, id: row.id, value: text, v }); else if (isShared(row.kind, row.id)) page.rows.push({ kind: row.kind, id: row.id, value: text, deleted: 0, v, node: this.me });
      } else if (table === 'rex_events') { if (Number(row.visible) && !this.store.privateRun(row.run_id) && !this.store.backupOff('chats') && !this.store.mainRun(row.run_id)) page.rows.push(row); }
      else if (row.uid && Number(row.visible) && this.store.syncedChat(row.run_id)) page.rows.push({ ...row, v: this.store.stamp(), node: String(row.uid).split('.')[0] || this.me, deleted: 0 });
    }
    if (page.last !== after) out.push(page); return out;
  }
  // A row of the open copy as it stands in the locked one: its columns, and the text to compare with.
  locked(table, row, keys) {
    const workspace = this.desk, text = row.value == null ? '' : String(row.value); if (isBytes(row.value)) throw new Twice('bytes');
    if (table === 'rex_numbers') { const id = cloudId(keys.id, row.kind, row.id); return { row: { workspace, kind: row.kind, number: Number(row.number), id }, text: id }; }
    if (table === 'rex_records' || table === 'rex_shared') {
      let v = String(row.v ?? ''); if (table === 'rex_records' && row.v === undefined) { try { v = String(JSON.parse(text)?._v || ''); } catch { v = ''; } }
      const full = { ...row, workspace, v, deleted: Number(row.deleted) ? 1 : 0 }; return { row: { ...full, id: cloudId(keys.id, row.kind, row.id), value: sealRecord(keys, table, workspace, full, text) }, text, id: String(row.id) };
    }
    const full = { ...row, workspace }; return { row: { ...full, value: sealEntry(keys.entry, table, workspace, full, text) }, text };
  }
  async page(next, job, table, page, keys) {
    if (!page.rows.length) return;
    const { columns, name, unique } = TABLES[table], made = []; let until = performance.now() + SLICE_MS;
    for (const row of page.rows) { made.push(this.locked(table, row, keys)); if (performance.now() > until) { await breath(); this.stopped(); until = performance.now() + SLICE_MS; } }
    const nameOf = row => name.map(column => String(row[column])).join('\u0000'), values = columns.filter(column => !unique.split(',').includes(column)), kept = columns.length;
    for (let turn = 0; ; turn++) {
      await this.batch(next, [this.fence(job), { sql: `INSERT INTO ${table}(${columns.join(',')}) VALUES${made.map(() => `(${'?,'.repeat(kept - 1)}?)`).join(',')} ON CONFLICT(${unique}) DO UPDATE SET ${values.map(column => `${column}=excluded.${column}`).join(',')}`, args: made.flatMap(one => columns.map(column => one.row[column] ?? null)) }]);
      const found = new Map((await this.rows(next, `SELECT ${columns.join(',')} FROM ${table} WHERE (${name.join(',')}) IN (VALUES ${made.map(() => `(${name.map(() => '?').join(',')})`).join(',')}) AND ${unique.startsWith('workspace') ? '' : '+'}workspace=?`, [...made.flatMap(one => name.map(column => one.row[column])), this.desk])).map(row => [nameOf(row), row]));
      let good = true; until = performance.now() + SLICE_MS;
      for (const one of made) { good &&= this.same(table, found.get(nameOf(one.row)), one, keys); if (performance.now() > until) { await breath(); this.stopped(); until = performance.now() + SLICE_MS; } }
      if (good) return; if (turn) throw new Twice('page');
    }
  }
  // Does what stands there open, as what was meant?
  same(table, there, { row, text, id }, keys) {
    if (!there || TABLES[table].columns.some(column => column !== 'value' && String(there[column] ?? '') !== String(row[column] ?? ''))) return false; if (table === 'rex_numbers') return true;
    if (id === undefined) return openEntry(keys.entry, table, this.desk, there) === text;
    const opened = openRecord(keys, table, this.desk, there); return opened?.id === id && opened.value === text;
  }
  async copy(next, job) {
    const mark = await this.markOf(next); if (Number(mark?.lock) === LOCK_METHOD) return; const copyKey = this.copyKeyOf(job), keys = { entry: cloudKey(copyKey), id: idKey(copyKey) };
    const done = mark?.lock_done ? JSON.parse(mark.lock_done) : {}, total = job.again ? 0 : Object.values(await this.counts(this.old())).reduce((sum, n) => sum + n, 0); let sent = mark?.lock_done ? Object.values(await this.counts(next)).reduce((sum, n) => sum + n, 0) : 0;
    const removed = job.again ? await this.sync.lastLook() : [];
    for (const table of Object.keys(TABLES)) for (;;) {
      await this.renew(job); const pages = await this.pages(table, done[table] ?? -1, job); if (!pages.length) break;
      // Three pages are one step: only when all of them are there, the place moves on, so nothing is ever missing behind it.
      const ends = await Promise.allSettled(pages.map(page => this.page(next, job, table, page, keys))), failed = ends.filter(one => one.status === 'rejected').map(one => one.reason); if (failed.length) throw failed.find(error => error instanceof Stop || error instanceof Lost) || failed.find(error => error instanceof Twice) || failed[0];
      done[table] = pages.at(-1).last; await this.batch(next, [this.fence(job), { sql: 'UPDATE rex_workspaces SET lock_done=? WHERE workspace=?', args: [JSON.stringify(done), this.desk] }]);
      sent += pages.reduce((sum, page) => sum + page.rows.length, 0); this.say({ is: 'locking', percent: total ? Math.min(99, Math.floor(sent / total * 100)) : 0 });
    }
    if (job.again) await this.removals(next, job, removed, keys);
  }
  // What was removed goes along into a copy that is made anew, or a computer that was off brings it back.
  async removals(next, job, messages, keys) {
    for (const [table, rows] of [['rex_shared', this.sync.removalsHere().map(({ kind, id, v }) => ({ kind, id, value: '', deleted: 1, v, node: this.desk }))], ['rex_chat', messages]]) for (let at = 0; at < rows.length; at += PAGE.rows) { await this.renew(job); await this.page(next, job, table, { rows: rows.slice(at, at + PAGE.rows) }, keys); }
  }
  async counts(client) { const [row] = await this.rows(client, `SELECT ${Object.keys(TABLES).map(table => `(SELECT count(*) FROM ${table}${table === 'rex_records' ? ` WHERE kind NOT IN ('${LOCK_KIND}','${FILE_KIND}')` : ''}) AS ${table}`).join(', ')}`); return Object.fromEntries(Object.keys(TABLES).map(table => [table, Number(row[table])])); }
  async finish(next, job) {
    if (Number((await this.markOf(next))?.lock) === LOCK_METHOD) return;
    if (!job.again) { const here = await this.counts(this.old()), there = await this.counts(next); if (Object.keys(TABLES).some(table => here[table] !== there[table])) return this.oncemore(next, job, 'count'); }
    const copyKey = this.copyKeyOf(job), keys = { entry: cloudKey(copyKey), id: idKey(copyKey) }; if (!job.again) await this.nameFiles(next, job, keys);
    const v = this.store.stamp(), row = { kind: LOCK_KIND, id: LOCK_ID, v };
    const mark = sealRecord(keys, 'rex_records', this.desk, row, JSON.stringify({ method: LOCK_METHOD, at: new Date(this.now()).toISOString(), recovery: job.recovery }));
    await this.batch(next, [this.fence(job), { sql: 'INSERT INTO rex_records(workspace,kind,id,value,v) VALUES(?,?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value,v=excluded.v', args: [this.desk, LOCK_KIND, cloudId(keys.id, LOCK_KIND, LOCK_ID), mark, v] }, { sql: `UPDATE rex_workspaces SET lock=${LOCK_METHOD} WHERE workspace=?`, args: [this.desk] }]);
    return undefined;
  }
  // The files that lie in the folder already get their entries in the new copy only. The folder stays as it is, so there is nothing to take back.
  async nameFiles(next, job, keys) {
    const mine = `${this.desk}/`, files = await this.account.listFiles({ sums: true }), rows = []; this.stopped();
    for (const { path: name, sum } of files) { const id = name.slice(mine.length), entry = name.startsWith(mine) && entryBefore(keys.id, id, sum); if (entry) rows.push({ kind: FILE_KIND, id, value: JSON.stringify(entry), v: this.store.stamp() }); }
    for (let at = 0; at < rows.length; at += PAGE.rows) { await this.renew(job); await this.page(next, job, 'rex_records', { rows: rows.slice(at, at + PAGE.rows) }, keys); }
  }
  // Everything is copied once more, and the second time it is taken back: nobody waits for something that does not come right.
  async oncemore(next, job, why) {
    if (job.wrong) throw new Twice(why); this.save({ ...this.job, wrong: why, whole: false });
    await this.batch(next, [only('workspace=? AND lock_id=? AND lock_by=?', [this.desk, job.id, this.me]), { sql: `UPDATE rex_workspaces SET lock=${BEING_LOCKED},lock_done=NULL WHERE workspace=?`, args: [this.desk] }]);
    await this.copy(next, this.job); await this.finish(next, this.job); return undefined;
  }
  async turnOver(job) {
    await this.renew(job, { force: true });
    const word = copyWord(this.copyKeyOf(job));
    try { return await this.settled(await this.heard(await this.account.lockDone({ id: job.id, word }))); } catch (error) {
      if (error.code !== 'not_locked') throw error; if (this.job.wrong) throw new Twice(error.why || 'not_locked');
      const next = this.sync.clientFor(await this.startThere(this.job)); try { await this.oncemore(next, this.job, error.why || 'not_locked'); } finally { next.close?.(); }
      return this.turnOver(this.job);
    }
  }

  // The account has turned over to a locked copy. Is it the one with the key of this computer?
  async settled(place) {
    const { job } = this, copyKey = job && this.copyKeyOf(job);
    if (!place.locked) { if (job?.given && place.locking?.id !== job.id) return this.over(job); return undefined; }
    if (job && isCopyKey(copyKey, place.print)) {
      // A recovery key that still waits was for the copy before this one.
      const waited = Boolean(job.maker && this.sync.lockHere?.nextRecovery); if (waited) this.sync.noteLock({ nextRecovery: null });
      // What was changed here while a copy was made anew went to the one before it, so this desk goes up once more like all others.
      if (!await this.moveIn(place, copyKey, { recovery: job.recovery })) { if (!job.stuck) this.save({ ...job, stuck: true }); return this.outside(place); }
      this.save(null); this.say(null); if (job.maker) this.tell(`Your cloud copy is locked now. Only your own computers can open it.${waited ? ' Only the newest recovery key counts. Throw the older ones away.' : ''}`); return undefined; }
    if (job) { this.save(null); if (job.maker) this.tell(FASTER); }
    return this.follow(place);
  }
  // Another address, for a computer that did not lock the copy itself. It goes there only with a key that fits what the account knows of it.
  async follow(place) {
    const { sync } = this, here = sync.copyKey; if (sync.connection?.url === place.url && isCopyKey(here, place.print)) { this.missing = false; return true; }
    const at = await this.account.key(); this.stopped(); if (!at.locked || at.url !== place.url || at.print !== place.print) return false;
    let copyKey = isCopyKey(here, at.print) ? here : null;
    if (!copyKey && sync.lockHere?.hand) {
      const client = sync.clientFor(at); try { const [row] = await this.rows(client, 'SELECT sealed FROM rex_keys WHERE workspace=? AND node=?', [this.desk, this.me]).catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; }); copyKey = openCopyKey(row?.sealed, { deskKey: this.store.key, desk: this.desk, node: this.me, pair: this.handPair() }); } finally { client.close?.(); }
      if (!isCopyKey(copyKey, at.print)) copyKey = null;
    }
    if (copyKey && await this.moveIn(at, copyKey)) { this.say(null); return true; }
    // The account says it is locked, and that counts for good: nothing goes anywhere until this computer has the key.
    return this.outside(place);
  }
  async outside(place) { this.missing = true; this.sync.rememberLock(LOCK_METHOD); this.say({ is: 'closed', ...(place.locking?.again ? { by: place.locking.by?.name || '' } : {}) }); await this.sync.shutOut(); return false; }
  async moveIn(place, copyKey, { recovery = null, seed = true, token = this.asker } = {}) {
    const { sync } = this, at = place.authToken ? place : await this.account.key(); this.stopped(); const client = sync.clientFor(at), keys = { entry: cloudKey(copyKey), id: idKey(copyKey) };
    try {
      const [mark] = await this.rows(client, 'SELECT kind,id,v,value FROM rex_records WHERE workspace=? AND kind=? AND id=?', [this.desk, LOCK_KIND, cloudId(keys.id, LOCK_KIND, LOCK_ID)]), opened = mark && openRecord(keys, 'rex_records', this.desk, mark), said = opened && JSON.parse(opened.value);
      if (said?.method !== LOCK_METHOD) return false;
      await sync.moveTo({ url: at.url, authToken: at.authToken, no: Number(at.no) || 1, expiresAt: at.expiresAt }, copyKey, { recovery: recovery || said.recovery || null, seed, token });
      await this.rows(client, "UPDATE rex_keys SET sealed='' WHERE workspace=? AND node=? RETURNING node", [this.desk, this.me]).catch(() => {});
    } finally { client.close?.(); }
    this.missing = false; await sync.open(); return true;
  }

  // Ends a try of this computer without any loss: the account first, and only after its answer the open copy goes on.
  // On another computer only when it has waited for 10 minutes.
  // { ok: true } only when it was taken back. already_locked: the account was faster, and the copy is locked with that key.
  async undo() {
    const other = this.sync.beingLocked; if ((!this.job || this.job.given) && other && this.state?.long) { let done = false; try { await this.endThere(other.lock_id); } catch (error) { if (error.code !== 'already_locked') throw error; done = true; } this.asked = -Infinity; await this.turn(); return done ? { ok: false, why: 'already_locked' } : { ok: true }; }
    if (!this.job || this.job.given || this.job.stuck) return { ok: false, ...(this.job?.stuck ? { why: 'already_locked' } : {}) };
    const { id } = this.job; this.save({ ...this.job, undo: 'person' }); if (this.going) await this.going; if (this.job?.undo) await this.turn();
    if (this.job && !this.job.stuck) return { ok: false }; return this.back === id ? { ok: true } : { ok: false, why: 'already_locked' };
  }
  async takeBack(why) {
    const { job } = this; if (!job.undo) this.save({ ...job, undo: why });
    try { await this.endThere(job.id); } catch (error) { if (error.code === 'already_locked') return this.settled(await this.place()); this.say({ is: 'stopped', why: this.reason(error) }); throw error; }
    if (this.job?.undo === 'person') return this.over(job, 'person');
    // A file came in between the look and the standing still: it is moved, and the same keys try once more, after this look.
    if (why === 'files' && job.tries < 2) {
      this.save({ ...this.job, undo: '', restart: true }); await this.sync.open(); return this.startOver();
    }
    return this.over(job, why);
  }
  // The same keys once more. It stands on the disk until the next try does, so a stop in between forgets nothing.
  async startOver() {
    const { job } = this; if (job.undo) return this.over(job, job.undo); try { await this.moveFiles(); } catch (error) { if (this.sync.closed || this.sync.closing) throw error; return this.over(job, 'files'); }
    const failed = ({ why } = {}) => { if (this.job?.undo) return; if (this.job?.restart) { this.save(null); this.say(null); } this.tell(`${THROW_AWAY}${WHY[why] ? ` ${WHY[why]}` : ''}`); };
    void this.going?.then(() => this.begin({ copyKey: this.copyKeyOf(job), recovery: job.recovery, computers: job.computers, signIns: job.signIns, tries: job.tries + 1 })).then(done => { if (!done.ok && done.why !== 'undone') failed(done); }, () => failed()); return undefined;
  }
  async endThere(id) {
    let back = null;
    // Told to wait, the account may have taken it back all the same: then it is over.
    try { back = await this.heard(await this.account.lockUndo(id)); } catch (error) { if (error.code !== 'wait') throw error; const place = await this.place(); if (place.locking?.id === id || (place.locked && !this.job?.again)) throw error; }
    this.stopped(); if (back?.authToken && !back.locked && back.url === this.sync.connection?.url) this.sync.keepKey(back.authToken); if (!this.job?.again) await this.thaw(id);
  }
  // Only where the open copy still has the marks of this very try.
  async thaw(id) {
    const row = await this.oldRow(); if (Number(row?.lock) !== BEING_LOCKED || row.lock_id !== id) return;
    const ours = `workspace=? AND lock=${BEING_LOCKED} AND lock_id=?`;
    await this.batch(this.old(), [only(ours, [this.desk, id]), ...FREEZE.map(one => `DROP TRIGGER IF EXISTS ${one.name}`), { sql: `UPDATE rex_workspaces SET lock=NULL,lock_id=NULL,lock_by=NULL,lock_at=NULL WHERE ${ours}`, args: [this.desk, id] }]).catch(error => { if (!(error instanceof Lost)) throw error; });
  }
  async over(job, why = '') {
    this.back = job.id;
    if (!job.again) await this.thaw(job.id); this.save(null); this.say(null); const reason = why && why !== 'person' ? ` ${WHY[why] || WHY.other}` : ''; if (job.again) this.tell(`${NOT_REPLACED}${job.maker ? ' Throw the new key away.' : ''}${reason}`); else if (job.maker) this.tell(`${THROW_AWAY}${reason}`);
    await this.sync.open(); return undefined;
  }
  // Somebody else has the try, or it is over. No other call before this is known.
  async lost(job) {
    const row = job.again ? null : await this.oldRow().catch(error => { if (GONE.test(String(error?.message))) return null; throw error; });
    if (row && Number(row.lock) === BEING_LOCKED && row.lock_id === job.id) { if (row.lock_by !== this.me) { this.save({ ...this.job, given: true }); this.sync.beingLocked ||= row; } return undefined; }
    const place = await this.place(); if (place.locked && (!job.again || Number(place.no || 0) > job.no)) return this.settled(place); return place.locking?.id === job.id ? this.takeBack('other') : this.over(job, job.undo);
  }

  // Another computer is locking the copy: wait, and see whether it still lives.
  async watch(row) {
    const sign = `${row.lock_id} ${row.lock_by} ${row.lock_at}`, now = this.now(); if (this.since?.sign !== sign) { if (this.since?.sign.split(' ')[0] !== row.lock_id) this.asked = -Infinity; this.since = { sign, at: now, first: this.since?.sign.split(' ')[0] === row.lock_id ? this.since.first : now }; }
    this.say({ is: this.beaten && now - this.since.first < this.goneMs ? 'faster' : 'other', by: row.name || '', ...(now - this.since.first >= this.goneMs ? { long: true } : {}) }); const silent = now - this.since.at >= this.goneMs; if (!silent && now - this.asked < this.askMs) return undefined;
    this.asked = now; const place = await this.place(); this.stopped();
    if (place.locked) return this.settled(place);
    if (place.locking?.id !== row.lock_id) { if (this.job?.given) return this.over(this.job); await this.thaw(row.lock_id); this.say(null); await this.sync.open(); return undefined; }
    return silent ? this.takeOver(row, place.locking) : undefined;
  }
  // The computer that locked it is gone. Who was handed the right key goes on with the same try, anybody else takes it back.
  async takeOver(row, locking) {
    const { id } = locking; let started = null, copyKey = null, recovery = null;
    try { started = await this.account.lockStart({ id }); } catch (error) { if (error.code === 'already_locked') return this.settled(await this.place()); if (!['taken_back', 'not_on_the_page', 'needs_plan'].includes(error.code)) throw error; }
    if (started) {
      const next = this.sync.clientFor(started);
      try {
        const [kept] = await this.rows(next, 'SELECT sealed FROM rex_keys WHERE workspace=? AND node=?', [this.desk, this.me]).catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; }), given = this.job?.given && this.job.id === id ? this.copyKeyOf(this.job) : null;
        copyKey = given || (this.sync.lockHere?.hand ? openCopyKey(kept?.sealed, { deskKey: this.store.key, desk: this.desk, node: this.me, pair: this.handPair() }) : null); if (!isCopyKey(copyKey, locking.print)) copyKey = null;
        const note = copyKey && openSmall(cloudKey(copyKey), ['rexdesk-lock-note', this.desk, id], (await this.markOf(next))?.lock_note); recovery = note && JSON.parse(note);
        if (recovery) {
          const mine = await this.rows(this.old(), `UPDATE rex_workspaces SET lock_by=?,lock_at=? WHERE workspace=? AND lock=${BEING_LOCKED} AND lock_id=? AND lock_by IS ? AND lock_at IS ? RETURNING workspace`, [this.me, this.now(), this.desk, id, row.lock_by, row.lock_at]); if (!mine.length) return undefined;
          this.save({ ...(this.job || { computers: [], tries: 0 }), id, by: this.me, key: this.store.encrypt(copyKey.toString('base64url')), recovery, signIns: this.job?.signIns || [], begun: true, frozen: true, given: false, wrong: '' });
          await this.rows(next, 'UPDATE rex_workspaces SET lock_by=? WHERE workspace=? AND lock_id=? RETURNING workspace', [this.me, this.desk, id]);
        }
      } finally { next.close?.(); }
      if (recovery) return this.work();
    }
    try { await this.endThere(id); } catch (error) { if (error.code === 'already_locked') return this.settled(await this.place()); throw error; }
    if (this.job) return this.over(this.job); this.say(null); await this.sync.open(); return undefined;
  }
}
const WHY = { table: 'There is something in it that this version does not know.', files: 'New files kept coming in.', desk: 'There is a second desk in it.', page: 'What was written there did not come back the same.', full: 'There is not enough room.', other: 'What came out was not the same as before.',
  signed: 'This computer was signed out and in again meanwhile.', too_big: `It is too big to be locked right now. Write to [${HELP_MAIL}](mailto:${HELP_MAIL}), we help.`, wait: 'There were too many tries. Wait a little, then start again.', needs_plan: 'Cloud backup needs a plan, and yours has ended.', not_offered: 'The lock is not open for your account yet.', no_copy: 'There is no cloud copy to lock.' };
