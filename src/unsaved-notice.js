// Says it when this computer cannot save what the other computers send, and once more when that came in after all.
import { driveName, freeBytes } from './disk.js';

// A failing read can come only every 5 minutes, so a little under that still counts as 5.
const TELL_MS = 4.5 * 60000, STALE_MS = 15 * 60000, AGAIN_MS = 5 * 60000, ROUND_MS = 6 * 3600000, FULL_BYTES = 100 * 2 ** 20;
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
  if (['ENOENT', 'ENOTDIR', 'ENXIO', 'ENODEV', 'EIO'].includes(code)) return { kind: 'file-gone', file, why: `${on || 'the drive with the files of Rex Desk'} or the folder for it cannot be reached. Check that the drive is connected.` };
  return { kind: 'file', file, why: 'the file cannot be saved. If this stays, restart Rex Desk.' };
}

const keyOf = change => change.uid ? `chat|${change.uid}` : `${change.kind}|${change.id}`, stampOf = change => String(change.v || change.value?._v || '');
const CLOUD_PARTS = new Set(['shared', 'chat', 'commands']);

// What failed is kept record by record until it comes in: other pages that are saved do not end it, and a short failure on another page does not add to it.
export class UnsavedNotice {
  constructor(peers) { this.peers = peers; this.store = peers.store; this.waits = new Map(); this.told = {}; this.shown = {}; this.open = null; this.unsent = null; }
  get off() { return this.peers.stopped || this.store.closed; }
  // A stretch that was already told goes on after a restart. The cloud's copy of the records can bring the one of another computer.
  load() {
    if (this.loaded) return; this.loaded = true;
    const kept = this.store.get('meta', 'sync-unsaved'); if (kept?.node !== this.store.nodeId) return;
    this.told = kept.told || {}; this.open = kept.open || null;
    if (this.open) for (const part of kept.parts || []) this.waits.set(`|${part}`, { part, v: '', first: this.open.since, last: 0 });
  }
  // Was it already failing when the person was told? Then only its coming in ends it, not the other computer going off.
  known(wait) { return wait.first <= Math.max(this.open?.at || 0, this.unsent?.at || 0); }
  forget(at) {
    if (!this.waits.size) return;
    const ids = new Set((this.peers.settings().peers || []).map(peer => peer.id));
    // Of what the person was told, only that of a computer that was taken off the list goes.
    for (const [key, wait] of this.waits) if (at - wait.last > STALE_MS && !(this.known(wait) && (CLOUD_PARTS.has(wait.part) || ids.has(wait.part)))) this.waits.delete(key);
  }
  failed(part, error, at = Date.now(), changes = []) {
    if (this.off) return; this.load(); this.forget(at);
    let first = this.waits.get(`|${part}`)?.first ?? at;
    const keys = changes.length ? changes.map(change => [keyOf(change), stampOf(change)]) : [[`|${part}`, '']];
    for (const [key, v] of keys) { const wait = this.waits.get(key); first = Math.min(first, wait?.first ?? at); this.waits.set(key, { part, v, first: wait?.first ?? at, last: at }); }
    if (at - first < TELL_MS) return;
    const { kind, why, file } = whyUnsaved(error, this.places()), before = this.told[kind];
    if ((before && (first <= before || at - before < ROUND_MS)) || at < (this.tryAt || 0)) return;
    const parts = new Set([...this.waits.values()].map(wait => wait.part)), chats = parts.has('chat'), other = parts.size > (chats ? 1 : 0);
    const what = [chats && 'chat messages', other && 'changes (tasks, group chats, agents)'].filter(Boolean).join(' and ');
    const text = `**New ${what} from your other computers have not been coming in since ${when(first)}**, because this computer cannot save ${file ? 'a file that comes with them' : 'them'}: ${why} Nothing is lost: Rex Desk keeps trying by itself, and they come in once saving works.`;
    const open = { since: this.open?.since ?? first, at }, told = { ...this.told, [kind]: at };
    if (this.write([text], open, told)) { this.log(error); this.unsent = null; return; }
    this.tryAt = at + AGAIN_MS; this.unsent = { text, kind, at, since: first };
    if (this.shown[kind] && at - this.shown[kind] < ROUND_MS) return;
    this.shown[kind] = at; this.log(error); this.log(text.replaceAll('**', ''));
    try { this.peers.desk.notifier?.notify({ kind: 'failed', title: 'Changes from your other computers are not coming in', body: `This computer cannot save ${file ? 'a file that comes with them' : 'them'}: ${why} Nothing is lost.`, target: { type: 'notices', id: '' }, save: false }); } catch (failure) { this.log(failure); }
  }
  // These are saved now, in this version or a newer one.
  came(changes, at = Date.now()) {
    if (this.off || !this.waits.size) return;
    for (const change of changes) { const key = keyOf(change), wait = this.waits.get(key); if (wait && stampOf(change) >= wait.v) this.take(key, wait); }
    this.finish(at);
  }
  // start: when the read began that brought everything in. Something that failed after that is still to come.
  saved(part, start, at = Date.now()) {
    if (this.off) return; this.load();
    for (const [key, wait] of this.waits) if (wait.part === part && wait.last < start) this.take(key, wait);
    this.forget(at); this.finish(at);
  }
  take(key, wait) { if (this.known(wait)) this.cameIn = true; this.waits.delete(key); }
  finish(at) {
    if (this.waits.size) return;
    const { unsent } = this;
    if (this.open || unsent) {
      const lines = this.cameIn ? [...(unsent ? [unsent.text] : []), `**Saving works again** (${when(at)}). What your other computers sent in the meantime is coming in.`] : [];
      if (!this.write(lines, null, unsent && lines.length ? { ...this.told, [unsent.kind]: unsent.at } : this.told)) return;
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
        this.store.put('meta', 'sync-unsaved', { node: this.store.nodeId, open, told, parts: open ? [...new Set([...this.waits.values()].map(wait => wait.part))] : [] });
      });
    } catch { return false; }
    this.open = open; this.told = told; return true;
  }
  // This computer's own log, not the chat: here the whole error may stand.
  log(what) { console.error(`${new Date().toISOString()} ${typeof what === 'string' ? what : `Sync cannot save: ${String(what?.message || what)}`}`); }
}
