import { doing } from './stall-watch.js';
import { createClient } from '@libsql/client/web';
import { backup } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { takeCopy } from './schedules.js';
import { SHARED, BACKUP_PARTS, MEMORY_KINDS, projectOwner, sealText, shared as isShared } from './store.js';
import { FileBackup, projectFiles } from './file-backup.js';
import { FILE_KIND } from './file-names.js';
import { AccountLink, accountMe } from './rexdesk-account.js';
import { FULL, NO_NETWORK, REJECTED, TIMEOUT, UploadQueue, markOf, requestLimit, withLimit } from './upload-queue.js';
import { DROP_RECORD, LockedWriter, SHARED_UP, headOf, open } from './cloud-statements.js';
import { BEING_LOCKED, LOCK_ID, LOCK_KIND, LOCK_METHOD, UPDATE_FIRST, cloudId, cloudKey, idKey, isBytes, openEntry, openRecord, refusedAsOpen, sealEntry, sealRecord } from './cloud-lock.js';
import { isCopyKey, copyPrint, recoveryAsLine } from './cloud-key.js';
import { CloudSwitch, KNOWS_LOCK } from './cloud-switch.js';
export { FULL };
const CLOSE_MS = 5000, SPACE_MS = 30 * 60000, MARK_MS = 10 * 60000, STILL_MS = 5 * 60000, TELL_MS = 10 * 60000, SHORT_MS = 15000;
import { development } from './folders.js';

const DEV_CLOUD_OFF = 'This is a development copy of Rex Desk, so cloud backup is off. Start it with REX_DEV_CLOUD=1 to use a cloud database.';
const cloudAllowed = () => !development() || process.env.REX_DEV_CLOUD === '1';

// last: where the next page begins. sure: how far everything is known to be read, which is what a computer remembers.
export const scanned = (rows, read, sure = null) => { const last = read.length ? String(read.at(-1).v) : ''; return Object.assign(rows, { scanned: read.length, last, sure: sure ?? last }); };

// Thrown when something shows that the cloud copy is locked, so the connection starts again as a reader of a locked one.
class LockMet extends Error { constructor(found = null) { super(UPDATE_FIRST); this.found = found; } }
// Written by a clock that is wrong by more than a day: it holds back nothing that is written after it.
const farAhead = v => String(v) > (Date.now() + 86400000).toString(36).padStart(9, '0');
const isRecovery = one => Number.isSafeInteger(one?.n) && one.n > 0 && typeof one.lock === 'string' && one.lock !== '';
const LOCKED_LINE = `${UPDATE_FIRST}. Your changes wait on this computer until then.`;
const UNMARKED_LINE = 'Your cloud copy does not show its lock any more. Nothing is sent, and your changes wait on this computer.';
const OTHER_DESK_LINE = 'Your account has a new desk. This computer still has the old one, only here.';
const AGAIN_LINE = 'Your cloud copy was locked already and now says something else. Nothing is sent, and your changes wait on this computer.';
const HERE_LINE = 'This computer is locking your cloud copy. Your changes wait here until it is done.';
const KEY_LINE = 'This computer cannot open your cloud copy. Your desk is safe here, and nothing is sent.';
const LEFT_OUT = count => `${count} ${count === 1 ? 'entry' : 'entries'} could not be opened and stayed out.`;
// Where changes wait while a desk with a locked copy has no database set.
const AWAY = 'away';
// A value that is not a whole record is marked, so it does not stop the ones around it.
function readValue(text) { let value = null; try { value = JSON.parse(text); } catch {} return value && typeof value === 'object' && !Array.isArray(value) ? { value } : { value: null, damaged: true }; }

export function uploadedOf(pending) {
  let shared = '', chat = '';
  const rows = [], records = [];
  for (const item of pending) {
    // What went to a locked copy was made anew when it was sent, so it says itself what it was.
    if (item.said) { rows.push(...item.said.rows); for (const record of item.said.records) { records.push(record); if (record.v && (!shared || record.v < shared)) shared = record.v; } continue; }
    const args = JSON.parse(item.args);
    if (/^INSERT INTO rex_shared\(/.test(item.sql)) {
      for (let at = 0; at < args.length; at += 7) {
        const [kind, id, value, deleted, v] = args.slice(at, at + 7); if (v && (!shared || String(v) < shared)) shared = String(v);
        let parsed = null; try { parsed = deleted ? null : JSON.parse(value); } catch { continue; }
        records.push({ kind, id, value: parsed, deleted: Boolean(Number(deleted)), v: String(v) });
      }
    }
    else if (/^INSERT INTO rex_chat\(workspace,uid,run_id,kind,/.test(item.sql)) { const [, uid, run_id, kind, visible, value, created_at, v] = args; rows.push({ uid, run_id, kind, visible, value, created_at, v, deleted: 0 }); }
    else if (/^INSERT INTO rex_chat\(workspace,uid,run_id,v,/.test(item.sql)) { const [, uid, run_id, v] = args; rows.push({ uid, run_id, kind: null, visible: null, value: null, created_at: null, v, deleted: 1 }); }
  }
  for (const row of rows) if (row.v && (!chat || row.v < chat)) chat = row.v;
  return { shared, chat, rows, records };
}

const SCHEDULE_KINDS = ['schedmsg', 'schedgone'];
const NOTE_KINDS = ['pin', 'agentnote', 'agentnotehist', 'memnote', 'memversion', 'memcheck'];
// What each computer writes for itself about an agent's work. `node` says which computer wrote it, and only that one sends it back to the cloud.
export const DESK_KINDS = new Set(['notice', 'team-task', 'team-report', 'movesend', 'delivery', 'wait', 'babysit-log', 'tginbox', 'report-state']);
const KEPT_KINDS = [...NOTE_KINDS, 'chatsplit', 'handover', 'aiday', 'widget', 'sidegift', ...DESK_KINDS];
// A wait is saved under its key; its id is what it waits on.
const nameOf = (kind, item) => (kind === 'wait' ? item.key : item.id);
const KEEPS_ITS_OWN = '  ';
// In the data folder of a desk that is only in the cloud so far: nobody works in it before it has arrived.
const BRING = 'bring', RESTORE_FILE = 'turso.restore-pending', CONNECTION_FILE = 'turso.connection', LOCK_FILE = 'turso.locked';
export const bringLater = directory => writeFileSync(path.join(directory, RESTORE_FILE), BRING, { mode: 0o600 });
// A new computer that was let into a locked copy: where that is and its keys, written before the desk is opened here for the first time, so nobody ever works in it before it has arrived.
export function arriveLocked(directory, { workspace, deskKey, url, authToken, copyKey, recovery }) {
  const keep = (name, text) => writeFileSync(path.join(directory, name), text, { mode: 0o600 });
  bringLater(directory); keep(LOCK_FILE, JSON.stringify([{ method: LOCK_METHOD, key: sealText(deskKey, copyKey.toString('base64url')), recovery, workspace }])); keep(CONNECTION_FILE, sealText(deskKey, JSON.stringify({ url, authToken })));
}
// Node's copy gives up with "not an error" (code 0) when the desk writes at the very moment it starts.
async function safetyCopy(db, file, tries = 20) {
  for (;;) try { return await backup(db, file); } catch (error) { if (error.errcode !== 0 || !--tries) throw error; await new Promise(resolve => { setTimeout(resolve, 50); }); }
}
export class TursoSync {
  constructor(store, { clientFactory = createClient, retryMs = 30000, accountFetcher, accountApi, queue, locking } = {}) {
    this.store = store; this.clientFactory = clientFactory; this.retryMs = retryMs; this.state = 'local'; this.error = ''; this.ready = false;
    this.account = new AccountLink(store, { ...(accountFetcher ? { fetcher: accountFetcher } : {}), ...(accountApi ? { base: accountApi } : {}) });
    this.account.onOver = () => this.signInEnded();
    this.connectionFile = path.join(store.directory, CONNECTION_FILE);
    this.marker = path.join(store.directory, 'turso.migrated');
    this.stopFile = path.join(store.directory, 'cloud.stopped');
    this.lockFile = path.join(store.directory, LOCK_FILE);
    this.pendingRestore = path.join(store.directory, RESTORE_FILE);
    this.brings = existsSync(this.pendingRestore) && !existsSync(this.marker) && readFileSync(this.pendingRestore, 'utf8') === BRING;
    const workspaceFile = path.join(store.directory, 'workspace.id');
    if (!existsSync(workspaceFile)) writeFileSync(workspaceFile, randomUUID(), { flag: 'wx', mode: 0o600 });
    this.workspace = readFileSync(workspaceFile, 'utf8').trim();
    this.files = new FileBackup(this);
    this.queue = new UploadQueue(store.db, queue);
    this.switcher = new CloudSwitch(this, locking);
    // While nothing may be sent, no files either.
    const run = this.files.run.bind(this.files); this.files.run = () => (this.shut || this.halted ? Promise.resolve() : run());
    if (existsSync(this.connectionFile) && !cloudAllowed()) this.error = DEV_CLOUD_OFF;
    else if (existsSync(this.connectionFile)) {
      try { this.connection = JSON.parse(store.decrypt(readFileSync(this.connectionFile, 'utf8'))); }
      catch { this.state = 'error'; this.error = 'Database connection cannot be decrypted with this local vault key.'; }
      const place = this.connection && this.placeHere(); if (place) this.putPlace(place);
    }
  }
  get enabled() { return Boolean(this.connection); }
  // The person stopped cloud backup on this computer: nothing but their own turning it on connects it again.
  get stopped() { return !this.enabled && existsSync(this.stopFile); }
  // The copy is locked, and this computer does not have its key.
  get keyless() { return this.enabled && this.error === KEY_LINE; }
  // While the desk is on its way: { line, why, is, by }. What somebody wrote here before it arrives would be gone then.
  get waiting() {
    if (!this.brings || !this.enabled) return null;
    const is = this.keyless ? 'key' : this.error === LOCKED_LINE ? 'update' : this.beingLocked && this.error === this.lockingLine() ? 'locking' : !this.error ? '' : this.away ? 'offline' : 'trouble', by = is === 'locking' ? this.beingLocked.name : '';
    const why = { key: 'This computer cannot open your cloud copy yet. This page waits.', update: `${UPDATE_FIRST}.`, locking: `${by || 'Another computer'} is still locking your cloud copy. Keep it on and online. This page goes on by itself.`, offline: 'This computer is offline. This page goes on by itself.' }[is] || this.error;
    return { line: 'Bringing your desk.', why, ...(is ? { is } : {}), ...(by ? { by } : {}) };
  }
  arrived() { rmSync(this.pendingRestore, { force: true }); if (this.brings) { this.brings = false; this.notify(); } }
  // The cloud copies this computer has seen locked. It never forgets one, whatever the cloud says later.
  get locks() {
    if (!this.seenLocked) { try { this.seenLocked = JSON.parse(readFileSync(this.lockFile, 'utf8')); } catch { this.seenLocked = existsSync(this.lockFile) ? [{ method: LOCK_METHOD }] : []; } }
    return this.seenLocked;
  }
  // The method the copy of this desk is locked with, 0 when it is not. It goes by the desk: another address of its database changes nothing.
  get deskLock() { return this.lockHere?.method || 0; }
  // What this computer knows of the lock of this desk: { method, key: the copy key, locked with the desk key }. The key can be here before the lock was seen.
  get lockHere() { return this.locks.length ? this.locks.find(each => !each.workspace || each.workspace === this.workspace) : undefined; }
  noteLock(change) {
    this.seenLocked = [...this.locks.filter(each => each.workspace && each.workspace !== this.workspace), { method: 0, ...this.lockHere, ...change, workspace: this.workspace }];
    writeFileSync(`${this.lockFile}.tmp`, JSON.stringify(this.seenLocked), { mode: 0o600 }); renameSync(`${this.lockFile}.tmp`, this.lockFile);
  }
  keepCopyKey(copyKey) { this.noteLock({ key: this.store.encrypt(copyKey.toString('base64url')) }); this.keysHere = null; }
  get copyKey() { const { key } = this.lockHere || {}; if (!key) return null; try { return Buffer.from(this.store.decrypt(key), 'base64url'); } catch { return null; } }
  get lock() { return this.enabled ? this.deskLock : 0; }
  // Locked, and on this connection the copy has not shown the entry that says so: it is read, and nothing is sent.
  get shut() { return Boolean(this.lock) && !this.proven; }
  // Makes everything that goes to a locked copy. Null for an open one.
  get writer() {
    if (!this.lock) return null;
    if (this.sealer?.keys !== this.lockKeys || this.sealer.workspace !== this.workspace) this.sealer = new LockedWriter({ store: this.store, workspace: this.workspace, keys: this.lockKeys, here: (...record) => this.textHere(...record), unread: (table, kind, id) => this.unopened?.get(`${table} ${kind} ${id}`) || this.ahead?.get(`${table} ${kind} ${id}`), sitters: agent => this.sittersWith(agent), made: (kind, id) => this.madeHere(kind, id), gone: (kind, id, v) => this.noteGone(kind, [id], v) });
    return this.sealer;
  }
  // The settings of a babysitter up there can be newer than the ones here, so only the words of this agent go.
  async sittersWith(agent) {
    const { rows } = await this.client.execute({ sql: "SELECT kind,id,v,value FROM rex_records WHERE workspace=? AND kind='babysit'", args: [this.workspace] }), out = [];
    for (const row of await this.readRows('rex_records', rows)) { const value = JSON.parse(row.value); if (value.open?.some(event => event.agent === agent)) out.push({ id: row.id, read: row.v, text: JSON.stringify({ ...value, open: value.open.filter(event => event.agent !== agent) }) }); }
    return out;
  }
  // A record as this computer has it now, for the cloud: '' when it is not to be there, null when it is gone.
  textHere(kind, id) {
    const row = this.store.db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind, id); if (!row) return null;
    const value = JSON.parse(row.value); if (this.store.isPrivate(kind, value)) return '';
    return kind === 'babysit' ? JSON.stringify(this.openEvents(value, event => !this.store.privateAgent(event.agent))) : row.value;
  }
  // Where the locked copy is that this desk went to: { url, authToken, from, no, key, recovery, resend }. It stands in the database of the desk, in the same moment
  // as what waits goes over to it, and the files are written from it: it may stop between any two of them.
  placeHere() {
    if (!this.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cloud_place'").get()) return null;
    const row = this.store.db.prepare('SELECT value FROM cloud_place WHERE workspace=?').get(this.workspace); if (!row) return null; try { return JSON.parse(this.store.decrypt(row.value)); } catch { return null; }
  }
  notePlace(place) { this.store.db.exec('CREATE TABLE IF NOT EXISTS cloud_place (workspace TEXT PRIMARY KEY, value TEXT NOT NULL)'); this.store.db.prepare('INSERT INTO cloud_place(workspace,value) VALUES(?,?) ON CONFLICT(workspace) DO UPDATE SET value=excluded.value').run(this.workspace, this.store.encrypt(JSON.stringify(place))); }
  leavePlace(url = '') { const place = this.placeHere(); if (place && place.url !== url) this.store.db.prepare('DELETE FROM cloud_place WHERE workspace=?').run(this.workspace); }
  // had: which copy the sign-in is of. At a start only what it says itself: somebody else may be signed in.
  putPlace({ url, authToken, expiresAt, from, key, recovery }, had = this.account.saved?.url) {
    if (![url, from].includes(this.connection.url)) return;
    const copyKey = Buffer.from(key, 'base64url'), same = isCopyKey(this.copyKey, copyPrint(copyKey));
    if (!same || !this.deskLock) { this.noteLock({ method: LOCK_METHOD, key: this.store.encrypt(key), ...(recovery || !same ? { recovery } : {}) }); this.keysHere = null; }
    if (this.connection.url !== url) this.keepKey(authToken, url);
    if (this.account.signedIn && had === from && from !== url) this.account.save({ token: this.account.saved.token, expiresAt: this.account.saved.expiresAt, user: this.account.saved.user }, { url, expiresAt });
    if (existsSync(this.marker)) writeFileSync(this.marker, JSON.stringify({ url, workspace: this.workspace }), { mode: 0o600 });
  }
  keepKey(authToken, url = this.connection.url) { this.connection = { ...this.connection, url, authToken }; writeFileSync(this.connectionFile, this.store.encrypt(JSON.stringify(this.connection)), { mode: 0o600 }); }
  // Goes over to a locked copy this computer has the key of. Nothing is sent up as a whole for that, except into one that was made anew.
  // token: the sign-in that asked where the copy is. Only that one is noted with the new place, not somebody who signed in meanwhile.
  async moveTo({ url, authToken, no, expiresAt }, copyKey, { recovery = null, seed = true, token = '' } = {}) {
    this.ready = false; await this.opening?.catch(() => {}); await this.flushing; this.ready = false; if (this.closed) return;
    const from = this.connection.url, before = this.placeHere(), known = Number(before?.no || 0), place = { url, authToken, expiresAt, from, no, key: copyKey.toString('base64url'), recovery, resend: Boolean(before?.resend) || (seed && no > 1 && no > known) };
    this.store.transaction(() => { this.notePlace(place); if (from !== url) this.queue.move(from, url); });
    const { saved } = this.account; this.putPlace(place, saved?.url || (token && saved?.token === token ? from : '')); this.pulled = null; this.unopened = null; this.ahead = null; this.sealer = null; this.halted = false; this.proven = false; this.tookLocked = false; this.beingLocked = null; this.away = false;
  }
  // The copy was made anew from another computer: the whole desk goes there once more, entries and removals. The newest of each stays, so nothing old comes back. It stops in between: all of it again at the next start.
  async sendAgain() {
    const names = async (table, column, start) => { const all = new Set(); for (let after = start; ;) { const { rows } = await this.client.execute({ sql: `SELECT ${column} AS name FROM ${table} WHERE workspace=? AND ${column}>? ORDER BY ${column} LIMIT 20000`, args: [this.workspace, after] }); for (const row of rows) all.add(String(row.name)); if (rows.length < 20000) return all; after = rows.at(-1).name; } };
    let part = [], size = 0, until = performance.now() + 12; const { writer } = this, send = async () => { if (part.length) await withLimit(60000, () => this.client.batch(part, 'write')); part = []; size = 0; };
    for (const { kind, id, text, v, known } of this.wholeDesk()) {
      part.push(...writer.onceMore(kind, id, text, v, { known })); size += text?.length || 0; if (part.length >= 200 || size > 1024 * 1024) await send();
      if (performance.now() > until) { await new Promise(resolve => { setImmediate(resolve); }); until = performance.now() + 12; } if (this.closed) return;
    }
    for (const { uid, run_id } of this.chatGoneHere().prepare('SELECT uid,run_id FROM cloud_chat_gone WHERE uid NOT IN (SELECT uid FROM events WHERE uid IS NOT NULL)').all()) { part.push(...writer.writeChat({ uid, run_id, v: this.store.stamp(), node: this.store.nodeId, deleted: 1 }, { rows: [] }).statements); if (part.length >= 200) await send(); if (this.closed) return; }
    await send(); const chats = await names('rex_chat', 'uid', ''), events = await names('rex_events', 'sequence', -1); if (this.closed) return;
    this.store.transaction(() => {
      for (const row of this.store.db.prepare('SELECT * FROM events ORDER BY sequence').all()) { if (!events.has(String(row.sequence))) this.event(row); if (row.uid && !chats.has(row.uid)) this.chatEvent(row); }
      this.notePlace({ ...this.placeHere(), resend: false });
    });
  }
  // The copy is somewhere this computer has no key for.
  async shutOut() {
    this.ready = false; await this.opening?.catch(() => {}); if (this.closed) return; this.ready = false; this.proven = false; this.beingLocked = null;
    this.state = 'error'; this.error = KEY_LINE; this.notify();
  }
  async putRecovery(next) {
    this.noteLock({ recovery: next }); const { mark } = await this.lockUpThere(); if (!mark) throw new Error(UNMARKED_LINE);
    await this.keepRecovery(mark, { quiet: true }); return (await this.lockUpThere()).mark?.value.recovery?.lock === next.lock;
  }
  // The open copy stands still while a locked one is made from it.
  get standsStill() { return !this.lock && Boolean(this.beingLocked || this.switcher.job); }
  lockingLine() { return this.switcher.job && !this.switcher.job.given ? HERE_LINE : `${this.beingLocked?.name || 'Another computer'} is locking your cloud copy. Your changes wait here until it is done.`; }
  rememberLock(method) {
    if (method > this.deskLock) this.noteLock({ method });
  }
  // How the cloud copy is locked. method: proven by an entry that opens with the key of this desk, and kept for good.
  // stop: the line that says why nothing is read or sent for now; it is not kept, and the next look asks again. Neither: the copy is open.
  async lockUpThere() {
    const ask = (sql, args = [this.workspace]) => this.client.execute({ sql, args }).then(found => found.rows, error => { if (/no such (column|table)/i.test(String(error?.message))) return []; throw error; });
    const hint = (await ask('SELECT lock FROM rex_workspaces WHERE workspace=?'))[0]?.lock ?? 0;
    this.beingLocked = null;
    if (Number(hint) === BEING_LOCKED) {
      if (this.deskLock) return { stop: AGAIN_LINE };
      const [row] = await ask('SELECT * FROM rex_workspaces WHERE workspace=?'), [who] = await ask('SELECT name FROM rex_presence WHERE node=?', [row?.lock_by ?? '']);
      this.beingLocked = { lock_id: row?.lock_id ?? null, lock_by: row?.lock_by ?? null, lock_at: row?.lock_at ?? null, name: String(who?.name || '') }; return { stop: this.lockingLine() };
    }
    if (hint && Number(hint) !== LOCK_METHOD) return { stop: LOCKED_LINE };
    // Without the copy key this computer can only see that there is a lock.
    const keys = this.lockKeys, [mark] = keys ? await ask('SELECT kind,id,v,value FROM rex_records WHERE workspace=? AND kind=? AND id=?', [this.workspace, LOCK_KIND, this.nameUpThere(LOCK_KIND, LOCK_ID)]) : [];
    const opened = mark && this.openRow('rex_records', mark), said = Number(readValue(opened?.value).value?.method); if (opened && !farAhead(mark.v)) this.store.sawStamp(mark.v);
    let method = Number.isInteger(said) && said > 0 ? said : 0, bytes = Boolean(hint);
    if (!keys) bytes ||= (await ask('SELECT 1 FROM rex_records WHERE workspace=? AND kind=? LIMIT 1', [this.workspace, LOCK_KIND])).length > 0;
    if (!method && !this.lock) {
      const rows = await ask("SELECT kind,id,v,value FROM rex_records WHERE workspace=? AND typeof(value)='blob' LIMIT 20"); bytes ||= rows.length > 0;
      if (rows.some(row => this.openRow('rex_records', row))) method = LOCK_METHOD;
      for (const [table, column] of [['rex_shared', 'value'], ['rex_chat', 'value'], ['rex_events', 'value'], ['rex_presence', 'agents']]) bytes ||= (await ask(`SELECT 1 FROM ${table} WHERE workspace=? AND typeof(${column})='blob' LIMIT 1`)).length > 0;
    }
    // Another desk took the place of this one: nothing of the two may mix. A copy with one locked desk in it is for that desk alone.
    if (!method) {
      const desks = this.lock ? await ask('SELECT workspace,1 AS lock FROM rex_workspaces', []) : await ask('SELECT workspace,lock FROM rex_workspaces', []), own = desks.some(row => row.workspace === this.workspace);
      if (!(this.lock && own) && desks.some(row => row.workspace !== this.workspace && row.lock !== null)) return { stop: OTHER_DESK_LINE };
    }
    if (!keys && (bytes || this.lock)) return { stop: KEY_LINE };
    const proven = said === LOCK_METHOD && this.lock <= LOCK_METHOD; method = Math.max(method, this.lock);
    if (method) return { method, proven, ...(proven ? { mark: { v: String(mark.v), value: readValue(opened.value).value } } : {}), ...(method === LOCK_METHOD ? {} : { stop: LOCKED_LINE }) };
    return bytes ? { stop: KEY_LINE } : {};
  }
  // The lock of the recovery key stands in the entry that says the copy is locked, with a number. The highest one a computer has seen counts:
  // an older one is put right, and so is the line of the desk, where a new computer looks for it.
  async keepRecovery({ v, value }, { quiet = false } = {}) {
    if (value.at && this.lockHere?.since !== value.at) this.noteLock({ since: value.at });
    const known = this.lockHere?.recovery, there = isRecovery(value.recovery) ? value.recovery : null, place = [this.workspace, LOCK_KIND, this.nameUpThere(LOCK_KIND, LOCK_ID)]; let right = there, at = v;
    if (known && !(there?.n >= known.n)) {
      right = known; at = this.store.stamp();
      const entry = sealRecord(this.lockKeys, 'rex_records', this.workspace, { kind: LOCK_KIND, id: LOCK_ID, v: at }, JSON.stringify({ ...value, recovery: known }));
      if (!(await this.client.execute({ sql: 'UPDATE rex_records SET value=?,v=? WHERE workspace=? AND kind=? AND id=? AND v=? RETURNING v', args: [entry, at, ...place, v] })).rows.length) return;
    } else if (there && (there.n !== known?.n || there.lock !== known.lock)) this.noteLock({ recovery: { n: there.n, at: there.at, lock: there.lock } });
    if (!right) return;
    const line = recoveryAsLine(right), [row] = (await this.client.execute({ sql: 'SELECT kdf,sealed_key,lock FROM rex_workspaces WHERE workspace=?', args: [this.workspace] })).rows, same = row?.kdf === line.kdf && row.sealed_key === line.sealedKey;
    if (same && Number(row.lock) === LOCK_METHOD) return;
    // Only while the entry is the one that was read: a new recovery key changes both at once.
    const put = await this.client.execute({ sql: `INSERT INTO rex_workspaces(workspace,name,kdf,sealed_key,updated_at,lock) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM rex_records WHERE workspace=? AND kind=? AND id=? AND v=?)
      ON CONFLICT(workspace) DO UPDATE SET kdf=excluded.kdf,sealed_key=excluded.sealed_key,updated_at=excluded.updated_at,lock=excluded.lock WHERE kdf<>excluded.kdf OR sealed_key<>excluded.sealed_key OR lock IS NOT excluded.lock RETURNING workspace`,
    args: [this.workspace, this.store.auth?.name || '', line.kdf, line.sealedKey, new Date().toISOString(), LOCK_METHOD, ...place, at] });
    if (same || quiet || !put.rows.length || Date.now() - (this.store.get('meta', 'cloud-key-told')?.at || 0) < 24 * 3600000) return;
    this.store.put('meta', 'cloud-key-told', { at: Date.now() }); this.onRepaired?.('Your recovery key was damaged in the cloud. This computer repaired it.');
  }
  // Null while this computer does not have the copy key.
  get lockKeys() { if (!this.keysHere) { const { copyKey } = this; if (copyKey) this.keysHere = { entry: cloudKey(copyKey), id: idKey(copyKey) }; } return this.keysHere || null; }
  nameUpThere(kind, id) { return cloudId(this.lockKeys.id, kind, id); }
  // What changes in an entry when it is opened: its text, and for a record its real id. Null when it does not open.
  openRow(table, row) {
    if (!this.lockKeys) return null;
    if (table === 'rex_records' || table === 'rex_shared') return openRecord(this.lockKeys, table, this.workspace, row);
    const value = openEntry(this.lockKeys.entry, table, this.workspace, row, table === 'rex_presence' ? row.agents : row.value); return value === null ? null : { value };
  }
  // Something up there is locked: nothing goes up any more until the copy was looked at again.
  haltForLock() { this.halted = true; if (this.ready) { this.ready = false; void this.open(); } }
  // Rows of a locked copy with their text; what does not open is left out and counted. Rows of any other copy as they are.
  async readRows(table, rows) {
    if (!this.lock) { if (rows.some(row => isBytes(row.value))) { this.haltForLock(); throw new LockMet(); } return rows; }
    const shut = this.unopened ||= new Map(), ahead = this.ahead ||= new Map(), before = shut.size, out = []; let more = 0;
    for (const row of rows) {
      const name = `${table} ${row.id === undefined ? '' : row.kind} ${row.id ?? row.uid ?? row.sequence}`, opened = this.openRow(table, row), v = String(row.v ?? '');
      // A change made here has to be newer than all that was read, also of a kind without a stamp of its own.
      if (opened) { shut.delete(name); if (farAhead(v)) ahead.set(name, { v, head: headOf(row.value) }); else { ahead.delete(name); this.store.sawStamp(v); } out.push({ ...row, ...opened }); } else { if (shut.get(name)?.v !== v) more += 1; shut.set(name, { v, head: headOf(row.value) }); }
    }
    if (more) this.queue.log(`${new Date().toISOString()} Cloud copy: ${LEFT_OUT(more)}`);
    if (shut.size !== before && this.ready && !this.halted) { this.error = this.lockedLine(); this.notify(); }
    return out;
  }
  lockedLine() { const count = this.unopened?.size || 0; return [this.shut ? UNMARKED_LINE : '', count ? LEFT_OUT(count) : ''].filter(Boolean).join(' '); }
  // The newest version of each entry of a locked copy this computer has read, so an older one that is put back is not taken in. Only a computer with a locked copy has the table.
  notOlder(rows, note = () => true) {
    if (!rows.length) return rows;
    const db = this.store.db; this.seenHere();
    const read = db.prepare('SELECT v,gone FROM cloud_seen WHERE kind=? AND id=?'), write = db.prepare('INSERT INTO cloud_seen(kind,id,v,gone) VALUES(?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET v=excluded.v,gone=excluded.gone WHERE excluded.v>cloud_seen.v'), drop = db.prepare('DELETE FROM cloud_seen WHERE kind=? AND id=?'), out = [];
    // Said once for each, and not when the newer one is here: the two tables up there are not written in the same moment.
    const told = this.olderTold ||= new Set(); let count = 0; const said = (row, v) => { const name = `${row.kind} ${row.id} ${v}`; if (told.has(name) || String(this.store.get(row.kind, row.id)?._v || '') > v) return; told.add(name); count += 1; };
    this.store.transaction(() => { for (const row of rows) { const v = String(row.v || ''); const last = read.get(row.kind, row.id); let seen = last?.v; if (seen !== undefined && v < seen && farAhead(seen)) { drop.run(row.kind, row.id); seen = undefined; } if (seen !== undefined && v < seen) { if (last.gone !== 2) said(row, v); continue; } out.push(row); if (v !== seen && note(row)) write.run(row.kind, row.id, v, Number(row.deleted) ? 1 : 0); } });
    if (count) this.queue.log(`${new Date().toISOString()} Cloud copy: ${count} ${count === 1 ? 'entry was' : 'entries were'} older than what this computer has read before and stayed out.`);
    return out;
  }
  // gone: the newest that is known of the entry is its removal, read up there (1) or made here (2). What is only missing on this computer is none.
  seenHere() {
    if (!this.seenTable) { this.store.db.exec('CREATE TABLE IF NOT EXISTS cloud_seen (kind TEXT NOT NULL, id TEXT NOT NULL, v TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind,id)) WITHOUT ROWID'); this.seenTable = true; }
    return this.store.db;
  }
  noteGone(kind, ids, version = '') { if (!this.deskLock) return; const write = this.seenHere().prepare('INSERT INTO cloud_seen(kind,id,v,gone) VALUES(?,?,?,2) ON CONFLICT(kind,id) DO UPDATE SET v=excluded.v,gone=2 WHERE excluded.v>=cloud_seen.v'); for (const id of ids) write.run(kind, id, version || this.store.stamp()); }
  // A record made or changed here. One of a kind without a stamp of its own gets its version here, and goes up with the same one.
  noteBack(kind, id, version, { add = false } = {}) {
    if (!this.deskLock) return; if (version || add) { this.seenHere().prepare('UPDATE cloud_seen SET gone=0,v=? WHERE kind=? AND id=? AND gone>0').run(version || this.store.stamp(), kind, id); return; }
    this.sawSeen(kind, id); this.seenHere().prepare('INSERT INTO cloud_seen(kind,id,v,gone) VALUES(?,?,?,0) ON CONFLICT(kind,id) DO UPDATE SET v=excluded.v,gone=0').run(kind, id, this.store.stamp());
  }
  seenOf(kind, id) { return this.seenHere().prepare('SELECT v,gone FROM cloud_seen WHERE kind=? AND id=?').get(kind, id); }
  // Later than what was read of it, also when that was before the last start. One from a clock far ahead does not count.
  sawSeen(kind, id) { const v = this.seenOf(kind, id)?.v || ''; if (v && !farAhead(v)) this.store.sawStamp(v); }
  // The version a change made here was given, '' when there is none.
  madeHere(kind, id) { const seen = this.seenOf(kind, id); return seen && !seen.gone && String(seen.v).endsWith(`.${this.store.nodeId}`) ? seen.v : ''; }
  // A message removed here, for a copy that is made anew.
  noteChatGone(uid, runId) { if (this.deskLock) this.chatGoneHere().prepare('INSERT OR IGNORE INTO cloud_chat_gone(uid,run_id) VALUES(?,?)').run(uid, runId); }
  chatGoneHere() { if (!this.goneTable) { this.store.db.exec('CREATE TABLE IF NOT EXISTS cloud_chat_gone (uid TEXT PRIMARY KEY, run_id TEXT NOT NULL) WITHOUT ROWID'); this.goneTable = true; } return this.store.db; }
  // The whole desk as it goes into a copy that was made anew: { kind, id, text, v, known }, each with the version it has here. known: false when it has none.
  *wholeDesk({ others = false } = {}) {
    const db = this.seenHere(), seen = db.prepare('SELECT v,gone FROM cloud_seen WHERE kind=? AND id=?');
    for (const { kind, id } of db.prepare('SELECT kind,id FROM records').all()) { const one = this.entryHere(kind, id, seen, others); if (one) yield one; }
    for (const { kind, id, v } of this.removalsHere()) yield { kind, id, text: null, v, known: true };
  }
  entryHere(kind, id, seen, others) {
    const text = this.textHere(kind, id); if (!text) return null; const value = JSON.parse(text), last = seen.get(kind, id), own = String(value?._v || ''); if (!others && this.theirs(kind, value)) return null;
    if (last?.gone && last.v >= own) return null; const v = own || (last && !farAhead(last.v) ? last.v : ''); return { kind, id, text, v: v || this.store.stamp(), known: Boolean(v) };
  }
  removalsHere() {
    const own = this.store.db.prepare('SELECT value FROM records WHERE kind=? AND id=?');
    return this.seenHere().prepare("SELECT kind,id,v FROM cloud_seen WHERE gone>0 AND kind NOT IN ('rex_chat',?)").all(LOCK_KIND).filter(({ kind, id, v }) => { const here = own.get(kind, id); return !here || v >= String(JSON.parse(here.value)?._v || ''); });
  }
  // Before a new copy is made: what still opens in the one up there is read once more, entries and removals. Gives the removed messages.
  async lastLook() {
    const messages = []; if (!this.lock || !this.lockKeys || !this.client) return messages;
    const part = async work => { try { await work(); } catch (error) { if (this.closed) throw error; this.queue.log(`${new Date().toISOString()} Cloud copy: a part of it could not be read before the new one is made (${this.redact(String(error?.message || error))})`); } };
    const removed = async (table, columns, take) => { for (let after = ''; ;) { const { rows } = await this.client.execute({ sql: `SELECT ${columns} FROM ${table} WHERE workspace=? AND deleted=1 AND v>? ORDER BY v LIMIT 1000`, args: [this.workspace, after] }); take(await this.readRows(table, rows)); if (rows.length < 1000) return; after = String(rows.at(-1).v); } };
    await part(() => this.pullLocked()); await part(() => removed('rex_shared', 'kind,id,value,deleted,v,node', rows => this.notOlder(rows)));
    await part(() => removed('rex_chat', 'uid,run_id,kind,visible,value,created_at,v,node,deleted', rows => messages.push(...rows))); return messages;
  }
  // Goes on with a locked copy: what waits goes up locked, once the copy has shown that it is the locked one of this desk. Else it is only read. False when it is not a locked one.
  async readLocked(error) {
    if (!this.lock && !this.halted && !(error instanceof LockMet) && !refusedAsOpen(error)) return false;
    try {
      // Whatever it says, a new computer still has its desk to bring back, also after a restart.
      let pending = existsSync(this.pendingRestore); const restore = (this.store.fresh || pending) && !existsSync(this.marker);
      if (restore && !pending) { writeFileSync(this.pendingRestore, new Date().toISOString(), { mode: 0o600 }); pending = true; }
      const found = error?.found || await this.lockUpThere(); if (this.closed) return true;
      if (found.method) this.rememberLock(found.method);
      this.markAt = Date.now(); this.proven = Boolean(found.proven); this.halted = Boolean(found.stop); if (!found.method && !found.stop) return false;
      if (!found.stop) {
        if (restore) { await this.restoreIfAvailable(); if (this.closed) return true; this.arrived(); }
        else if (this.shut && !this.tookLocked) { await this.pullLocked(); this.tookLocked = true; }
        if (this.closed) return true;
        // Everything here came from that copy or waits in the queue: it is never sent up as a whole.
        writeFileSync(this.marker, JSON.stringify({ url: this.connection.url, workspace: this.workspace }), { mode: 0o600 });
        const back = this.restoring; this.restoring = false; if (back) void this.files.restoreMissing().then(result => { this.files.lastRestored = result.restored; if (result.restored) this.notify(); }, problem => { this.files.error = String(problem.message || problem); }).finally(() => { void this.files.run(); });
        this.lastSyncedAt = new Date().toISOString();
        if (found.mark) await this.keepRecovery(found.mark).catch(problem => this.queue.log(`${new Date().toISOString()} Cloud copy: the lock of the recovery key could not be looked after: ${this.redact(String(problem.message || problem))}`));
        if (this.closed) return true;
        if (!this.shut) { if (this.placeHere()?.resend) { await this.sendAgain(); if (this.closed) return true; } this.ready = true; this.error = this.lockedLine(); await this.flush(); if (!this.closed && !back) void this.files.run(); return true; }
      }
      this.ready = !found.stop; this.state = 'error'; this.error = found.stop || this.lockedLine(); this.notify();
    } catch (problem) {
      if (this.closed) return true; this.ready = false; this.fail(problem);
      // A copy from before the lock does not even have the places a locked one is read from.
      if (this.shut && /no such (column|table)/i.test(String(problem?.message))) { this.state = 'error'; this.error = this.lockedLine(); this.notify(); }
    }
    return true;
  }
  // What was removed here many at once and still waits, by name, with the version it takes away. Those share one line, so the lines are read once for all of them.
  removedTogether() {
    const gone = new Map(), note = (kind, id, v) => { const name = `${kind}\u0000${id}`; if (!(gone.get(name) > v)) gone.set(name, v); };
    for (const row of this.queue.get("SELECT o.sql, o.args FROM cloud_queue q JOIN cloud_outbox o ON o.sequence=q.sequence WHERE q.destination=? AND q.lane IN ('shared','records') AND q.kind='delete'").all(this.connection.url)) {
      const args = JSON.parse(row.args);
      if (/^INSERT INTO rex_shared\(/.test(row.sql)) for (let at = 0; at < args.length; at += 7) note(args[at], args[at + 1], String(args[at + 4]));
      else if (/^DELETE FROM rex_records WHERE workspace=\? AND kind=\? AND id IN /.test(row.sql)) for (const id of args.slice(2)) if (!isShared(args[1], id)) note(args[1], id, '');
    }
    return gone;
  }
  // Is a change of this still waiting here? What the cloud has is older then. Only a removal says which version it takes away.
  waitsHere(kind, id, v, together) {
    const line = this.queue.get('SELECT v FROM cloud_queue WHERE destination=? AND mark=?'), url = this.connection.url, gone = together.get(`${kind}\u0000${id}`);
    if (!isShared(kind, id)) return gone !== undefined || Boolean(line.get(url, markOf('DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?', [this.workspace, kind, id]).mark));
    if (this.store.get(kind, id)) return false; // The newer stamp wins.
    return String(line.get(url, markOf(SHARED_UP, [kind, id]).mark)?.v || '') >= String(v || ' ') || (gone !== undefined && gone >= String(v || ''));
  }
  // What is newer in a locked copy comes in. Nothing here is removed because it is missing there: it may be what waits here.
  async pullLocked() {
    const read = await this.cloudRecords(); await this.queue.tidy(() => this.closed); if (this.closed || !read.length) return;
    const together = this.removedTogether();
    // What was read of a record without a stamp is not its version here while a change made here still waits.
    const remote = this.notOlder(read, row => { const { value } = readValue(row.value); return Boolean(value?._v) || !this.waitsHere(row.kind, row.id, undefined, together); });
    const db = this.store.db, key = row => `${row.kind}\u0000${row.id}`, local = new Map(this.store.everyRecord().map(row => [key(row), row]));
    const out = new Set([...this.store.list('cloudkept').map(item => item.id), ...this.store.privateOwners()]), schedules = []; let stopped = [];
    this.store.transaction(() => {
      const put = db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value');
      for (const row of remote) {
        const here = local.get(key(row)), value = readValue(row.value).value;
        if (!value || here?.value === row.value || (row.kind === 'peers' && row.id === 'main') || row.kind === 'cloudkept') continue;
        if (this.store.isPrivate(row.kind, value) || this.store.agentsOf(row.kind, value).some(id => out.has(id)) || this.waitsHere(row.kind, row.id, value._v, together)) continue;
        if (row.kind === 'schedmsg') { schedules.push(row); continue; }
        if (isShared(row.kind, row.id)) { this.store.applyRemote(row.kind, row.id, value); continue; }
        const run = row.kind === 'run' && ['running', 'queued', 'waiting', 'starting', 'verifying'].includes(value.state);
        put.run(row.kind, row.id, run ? JSON.stringify({ ...value, state: 'interrupted', error: 'Opened on another computer. Resume this run explicitly.' }) : row.kind === 'babysit' ? this.withHeardHere(row, here, out) : row.value);
      }
      this.store.privateAgents = null; this.store.rewritten(); stopped = this.takeSchedules(schedules, local);
    });
    this.store.rewritten(); if (stopped.length) this.onSchedulesOff?.(stopped);
    this.store.token = this.store.decrypt(this.store.get('secret', 'mcp-token')); this.notify();
  }
  status() {
    return { configured: this.enabled, url: this.connection?.url || '', state: this.state, error: this.error,
      pending: this.enabled ? this.queue.count(this.connection.url) : 0, stuck: this.enabled ? this.queue.stuck(this.connection.url) : 0, still: this.still(), ...(this.switcher.state ? { locking: this.switcher.state } : {}), ...(this.lock ? { unopened: this.unopened?.size || 0 } : {}), ...this.lockShown(),
      account: this.account.summary(), accountNote: this.account.ended || '',
      lastSyncedAt: this.lastSyncedAt || '', workspace: this.workspace, parts: this.parts(), files: { error: this.files.error || '', restored: this.files.lastRestored || 0, full: Boolean(this.files.full) }, space: this.space || null };
  }
  // For the page in Settings: is the lock offered, is it on, and since when. Nothing at all while it is neither.
  lockShown() { const on = Boolean(this.lock); return on || this.offersLock?.() ? { lock: { on, offered: this.switcher.offered && this.account.signedIn && this.account.saved?.url === this.connection?.url, since: on ? this.lockHere?.since || '' : '', ...(this.switcher.stoppedBy ? { stopped: this.switcher.stoppedBy } : {}) } } : {}; }
  // Whole minutes since a waiting change last went up; 0 while nothing waits or it has only been a moment.
  still() { const ms = this.enabled && !this.shut && !this.halted && this.queue.since ? Date.now() - this.queue.since : 0; return ms >= STILL_MS ? Math.floor(ms / 60000) : 0; }
  // Uploads that do not move are told in the chat, at most once a day. Being without internet is not worth a message.
  tellStill() {
    if (this.shut || this.halted || this.still() * 60000 < TELL_MS || this.away || this.state === 'full' || Date.now() - (this.store.get('meta', 'cloud-still-told')?.at || 0) < 24 * 3600000) return;
    const told = { minutes: this.still(), waiting: this.queue.count(this.connection.url) };
    this.store.put('meta', 'cloud-still-told', { at: Date.now() }); this.onSpace?.('still', told);
  }
  // Do changes wait here for a cloud copy? Those of a desk with a locked one also while no database is set: they are not sent up as a whole later.
  get keeps() { return this.enabled || Boolean(this.deskLock); }
  enqueue(sql, args) {
    if (!this.keeps) return;
    this.queue.add(this.connection?.url || AWAY, sql, args);
  }
  shared(kind, id, value, deleted = false, version = '') {
    if (!isShared(kind, id) || !value?._v && !deleted) return;
    this.sendShared(kind, id, value, deleted, version);
  }
  // The same for a record that is not shared, so a computer that was off learns that it was removed on purpose.
  noteRemoval(kind, id, version = '') { this.sendShared(kind, id, null, true, version); }
  sendShared(kind, id, value, deleted, version) {
    this.enqueue(SHARED_UP,
      [kind, id, deleted ? '' : JSON.stringify(value), deleted ? 1 : 0, deleted ? version || this.store.stamp() : value._v, this.store.nodeId, this.workspace]);
  }
  // The names of the other computers, on or off, whose version would take what is missing in the cloud (KEPT_KINDS) as removed. Two spaces in front of the agents say that it does not:
  // it stays when that computer closes, goes when an older version writes the line, and no version minds it.
  async olderComputers() {
    if (!this.ready || this.closed || this.shut) return null;
    if (this.lock) return []; // An older version writes nothing into a locked copy.
    const { rows } = await this.client.execute({ sql: 'SELECT name,agents FROM rex_presence WHERE node != ? AND (workspace = ? OR workspace IS NULL)', args: [this.store.nodeId, this.workspace] });
    return rows.filter(row => !String(row.agents).startsWith(KEEPS_ITS_OWN)).map(row => String(row.name || ''));
  }
  async presence(name, agents, { read = true } = {}) {
    if (!this.ready || this.closed) return null;
    if (this.shut) return read ? this.readPresence() : [];
    if (this.lock) return this.writePresenceLocked(name, agents, read);
    try { return await this.writePresence(name, agents, read); } catch (error) { if (refusedAsOpen(error)) this.haltForLock(); throw error; }
  }
  // The names of the computer and what its agents do are locked together, in one entry.
  async writePresenceLocked(name, agents, read) {
    const row = (await this.client.execute({ sql: 'SELECT node,at,agents FROM rex_presence WHERE node=?', args: [this.store.nodeId] })).rows[0], own = readValue(row && this.openRow('rex_presence', row)?.value).value;
    if (own?.host && own.host !== os.hostname() && Date.now() - Number(row.at) < 7 * 86400000 && os.hostname() > own.host) this.store.reidentify();
    const { nodeId } = this.store, entry = sealEntry(this.lockKeys.entry, 'rex_presence', this.workspace, { node: nodeId }, JSON.stringify({ name, host: os.hostname(), agents }));
    await this.client.execute({ sql: "INSERT INTO rex_presence(node,name,at,agents,host,workspace) VALUES(?,'',?,?,NULL,?) ON CONFLICT(node) DO UPDATE SET name=excluded.name,at=excluded.at,agents=excluded.agents,host=excluded.host,workspace=excluded.workspace", args: [nodeId, Date.now(), entry, this.workspace] });
    return read ? this.readPresence() : [];
  }
  async writePresence(name, agents, read) {
    const own = (await this.client.execute({ sql: 'SELECT host,at FROM rex_presence WHERE node=?', args: [this.store.nodeId] })).rows[0];
    if (own?.host && own.host !== os.hostname() && Date.now() - Number(own.at) < 7 * 86400000 && os.hostname() > own.host) this.store.reidentify();
    await this.client.execute({ sql: 'INSERT INTO rex_presence(node,name,at,agents,host,workspace) VALUES(?,?,?,?,?,?) ON CONFLICT(node) DO UPDATE SET name=excluded.name,at=excluded.at,agents=excluded.agents,host=excluded.host,workspace=excluded.workspace', args: [this.store.nodeId, name, Date.now(), `${this.offersLock?.() ? KNOWS_LOCK : KEEPS_ITS_OWN}${JSON.stringify(agents)}`, os.hostname(), this.workspace] });
    if (!read) return [];
    const result = await this.client.execute({ sql: 'SELECT node,name,at,agents FROM rex_presence WHERE node != ? AND workspace = ?', args: [this.store.nodeId, this.workspace] });
    if (!this.lock && result.rows.some(row => isBytes(row.agents))) { this.haltForLock(); throw new LockMet(); }
    return result.rows.map(row => ({ node: row.node, name: row.name, at: Number(row.at), agents: JSON.parse(row.agents || '{}') }));
  }
  async readPresence() {
    if (!this.ready || this.closed) return null;
    const result = await this.client.execute({ sql: 'SELECT node,name,at,agents FROM rex_presence WHERE node != ? AND workspace = ?', args: [this.store.nodeId, this.workspace] });
    if (!this.lock && result.rows.some(row => isBytes(row.agents))) { this.haltForLock(); throw new LockMet(); }
    // The name of the computer is locked together with what its agents do.
    if (this.lock) return result.rows.flatMap(row => { const { value } = readValue(this.openRow('rex_presence', row)?.value); return value ? [{ node: row.node, name: String(value.name || ''), at: Number(row.at), agents: value.agents || {} }] : []; });
    return result.rows.map(row => ({ node: row.node, name: row.name, at: Number(row.at), agents: JSON.parse(row.agents || '{}') }));
  }
  async pullShared(since, limit = 400) {
    if (!this.ready || this.closed) return null;
    const all = await this.client.execute({ sql: 'SELECT kind,id,deleted,v,node FROM rex_shared WHERE v > ? AND workspace = ? ORDER BY v LIMIT ?', args: [since, this.workspace, limit] });
    const heads = { rows: all.rows.filter(row => row.node !== this.store.nodeId) };
    if (this.lock) return this.pullSharedLocked(all.rows.filter(row => row.node !== this.store.nodeId || this.notMine(row.v)), all.rows);
    const seen = this.pulled ||= new Map(), key = row => `${row.kind}\u001f${row.id}`;
    if (seen.size > 50000) seen.clear();
    const wanted = heads.rows.filter(row => !Number(row.deleted) && seen.get(key(row)) !== row.v);
    const values = new Map();
    if (wanted.length) {
      const found = await this.client.execute({ sql: `SELECT kind,id,value,v FROM rex_shared WHERE (kind,id) IN (VALUES ${wanted.map(() => '(?,?)').join(',')}) AND +workspace = ?`, args: [...wanted.flatMap(row => [row.kind, row.id]), this.workspace] });
      for (const row of await this.readRows('rex_shared', found.rows)) values.set(key(row), row);
    }
    return scanned(heads.rows.map(row => {
      const deleted = Boolean(Number(row.deleted)), full = values.get(key(row));
      return { kind: row.kind, id: row.id, deleted, ...(deleted || !full ? { value: null } : readValue(full.value)), v: row.v, ...(full || deleted ? { read: full ? full.v : row.v } : {}) };
    }), all.rows);
  }
  // Later than every stamp this computer can have made: an entry in its name that it did not write. It is read like one of another computer.
  notMine(v) { return String(v) > `${Math.max(Date.now(), this.store.stampAt || 0).toString(36).padStart(9, '0')}.zzzz`; }
  // In a locked copy a removal is locked like any other entry, so its value is read too.
  async pullSharedLocked(heads, scan) {
    const seen = this.pulled ||= new Map(), key = row => `${row.kind}\u001f${row.id}`, wanted = heads.filter(row => seen.get(key(row)) !== row.v), values = new Map(), together = this.removedTogether();
    if (seen.size > 50000) seen.clear();
    if (wanted.length) {
      const found = await this.client.execute({ sql: `SELECT kind,id,value,deleted,v FROM rex_shared WHERE (kind,id) IN (VALUES ${wanted.map(() => '(?,?)').join(',')}) AND +workspace = ?`, args: [...wanted.flatMap(row => [row.kind, row.id]), this.workspace] });
      const opened = await this.readRows('rex_shared', found.rows.map(row => ({ ...row, up: key(row) })));
      // A removal of a kind that is not shared counts only at the next start (lockedRemovals), and the record can have been made again since.
      const live = row => SHARED.has(row.kind) || row.kind === 'artifact'; for (const row of [...this.notOlder(opened.filter(live)), ...opened.filter(row => !live(row))]) values.set(row.up, row);
    }
    // An entry that does not open says nothing, its version neither: the next look begins where the last one that opened stands.
    const gone = new Set(wanted.filter(row => !values.has(key(row))).map(key));
    return scanned(heads.filter(row => !gone.has(key(row))).flatMap(row => {
      const full = values.get(key(row)), deleted = Boolean(Number((full || row).deleted)); if (!full) return deleted ? [] : [{ kind: row.kind, id: row.id, deleted, value: null, v: row.v }];
      return this.waitsHere(full.kind, full.id, full.v, together) ? [] : [{ kind: full.kind, id: full.id, deleted, ...(deleted ? { value: null } : readValue(full.value)), v: full.v, read: full.v }];
    }), scan, this.sureOf(scan, row => !gone.has(key(row))));
  }
  // The newest version among those that opened. One of this computer itself counts when it is not from later than now.
  sureOf(scan, opened) { const now = Date.now().toString(36).padStart(9, '0'); return scan.reduce((top, row) => (String(row.v) > top && (row.node === this.store.nodeId ? String(row.v).slice(0, 9) <= now : opened(row)) ? String(row.v) : top), ''); }
  // Rows count as read only once they are saved here: until then the next look brings their values again.
  tookIn(rows) { const seen = this.pulled ||= new Map(); for (const row of rows) if (row.read) seen.set(`${row.kind}\u001f${this.lock ? this.nameUpThere(row.kind, row.id) : row.id}`, row.read); }
  // Commands sent to this computer since a stamp, read whatever the shared cursor says: one uploaded late is still found.
  async pullCommands(since, limit = 500) {
    if (!this.ready || this.closed) return null;
    const result = await this.client.execute({ sql: "SELECT kind,id,value,v FROM rex_shared WHERE workspace = ? AND v > ? AND kind = 'peercmd' AND deleted = 0 AND node != ? ORDER BY v LIMIT ?", args: [this.workspace, since, this.store.nodeId, limit] });
    return (await this.readRows('rex_shared', result.rows)).map(row => ({ kind: row.kind, id: row.id, deleted: false, ...readValue(row.value), v: row.v }));
  }
  async claimNumber(kind, id, floor = 1) {
    if (!this.ready || this.closed || !this.client || this.shut) return null;
    const name = this.lock ? this.nameUpThere(kind, id) : id;
    const top = await this.client.execute({ sql: 'SELECT max(number) AS top FROM rex_numbers WHERE workspace=? AND kind=?', args: [this.workspace, kind] });
    let number = Math.max(Number(top.rows[0]?.top || 0) + 1, Number(floor) || 1);
    for (let attempt = 0; attempt < 25; attempt++, number++) {
      try { await this.client.execute({ sql: 'INSERT INTO rex_numbers(workspace,kind,number,id) VALUES(?,?,?,?)', args: [this.workspace, kind, number, name] }); return number; }
      catch (error) { if (refusedAsOpen(error)) { this.haltForLock(); return null; } if (!/UNIQUE|constraint/i.test(String(error?.message || error))) throw error; }
    }
    return null;
  }
  async claimTaken(kind, items) {
    if (!this.ready || this.closed || !this.client || !items.length || this.shut) return;
    await this.client.batch(items.map(item => ({ sql: 'INSERT OR IGNORE INTO rex_numbers(workspace,kind,number,id) VALUES(?,?,?,?)', args: [this.workspace, kind, item.number, this.lock ? this.nameUpThere(kind, item.id) : item.id] })), 'write');
  }
  async numberOwners(kind) {
    if (!this.ready || this.closed || !this.client) return null;
    const rows = await this.client.execute({ sql: 'SELECT number,id FROM rex_numbers WHERE workspace=? AND kind=?', args: [this.workspace, kind] });
    const known = this.lock ? new Map(this.store.list(kind).map(item => [this.nameUpThere(kind, item.id), item.id])) : null;
    return new Map(rows.rows.map(row => [Number(row.number), known?.get(row.id) ?? String(row.id)]));
  }
  // The settings of a babysitter stay in the cloud. What the agents it watches said goes by their own setting.
  openEvents(value, wanted) { return value.open?.length ? { ...value, open: value.open.filter(wanted) } : value; }
  heardHere(event) { return (event.node || this.store.get('specialist', event.agent)?.node || this.store.nodeId) === this.store.nodeId; }
  // The cloud's copy, with what was heard here from agents that are or were out of the cloud.
  withHeardHere(row, kept, off) {
    const cloud = JSON.parse(row.value), known = new Set((cloud.open || []).map(event => event.id)), mine = (JSON.parse(kept?.value || '{}').open || []).filter(event => off.has(event.agent) && !known.has(event.id) && this.heardHere(event));
    return mine.length ? JSON.stringify({ ...cloud, open: [...(cloud.open || []), ...mine] }) : row.value;
  }
  // add: only when the cloud has none with this name. A record with a stamp goes by its stamp instead.
  // The list of files is only for a locked copy.
  record(kind, id, value, { add = false } = {}) { if (this.store.isPrivate(kind, value) || this.tookFromLocked() || (kind === FILE_KIND && !this.deskLock)) return; this.noteBack(kind, id, value._v, { add }); if (kind === 'babysit') value = this.openEvents(value, event => !this.store.privateAgent(event.agent)); this.shared(kind, id, value); this.enqueue(isShared(kind, id) ? open.newer : add ? open.add : open.record, [this.workspace, kind, id, JSON.stringify(value)]); }
  // A change of one record that still waits to go up stays here while another computer is asked: dropped, or sent after all. One that is on its way is waited for.
  async holdUpload(kind, id) {
    const url = this.enabled && this.connection.url, mark = url && markOf('DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?', [this.workspace, kind, id]).mark; if (!url) return null;
    for (let left = 50; this.queue.onItsWay(url, mark); left--) { if (!left) throw new Error('An earlier change of this is still being saved. Try again in a moment.'); await new Promise(resolve => { setTimeout(resolve, 100); }); }
    const free = this.queue.hold(url, mark); return free && { drop: () => free(true), release: () => { free(false); this.schedule(); } };
  }
  // What came from a locked copy does not wait here to go back there.
  tookFromLocked() { return Boolean(this.store.remote && this.deskLock); }
  remove(kind, id, version = '') { if (this.tookFromLocked()) return; this.noteGone(kind, [id], version); this.shared(kind, id, null, true, version); this.enqueue(DROP_RECORD, [this.workspace, kind, id]); }
  // One statement for up to 100 removed records instead of two for each.
  removeMany(kind, ids) {
    this.noteGone(kind, ids);
    for (let at = 0; at < ids.length; at += 100) {
      const part = ids.slice(at, at + 100), sent = part.filter(id => isShared(kind, id));
      if (sent.length) this.enqueue(open.shared(sent.length), sent.flatMap(id => [kind, id, '', 1, this.store.stamp(), this.store.nodeId, this.workspace]));
      this.enqueue(open.dropRecords(part), [this.workspace, kind, ...part]);
    }
  }
  removeEvent(sequence) { this.enqueue(open.dropEvent, [this.workspace, Number(sequence)]); }
  chatEvent(row) {
    if (!this.store.sharesEvent(row)) return;
    this.enqueue(open.chat,
      [this.workspace, row.uid, row.run_id, row.kind, Number(row.visible) ? 1 : 0, row.value, row.created_at, this.store.stamp(), this.store.nodeId]);
    if (this.keeps) this.store.db.prepare('UPDATE events SET pushed=1 WHERE uid=?').run(row.uid);
  }
  removeChatEvent(uid, runId) {
    if (!this.store.syncedChat(runId)) return;
    this.noteChatGone(uid, runId); this.enqueue(open.chatGone, [this.workspace, uid, runId, this.store.stamp(), this.store.nodeId]);
  }
  async pullChat(since, limit = 500) {
    if (!this.ready || this.closed) return null;
    const result = await this.client.execute({ sql: 'SELECT uid,run_id,kind,visible,CASE WHEN node!=? THEN value END AS value,created_at,v,deleted,node FROM rex_chat WHERE workspace=? AND v>? ORDER BY v LIMIT ?', args: [this.store.nodeId, this.workspace, since, limit] });
    const theirs = await this.readRows('rex_chat', result.rows.filter(row => row.node !== this.store.nodeId)), opened = new Set(theirs.map(row => row.uid));
    // A removed message that is put back stays removed.
    const others = this.lock ? this.notOlder(theirs.map(row => ({ ...row, said: row.kind, kind: 'rex_chat', id: row.uid })), row => Number(row.deleted)).map(({ said, id, ...row }) => ({ ...row, kind: said })) : theirs;
    const waits = this.lock && others.length ? this.queue.get('SELECT 1 FROM cloud_queue WHERE destination=? AND mark=?') : null, name = row => markOf('INSERT INTO rex_chat(workspace,uid,run_id,v,node,deleted) VALUES(?,?,?,?,?,1)', [this.workspace, row.uid, row.run_id]).mark;
    return scanned(others.filter(row => !waits?.get(this.connection.url, name(row))).map(({ node, ...row }) => ({ ...row })), result.rows, this.lock ? this.sureOf(result.rows, row => opened.has(row.uid)) : null);
  }
  event(row) { if (!Number(row.visible) || this.store.privateRun(row.run_id) || this.store.backupOff('chats') || this.store.mainRun(row.run_id)) return; this.enqueue(open.event, [this.workspace, Number(row.sequence), row.run_id, row.kind, row.visible, row.value, row.created_at]); }
  forget(agentId, { schedules = true } = {}) {
    if (!this.keeps) return { removed: 0 };
    let removed = 0;
    const drop = (kind, id) => { removed += 1; this.enqueue(DROP_RECORD, [this.workspace, kind, id]); if (SHARED.has(kind)) this.enqueue(open.dropShared, [this.workspace, kind, id]); };
    const runs = this.store.list('run').filter(run => run.specialistId === agentId || run.roomAgent === agentId), runIds = new Set(runs.map(run => run.id));
    this.store.transaction(() => {
      for (const kind of ['chatcopy', 'peercmd', 'chatfile', ...(schedules ? SCHEDULE_KINDS : [])]) for (const item of this.store.list(kind)) if (item.agentId === agentId) drop(kind, item.id);
      for (const kind of ['interaction', 'artifact']) for (const item of this.store.list(kind)) if (runIds.has(item.runId) || item.babysit?.agent === agentId) drop(kind, item.id);
      for (const run of runs) {
        drop('run', run.id); this.enqueue('DELETE FROM rex_events WHERE workspace=? AND run_id=?', [this.workspace, run.id]);
        this.enqueue('DELETE FROM rex_chat WHERE workspace=? AND run_id=?', [this.workspace, run.id]);
        this.enqueue('DELETE FROM rex_files WHERE workspace=? AND path LIKE ?', [this.workspace, `data/artifacts/${run.id}/%`]);
      }
      this.enqueue('DELETE FROM rex_files WHERE workspace=? AND path LIKE ?', [this.workspace, `memory/agents/home/${agentId}/%`]);
    });
    this.files.forget([...[...runIds].map(id => `data/artifacts/${id}/`), `memory/agents/home/${agentId}/`], agentId);
    this.schedule(); return { removed };
  }
  // A copy in the cloud that is newer than this computer's stays until a computer has it. What was removed on purpose stays noted.
  takeOut(kind, id, v = '') {
    this.enqueue(open.takeRecord, [this.workspace, kind, id, v]);
    this.enqueue(open.takeShared, [this.workspace, kind, id, v]);
  }
  forgetNotes(agentId) {
    if (this.keeps) for (const kind of KEPT_KINDS) for (const item of this.store.list(kind)) if (this.store.agentsOf(kind, item).includes(agentId)) this.takeOut(kind, nameOf(kind, item), String(item._v || ''));
    if (this.keeps) this.enqueue(open.unheard, [agentId, this.workspace]);
    const files = agentId.startsWith('project:') ? projectFiles(agentId) : [];
    if (files.length) { for (const file of files) this.enqueue('DELETE FROM rex_files WHERE workspace=? AND path=?', [this.workspace, file]); this.files.forget(files, agentId); }
    this.schedule();
  }
  parts() { return { ...BACKUP_PARTS, ...(this.store.get('backup', 'parts') || {}) }; }
  setParts(next = {}) {
    const before = this.parts(), after = { ...before };
    for (const part of Object.keys(BACKUP_PARTS)) if (typeof next[part] === 'boolean') after[part] = next[part];
    this.store.put('backup', 'parts', after);
    if (this.keeps) for (const part of Object.keys(BACKUP_PARTS)) if (before[part] !== after[part]) (after[part] ? this.sendPart(part) : this.dropPart(part));
    this.schedule(); return after;
  }
  static PART_KINDS = { rooms: ['roommsg'], tasks: ['task'], files: ['chatfile', 'artifact'], chats: [] };
  dropPart(part) {
    this.store.transaction(() => {
      if (part === 'chats') { this.enqueue('DELETE FROM rex_events WHERE workspace=?', [this.workspace]); this.enqueue('DELETE FROM rex_chat WHERE workspace=?', [this.workspace]); }
      for (const kind of TursoSync.PART_KINDS[part]) {
        this.enqueue('DELETE FROM rex_records WHERE workspace=? AND kind=?', [this.workspace, kind]);
        if (SHARED.has(kind)) this.enqueue('DELETE FROM rex_shared WHERE (workspace=? OR workspace IS NULL) AND kind=?', [this.workspace, kind]);
      }
      if (part === 'files') this.enqueue("DELETE FROM rex_files WHERE workspace=? AND path LIKE 'data/%'", [this.workspace]);
    });
    if (part === 'files') this.files.forget(['data/'], 'files');
  }
  sendPart(part) {
    doing(`cloud sync: uploading ${part}`);
    this.store.transaction(() => {
      if (part === 'chats') for (const row of this.store.db.prepare('SELECT * FROM events ORDER BY sequence').all()) this.event(row);
      for (const kind of TursoSync.PART_KINDS[part]) for (const item of this.store.list(kind)) this.record(kind, item.id, item);
    });
    if (part === 'files') { this.files.comesBack('files'); void this.files.run?.(); }
  }
  // Written by another computer for itself: the copy here can be old, like a report that was handed over there since.
  theirs(kind, value) { return DESK_KINDS.has(kind) && Boolean(value.node) && value.node !== this.store.nodeId; }
  // own: the agent works on this computer. Another one only adds what the cloud does not have: its copies can be older.
  restoreAgent(agentId, { schedules = true, own = true } = {}) {
    if (!this.keeps) return { sent: 0 };
    let sent = 0;
    const runs = this.store.list('run').filter(run => run.specialistId === agentId || run.roomAgent === agentId), runIds = new Set(runs.map(run => run.id));
    // One without a computer's name is from an earlier version: then it goes by where the agent works.
    const send = (kind, item) => { const desk = DESK_KINDS.has(kind); if (desk && (item.node ? this.theirs(kind, item) : !own)) return; this.record(kind, nameOf(kind, item), item, { add: !own && !desk && kind !== 'babysit' }); sent += 1; };
    this.store.transaction(() => {
      for (const run of runs) { send('run', run); for (const row of this.store.db.prepare('SELECT * FROM events WHERE run_id=? ORDER BY sequence').all(run.id)) this.event(row); }
      for (const kind of ['chatcopy', 'peercmd', 'chatfile', ...KEPT_KINDS, ...(schedules ? SCHEDULE_KINDS : [])]) for (const item of this.store.list(kind)) if (this.store.agentsOf(kind, item).includes(agentId)) send(kind, item);
      for (const kind of ['interaction', 'artifact']) for (const item of this.store.list(kind)) if (runIds.has(item.runId) || item.babysit?.agent === agentId) send(kind, item);
      for (const item of this.store.list('babysit')) if (item.open?.some(event => event.agent === agentId && this.heardHere(event))) send('babysit', item);
    });
    this.files.comesBack(agentId);
    this.schedule(); void this.files.run?.(); return { sent };
  }
  schedule() {
    if (!this.ready || this.timer || this.closed) return;
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, 350);
    this.files.soon();
    this.timer.unref();
  }
  notify() { this.store.emit('change', { kind: 'database' }); }
  async checkSpace(now = Date.now()) {
    if (!this.account?.signedIn || this.closed || now - (this.spaceAt || 0) < SPACE_MS) return this.space || null;
    this.spaceAt = now;
    try {
      const me = await accountMe(this.account.saved.token, this.account);
      this.onAccount?.(me);
      this.space = me.space ? { ...me.space, plan: me.plan, at: new Date(now).toISOString() } : null;
      const files = this.space?.files || {}, share = files.limit ? files.used / files.limit : 0;
      const level = share >= 0.95 ? 95 : share >= 0.8 ? 80 : 0, before = this.store.get('meta', 'cloud-space-level')?.level || 0;
      if (level !== before) this.store.put('meta', 'cloud-space-level', { level });
      if (level > before) this.onSpace?.(level, this.space);
      const database = this.space?.database || {}, over = Boolean(database.limit && database.used > database.limit), told = Boolean(this.store.get('meta', 'cloud-database-over')?.over);
      if (over !== told) this.store.put('meta', 'cloud-database-over', { over });
      if (over && !told) this.onSpace?.('database', this.space);
      if (this.space?.paid && this.files.unpaid) { this.files.unpaid = false; void this.files.run?.(); }
      if (share < 0.95 && this.store.get('meta', 'cloud-files-full')?.full) this.store.put('meta', 'cloud-files-full', { full: false });
      if (share < 1 && this.files.full) { this.files.full = false; void this.files.run?.(); }
      this.notify();
    } catch {}
    return this.space;
  }
  // A file did not fit any more. Said once, until there is room again.
  filesFull() {
    if (this.store.get('meta', 'cloud-files-full')?.full) return;
    this.store.put('meta', 'cloud-files-full', { full: true }); this.onSpace?.('files', this.space);
  }
  fail(error) {
    if (FULL.test(String(error?.message || error))) { this.state = 'full'; this.error = 'Your cloud space is full. Everything stays on this computer, and the changes upload by themselves once there is room. Add space on rexdesk.app.'; this.notify(); return; }
    if (/HTTP status 40[14]\b/.test(String(error?.message || error))) this.switcher.gone();
    this.state = 'offline'; const reason = String(error.message || error); this.away = NO_NETWORK.test(reason) && !TIMEOUT.test(reason);
    this.error = TIMEOUT.test(reason) ? 'The cloud took too long to answer. Your changes wait on this computer and are sent again by themselves.' : this.redact(reason);
    this.notify();
  }
  redact(text) { return text.replaceAll(this.connection?.authToken || '\0', '[redacted]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]'); }
  // The cloud refused the key: a computer signed in to a Rex Desk account gets a new one at once and carries on, without a restart.
  keyRefused(error) {
    this.ready = false; this.fail(error); void this.switcher.turn();
    if (!this.closed && !this.renewing && this.account.due?.(this.connection, { failing: true })) this.renewing = setTimeout(() => { this.renewing = null; void this.open(); }, 50);
    else if (!this.account.signedIn) { this.error = 'The cloud database no longer accepts its key. Your changes wait on this computer. Connect it again with a new key.'; this.notify(); }
  }
  // The account ended the sign-in of this desk, and the key of the copy may have ended with it: it counts again once the cloud has taken it.
  signInEnded() { if (this.ready && !this.closed) { this.ready = false; void this.open(); } }
  // A sign-in was ended here, and the keys of the copy may have ended with it: the next one is there before anything else is asked. Asked too soon, it waits the seconds the account wants.
  async renewKey() {
    const { account } = this; if (this.closed || !this.enabled || this.connection.url !== account.saved?.url) return;
    let key = await account.freshKey(); for (let tries = 0; !key && tries < 2 && account.rest <= SHORT_MS; tries++) { await new Promise(resolve => { setTimeout(resolve, account.rest); }); key = await account.freshKey(); }
    if (!key || this.closed) return; this.keepKey(key); await this.opening; await this.open();
  }
  // Somebody signed in while this desk is open: what waits goes up at once. found: what the account said of the copy with that sign-in, with a key.
  async goOn(found = null) {
    const { account } = this; if (found) account.found = found;
    await this.opening?.catch(() => {}); if (this.closed || !this.enabled) return;
    if (!account.saved?.url) await account.adoptDatabase(this.connection); if (this.ready || this.closed) return;
    this.switcher.asked = -Infinity; await this.open();
  }
  open() {
    if (this.closed) return Promise.resolve(null);
    if (!this.enabled) return Promise.resolve(this.status());
    this.opening ||= this.connectNow().finally(() => { this.opening = null; });
    return this.opening;
  }
  // The lock of the desk key. The newest password wins, so a computer that still has the old one never puts it back. In a locked copy the line belongs to the recovery key.
  async keepLock(auth = this.store.auth) {
    if (auth?.kdf && !this.lock) await this.client.batch([{ sql: `INSERT INTO rex_workspaces(workspace,name,kdf,sealed_key,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(workspace) DO UPDATE SET name=excluded.name,kdf=excluded.kdf,sealed_key=excluded.sealed_key,updated_at=excluded.updated_at
      WHERE COALESCE(json_extract(rex_workspaces.kdf,'$.at'),0)<=COALESCE(json_extract(excluded.kdf,'$.at'),0)`,
    args: [this.workspace, auth.name, JSON.stringify(auth.kdf), auth.sealedKey, new Date().toISOString()] }], 'write');
  }
  async lockThere() {
    const { rows: [row] } = await this.client.execute({ sql: 'SELECT kdf,sealed_key FROM rex_workspaces WHERE workspace=?', args: [this.workspace] });
    return row ? { kdf: JSON.parse(row.kdf), sealedKey: row.sealed_key } : null;
  }
  retry() { if (this.closed) return Promise.resolve(); this.tellStill(); if (this.lock && Date.now() - (this.markAt || 0) > MARK_MS) this.ready = false; return this.ready && !this.account.due(this.connection) ? this.flush().finally(() => { void this.switcher.turn(); }) : this.open(); }
  // The desk may close at any await here (close() waits only a moment): from then on nothing of the desk is touched any more.
  async connectNow() {
    if (this.flushing) await this.flushing;
    if (this.closed) return null;
    if (this.account.due(this.connection, { failing: ['offline', 'connecting'].includes(this.state) && !this.ready })) {
      const authToken = await this.account.freshKey();
      if (authToken) this.keepKey(authToken);
    }
    if (this.closed) return null;
    if (!this.lock && !this.halted) { this.state = 'connecting'; this.notify(); }
    if (this.switcher.state?.is !== 'closed') try {
      this.client?.close();
      this.client = this.clientFor(this.connection, () => { const client = this.client; return response => { if (response.status === 401 && this.ready && client === this.client) this.keyRefused(new Error('The cloud refused the key of this computer.')); }; });
      if (typeof this.account.place === 'function') this.askWhere(this.client);
      if (this.lock || this.halted) { const found = await this.lockUpThere(); if (this.closed) return null; if (found.method || found.stop) throw new LockMet(found); this.halted = false; }
      await this.client.batch([
        'CREATE TABLE IF NOT EXISTS rex_records (workspace TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(workspace,kind,id))',
        'CREATE TABLE IF NOT EXISTS rex_shared (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, v TEXT NOT NULL, node TEXT NOT NULL, PRIMARY KEY(kind,id))',
        'CREATE INDEX IF NOT EXISTS rex_shared_v ON rex_shared(v)',
        'CREATE TABLE IF NOT EXISTS rex_presence (node TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL, agents TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS rex_events (workspace TEXT NOT NULL, sequence INTEGER NOT NULL, run_id TEXT, kind TEXT, visible INTEGER, value TEXT, created_at TEXT, PRIMARY KEY(workspace,sequence))',
        'CREATE TABLE IF NOT EXISTS rex_chat (workspace TEXT NOT NULL, uid TEXT NOT NULL, run_id TEXT NOT NULL, kind TEXT, visible INTEGER, value TEXT, created_at TEXT, v TEXT NOT NULL, node TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(workspace,uid))',
        'CREATE INDEX IF NOT EXISTS rex_chat_v ON rex_chat(workspace, v)',
        'CREATE TABLE IF NOT EXISTS rex_files (workspace TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT, PRIMARY KEY(workspace,path))',
        'CREATE TABLE IF NOT EXISTS rex_workspaces (workspace TEXT PRIMARY KEY, name TEXT NOT NULL, kdf TEXT NOT NULL, sealed_key TEXT NOT NULL, updated_at TEXT)',
        'CREATE TABLE IF NOT EXISTS rex_numbers (workspace TEXT NOT NULL, kind TEXT NOT NULL, number INTEGER NOT NULL, id TEXT NOT NULL, PRIMARY KEY(workspace,kind,number))',
      ], 'write');
      await this.client.execute({ sql: 'ALTER TABLE rex_presence ADD COLUMN host TEXT', args: [] }).catch(() => {});
      for (const table of ['rex_shared', 'rex_presence']) await this.client.execute({ sql: `ALTER TABLE ${table} ADD COLUMN workspace TEXT`, args: [] }).catch(() => {});
      await this.client.execute({ sql: 'CREATE INDEX IF NOT EXISTS rex_shared_workspace_v ON rex_shared(workspace, v)', args: [] }).catch(() => {});
      await this.client.execute({ sql: 'CREATE INDEX IF NOT EXISTS rex_presence_workspace ON rex_presence(workspace)', args: [] }).catch(() => {});
      for (const table of ['rex_shared', 'rex_presence']) await this.client.execute({ sql: `UPDATE ${table} SET workspace=? WHERE workspace IS NULL AND node IN (?, ?)`, args: [this.workspace, this.store.nodeId, this.workspace] }).catch(() => {});
      await this.keepLock();
      if (this.closed) return null;
      const pending = existsSync(this.pendingRestore);
      if ((this.store.fresh || pending) && !existsSync(this.marker)) {
        if (!pending) writeFileSync(this.pendingRestore, new Date().toISOString(), { mode: 0o600 });
        await this.restoreIfAvailable(); if (this.closed) return null;
        this.arrived();
      }
      const marker = existsSync(this.marker) ? JSON.parse(readFileSync(this.marker, 'utf8')) : null;
      if (marker?.url !== this.connection.url || marker?.workspace !== this.workspace) this.seed();
      this.ready = true; this.error = '';
      await this.flush(); if (this.closed) return null;
      if (this.lock || this.halted) throw new LockMet();
      if (this.state === 'connected') writeFileSync(this.marker, JSON.stringify({ url: this.connection.url, workspace: this.workspace }), { mode: 0o600 });
      if (this.state === 'connected' && this.restoring) { this.restoring = false; void this.files.restoreMissing().then(result => { this.files.lastRestored = result.restored; if (result.restored) this.notify?.(); }, error => { this.files.error = String(error.message || error); }).finally(() => { if (this.state === 'connected') void this.files.run(); }); }
      else if (this.state === 'connected') void this.files.run();
    } catch (error) { if (this.closed) return null; this.ready = false; if (!await this.readLocked(error)) this.fail(error); if (this.closed) return null; }
    if (!this.retryTimer && !this.closed) { this.retryTimer = setInterval(() => void this.retry(), this.retryMs); this.retryTimer.unref(); }
    this.switcher.compared = false; void this.switcher.turn(); void this.checkSpace();
    if (!this.spaceTimer && !this.closed) { this.spaceTimer = setInterval(() => void this.checkSpace(), SPACE_MS); this.spaceTimer.unref(); }
    if (!this.filesTimer && !this.closed) { this.filesTimer = setInterval(() => void this.files.run(), Math.max(this.retryMs, 120000)); this.filesTimer.unref(); }
    return this.status();
  }
  // The copy is not there any more, or not for this key: the account is asked where it is now, also when it was only read.
  askWhere(client) {
    for (const name of ['execute', 'batch']) {
      const call = client[name].bind(client);
      client[name] = async (...given) => { try { const answer = await call(...given); if (client === this.client) this.account.worked = true; return answer; } catch (error) { if (this.ready && client === this.client) { const said = String(error?.message || error); if (/HTTP status 401\b/.test(said)) this.keyRefused(error); else if (/HTTP status 404\b/.test(said)) { this.ready = false; this.fail(error); void this.switcher.turn(); } } throw error; } };
    }
  }
  clientFor({ url, authToken }, watch = () => () => {}) {
    return this.clientFactory({ url, authToken, fetch: async (input, options = {}) => {
      const late = AbortSignal.timeout(requestLimit()), look = watch();
      const response = await fetch(input, { ...options, signal: options.signal ? AbortSignal.any([options.signal, late]) : late }); look(response); return response;
    } });
  }
  seed() {
    doing('cloud sync: uploading everything');
    this.store.transaction(() => {
      for (const row of this.store.db.prepare('SELECT * FROM records').all()) { const value = JSON.parse(row.value); if (!this.theirs(row.kind, value)) this.record(row.kind, row.id, value); }
      for (const row of this.store.db.prepare('SELECT * FROM events ORDER BY sequence').all()) this.event(row);
    });
  }
  // What the cloud says about who is in it, for the files.
  async cloudCards() {
    const { rows } = await this.client.execute({ sql: `SELECT kind,id,${this.lock ? 'v,' : ''}value FROM rex_records WHERE workspace=? AND (kind='specialist' OR (kind='backup' AND id=${this.lock ? '?' : "'parts'"}))`, args: [this.workspace, ...(this.lock ? [this.nameUpThere('backup', 'parts')] : [])] });
    return this.readRows('rex_records', rows);
  }
  async cloudRecords() {
    const rows = []; let kind = '', id = '', total = 0;
    for (;;) {
      const page = await this.client.execute({ sql: `SELECT kind,id,${this.lock ? 'v,' : ''}value FROM rex_records WHERE workspace=? AND (kind>? OR (kind=? AND id>?)) ORDER BY kind,id LIMIT 1000`, args: [this.workspace, kind, kind, id] });
      rows.push(...(await this.readRows('rex_records', page.rows)).filter(row => !this.lock || row.kind !== LOCK_KIND)); total += page.rows.filter(row => row.kind !== LOCK_KIND).length;
      if (page.rows.length < 1000) { if (this.lock && total && !rows.length) throw new Error(KEY_LINE); return rows; }
      ({ kind, id } = page.rows.at(-1));
    }
  }
  async cloudEvents() {
    const rows = []; let after = -1;
    for (;;) {
      const page = await this.client.execute({ sql: 'SELECT * FROM rex_events WHERE workspace=? AND sequence>? ORDER BY sequence LIMIT 2000', args: [this.workspace, after] });
      rows.push(...await this.readRows('rex_events', page.rows)); if (page.rows.length < 2000) return rows;
      after = Number(page.rows.at(-1).sequence);
    }
  }
  // Agents whose schedules were kept off the cloud and are this computer's own: when they may go up again, the cloud does not have them yet.
  keptSchedules(local) {
    const mine = new Set(); for (const row of local.values()) if (row.kind === 'cloudkept' && JSON.parse(row.value).schedules === this.store.nodeId) mine.add(row.id);
    for (const agent of this.store.list('specialist')) if (agent.noCloud && agent.node === this.store.nodeId) mine.add(agent.id);
    return mine;
  }
  // What belongs to agents that were kept off the cloud, by name, with whether this computer has the newest copy of it.
  keptRecords(local, remote, off) {
    const held = new Map(); if (!off.size) return held;
    const cards = new Map(remote.filter(row => row.kind === 'specialist' && off.has(row.id)).map(row => [row.id, JSON.parse(row.value)])), me = this.store.nodeId;
    for (const [name, row] of local) {
      if (SCHEDULE_KINDS.includes(row.kind)) continue;
      const value = JSON.parse(row.value), agents = this.store.agentsOf(row.kind, value).filter(id => off.has(id)); if (!agents.length) continue;
      const own = agents.some(id => cards.has(id) && (cards.get(id).node || me) === me);
      held.set(name, { row, agents: agents.filter(id => cards.has(id) || id.startsWith('project:')), v: String(value._v || ''), newest: other => DESK_KINDS.has(row.kind) ? !this.theirs(row.kind, value) : (isShared(row.kind, row.id) ? String(value._v || '') >= String(other._v || '') : own) });
    }
    return held;
  }
  // What was removed on purpose, by name, with the stamp of the removal.
  async cloudRemovals(kinds) {
    const gone = new Map(); let after = ''; if (!kinds.length) return gone;
    for (;;) {
      const page = await this.client.execute({ sql: `SELECT kind,id,v FROM rex_shared WHERE v>? AND workspace=? AND deleted=1 AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY v LIMIT 5000`, args: [after, this.workspace, ...kinds] });
      for (const row of page.rows) gone.set(`${row.kind}\u0000${row.id}`, String(row.v)); if (page.rows.length < 5000) return gone;
      after = page.rows.at(-1).v;
    }
  }
  // The same in a locked copy, for these records ({ kind, id, v }): their names there are hashed, and only a removal that opens counts.
  // One of a kind without a stamp stays up there when the record is made again; it is older than that record then, and no longer asked for.
  async lockedRemovals(records) {
    const heads = [], gone = new Map(); let after = '';
    for (;;) {
      const page = await this.client.execute({ sql: 'SELECT kind,id,v FROM rex_shared WHERE v>? AND workspace=? AND deleted=1 ORDER BY v LIMIT 5000', args: [after, this.workspace] });
      heads.push(...page.rows); if (page.rows.length < 5000) break; after = page.rows.at(-1).v;
    }
    if (!heads.length) return gone;
    const kinds = new Set(heads.map(row => row.kind)), names = new Map(); let until = performance.now() + 12;
    for (const { kind, id, v = '' } of records) if (kinds.has(kind)) { const name = `${kind}\u0000${this.nameUpThere(kind, id)}`; if (!(names.get(name) > v)) names.set(name, String(v)); if (performance.now() > until) { await new Promise(resolve => { setImmediate(resolve); }); until = performance.now() + 12; } }
    const wanted = heads.filter(row => names.get(`${row.kind}\u0000${row.id}`) <= String(row.v));
    for (let at = 0; at < wanted.length; at += 200) {
      const part = wanted.slice(at, at + 200), found = await this.client.execute({ sql: `SELECT kind,id,value,deleted,v FROM rex_shared WHERE (kind,id) IN (VALUES ${part.map(() => '(?,?)').join(',')}) AND +workspace = ?`, args: [...part.flatMap(row => [row.kind, row.id]), this.workspace] });
      for (const row of this.notOlder(await this.readRows('rex_shared', found.rows))) if (Number(row.deleted)) gone.set(`${row.kind}\u0000${row.id}`, String(row.v));
    }
    return gone;
  }
  // The cloud's copy of a schedule takes the place of the one here. Returns those that were on here and are off now.
  takeSchedules(rows, local) {
    const db = this.store.db, put = db.prepare("INSERT INTO records(kind,id,value) VALUES('schedmsg',?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value"), drop = db.prepare("DELETE FROM records WHERE kind='schedmsg' AND id=?"), stopped = [];
    const removed = new Set(db.prepare("SELECT id FROM records WHERE kind='schedgone'").all().map(row => row.id));
    for (const row of rows) {
      const cloud = JSON.parse(row.value), kept = local.get(`schedmsg\u0000${row.id}`), here = kept && JSON.parse(kept.value);
      if (removed.has(row.id)) { drop.run(row.id); this.remove('schedmsg', row.id); continue; }
      const { agentId } = here || cloud, own = agentId === 'main' || (this.store.get('specialist', agentId)?.node || this.store.nodeId) === this.store.nodeId;
      // Kept off the cloud: the computer the agent works on takes in what is still there, and takes it out of the cloud. What was edited here after that stays.
      const off = this.store.isPrivate('schedmsg', here || cloud); if (off && !own) continue;
      if (off) this.remove('schedmsg', row.id);
      if (off && here && String(here.updatedAt || '') > String(cloud.updatedAt || cloud.createdAt || '')) continue;
      const made = takeCopy(here, cloud, own), value = JSON.stringify(made.item);
      if (value !== kept?.value) { put.run(row.id, value); db.prepare("DELETE FROM records WHERE kind='schedwait' AND id=?").run(row.id); }
      if (made.changed && !off) this.record('schedmsg', row.id, made.item);
      if (made.off) stopped.push(made.item);
    }
    return stopped;
  }
  async pullLatest({ live = new Set() } = {}) {
    doing('cloud sync: catching up at start');
    if (this.shut || this.halted) return { pulled: this.ready, reason: this.error };
    await this.flush();
    if (this.state !== 'connected' || this.status().pending) return { pulled: false, reason: this.error || 'Local changes are still uploading.' };
    const read = await this.cloudRecords(), locked = Boolean(this.lock), remote = locked ? this.notOlder(read) : read;
    if (!remote.length) return { pulled: false, reason: 'The cloud copy is empty.' };
    const db = this.store.db, key = (kind, id) => `${kind}\u0000${id}`, own = row => (row.kind === 'peers' && row.id === 'main') || row.kind === 'cloudkept';
    const arrived = [], off = new Set([...this.store.list('cloudkept'), ...this.store.list('specialist').filter(agent => agent.noCloud)].map(item => item.id));
    for (const agent of this.store.list('specialist')) if (off.has(agent.id) && agent.projectSlug) off.add(projectOwner(agent.projectSlug));
    // Out of the cloud and back while this computer was off: the card says when it was last out.
    for (const row of remote) if (row.kind === 'specialist') { const card = JSON.parse(row.value), here = card.outAt && this.store.get('specialist', row.id); if (here && here.outAt !== card.outAt) { off.add(row.id); if (card.projectSlug) off.add(projectOwner(card.projectSlug)); } }
    const known = locked ? [...remote, ...db.prepare('SELECT kind,id FROM records').all()] : null;
    const removals = locked ? await this.lockedRemovals(known) : off.size ? await this.cloudRemovals(['chatcopy', 'chatfile', 'artifact', ...KEPT_KINDS]) : new Map();
    const clear = off.size > 0 && (await this.olderComputers().catch(() => null))?.length === 0;
    if (this.status().pending) return { pulled: false, reason: 'Local changes arrived while pulling; they upload first.' };
    const local = new Map(this.store.everyRecord().map(row => [key(row.kind, row.id), row]));
    const remoteKeys = new Set(remote.map(row => key(row.kind, row.id)));
    // The same two rules as in applyRemote: vault copies taken out here stay out, and one that must stay here is not dropped.
    const refused = row => row.kind === 'memnote' && !local.has(key(row.kind, row.id)) && Boolean(this.store.refuseNote?.(JSON.parse(row.value)));
    // Agents that were kept off the cloud: the cloud has nothing of theirs, or an older copy. A newer one here stays, and one the cloud does not have was not removed there.
    const held = this.keptRecords(local, remote, off), removed = (name, v) => removals.has(name) && removals.get(name) > String(v || '');
    const dead = row => (locked ? row.v !== undefined && (removals.get(key(row.kind, row.id)) || '') >= String(row.v || '-') : row.kind === 'artifact' && removals.has(key(row.kind, row.id)));
    // In a locked copy only a locked removal removes: what is missing up there takes nothing away here.
    const up = locked ? new Set(remote.filter(row => !dead(row)).map(row => key(row.kind, row.id))) : null;
    const goes = row => { const name = key(row.kind, row.id); return removals.has(name) && !up.has(name) && (!isShared(row.kind, row.id) || removals.get(name) >= String(JSON.parse(row.value)._v || '')); };
    const older = row => { const name = key(row.kind, row.id), here = held.get(name), value = here || removals.has(name) ? JSON.parse(row.value) : null; return Boolean(value) && (Boolean(here?.newest(value)) || (removed(name, value._v) && this.store.agentsOf(row.kind, value).some(id => off.has(id)))); };
    const behind = row => locked && isShared(row.kind, row.id) && String(this.store.get(row.kind, row.id)?._v || '') > String(row.v || '');
    const changed = remote.filter(row => !own(row) && !behind(row) && !dead(row) && !older(row) && local.get(key(row.kind, row.id))?.value !== row.value && !refused(row) && row.kind !== 'schedmsg');
    const left = remote.filter(row => dead(row) || !local.has(key(row.kind, row.id)) && removals.has(key(row.kind, row.id)) && older(row));
    const kept = this.keptSchedules(local); let stopped = [];
    this.store.transaction(() => {
      const put = db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value');
      for (const row of changed) put.run(row.kind, row.id, row.kind === 'babysit' ? this.withHeardHere(row, local.get(key(row.kind, row.id)), off) : row.value);
      // Asked after the new rows are in: a note that just arrived can link to a copy, which then stays.
      this.store.privateAgents = null; this.store.rewritten();
      const stays = new Set([...local.values()].filter(row => row.kind === 'memnote' && !remoteKeys.has(key(row.kind, row.id)) && this.store.keepsNote?.(JSON.parse(row.value))).map(row => row.id));
      const back = [...local.values()].filter(row => SCHEDULE_KINDS.includes(row.kind) && !remoteKeys.has(key(row.kind, row.id)) && kept.has(JSON.parse(row.value).agentId));
      const taken = new Set([...local.values(), ...remote].filter(row => row.kind === 'schedgone').map(row => row.id)), stay = new Set(back.filter(row => row.kind === 'schedgone' || !taken.has(row.id)));
      for (const [name, { row, agents, v }] of held) if (!remoteKeys.has(name) && agents.length && !removed(name, v)) stay.add(row);
      const gone = [...local.values()].filter(row => dead(row) || !own(row) && !stay.has(row) && (locked ? goes(row) : !remoteKeys.has(key(row.kind, row.id))) && !(row.kind === 'memnote' && stays.has(row.id)) && !this.store.isPrivate(row.kind, JSON.parse(row.value), { gone: false }));
      const drop = db.prepare('DELETE FROM records WHERE kind=? AND id=?');
      for (const row of gone) { if (row.kind === 'specialist') this.store.keepOut(row.id); else if (row.kind === 'run') for (const id of this.store.agentsOf('run', JSON.parse(row.value))) this.store.keepOut(id, row.id); drop.run(row.kind, row.id); }
      this.store.privateAgents = null;
      for (const row of stay) if (SCHEDULE_KINDS.includes(row.kind)) this.record(row.kind, row.id, JSON.parse(row.value));
      for (const row of left) this.remove(row.kind, row.id, removals.get(key(row.kind, row.id)));
      stopped = this.takeSchedules(remote.filter(row => row.kind === 'schedmsg'), local);
      // Notes of an agent that is out of the cloud: saved here just now, so they can leave it.
      if (clear) for (const row of remote) if (KEPT_KINDS.includes(row.kind)) {
        const value = JSON.parse(row.value);
        if (this.store.agentsOf(row.kind, value).some(id => off.has(id) && this.store.privateAgent(id)) && this.store.get(row.kind, row.id)) this.takeOut(row.kind, row.id, String(value._v || ''));
      }
      // Only once: from now on what is missing in the cloud was removed there.
      this.store.rewritten();
      for (const id of off) { const agent = this.store.get('specialist', id); if ((!agent && !id.startsWith('project:')) || this.store.privateAgent(id)) continue; this.store.delete('cloudkept', id); this.restoreAgent(id, { schedules: false, own: (agent?.node || this.store.nodeId) === this.store.nodeId }); }
    });
    this.store.rewritten(); this.schedule();
    // Asked only now: before the cloud was read, a project taken out elsewhere would be sent up again.
    this.files.recheck = true; void this.files.run();
    if (stopped.length) this.onSchedulesOff?.(stopped);
    const records = { rows: remote }, events = { rows: arrived };
    this.store.token = this.store.decrypt(this.store.get('secret', 'mcp-token'));
    const alive = pid => { if (!pid) return false; try { process.kill(Number(pid), 0); return true; } catch { return false; } };
    for (const run of this.store.list('run')) if (['running', 'queued', 'waiting', 'starting', 'verifying'].includes(run.state) && !live.has(run.id) && !alive(run.host?.pid)) this.store.put('run', run.id, { ...run, state: 'interrupted', error: 'Opened on another computer. Resume this run explicitly.' });
    this.notify(); return { pulled: true, records: records.rows.length, events: events.rows.length };
  }
  async restoreIfAvailable() {
    const records = { rows: await this.cloudRecords() };
    if (!records.rows.length) return;
    if (this.lock) this.notOlder(records.rows);
    this.restoring = true; if (this.brings) this.error = ''; // It is coming now.
    const token = records.rows.find(row => row.kind === 'secret' && row.id === 'mcp-token');
    if (token) this.store.decrypt(JSON.parse(token.value));
    // Memory comes first on a new computer: notes are in place before the (much larger) chat history downloads.
    const memoryRows = records.rows.filter(row => MEMORY_KINDS.has(row.kind));
    if (memoryRows.length) { this.store.transaction(() => { const insert = this.store.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value'); for (const row of memoryRows) insert.run(row.kind, row.id, row.value); }); this.store.rewritten(); this.onMemory?.(); }
    const events = { rows: await this.cloudEvents() };
    this.store.transaction(() => {
      this.queue.clear(this.connection.url);
      const insert = this.store.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value');
      for (const row of records.rows) insert.run(row.kind, row.id, row.value);
      const event = this.store.db.prepare('INSERT OR REPLACE INTO events(sequence,run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?,?)');
      this.store.db.exec("DELETE FROM records WHERE kind='chatlinks'");
      for (const row of events.rows) event.run(Number(row.sequence), row.run_id, row.kind, Number(row.visible), row.value, row.created_at);
    });
    this.store.rewritten();
    this.store.token = this.store.decrypt(this.store.get('secret', 'mcp-token'));
    await this.adoptIdentity(events.rows);
    // How they stand on this computer is no news for a locked copy.
    this.store.remote = Boolean(this.lock);
    try {
      for (const run of this.store.list('run')) if (['running', 'queued', 'waiting', 'starting', 'verifying'].includes(run.state)) this.store.put('run', run.id, { ...run, state: 'interrupted', error: 'Restored from Turso. Resume this run explicitly.' });
      for (const item of this.store.list('interaction')) if (item.state === 'pending' && !item.parked) this.store.put('interaction', item.id, { ...item, state: 'expired' });
    } finally { this.store.remote = false; }
    this.store.fresh = false; this.notify();
  }
  async adoptIdentity(events = []) {
    const counts = new Map();
    for (const agent of this.store.list('specialist')) if (agent.node) counts.set(agent.node, (counts.get(agent.node) || 0) + 1);
    const old = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || this.workspace;
    if (old === this.store.nodeId) return { node: old, own: true };
    let row = (await this.client.execute({ sql: `SELECT ${this.lock ? 'node,agents' : 'host,at'} FROM rex_presence WHERE node=?`, args: [old] }).catch(() => ({ rows: [] }))).rows[0];
    if (this.lock && row) row = readValue(this.openRow('rex_presence', row)?.value).value;
    const elsewhere = !row || !row.host || row.host !== os.hostname();
    if (!elsewhere) {
      writeFileSync(path.join(this.store.directory, 'node.id'), old, { mode: 0o600 }); this.store.nodeId = old;
      return { node: old, own: true };
    }
    const peers = this.store.get('peers', 'main');
    if (peers?.name) this.store.put('peers', 'main', { ...peers, name: '' });
    const top = events.reduce((max, item) => Math.max(max, Number(item.sequence) || 0), 0);
    if (top) this.store.db.prepare("UPDATE sqlite_sequence SET seq=? WHERE name='events'").run((Math.floor(top / 1e9) + 1) * 1e9);
    return { node: this.store.nodeId, own: false };
  }
  async connect({ url, authToken }) {
    if (!cloudAllowed()) throw new Error(DEV_CLOUD_OFF);
    const parsed = new URL(url);
    if (!['libsql:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('Use a libsql:// or HTTPS Turso database URL without credentials in the URL.');
    const token = String(authToken || (this.connection?.url === url ? this.connection.authToken : '') || '').trim();
    if (!token) throw new Error('Enter the Turso database key.');
    const backups = path.join(this.store.directory, 'backups'); mkdirSync(backups, { recursive: true, mode: 0o700 });
    await safetyCopy(this.store.db, path.join(backups, `before-turso-${Date.now()}.sqlite`));
    const before = this.connection?.url || AWAY; this.connection = { url, authToken: token }; this.ready = false; this.proven = false; this.leavePlace(url); this.switcher.state = null;
    if (this.lock && before !== url) this.queue.move(before, url);
    writeFileSync(this.connectionFile, this.store.encrypt(JSON.stringify(this.connection)), { mode: 0o600 }); rmSync(this.stopFile, { force: true });
    // Written now, so it still brings its desk when there is no internet before the next start.
    if (this.store.fresh && !existsSync(this.marker) && !existsSync(this.pendingRestore)) writeFileSync(this.pendingRestore, new Date().toISOString(), { mode: 0o600 });
    // What a desk with a locked copy has to send waits in its queue already.
    if (!this.store.fresh && !this.lock) this.seed();
    return this.open();
  }
  async flush() {
    if (this.flushing) return this.flushing;
    if (this.closed) return null;
    if (!this.ready || this.shut) return this.status();
    this.flushing = (async () => {
      await Promise.resolve();
      try {
        this.state = 'syncing'; const client = this.client, url = this.connection.url, lock = this.writer;
        await this.queue.drain(client, url, {
          stop: () => Boolean(this.closed || !this.ready || this.shut || Boolean(this.lock) !== Boolean(lock) || client !== this.client || (this.closing && Date.now() > this.closing)),
          sent: rows => { if (this.state !== 'syncing') { this.state = 'syncing'; this.error = ''; this.notify(); } this.onUploaded?.(uploadedOf(rows)); },
          lock,
          slow: error => { if (!lock && refusedAsOpen(error)) throw error; if (this.state === 'syncing') this.fail(error); },
          swept: sql => { if (/visible=0/.test(sql)) this.store.put('meta', 'cloud-hidden-swept', { at: Date.now() }); },
          redact: text => this.redact(text),
        });
        if (this.ready && !this.shut) { this.state = 'connected'; this.error = this.lock ? this.lockedLine() : ''; this.lastSyncedAt = new Date().toISOString(); }
      } catch (error) { if (!this.closed) { if (!this.lock && refusedAsOpen(error)) this.haltForLock(); else if (REJECTED.test(String(error?.message || error)) && !FULL.test(String(error?.message || error))) this.keyRefused(error); else this.fail(error); } }
      finally { this.flushing = null; if (!this.closed) this.notify(); }
      if (this.closed) return null;
      if (this.state === 'connected' && this.queue.due(this.connection.url)) this.schedule();
      return this.status();
    })();
    return this.flushing;
  }
  async verify({ repaired = false } = {}) {
    doing('cloud sync: checking the cloud copy');
    await this.flush(); if (this.shut || this.halted) throw new Error(this.error);
    if (this.state !== 'connected') throw new Error('Turso is offline. Pending writes are safe in the local outbox.');
    const local = this.store.everyRecord().filter(row => { const value = JSON.parse(row.value); return row.kind !== FILE_KIND && !this.store.isPrivate(row.kind, value) && !this.theirs(row.kind, value); });
    const privateRuns = new Set(this.store.list('run').filter(run => this.store.isPrivate('run', run)).map(run => run.id));
    const localEvents = this.store.backupOff('chats') ? [] : this.store.db.prepare('SELECT sequence,run_id FROM events WHERE visible=1').all().filter(row => !privateRuns.has(row.run_id));
    const remoteKeys = new Set(); let kind = '', id = '';
    for (;;) {
      const page = await this.client.execute({ sql: 'SELECT kind,id FROM rex_records WHERE workspace=? AND (kind>? OR (kind=? AND id>?)) ORDER BY kind,id LIMIT 5000', args: [this.workspace, kind, kind, id] });
      for (const row of page.rows) if (row.kind !== LOCK_KIND) remoteKeys.add(`${row.kind}\u0000${row.id}`);
      if (page.rows.length < 5000) break; ({ kind, id } = page.rows.at(-1));
    }
    const remoteSequences = new Set(); let after = -1;
    for (;;) {
      const page = await this.client.execute({ sql: 'SELECT sequence FROM rex_events WHERE workspace=? AND sequence>? ORDER BY sequence LIMIT 20000', args: [this.workspace, after] });
      for (const row of page.rows) remoteSequences.add(Number(row.sequence));
      if (page.rows.length < 20000) break; after = Number(page.rows.at(-1).sequence);
    }
    const lostRecords = local.filter(row => !remoteKeys.has(`${row.kind}\u0000${this.lock ? this.nameUpThere(row.kind, row.id) : row.id}`)), lostEvents = localEvents.filter(row => !remoteSequences.has(Number(row.sequence)));
    if (!repaired && (lostRecords.length || lostEvents.length)) {
      const event = this.store.db.prepare('SELECT * FROM events WHERE sequence=?');
      this.store.transaction(() => { for (const row of lostRecords) this.record(row.kind, row.id, JSON.parse(row.value)); for (const row of lostEvents) this.event(event.get(row.sequence)); });
      return this.verify({ repaired: true });
    }
    const missingRecords = lostRecords.length, missingEvents = lostEvents.length;
    return { matched: missingRecords === 0 && missingEvents === 0, missingRecords, missingEvents, localRecords: local.length, remoteRecords: remoteKeys.size, localEvents: localEvents.length, remoteEvents: remoteSequences.size };
  }
  async disconnect() {
    if (this.opening) await this.opening.catch(() => {});
    writeFileSync(this.stopFile, new Date().toISOString(), { mode: 0o600 });
    clearTimeout(this.timer); clearInterval(this.retryTimer); clearInterval(this.spaceTimer); clearInterval(this.filesTimer); clearTimeout(this.files.soonTimer);
    this.timer = null; this.retryTimer = null; this.spaceTimer = null; this.filesTimer = null;
    const old = this.connection?.url || '', kept = Boolean(this.lock);
    try { this.client?.close(); } catch {}
    this.client = null; this.connection = null; this.ready = false; this.state = 'local'; this.error = ''; this.space = null; this.halted = false; this.tookLocked = false; this.proven = false;
    rmSync(this.connectionFile, { force: true }); rmSync(this.marker, { force: true }); this.leavePlace(); this.beingLocked = null; this.switcher.state = null; this.arrived();
    if (old && kept) this.queue.move(old, AWAY); else if (old) this.queue.clear(old);
    this.account.leaveCopy();
    this.notify();
    return this.status();
  }
  // At most CLOSE_MS in all, however slow the cloud is. What is not up by then stays in the queue, also what was on its way: it is sent again.
  async close() {
    const until = Date.now() + CLOSE_MS; this.closing = until - 1500;
    clearTimeout(this.timer); clearTimeout(this.renewing); clearInterval(this.retryTimer); clearInterval(this.filesTimer); clearTimeout(this.files.soonTimer);
    const within = async (work, end) => { let timer; await Promise.race([Promise.resolve(work).catch(() => {}), new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, end - Date.now())); })]); clearTimeout(timer); };
    await within((async () => { await this.files.running?.catch(() => {}); await this.opening; if (this.ready) await this.flush(); })(), until - 1000);
    if (this.ready && this.client && !this.shut) await within(this.client.execute({ sql: 'UPDATE rex_presence SET at=0 WHERE node=? AND workspace=?', args: [this.store.nodeId, this.workspace] }), until);
    this.closed = true;
    clearInterval(this.retryTimer); clearInterval(this.spaceTimer); clearInterval(this.filesTimer);
    this.retryTimer = this.spaceTimer = this.filesTimer = null;
    this.client?.close();
  }
}

export async function findCloudWorkspace({ url, authToken, name }, clientFactory = createClient) {
  const parsed = new URL(url);
  if (!['libsql:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Use a libsql:// or HTTPS Turso database URL without credentials in the URL.');
  const client = clientFactory({ url, authToken });
  const hide = message => String(message).replaceAll(authToken || '\0', '[redacted]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]');
  try {
    const result = await client.execute({ sql: 'SELECT workspace,name,kdf,sealed_key FROM rex_workspaces WHERE lower(name)=lower(?)', args: [String(name || '').trim()] })
      .catch(error => { if (/no such table/i.test(error.message)) return { rows: [] }; throw new Error(hide(error.message)); });
    const row = result.rows[0];
    if (!row) throw Object.assign(new Error('No desk with that name is in this backup. On your first computer, sign in and turn on Cloud backup.'), { code: 'no_desk' });
    return { id: row.workspace, name: row.name, sealed: { kdf: JSON.parse(row.kdf), sealedKey: row.sealed_key } };
  } finally { client.close(); }
}
