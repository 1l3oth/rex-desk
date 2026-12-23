// Says it once when this computer cannot save what the other computers send, and once when that works again.
import { driveName } from './disk.js';

// A failing read can come only every 5 minutes, so a little under that still counts as 5.
const TELL_MS = 4.5 * 60000, STALE_MS = 15 * 60000, AGAIN_MS = 5 * 60000;
const when = at => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function whyUnsaved(error, folder) {
  const code = error?.code === 'ERR_SQLITE_ERROR' ? Number(error.errcode) & 255 : 0;
  if (code === 13 || error?.code === 'ENOSPC') return `${driveName(folder).replace(/^Drive /, 'drive ').replace(/^The /, 'the ')} is full. Free some space, for example empty the Recycle Bin.`;
  if (code === 5 || code === 6) return 'another program, like a virus scanner or a backup, keeps the Rex Desk database locked. Close it or let it finish.';
  return `the Rex Desk database does not take it (${String(error?.message || error).replace(/\s+/g, ' ').slice(0, 120)}). If this stays, restart Rex Desk.`;
}

// What fails is kept by where it comes from: a small change that fits on a nearly full disk does not end it for the big one that does not.
export class UnsavedNotice {
  constructor(peers) { this.peers = peers; this.store = peers.store; }
  get off() { return this.peers.stopped || this.store.closed; }
  // A stretch that was already told goes on after a restart. The cloud's copy of the records can bring the one of another computer.
  load() {
    if (this.loaded) return; this.loaded = true;
    const kept = this.store.get('meta', 'sync-unsaved'); if (kept && kept.node === this.store.nodeId) this.now = { since: kept.since, said: true, last: new Map(kept.parts.map(part => [part, Date.now()])) };
  }
  forgetOld(at) { for (const [part, last] of this.now.last) if (at - last > STALE_MS) this.now.last.delete(part); }
  failed(part, error, at = Date.now()) {
    if (this.off) return; this.load();
    if (this.now) { this.forgetOld(at); if (!this.now.last.size && !this.now.text && !this.now.said) this.now = null; }
    const now = this.now ||= { since: at, last: new Map() }; now.last.set(part, at);
    if (now.said || at - now.since < TELL_MS || at < (now.tryAt || 0)) return;
    if (!now.text) {
      const parts = [...now.last.keys()], chats = parts.includes('chat'), other = parts.some(one => one !== 'chat');
      const what = [chats && 'chat messages', other && 'changes (tasks, group chats, agents)'].filter(Boolean).join(' and ');
      now.text = `**New ${what} from your other computers have not been coming in since ${when(now.since)}**, because this computer cannot save them: ${whyUnsaved(error, this.store.directory)} Nothing is lost: Rex Desk keeps trying by itself, and they come in once saving works.`;
    }
    now.tryAt = at + AGAIN_MS;
    now.said = this.write([now.text], { node: this.store.nodeId, since: now.since, parts: [...now.last.keys()] });
    if (!now.said) this.print(now, now.text);
  }
  // start: when the read began that brought everything in. Something that failed after that is still to come.
  saved(part, start, at = Date.now()) {
    if (this.off) return; this.load(); const now = this.now; if (!now) return;
    if ((now.last.get(part) ?? 0) < start) now.last.delete(part);
    this.forgetOld(at); if (now.last.size) return;
    if (!now.text && !now.said) { this.now = null; return; }
    now.end ||= `**Saving works again** (${when(at)}). What your other computers sent in the meantime is coming in.`;
    if (this.write(now.said ? [now.end] : [now.text, now.end], null)) this.now = null;
    else if (now.printed) this.print(now, now.end);
  }
  write(lines, keep) {
    try {
      this.store.transaction(() => {
        for (const text of lines) if (!this.peers.desk.tellMain?.(text, { syncUnsaved: true })) this.store.event('', 'error', { message: text });
        if (keep) this.store.put('meta', 'sync-unsaved', keep); else if (this.store.get('meta', 'sync-unsaved')) this.store.delete('meta', 'sync-unsaved');
      });
      return true;
    } catch { return false; }
  }
  print(now, text) { if (now.printed === text) return; now.printed = text; console.error(`${new Date().toISOString()} ${text.replaceAll('**', '')}`); }
}
