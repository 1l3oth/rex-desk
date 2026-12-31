import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { starterPage } from './memory.js';
import { projectOwner } from './store.js';
import { FileNames } from './file-names.js';
import { FileWalk } from './file-walk.js';
import { fileJob } from './before-stop.js';
const starter = file => { const name = path.basename(file); if (!['user.md', 'chat-style.md'].includes(name)) return false; try { return starterPage(name, readFileSync(file, 'utf8')); } catch { return false; } };

// What is new goes up at once. Of what is older a few go in each round, and none any more when the cloud space is almost full: that room is for what is new.
const OLD = 86400000, OLD_AT_ONCE = 20, NEXT_FEW = 10000, ROOM = 0.95;
// A file the server refused, or that got no answer, waits 5 minutes, then twice as long each time. After this many in a row it is the server and not the file, so everything waits.
const IN_A_ROW = 5, FIRST_WAIT = 5 * 60000, FILE_WAIT = 6 * 3600000, PAUSE = 3600000;
const waitFor = (tries, most) => Math.min(FIRST_WAIT * 2 ** Math.min(tries - 1, 20), most);
// A clock that was set back must not make it wait for longer than it ever would.
const waits = (until, most) => until > Date.now() && until <= Date.now() + most;
const FULL = 'Your cloud space is full; files wait here until there is room.';
const EVIDENCE = /\.(png|jpe?g|webp|gif|svg|bmp|mp3|mp4|webm|wav|ogg|m4a|mov|html?|txt|md|json|pdf|log|csv)$/i;
const DATA_FOLDERS = ['uploads', 'room-images', 'artifacts'];

// The memory page, rules and playbooks of one project.
export function projectFiles(owner) {
  const name = String(owner).replace(/^project:/, '').replace(/[^a-z0-9._-]/g, ''); if (!name) return [];
  return [`projects/${name}.md`, `workflows/${name}.md`, `workflows/${name}.json`, ...['', '--bug', '--feature'].flatMap(kind => [`playbooks/${name}${kind}.json`, `playbooks/${name}${kind}.clone.json`])].map(file => `memory/${file}`);
}

export class FileBackup {
  constructor(sync) { this.sync = sync; this.names = new FileNames(this); this.folders = new FileWalk(); this.memoryDirectory = ''; this.indexFile = path.join(sync.store.directory, 'file-backup.json'); this.goneFile = path.join(sync.store.directory, 'file-backup-gone.json'); }
  roots() {
    const roots = this.sync.store.backupOff('files') ? [] : DATA_FOLDERS.map(folder => ({ prefix: `data/${folder}/`, directory: this.sync.store.media(folder), only: folder === 'artifacts' ? EVIDENCE : null }));
    if (this.memoryDirectory) roots.unshift({ prefix: 'memory/', directory: this.memoryDirectory, only: null });
    return roots;
  }
  local(key) {
    const root = this.roots().find(item => key.startsWith(item.prefix));
    if (!root || (root.only && !root.only.test(key))) return '';
    const file = path.resolve(root.directory, ...key.slice(root.prefix.length).split('/'));
    return file.startsWith(path.resolve(root.directory) + path.sep) ? file : '';
  }
  // Where a file that is not here yet goes, '' when this computer has it or does not keep it.
  wants(key) { const file = this.local(key); return file && (!existsSync(file) || starter(file)) ? file : ''; }
  write(index, key, file, data) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data); const stat = statSync(file); index.files[key] = `${stat.size}:${Math.floor(stat.mtimeMs)}`; }
  // memory/memory/ is the read-only markdown copy of linked memory: the notes sync by themselves, and private agents' notes never upload.
  kept(key) {
    if (key === 'memory/memory/') return true;
    const store = this.sync.store, agent = /^memory\/agents\/home\/([^/]+)\/$/.exec(key), run = /^data\/artifacts\/([^/]+)\/$/.exec(key);
    return agent ? store.privateAgent(agent[1]) : run ? store.privateRun(run[1]) : false;
  }
  // owner: the agent, "project:<name>" or "files" (the backup part) these belong to.
  forget(prefixes, owner) {
    const index = this.index(), { account, connection } = this.sync;
    if (index) { for (const key of Object.keys(index.files)) if (prefixes.some(prefix => key.startsWith(prefix))) delete index.files[key]; this.saveIndex(index); }
    // Noted first: when the account's folder does not answer now, the next round takes them out.
    if (account?.saved?.url && account.saved.url === connection?.url) { this.saveGone([...this.gone().filter(item => !prefixes.includes(item.prefix)), ...prefixes.map(prefix => ({ prefix, owner }))]); void this.run(); }
  }
  gone() { try { return JSON.parse(readFileSync(this.goneFile, 'utf8')); } catch { return []; } }
  saveGone(items) { writeFileSync(`${this.goneFile}.tmp`, JSON.stringify(items), { mode: 0o600 }); renameSync(`${this.goneFile}.tmp`, this.goneFile); }
  // Back in the cloud: nothing of it is removed any more, and what another computer still removed is sent again.
  comesBack(owner) { const gone = this.gone(), left = gone.filter(item => item.owner !== owner); if (left.length < gone.length) this.saveGone(left); this.recheck = true; }
  async removeGone() {
    if (!this.gone().length || !this.hosted()) return;
    // This computer's own change goes up first, then the cloud says what is out: it can be back since this was noted.
    await this.sync.flush(); if (this.sync.closed) return;
    const out = await this.stillOut(); if (this.sync.closed) return;
    const prefixes = this.gone().filter(item => out(item.owner)).map(item => item.prefix); if (!prefixes.length) return;
    await this.removeFromFolder(prefixes);
    this.saveGone(this.gone().filter(item => !prefixes.includes(item.prefix)));
  }
  // Out here and in the cloud. Anything else waits: this computer or the cloud does not know the newest yet.
  async stillOut() {
    const { store } = this.sync, rows = await this.sync.cloudCards();
    const cards = new Map(), team = new Map(); let parts = {};
    for (const row of rows) {
      const value = JSON.parse(row.value); if (row.kind === 'backup') { parts = value; continue; }
      cards.set(row.id, value); if (value.projectSlug) { const name = projectOwner(value.projectSlug); team.set(name, [...(team.get(name) || []), value]); }
    }
    return owner => {
      if (owner === 'files') return store.backupOff('files') && parts.files === false;
      if (owner.startsWith('project:')) return store.privateAgent(owner) && (!team.has(owner) || team.get(owner).some(card => card.noCloud));
      return (!store.get('specialist', owner) || store.privateAgent(owner)) && (!cards.has(owner) || Boolean(cards.get(owner).noCloud));
    };
  }
  stillHere(key) { const run = /^data\/artifacts\/([^/]+)\//.exec(key)?.[1]; return !run || Boolean(this.sync.store.get('run', run)); }
  // A file noted as backed up that is not in the account's folder any more is sent again, unless its chat is gone here.
  async findLost(index) {
    const lost = Boolean(this.recheck); this.recheck = false;
    try {
      if (this.sync.lock) { await this.names.look(index, { lost }); return; }
      const there = new Set((await this.sync.account.listFiles()).map(file => file.path));
      for (const key of Object.keys(index.files)) if (!there.has(this.remoteKey(key)) && this.stillHere(key)) delete index.files[key];
      this.saveIndex(index);
    } catch (error) { this.recheck = lost; throw error; }
  }
  async removeFromFolder(prefixes) {
    if (this.sync.lock) { await this.names.remove(prefixes); return; }
    const mine = `${this.sync.workspace}/`;
    for (const file of await this.sync.account.listFiles()) if (file.path.startsWith(mine) && prefixes.some(prefix => file.path.slice(mine.length).startsWith(prefix))) await this.sync.account.deleteFile(file.path);
  }
  async restoreFromFolder() {
    if (this.sync.lock) return this.names.restore();
    const { store, account } = this.sync, mine = `${this.sync.workspace}/`;
    let restored = 0; const index = { files: {} };
    for (const item of await account.listFiles()) {
      if (!item.path.startsWith(mine)) continue;
      const key = item.path.slice(mine.length), file = this.wants(key); if (!file) continue;
      const bytes = await account.getFile(item.path); if (!bytes) continue;
      try { this.write(index, key, file, store.decryptBytes(bytes.toString('base64'))); restored += 1; } catch {}
    }
    this.saveIndex(index);
    return { restored };
  }
  async walk() {
    const { sync } = this, out = new Set(sync.store.privateOwners().filter(id => id.startsWith('project:')).flatMap(projectFiles));
    const found = await this.folders.look(this.roots(), { enter: key => !this.kept(key), stop: () => Boolean(sync.closed) });
    return found.filter(item => !out.has(item.key) && !starter(item.file));
  }
  // Rex Desk Plus brings files from the cloud and backs them up. Without it (stopped or ended) nothing is fetched or uploaded:
  // files open only from this computer's disk. Unknown (not checked yet) counts as on; the service's 402 turns it off until a check says paid.
  plus() { const space = this.sync.space; return !this.unpaid && !(space && !space.paid); }
  unpaidIf(error) { if (error?.status === 402) { this.unpaid = true; return true; } return false; }
  async fetchOne(key) {
    const file = this.local(key);
    if (!file) return this.miss(key, this.sync.store.backupOff('files') ? 'off' : 'not-kept');
    if (existsSync(file)) return true;
    if (!this.plus()) return this.miss(key, 'not-paid');
    const { store, client, workspace, account } = this.sync;
    if (!this.sync.ready) return this.miss(key, 'not-connected');
    let failed = null;
    if (account?.signedIn) {
      if (!this.hosted()) await account.adoptDatabase?.(this.sync.connection).catch(() => false);
      try {
        if (this.sync.lock) { const got = await this.names.get(key); return got.data ? this.save(key, file, () => got.data) : this.miss(key, got.why); }
        const bytes = await account.getFile(this.remoteKey(key));
        if (bytes) return this.save(key, file, () => store.decryptBytes(bytes.toString('base64')));
      } catch (error) { if (this.unpaidIf(error)) return this.miss(key, 'not-paid'); failed = error; }
    }
    // A locked copy has no files of its own, and the real name of one is never sent there.
    if (!this.sync.lock) try {
      const got = await client.execute({ sql: 'SELECT data FROM rex_files WHERE workspace=? AND path=?', args: [workspace, key] });
      if (got.rows[0]) return this.save(key, file, () => store.decryptBytes(String(got.rows[0].data)));
    } catch (error) { failed ||= error; }
    if (failed?.code === 'too_big') return this.miss(key, 'too-big', failed.message);
    return failed ? this.miss(key, 'failed', failed.message || String(failed)) : this.miss(key, 'not-in-backup');
  }
  save(key, file, open) {
    let data; try { data = open(); } catch { return this.miss(key, 'failed', 'It could not be unlocked with this workspace key.'); }
    try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data); } catch (error) { return this.miss(key, 'failed', error.message); }
    this.missing?.delete(key); return true;
  }
  miss(key, reason, detail = '') { (this.missing ||= new Map()).set(key, { reason, detail: String(detail).slice(0, 200) }); return false; }
  why(key) { return this.missing?.get(key) || null; }
  hosted() { const { account, connection } = this.sync; return Boolean(account?.signedIn && connection?.url && account.saved?.url === connection.url); }
  remoteKey(key) { return `${this.sync.workspace}/${key}`; }
  // No answer at all: is it this file, or does the account answer nothing any more? Then the others need not wait for it one by one.
  // What went up counts at once: the account is asked for the space only twice an hour, and a fast line fills the last room in between.
  async putFile(name, bytes) {
    const { account } = this.sync;
    try { await account.putFile(name, bytes); } catch (error) { if (error.code === 'no_answer' && account.answers) error.away = !await account.answers(); throw error; }
    const files = this.sync.space?.files; if (files) files.used = (files.used || 0) + bytes.length;
  }
  // The files of old backups, which stood in the database. One that is refused stays there and is tried again later. now: all are tried at once.
  // Null when none is left or the backup pauses, else why one did not go.
  async moveToFolder(index, { now = false } = {}) {
    const { client, workspace, account, connection } = this.sync, signIn = account.saved, old = index.old ||= {}; let left = null;
    if (!now && (this.full || waits(index.pause?.until, PAUSE))) return null;
    const moved = () => { if (this.sync.closed || this.sync.connection?.url !== connection?.url || account.saved !== signIn) throw new Error('The Rex Desk account changed, so this backup stopped.'); };
    const { rows } = await client.execute({ sql: 'SELECT path,updated_at FROM rex_files WHERE workspace=?', args: [workspace] }), names = new Set(rows.map(row => String(row.path)));
    for (const key of Object.keys(old)) if (!names.has(key)) delete old[key];
    const there = new Map((rows.length ? await account.listFiles() : []).map(file => [file.path, Date.parse(file.uploaded)])); this.inRow = 0;
    for (const row of rows.toSorted((a, b) => Number(Boolean(old[a.path])) - Number(Boolean(old[b.path])))) {
      moved(); const key = String(row.path), name = this.remoteKey(key); if (!now && waits(old[key]?.until, FILE_WAIT)) { left ||= new Error(old[key].why); continue; }
      // The folder can have a newer one by now: the old one must not take its place.
      if (!there.has(name) || Date.parse(row.updated_at) > there.get(name)) {
        const got = await client.execute({ sql: 'SELECT data FROM rex_files WHERE workspace=? AND path=?', args: [workspace, key] }); moved();
        if (got.rows[0]) try { await this.putFile(name, Buffer.from(String(got.rows[0].data), 'base64')); } catch (error) {
          moved(); left = error; if (this.refused(error, { key }, index, 0, old)) { this.saveIndex(index); return left; } continue;
        }
      }
      await client.execute({ sql: 'DELETE FROM rex_files WHERE workspace=? AND path=?', args: [workspace, key] }); this.took(index, key, old);
    }
    if (!left) { index.inFolder = true; delete index.old; } this.saveIndex(index); return left;
  }
  index() { try { return JSON.parse(readFileSync(this.indexFile, 'utf8')); } catch { return null; } }
  saveIndex(index) { const temporary = `${this.indexFile}.tmp`; writeFileSync(temporary, JSON.stringify(index), { mode: 0o600 }); renameSync(temporary, this.indexFile); }
  async backup() {
    if (!this.hosted()) await this.sync.account?.adoptDatabase?.(this.sync.connection).catch(() => false);
    if (!this.hosted()) return { uploaded: 0, skipped: 'Files are kept only with a Rex Desk account backup.' };
    if (!this.plus()) return { uploaded: 0, skipped: 'Files are backed up with Rex Desk Plus.' };
    const { store } = this.sync;
    const index = this.index() || { files: {} }; let uploaded = 0;
    if (waits(index.pause?.until, PAUSE)) return { uploaded: 0, skipped: index.pause.why };
    this.inRow = 0;
    if (this.sync.lock) return this.names.send(index);
    const signIn = this.sync.account.saved, moved = () => this.sync.account.saved !== signIn || Boolean(this.sync.lock || this.sync.halted || this.sync.shut);
    for (const item of this.round(index, await this.unsent(index))) {
      if (this.newer(uploaded)) break;
      if (moved()) { this.saveIndex(index); return { uploaded, skipped: 'The Rex Desk account changed, so this backup stopped.' }; }
      let data; try { data = readFileSync(item.file); } catch { continue; }
      try { await this.putFile(this.remoteKey(item.key), Buffer.from(store.encryptBytes(data), 'base64')); }
      catch (error) {
        if (moved()) { this.saveIndex(index); return { uploaded, skipped: 'The Rex Desk account changed, so this backup stopped.' }; }
        const end = this.refused(error, item, index, uploaded); if (!end) continue;
        this.saveIndex(index); return end;
      }
      if (moved()) { this.saveIndex(index); return { uploaded, skipped: 'The Rex Desk account changed, so this backup stopped.' }; }
      // Saved after every file: whatever ends this round, none of them goes up a second time.
      index.files[item.key] = item.stamp; uploaded += 1; this.took(index, item.key); this.saveIndex(index);
    }
    this.saveIndex(index);
    return this.full ? { uploaded, skipped: FULL } : { uploaded };
  }
  async unsent(index) {
    const items = (await this.walk()).filter(item => index.files[item.key] !== item.stamp && index.skipped?.[item.key] !== item.stamp), here = new Set(items.map(item => item.key));
    for (const key of Object.keys(index.later || {})) if (!here.has(key)) delete index.later[key];
    if (!items.length) delete index.pause;
    // The newest first. What did not go before comes last, so it holds up none of the others.
    return items.sort((a, b) => Number(Boolean(index.later?.[a.key])) - Number(Boolean(index.later?.[b.key])) || b.at - a.at || (a.key < b.key ? -1 : 1));
  }
  // What goes up now, of everything that did not go yet. In a full cloud only what came after it was full is tried: it can be small enough.
  round(index, items) {
    const { limit = 0, used = 0 } = this.sync.space?.files || {}, day = Date.now() - OLD; let old = 0, room = limit ? limit * ROOM - used : Infinity;
    const ready = items.filter(item => !this.rests(index, item.key) && (!this.full || item.at > this.fullAt));
    const now = ready.filter(item => {
      const size = Number.parseInt(item.stamp, 10), fresh = item.at >= day; if (!fresh && (old >= OLD_AT_ONCE || size > room)) return false;
      room -= size; if (!fresh) old += 1; return true;
    });
    this.more = old > 0 && now.length < ready.length;
    return now;
  }
  // Something changed here meanwhile: after a few files the round begins anew, so what is new never waits for the rest.
  newer(uploaded) { return Boolean(this.again) && uploaded >= OLD_AT_ONCE; }
  rests(index, key) { return waits(index.later?.[key]?.until, FILE_WAIT); }
  took(index, key, later = index.later) { this.inRow = 0; delete later?.[key]; delete index.pause; }
  // The account did not take a file: null goes on with the next one, anything else ends this round. old: what waits of the files of an old backup.
  refused(error, item, index, uploaded, old = null) {
    const tooBig = error.code === 'too_big'; if (tooBig && !old) { (index.skipped ||= {})[item.key] = item.stamp; return null; }
    if (this.unpaidIf(error)) return { uploaded, skipped: 'Files are backed up with Rex Desk Plus.' };
    const slower = error.status === 429 || error.away;
    if (slower || tooBig || error.code === 'no_answer' || error.status >= 500 || [400, 404, 408].includes(error.status)) {
      const why = String(error.message || error).slice(0, 200), next = (old, most) => { const tries = (old?.tries || 0) + 1; return { tries, until: Date.now() + waitFor(tries, most), why }; };
      if (!slower) { const later = old || (index.later ||= {}); later[item.key] = next(later[item.key], FILE_WAIT); }
      if (!tooBig) this.inRow += 1; const all = slower || this.inRow >= IN_A_ROW; if (all) index.pause = next(index.pause, PAUSE);
      this.saveIndex(index); return all ? { uploaded, skipped: why } : null;
    }
    if (error.code !== 'quota' && error.status !== 413) throw error;
    this.full = true; this.fullAt = Date.now(); this.error = error.message; this.sync.filesFull?.(); this.sync.notify?.(); return { uploaded, skipped: error.message };
  }
  async restoreMissing() {
    const fromFolder = this.hosted() ? (await this.restoreFromFolder()).restored : 0;
    const { client, store, workspace } = this.sync;
    const listed = await client.execute({ sql: 'SELECT path FROM rex_files WHERE workspace=?', args: [workspace] });
    let restored = fromFolder; const index = this.index() || { files: {} };
    for (const row of listed.rows) {
      const file = this.wants(String(row.path)); if (!file) continue;
      const got = await client.execute({ sql: 'SELECT data FROM rex_files WHERE workspace=? AND path=?', args: [workspace, row.path] });
      if (!got.rows[0]) continue;
      try { this.write(index, String(row.path), file, store.decryptBytes(String(got.rows[0].data))); restored += 1; } catch {}
    }
    this.saveIndex(index);
    return { restored };
  }
  soon(delay = 20000) {
    if (this.soonTimer || this.sync.closed) return;
    this.soonTimer = setTimeout(() => { this.soonTimer = null; void this.run(); }, delay); this.soonTimer.unref?.();
  }
  run() {
    if (this.running) { this.again = true; return this.running.then(() => this.running); }
    if (!this.sync.ready || this.sync.closed || (!this.plus() && !this.gone().length && !this.names.due())) return Promise.resolve();
    this.more = false;
    this.running = fileJob('cloud copy of files', async () => {
      try {
        await this.removeGone(); if (!this.plus()) { if (this.names.due()) await this.names.look(this.index() || { files: {} }); return; }
        if (!this.index()) { const result = await this.restoreMissing(); this.lastRestored = result.restored; if (result.restored) this.sync.notify(); }
        if (this.hosted() && !this.index()?.inFolder) await this.moveToFolder(this.index() || { files: {} });
        if (this.hosted() && (this.recheck || this.names.due())) await this.findLost(this.index());
        await this.backup(); const kept = this.index(); this.error = kept?.pause?.why || Object.values({ ...kept?.old, ...kept?.later })[0]?.why || '';
      } catch (error) { this.error = String(error.message || error); this.more = false; }
      finally { this.running = null; if (this.again && !this.sync.closed) { this.again = false; this.running = this.run(); } else if (this.more) this.soon(NEXT_FEW); }
    });
    return this.running;
  }
}
