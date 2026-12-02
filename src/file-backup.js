import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { starterPage } from './memory.js';
// A memory page that is still the blank starter (see starterPage): a restore may replace it, a backup never sends it.
const starter = file => { const name = path.basename(file); if (!['user.md', 'chat-style.md'].includes(name)) return false; try { return starterPage(name, readFileSync(file, 'utf8')); } catch { return false; } };

// Files a workspace keeps beside its database: pictures attached in chats, room pictures, screenshots and other evidence, and
// the person's memory folder (who they are, their profile photo, agents' notes and homes). The database backup has the chats;
// this keeps the files they point to, so a reinstall, a cleared data folder or a new computer gets everything back.
// Up to 25 MB, so a screen recording of the work goes too (the account service takes files up to 50 MB; 4 MB left every
// recording on the computer that made it, L44).
export const FILE_LIMIT = 25 * 1024 * 1024;
// Each folder has its own limit, so one busy folder never crowds out the others.
const MAX_FILES = 2000;
// Evidence folders keep what proves the work (pictures, recordings, reports, text); an agent's copy of source code is not kept.
export const EVIDENCE = /\.(png|jpe?g|webp|gif|svg|bmp|mp3|mp4|webm|wav|ogg|m4a|mov|html?|txt|md|json|pdf|log|csv)$/i;
const SKIP = new Set(['node_modules', '.git', '.cache', 'cache', 'worktrees', 'tmp', 'temp', '__pycache__', '.venv', 'venv', 'dist', 'build']);
const DATA_FOLDERS = ['uploads', 'room-images', 'artifacts'];

export class FileBackup {
  constructor(sync) { this.sync = sync; this.memoryDirectory = ''; this.indexFile = path.join(sync.store.directory, 'file-backup.json'); }
  // Each backed-up file has a key: data/<folder>/... inside the workspace, memory/... inside the memory folder.
  roots() {
    // The memory folder first: who the person is and their photo matter most.
    // Pictures and files (data/...) stay here when the person left them out of the backup; the memory folder always goes.
    const roots = this.sync.store.backupOff('files') ? [] : DATA_FOLDERS.map(folder => ({ prefix: `data/${folder}/`, directory: this.sync.store.media(folder), only: folder === 'artifacts' ? EVIDENCE : null }));
    if (this.memoryDirectory) roots.unshift({ prefix: 'memory/', directory: this.memoryDirectory, only: null });
    return roots;
  }
  // The local file for a key, never outside its root.
  local(key) {
    const root = this.roots().find(item => key.startsWith(item.prefix));
    if (!root || (root.only && !root.only.test(key))) return '';
    const file = path.resolve(root.directory, ...key.slice(root.prefix.length).split('/'));
    return file.startsWith(path.resolve(root.directory) + path.sep) ? file : '';
  }
  // Folders of a project kept out of the cloud stay here: an agent's own folder and the evidence of its chats.
  kept(key) {
    const store = this.sync.store, agent = /^memory\/agents\/home\/([^/]+)\/$/.exec(key), run = /^data\/artifacts\/([^/]+)\/$/.exec(key);
    return agent ? store.privateAgent(agent[1]) : run ? store.privateRun(run[1]) : false;
  }
  // The backup forgets these folders, so they go up again if the project uses the cloud later.
  forget(prefixes) {
    const index = this.index(); if (!index) return;
    for (const key of Object.keys(index.files)) if (prefixes.some(prefix => key.startsWith(prefix))) delete index.files[key];
    this.saveIndex(index);
    // The private folder forgets them too (the database copy is deleted by the caller's SQL).
    if (this.hosted()) void this.removeFromFolder(prefixes).catch(error => { this.error = String(error.message || error); });
  }
  async removeFromFolder(prefixes) {
    const mine = `${this.sync.workspace}/`;
    for (const file of await this.sync.account.listFiles()) if (file.path.startsWith(mine) && prefixes.some(prefix => file.path.slice(mine.length).startsWith(prefix))) await this.sync.account.deleteFile(file.path);
  }
  // A new computer or a reinstall on an account backup: every file of this workspace that is missing here comes back.
  async restoreFromFolder() {
    const { store, account } = this.sync, mine = `${this.sync.workspace}/`;
    let restored = 0; const index = { files: {} };
    for (const item of await account.listFiles()) {
      if (!item.path.startsWith(mine)) continue;
      const key = item.path.slice(mine.length), file = this.local(key);
      if (!file || (existsSync(file) && !starter(file))) continue;
      const bytes = await account.getFile(item.path); if (!bytes) continue;
      try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, store.decryptBytes(bytes.toString('base64'))); restored += 1;
        const stat = statSync(file); index.files[key] = `${stat.size}:${Math.floor(stat.mtimeMs)}`; } catch { /* another vault key, or no room */ }
    }
    this.saveIndex(index);
    return { restored };
  }
  walk() {
    const found = [];
    for (const root of this.roots()) {
      let counted = 0;
      const visit = (directory, relative) => {
        let entries; try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
          if (counted >= MAX_FILES) return;
          const full = path.join(directory, entry.name), key = `${root.prefix}${relative}${entry.name}`;
          if (entry.isDirectory()) { if (!SKIP.has(entry.name.toLowerCase()) && !this.kept(`${key}/`)) visit(full, `${relative}${entry.name}/`); continue; }
          if (!entry.isFile() || /\.(tmp|lock)$/i.test(entry.name) || (root.only && !root.only.test(entry.name)) || starter(full)) continue;
          try { const stat = statSync(full); if (stat.size <= FILE_LIMIT) { counted += 1; found.push({ key, file: full, stamp: `${stat.size}:${Math.floor(stat.mtimeMs)}` }); } } catch { /* gone */ }
        }
      };
      visit(root.directory, '');
    }
    return found;
  }
  // A backup on the person's Rex Desk account keeps its files in the account's private folder, not in the database.
  // A database of the person's own (set up by hand) keeps them in the database, as before.
  // One file, fetched the moment someone opens it, from the account's private folder or the database: a new device does not wait
  // for every picture and page to come down before it opens, and a page from the other computer shows when it is clicked.
  // When it cannot, why stays in missing (see why), so the chat can say so instead of waiting forever.
  async fetchOne(key) {
    const file = this.local(key);
    if (!file) return this.miss(key, this.sync.store.backupOff('files') ? 'off' : 'not-kept');
    if (existsSync(file)) return true;
    const { store, client, workspace, account } = this.sync;
    if (!this.sync.ready) return this.miss(key, 'not-connected');
    let failed = null;
    // The account's folder is asked whenever the account is signed in, even when its sign-in was saved without the database
    // (hosted() false): the file is read only, and a folder the service keeps closed just answers with an error.
    if (account?.signedIn) {
      if (!this.hosted()) await account.adoptDatabase?.(this.sync.connection).catch(() => false);
      try {
        const bytes = await account.getFile(this.remoteKey(key));
        if (bytes) return this.save(key, file, () => store.decryptBytes(bytes.toString('base64')));
      } catch (error) { failed = error; }
    }
    try {
      const got = await client.execute({ sql: 'SELECT data FROM rex_files WHERE workspace=? AND path=?', args: [workspace, key] });
      if (got.rows[0]) return this.save(key, file, () => store.decryptBytes(String(got.rows[0].data)));
    } catch (error) { failed ||= error; }
    // The account service will not hand over a file this big: said as such, not as a passing failure.
    if (failed?.code === 'too_big') return this.miss(key, 'too-big', failed.message);
    return failed ? this.miss(key, 'failed', failed.message || String(failed)) : this.miss(key, 'not-in-backup');
  }
  save(key, file, open) {
    let data; try { data = open(); } catch { return this.miss(key, 'failed', 'It could not be unlocked with this workspace key.'); }
    try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data); } catch (error) { return this.miss(key, 'failed', error.message); }
    this.missing?.delete(key); return true;
  }
  miss(key, reason, detail = '') { (this.missing ||= new Map()).set(key, { reason, detail: String(detail).slice(0, 200) }); return false; }
  // Why the last fetch of this file did not bring it: off (pictures and files left out of the backup), not-kept (not a file the
  // backup keeps), not-connected (cloud backup not open here), not-in-backup, too-big (the account service will not hand it
  // over), or failed (with the error). Null when unknown.
  why(key) { return this.missing?.get(key) || null; }
  hosted() { const { account, connection } = this.sync; return Boolean(account?.signedIn && connection?.url && account.saved?.url === connection.url); }
  remoteKey(key) { return `${this.sync.workspace}/${key}`; }
  // A workspace that kept its files in the database before moves them to the private folder once, then empties them
  // out of the database, which is what made the backup big.
  async moveToFolder(index) {
    const { client, store, workspace, account } = this.sync;
    const listed = await client.execute({ sql: 'SELECT path FROM rex_files WHERE workspace=?', args: [workspace] });
    for (const row of listed.rows) {
      const got = await client.execute({ sql: 'SELECT data FROM rex_files WHERE workspace=? AND path=?', args: [workspace, row.path] });
      if (got.rows[0]) await account.putFile(this.remoteKey(String(row.path)), Buffer.from(String(got.rows[0].data), 'base64'));
      await client.execute({ sql: 'DELETE FROM rex_files WHERE workspace=? AND path=?', args: [workspace, row.path] });
    }
    index.inFolder = true; this.saveIndex(index); void store;
  }
  index() { try { return JSON.parse(readFileSync(this.indexFile, 'utf8')); } catch { return null; } }
  saveIndex(index) { const temporary = `${this.indexFile}.tmp`; writeFileSync(temporary, JSON.stringify(index), { mode: 0o600 }); renameSync(temporary, this.indexFile); }
  // Upload new and changed files, one at a time. Files deleted here stay in the backup.
  // Files go only to the Rex Desk account's private folder, never into a database: a backup to a Turso database of the
  // person's own keeps the chats and settings, and leaves pictures and files on this computer (files made a database big).
  async backup() {
    if (!this.hosted()) await this.sync.account?.adoptDatabase?.(this.sync.connection).catch(() => false);
    if (!this.hosted()) return { uploaded: 0, skipped: 'Files are kept only with a Rex Desk account backup.' };
    const { store } = this.sync;
    const index = this.index() || { files: {} }; let uploaded = 0;
    if (this.full) return { uploaded: 0, skipped: 'Your cloud space is full; files wait here until there is room.' };
    // The sign-in this batch is for: when the account signs out or switches mid-batch, the rest is never sent to the new one.
    const signIn = this.sync.account.saved, moved = () => this.sync.account.saved !== signIn;
    for (const item of this.walk()) {
      if (moved()) { this.saveIndex(index); return { uploaded, skipped: 'The Rex Desk account changed, so this backup stopped.' }; }
      if (index.files[item.key] === item.stamp || index.skipped?.[item.key] === item.stamp) continue;
      let data; try { data = readFileSync(item.file); } catch { continue; }
      try { await this.sync.account.putFile(this.remoteKey(item.key), Buffer.from(store.encryptBytes(data), 'base64')); }
      catch (error) {
        // A late error for the old account never pauses uploads or marks a file as skipped for the new one.
        if (moved()) { this.saveIndex(index); return { uploaded, skipped: 'The Rex Desk account changed, so this backup stopped.' }; }
        // One file the account service will not take (too big for it) is skipped and remembered, never mistaken for a full space.
        // Recorded as skipped, not as backed up: it is tried again only when it changes, and is never counted as in the cloud.
        if (error.code === 'too_big') { (index.skipped ||= {})[item.key] = item.stamp; continue; }
        if (error.code !== 'quota' && error.status !== 413) throw error;
        // Full: stop here; what went up stays recorded, the rest waits. Chats keep syncing, they are not files.
        this.full = true; this.error = error.message; this.saveIndex(index); this.sync.notify?.();
        return { uploaded, skipped: error.message };
      }
      // A file that went up for the old account is not counted as backed up for the new one.
      if (moved()) { this.saveIndex(index); return { uploaded, skipped: 'The Rex Desk account changed, so this backup stopped.' }; }
      index.files[item.key] = item.stamp; uploaded += 1;
      if (uploaded % 20 === 0) this.saveIndex(index);
    }
    this.saveIndex(index);
    return { uploaded };
  }
  // A workspace without its file list lost its files (a reinstall, a cleared data folder, a new computer): put back every
  // backed-up file that is missing here. Files already here are kept as they are.
  async restoreMissing() {
    // An account backup takes its folder first, then anything another computer still kept in the database (it moves it later).
    const fromFolder = this.hosted() ? (await this.restoreFromFolder()).restored : 0;
    const { client, store, workspace } = this.sync;
    const listed = await client.execute({ sql: 'SELECT path FROM rex_files WHERE workspace=?', args: [workspace] });
    let restored = fromFolder; const index = this.index() || { files: {} };
    for (const row of listed.rows) {
      const file = this.local(String(row.path));
      if (!file || (existsSync(file) && !starter(file))) continue;
      const got = await client.execute({ sql: 'SELECT data FROM rex_files WHERE workspace=? AND path=?', args: [workspace, row.path] });
      if (!got.rows[0]) continue;
      try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, store.decryptBytes(String(got.rows[0].data))); restored += 1;
        const stat = statSync(file); index.files[String(row.path)] = `${stat.size}:${Math.floor(stat.mtimeMs)}`; } catch { /* another vault key, or no room */ }
    }
    // What came back is already in the backup, so it is not uploaded again.
    this.saveIndex(index);
    return { restored };
  }
  // Soon after something changes (a picture attached, a photo set), without starting over on every chat message.
  soon(delay = 20000) {
    if (this.soonTimer || this.sync.closed) return;
    this.soonTimer = setTimeout(() => { this.soonTimer = null; void this.run(); }, delay); this.soonTimer.unref?.();
  }
  // Run after each connection, soon after changes and every few minutes; one pass at a time.
  // A call during a pass gets one more pass after it, so a file added meanwhile is not missed.
  run() {
    if (this.running) { this.again = true; return this.running.then(() => this.running); }
    if (!this.sync.ready || this.sync.closed) return Promise.resolve();
    this.running = (async () => {
      try {
        if (!this.index()) { const result = await this.restoreMissing(); this.lastRestored = result.restored; if (result.restored) this.sync.notify(); }
        if (this.hosted() && !this.index()?.inFolder) await this.moveToFolder(this.index() || { files: {} });
        await this.backup(); this.error = '';
      } catch (error) { this.error = String(error.message || error); }
      finally { this.running = null; if (this.again && !this.sync.closed) { this.again = false; this.running = this.run(); } }
    })();
    return this.running;
  }
}
