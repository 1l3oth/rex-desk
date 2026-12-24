// Says it when this computer cannot save what the other computers send, and once more when that came in after all.
import { existsSync } from 'node:fs';
import { driveName, freeBytes } from './disk.js';

// A failing read can come only every 5 minutes, so a little under that still counts as 5.
const TELL_MS = 4.5 * 60000, STALE_MS = 15 * 60000, AGAIN_MS = 5 * 60000, ROUND_MS = 6 * 3600000, CALM_MS = 15 * 60000, FULL_BYTES = 100 * 2 ** 20;
const FILE_CALLS = new Set(['open', 'write', 'read', 'close', 'mkdir', 'rmdir', 'mkdtemp', 'rename', 'link', 'symlink', 'unlink', 'rm', 'copyfile', 'cp', 'utime', 'futime', 'stat', 'lstat', 'fstat', 'access', 'scandir', 'realpath', 'readlink', 'ftruncate', 'fsync', 'fdatasync', 'chmod']);
const LINE_CODES = /^(ECONN|ENOTCONN|EPIPE|ETIMEDOUT|ENET|EHOST)/;
const when = at => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const drive = folder => driveName(folder).replace(/^Drive /, 'drive ').replace(/^The /, 'the ');
const full = name => `${name} is full. Free some space, for example empty the Recycle Bin.`;

// The words never hold the text of the error: that can have the path of a file in it. Folders are the ones a file can be meant for when the error does not say.
export function whyUnsaved(error, { data, folders = [data], free = freeBytes } = {}) {
  const code = String(error?.code || '');
  if (code === 'ERR_SQLITE_ERROR' || code === 'ERR_INVALID_STATE') {
    const number = Number(error.errcode) & 255;
    if (number === 13) return { kind: 'database-full', why: full(drive(data)) };
    if (number === 5 || number === 6) return { kind: 'database-locked', why: 'another program, like a virus scanner or a backup, keeps the Rex Desk database locked. Close it or let it finish.' };
    return { kind: 'database', why: 'the Rex Desk database does not take them. If this stays, restart Rex Desk.' };
  }
  if (!FILE_CALLS.has(error?.syscall) || LINE_CODES.test(code)) return { kind: 'other', why: 'something on this computer stopped it. If this stays, restart Rex Desk.' };
  const place = error.dest || error.path, on = typeof place === 'string' && place ? drive(place) : '', file = true;
  if (code === 'ENOSPC' || code === 'EDQUOT') {
    const least = on ? null : folders.map(folder => ({ folder, left: free(folder) })).sort((one, two) => one.left - two.left)[0];
    return { kind: 'file-full', file, why: full(on || (least?.left < FULL_BYTES ? drive(least.folder) : 'the drive with the files of Rex Desk')) };
  }
  if (['EACCES', 'EPERM', 'EBUSY', 'EROFS', 'ETXTBSY'].includes(code)) return { kind: 'file-refused', file, why: 'another program has the file open, or Windows does not let Rex Desk change it. Close programs that may use it, like a virus scanner or a backup.' };
  // Two places in one error: only when the first one is there can the second be the one that is gone.
  if (error.dest && error.path && ['ENOENT', 'ENOTDIR', 'ENXIO', 'ENODEV', 'EIO'].includes(code) && !existsSync(error.path)) return { kind: 'file-missing', file, why: 'the file that was to be moved into place is not there any more. If this stays, restart Rex Desk.' };
  if (['ENOENT', 'ENOTDIR', 'ENXIO', 'ENODEV', 'EIO'].includes(code)) return { kind: 'file-gone', file, why: `${on || 'the drive with the files of Rex Desk'} or the folder for it cannot be reached. Check that the drive is connected.` };
  return { kind: 'file', file, why: 'the file cannot be saved. If this stays, restart Rex Desk.' };
}

// Words made here, in plain English. Everything else that went wrong while reading from another computer gets one of these too, and only the local log has the rest.
export const plainError = text => Object.assign(new Error(text), { plain: true });
export const READ_FAILED = 'Reading from that computer failed. Rex Desk tries again by itself.';
export function whyUnread(error, places) {
  if (error?.plain) return error.message;
  const code = String(error?.cause?.code || error?.code || '');
  if (code.startsWith('ERR_SQLITE') || code === 'ERR_INVALID_STATE' || (FILE_CALLS.has(error?.syscall) && !LINE_CODES.test(code))) return `This computer cannot save what comes from it: ${whyUnsaved(error, places).why}`;
  if (error?.name === 'TimeoutError' || error?.message === 'fetch failed' || LINE_CODES.test(code) || /^(ENOTFOUND|EAI_|UND_ERR)/.test(code)) return 'That computer does not answer. Check that it is on and that Rex Desk is open there.';
  return READ_FAILED;
}

const keyOf = change => change.uid ? `chat|${change.uid}` : `${change.kind}|${change.id}`, stampOf = change => String(change.v || change.value?._v || '');
const OWN_PARTS = new Set(['shared', 'chat', 'commands', 'files']);
// The whole error, for the local log only: "fetch failed" says nothing without its cause.
export function errorText(error) {
  const cause = error?.cause, more = cause && (cause.message || cause.code);
  return `${String(error?.message || error)}${error?.code && !String(error.message).includes(error.code) ? ` (${error.code}${error.errcode ? ` ${error.errcode}` : ''})` : ''}${more ? `: ${more}` : ''}`;
}

const NOT_NEEDED = 'The files from your other computers that could not be saved here are **not needed any more**: their chat or computer was removed.';
export const NONE_LEFT = 'No files from your other computers are waiting to be saved here any more.';

// What failed is kept record by record until it comes in: other pages that are saved do not end it, and a short failure on another page does not add to it.
export class UnsavedNotice {
  // Files have a stretch and an ending of their own (files), next to the one of changes and chat messages.
  constructor(peers, changes = null) { this.changes = changes; this.files = changes ? null : new UnsavedNotice(peers, this); this.meta = changes ? 'sync-unsaved-files' : 'sync-unsaved'; this.peers = peers; this.store = peers.store; this.waits = new Map(); this.told = {}; this.shown = {}; this.open = null; this.unsent = null; this.failedAt = 0; }
  get off() { return this.peers.stopped || this.store.closed; }
  // A stretch that was already told goes on after a restart. The cloud's copy of the records can bring the one of another computer.
  load() {
    if (this.loaded) return;
    const kept = this.store.get('meta', this.meta); this.loaded = true; if (kept?.node !== this.store.nodeId) return;
    this.told = kept.told || {}; this.open = kept.open || null;
    if (this.open) this.failedAt = Date.now();
    if (this.open) for (const part of kept.parts || []) this.waits.set(`|${part}`, { part, v: '', first: this.open.since, last: 0 });
  }
  // Was it already failing when the person was told? Then only its coming in ends it, not the other computer going off.
  known(wait) { return wait.first <= Math.max(this.open?.at || 0, this.unsent?.at || 0); }
  forget(at) {
    if (!this.waits.size) return;
    const ids = new Set((this.peers.settings().peers || []).map(peer => peer.id));
    // Of what the person was told, only that of a computer that was taken off the list goes.
    for (const [key, wait] of this.waits) if (at - wait.last > STALE_MS && !(this.known(wait) && (OWN_PARTS.has(wait.part) || ids.has(wait.part)))) this.waits.delete(key);
  }
  // Whatever goes wrong in here never stops the saving it is about.
  safely(work) { try { if (!this.off) work(); } catch (error) { try { this.log(error); } catch { /* nothing left to tell it to */ } } }
  failed(part, error, at = Date.now(), changes = []) { if (part === 'files' && this.files) return this.files.failed(part, error, at, changes); this.safely(() => this.noteFailed(part, error, at, changes)); }
  noteFailed(part, error, at, changes) {
    this.load(); this.gone = false; this.forget(at); this.failedAt = Math.max(this.failedAt, at);
    let first = this.waits.get(`|${part}`)?.first ?? at;
    const keys = changes.length ? changes.map(change => [keyOf(change), stampOf(change)]) : [[`|${part}`, '']];
    for (const [key, v] of keys) { const wait = this.waits.get(key); first = Math.min(first, wait?.first ?? at); this.waits.set(key, { part, v, first: wait?.first ?? at, last: at }); }
    if (at - first < TELL_MS) return;
    const { kind, why, file } = whyUnsaved(error, this.places()), before = this.told[kind];
    // The same reason within its 6 hours: silent while the chat still says that it does not work, one line when the chat says that it works again.
    const again = Boolean(before) && at - before < ROUND_MS;
    if ((before && first <= before) || (again && this.open) || at < (this.tryAt || 0)) return;
    const parts = new Set([...this.waits.values()].map(wait => wait.part)), chats = parts.delete('chat'), files = Boolean(this.changes), other = parts.size > 0;
    const what = [chats && 'chat messages', other && 'changes (tasks, group chats, agents)'].filter(Boolean).join(' and ');
    const text = again ? `Saving ${files ? 'files from your other computers' : 'what your other computers send'} stopped again, and may come and go.` : files ? `**New files from your other computers have not been saved here since ${when(first)}**, because this computer cannot save them: ${why} Nothing is lost: Rex Desk keeps trying by itself.` : `**New ${what} from your other computers have not been coming in since ${when(first)}**, because this computer cannot save ${file ? 'a file that comes with them' : 'them'}: ${why} Nothing is lost: Rex Desk keeps trying by itself, and they come in once saving works.`;
    const open = { since: this.open?.since ?? first, at, until: again ? before + ROUND_MS : this.open?.until || 0 }, told = again ? this.told : { ...this.told, [kind]: at }, shown = again ? `${kind} again` : kind;
    if (this.write([text], open, told)) { this.log(error); this.unsent = null; return; }
    this.tryAt = at + AGAIN_MS; this.unsent = { text, at, told, until: open.until };
    if (this.shown[shown] && at - this.shown[shown] < ROUND_MS) return;
    this.shown[shown] = at; this.log(error); this.log(text.replaceAll('**', ''));
    try { this.peers.desk.notifier?.notify({ kind: 'failed', title: files ? 'Files from your other computers are not saved here' : 'Changes from your other computers are not coming in', body: again ? 'It stopped again, and may come and go. Nothing is lost.' : `This computer cannot save ${file && !files ? 'a file that comes with them' : 'them'}: ${why} Nothing is lost.`, target: { type: 'notices', id: '' }, save: false }); } catch (failure) { this.log(failure); }
  }
  // These are saved now, in this version or a newer one.
  came(changes, at = Date.now()) {
    if (this.waits.size) this.safely(() => {
      for (const change of changes) { const key = keyOf(change), wait = this.waits.get(key); if (wait && stampOf(change) >= wait.v) this.take(key, wait); }
      this.finish(at);
    });
  }
  // start: when the read began that brought everything in. Something that failed after that is still to come.
  saved(part, start, at = Date.now()) {
    if (part === 'files' && this.files) return this.files.saved(part, start, at);
    if (this.gone) return this.dropped();
    this.safely(() => {
      this.load();
      for (const [key, wait] of this.waits) if (wait.part === part && wait.last < start) this.take(key, wait);
      this.forget(at); this.finish(at);
    });
  }
  // The last ones left the list without being saved, so this does not say that saving works.
  dropped(words = this.gone || NOT_NEEDED) {
    this.safely(() => {
      this.load(); this.gone = this.waits.size > 0 && words; if (!this.gone) return;
      if (this.open && !this.write([words], null, this.told)) return;
      this.waits.clear(); this.gone = false; this.unsent = null; this.cameIn = false; this.tryAt = 0;
    });
  }
  // One of the two can work again while the other does not.
  ending(at) {
    const other = this.changes || this.files; other.load(); const still = other.waits.size > 0 && Boolean(other.open || other.unsent);
    if (this.changes) return `**Files from your other computers are saved again** (${when(at)}).${still ? ' Changes from them still cannot be saved here.' : ''}`;
    return still ? `**Changes from your other computers come in again** (${when(at)}). Files from them still cannot be saved here.` : `**Saving works again** (${when(at)}). What your other computers sent in the meantime is coming in.`;
  }
  take(key, wait) { if (this.known(wait)) this.cameIn = true; this.waits.delete(key); }
  // It works again only after a while without any failure, and when it came and went before, not within the 6 hours of that reason.
  finish(at) {
    if (this.waits.size) return;
    const { unsent } = this;
    if (this.cameIn && (at - this.failedAt < CALM_MS || at < Math.max(this.open?.until || 0, unsent?.until || 0))) return;
    if (this.open || unsent) {
      const lines = this.cameIn ? [...(unsent ? [unsent.text] : []), this.ending(at)] : [];
      if (!this.write(lines, null, unsent && lines.length ? unsent.told : this.told)) return;
    }
    this.unsent = null; this.cameIn = false; this.tryAt = 0;
  }
  places() {
    const data = this.store.directory, folders = [data];
    try { folders.unshift(this.store.filesFolder()); } catch { /* the drive is gone */ }
    if (this.peers.desk.memory?.directory) folders.push(this.peers.desk.memory.directory);
    return { data, folders, ...(this.free ? { free: this.free } : {}) };
  }
  write(lines, open, told) {
    try {
      this.store.transaction(() => {
        for (const text of lines) if (!this.peers.desk.tellMain?.(text, { syncUnsaved: true })) this.store.event('', 'error', { message: text });
        this.store.put('meta', this.meta, { node: this.store.nodeId, open, told, parts: open ? [...new Set([...this.waits.values()].map(wait => wait.part))] : [] });
      });
    } catch { return false; }
    this.open = open; this.told = told; return true;
  }
  // This computer's own log, not the chat: here the whole error may stand.
  log(what) { console.error(`${new Date().toISOString()} ${typeof what === 'string' ? what : `Sync cannot save: ${String(what?.message || what)}`}`); }
}
