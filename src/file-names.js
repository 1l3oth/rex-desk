// The files of a locked cloud copy: their names in the account's folder are hashes, and a locked entry for each says which file it is and how it opens.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LOCK_METHOD, NONCE, TAG, cloudId } from './cloud-lock.js';

// The list of the files is one record for each of them, by its real name.
export const FILE_KIND = 'filename';
const HIDDEN = /^(data|memory)\/[\w-]{43}\/[\w-]{43}(\.[\w-]{22})?$/;
// Files are taken out by the folder of a run or of an agent, so those are the folders that can be found without the list.
const FOLDER = /^(?:data\/artifacts|memory\/agents\/home)\/[^/]+\//;
const AT_ONCE = 20, MOVE_BYTES = 50 * 1024 * 1024, KEEP_MS = 7 * 86400000, LOOK_MS = 10 * 60000;

const topOf = key => key.slice(0, key.indexOf('/') + 1);
const folderOf = key => FOLDER.exec(key)?.[0] || topOf(key);
const hiddenFolder = (idKey, folder) => `${topOf(folder)}${cloudId(idKey, 'filefolder', folder)}/`;
const stemOf = (idKey, key) => `${hiddenFolder(idKey, folderOf(key))}${cloudId(idKey, FILE_KIND, key)}`;
const bare = name => name.split('.')[0];
const hash = (method, bytes) => createHash(method).update(bytes).digest('hex');
// The MD5 of what lies in the folder for this entry.
const sumOf = entry => entry.sum || entry.md5;

// The entry of a file from before the lock, whose bytes stay as they are. sum: the MD5 the storage gives for them. Null for a name that is not one of ours.
export const entryBefore = (idKey, key, sum) => (/^(data|memory)\/./.test(key) && !HIDDEN.test(key) && /^[0-9a-f]{32}$/.test(sum) ? { at: stemOf(idKey, key), sum } : null);

export const fileKey = (copyKey, at) => Buffer.from(hkdfSync('sha256', copyKey, at, 'rexdesk-cloud-files-1', 32));
const placeOf = (desk, at) => Buffer.from(JSON.stringify(['rexdesk-cloud-file', LOCK_METHOD, desk, at]));
export function sealFile(key, desk, at, data) {
  const nonce = randomBytes(NONCE), cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG }); cipher.setAAD(placeOf(desk, at));
  const sealed = Buffer.concat([cipher.update(data), cipher.final()]); return Buffer.concat([Buffer.from([LOCK_METHOD]), nonce, cipher.getAuthTag(), sealed]);
}
// Null when it is not the file with this key at this place, or was changed.
export function openFile(key, desk, at, bytes) {
  if (bytes.length < 1 + NONCE + TAG || bytes[0] !== LOCK_METHOD) return null;
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(1, 1 + NONCE), { authTagLength: TAG });
    cipher.setAAD(placeOf(desk, at)); cipher.setAuthTag(bytes.subarray(1 + NONCE, 1 + NONCE + TAG));
    return Buffer.concat([cipher.update(bytes.subarray(1 + NONCE + TAG)), cipher.final()]);
  } catch { return null; }
}

export class FileNames {
  constructor(files) { Object.assign(this, { files, sync: files.sync, lost: new Set(), readable: new Set(), looked: '', lookAt: 0 }); }
  remote(name) { return this.files.remoteKey(name); }
  here(key) { return this.sync.store.get(FILE_KIND, key) || null; }

  // The entries that count now, by real name: for these files, or for all. What waits here to go up comes before what stands there.
  // What is read is kept here as well, like every other entry: with it an older one put back is noticed, and a copy made anew from here has them all.
  async entries(keys = null) {
    const { sync } = this, { store } = sync, read = [], out = new Map();
    const ask = async (where, args) => { const { rows } = await sync.client.execute({ sql: `SELECT kind,id,v,value FROM rex_records WHERE workspace=? AND kind='${FILE_KIND}' AND ${where}`, args: [sync.workspace, ...args] }); read.push(...await sync.readRows('rex_records', rows)); return rows; };
    if (keys) for (let at = 0; at < keys.length; at += 100) { const part = keys.slice(at, at + 100); await ask(`id IN (${part.map(() => '?').join(',')})`, part.map(key => sync.nameUpThere(FILE_KIND, key))); }
    else for (let after = ''; ;) { const rows = await ask('id>? ORDER BY id LIMIT 1000', [after]); if (rows.length < 1000) break; after = rows.at(-1).id; }
    const own = keys || store.db.prepare('SELECT id FROM records WHERE kind=?').all(FILE_KIND).map(row => row.id), waits = this.waiting();
    const held = new Set([...own, ...read.map(row => row.id)].filter(waits)), right = new Map(sync.notOlder(read, row => !held.has(row.id)).map(row => [row.id, row.value]));
    store.transaction(() => {
      const put = store.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value WHERE value<>excluded.value');
      for (const [key, text] of right) if (!held.has(key)) put.run(FILE_KIND, key, text);
    });
    for (const key of new Set([...held, ...read.map(row => row.id)])) { const entry = held.has(key) || !right.has(key) ? this.here(key) : JSON.parse(right.get(key)); if (entry) out.set(key, entry); }
    return out;
  }
  // Is the newest entry of this file still on its way from here?
  waiting() { const { sync } = this; if (!sync.queue.count(sync.connection.url)) return () => false; const together = sync.removedTogether(); return key => sync.waitsHere(FILE_KIND, key, undefined, together); }

  // ---------- reading ----------
  // The content, or null when these bytes are not the ones that were saved.
  open(entry, bytes) {
    if (entry.sum) { if (hash('md5', bytes) !== entry.sum) return null; try { return this.sync.store.decryptBytes(bytes.toString('base64')); } catch { return null; } }
    const data = openFile(Buffer.from(entry.key, 'base64url'), this.sync.workspace, entry.at, bytes); return data && hash('sha256', data) === entry.sha ? data : null;
  }
  // { data } or { why }. Until the first look is done, a file from before the lock can still have the name it had then.
  async read(key, entry) {
    let why = 'not-in-backup';
    for (const name of entry.sum && this.looked !== this.sync.connection.url ? [entry.at, key] : [entry.at]) { const bytes = await this.sync.account.getFile(this.remote(name)), data = bytes && this.open(entry, bytes); if (data) return { data }; if (bytes) why = 'changed'; }
    return { why };
  }
  async get(key) {
    for (let last = false; ; last = true) {
      const entry = (await this.entries([key])).get(key) || this.here(key); if (!entry) return { why: 'not-in-backup' };
      // Not there: another computer may just have put a newer one in its place, so the entry is asked for once more.
      const got = await this.read(key, entry); if (last || got.why !== 'not-in-backup') return got;
    }
  }
  async restore() {
    const { files } = this, index = { files: {} }; let restored = 0, wrong = 0;
    for (const [key, entry] of await this.entries()) {
      const file = files.wants(key); if (!file) continue;
      let got = await this.read(key, entry); if (got.why === 'not-in-backup') got = await this.get(key); if (got.why === 'changed') wrong += 1;
      if (got.data) try { files.write(index, key, file, got.data); restored += 1; } catch {}
    }
    files.saveIndex(index); if (wrong) this.log(`${wrong} ${wrong === 1 ? 'file is not the one that was' : 'files are not the ones that were'} saved and stayed out`);
    return { restored };
  }
  log(text) { this.sync.queue?.log?.(`${new Date().toISOString()} Cloud copy: ${text}`); }

  // ---------- sending ----------
  // Every version goes up under a name of its own, and only then the entry points at it. So a stop at any moment, or two computers at once, leave the entry and its file together.
  async send(index) {
    const { files, sync } = this, { account } = sync, signIn = account.saved, { url } = sync.connection, { copyKey } = sync, put = new Set(); let uploaded = 0, end = null;
    const left = () => (account.saved !== signIn ? 'The Rex Desk account changed, so this backup stopped.' : sync.closed || sync.shut || sync.connection?.url !== url ? 'The cloud copy changed, so this backup stopped.' : '');
    const stop = () => left() || (sync.closing ? 'Rex Desk is closing. The other files go up at the next start.' : '');
    const all = await files.unsent(index), waiting = files.round(index, all);
    const trying = index.trying ||= {}, now = new Set(all.map(item => item.key)); for (const key of Object.keys(trying)) if (!now.has(key)) this.loosen(index, key, [trying[key].at]);
    for (let from = 0; from < waiting.length && !end && !files.newer(uploaded); from += AT_ONCE) {
      const part = waiting.slice(from, from + AT_ONCE), there = await this.entries(part.map(item => item.key)), sent = []; this.nameThem(index, part);
      try {
        for (const item of part) {
          if (stop()) { end = { uploaded, skipped: stop() }; break; }
          let data; try { data = readFileSync(item.file); } catch { continue; }
          const { at } = trying[item.key], sha = hash('sha256', data), before = there.get(item.key);
          if (before?.sha === sha && !this.lost.has(before.at)) { index.files[item.key] = item.stamp; if (before.at === at) delete trying[item.key]; else this.loosen(index, item.key, [at]); continue; }
          // Went up before a stop that came before its entry.
          const key = fileKey(copyKey, at), by = hash('sha256', key), up = trying[item.key].up; if (up?.sha === sha && up.url === url && up.by === by && !this.lost.has(at)) { sent.push({ item, value: { at, sha, key: key.toString('base64url'), md5: up.md5 } }); continue; }
          const sealed = sealFile(key, sync.workspace, at, data);
          try { await files.putFile(this.remote(at), sealed); put.add(at); } catch (error) { end = left() ? { uploaded, skipped: left() } : files.refused(error, item, index, uploaded); if (end) break; continue; }
          if (left()) { end = { uploaded, skipped: left() }; break; }
          const md5 = hash('md5', sealed); sent.push({ item, value: { at, sha, key: key.toString('base64url'), md5 } }); uploaded += 1;
          trying[item.key].up = { sha, md5, url, by }; files.took(index, item.key); files.saveIndex(index);
        }
      } finally { if (sent.length) await this.keep(index, sent, there, left); }
    }
    files.saveIndex(index); if (stop()) return end || { uploaded, skipped: stop() };
    await this.clear(index, put); return end || { uploaded };
  }
  // The names stand on the disk before the first of these files goes up. After a stop the same file goes to the same name, and what became of another one is known.
  nameThem(index, part) {
    const { trying } = index;
    for (const { key, stamp } of part) if (trying[key]?.stamp !== stamp) { if (trying[key]) this.loosen(index, key, [trying[key].at]); trying[key] = { stamp, at: `${stemOf(this.sync.lockKeys.id, key)}.${randomBytes(16).toString('base64url')}` }; }
    this.files.saveIndex(index);
  }
  // Names that lie there for this file and may have to go: clear asks the entry.
  loosen(index, key, names) { const loose = index.loose ||= {}; loose[key] = [...new Set([...(loose[key] || []), ...names])]; delete index.trying?.[key]; }
  async keep(index, sent, there, left) {
    // Asked once more: another computer can have changed the same file since, and what its entry names goes too.
    const { files, sync } = this, now = await this.entries(sent.map(({ item }) => item.key)).catch(() => there); if (left()) return;
    // Noted before the entries change: after a stop nobody else would know what they no longer name.
    for (const { item: { key }, value } of sent) { const before = now.get(key), again = index.trying[key]; this.loosen(index, key, [...(before ? [before.at] : []), ...(before?.sum || there.get(key)?.sum || this.readable.has(key) ? [key] : []), value.at]); index.trying[key] = again; }
    files.saveIndex(index); sync.store.putMany(sent.map(({ item, value }) => ({ kind: FILE_KIND, id: item.key, value })));
    for (const { item } of sent) { index.files[item.key] = item.stamp; delete index.trying[item.key]; } files.saveIndex(index);
  }
  // Every file of this desk in the folder, by its name there.
  async list() { const mine = this.remote(''); return new Map((await this.sync.account.listFiles({ sums: true })).filter(file => file.path.startsWith(mine)).map(file => [file.path.slice(mine.length), file])); }
  // Is the right file there for this entry? One from before the lock can still have the name it had then.
  isThere(key, entry, all) { return [entry.at, ...(entry.sum ? [key] : [])].some(name => all.get(name)?.sum === sumOf(entry)); }
  // What an entry no longer names is deleted, once the entry up there says so and the file it names was seen (put: sent just now). Where there is no entry any more, nobody can open what is left.
  async clear(index, put) {
    const { files, sync } = this, keys = Object.keys(index.loose || {}); if (!keys.length) return; let all = null;
    await sync.flush();
    try {
      for (let from = 0; from < keys.length; from += 100) {
        const part = keys.slice(from, from + 100), there = await this.entries(part), waits = this.waiting();
        for (const key of part) {
          const entry = there.get(key); if (waits(key) || (!entry && this.here(key)) || this.lost.has(entry?.at)) continue;
          if (entry && !put.has(entry.at) && (all ||= await this.list()).get(entry.at)?.sum !== sumOf(entry)) { files.recheck ||= !this.isThere(key, entry, all); continue; }
          for (const name of index.loose[key]) if (name !== entry?.at) await sync.account.deleteFile(this.remote(name));
          delete index.loose[key]; this.readable.delete(key);
        }
      }
    } finally { files.saveIndex(index); }
  }

  // ---------- looking after the folder ----------
  due() { return Boolean(this.sync.lock) && this.files.hosted() && this.looked !== this.sync.connection.url && Date.now() >= this.lookAt; }
  // Files from before the lock get their hidden names, and what no entry names any more goes. lost: also what is noted here as backed up and is not there is sent again.
  async look(index, { lost = false } = {}) {
    const { files, sync } = this, { account } = sync, { url } = sync.connection; let failed = null;
    const there = await this.list(), named = await this.entries(), waits = this.waiting();
    const drop = async name => { await account.deleteFile(this.remote(name)); there.delete(name); }, moves = [];
    for (const [name, file] of [...there]) {
      // While the newest entry is still here, the one up there names this file.
      const entry = !HIDDEN.test(name) && !waits(name) && named.get(name); if (!entry) continue;
      // Also when it has its hidden name already, after a stop in the middle: only this way the account counts it once.
      if (entry.sum === file.sum) moves.push({ name, at: entry.at, file }); else if (there.get(entry.at)?.sum === sumOf(entry)) await drop(name);
    }
    while (moves.length && !failed) {
      let size = 0; const part = []; while (moves.length && part.length < AT_ONCE && (!part.length || size + moves[0].file.size <= MOVE_BYTES)) { size += moves[0].file.size; part.push(moves.shift()); }
      try { const done = await account.moveFiles(part.map(({ name, at, file }) => ({ from: this.remote(name), to: this.remote(at), sum: file.sum }))); part.forEach(({ name, at, file }, n) => { if (done[n] === 'moved') { there.delete(name); there.set(at, file); } }); } catch (error) { failed = error; }
    }
    this.readable = new Set([...there.keys()].filter(name => !HIDDEN.test(name)));
    // Counted from the newest file there: a wrong clock on this computer deletes nothing.
    const { id } = sync.lockKeys, stems = new Map([...named].filter(([key]) => !waits(key)).flatMap(([key, { at }]) => [[bare(at), at], [stemOf(id, key), at]])), newest = Math.max(0, ...[...there.values()].map(file => Date.parse(file.uploaded) || 0));
    for (const [name, file] of [...there]) { const at = HIDDEN.test(name) && stems.get(bare(name)); if (at && at !== name && there.has(at) && Date.parse(file.uploaded) < newest - KEEP_MS) await drop(name); }
    await this.findLost(named, there);
    if (lost) { for (const key of Object.keys(index.files)) { const entry = named.get(key); if ((!entry || (this.lost.has(entry.at) && !this.isOther(key, entry))) && files.stillHere(key)) delete index.files[key]; } files.saveIndex(index); }
    if (failed) { this.lookAt = Date.now() + LOOK_MS; this.log(`the files could not all get their new names yet (${sync.redact(String(failed.message || failed))})`); } else this.looked = url;
  }
  // This computer has another version than the entry names, and it went up before: the newer one is for the computer that has it.
  isOther(key, entry) { try { return Boolean(entry.sha) && hash('sha256', readFileSync(this.files.local(key))) !== entry.sha; } catch { return false; } }
  // An entry whose file is not there, or is another one. Another computer can be at it while this one looks, so only what is still missing at a second look counts.
  async findLost(named, there) {
    let gone = [...named].filter(([key, entry]) => !this.isThere(key, entry, there)).map(([key]) => key);
    if (gone.length) { const again = await this.list(), now = await this.entries(gone); gone = gone.filter(key => now.get(key)?.at === named.get(key).at && !this.isThere(key, now.get(key), again)); }
    this.lost = new Set(gone.map(key => named.get(key).at));
  }
  // Files first and then their entries, so after a stop it is still known what has to go.
  async remove(prefixes) {
    const { sync } = this, { account, store } = sync, { id } = sync.lockKeys, mine = this.remote(''), of = key => prefixes.some(prefix => key.startsWith(prefix)), entries = await this.entries();
    const own = store.db.prepare('SELECT id FROM records WHERE kind=?').all(FILE_KIND).map(row => row.id), gone = [...new Set([...entries.keys(), ...own])].filter(of);
    const tops = prefixes.filter(prefix => topOf(prefix) === prefix), folders = new Set(prefixes.filter(prefix => folderOf(prefix) === prefix && !tops.includes(prefix)).map(prefix => hiddenFolder(id, prefix))), stems = new Set(prefixes.map(prefix => stemOf(id, prefix)));
    // A copy key can have changed since a file went up, so its folder and its name are taken from its entry too.
    for (const key of gone) { const at = (entries.get(key) || this.here(key))?.at; stems.add(stemOf(id, key)); if (!at) continue; stems.add(bare(at)); if (prefixes.includes(folderOf(key)) && !tops.includes(folderOf(key))) folders.add(at.slice(0, at.lastIndexOf('/') + 1)); }
    for (const file of await account.listFiles()) {
      if (!file.path.startsWith(mine)) continue; const name = file.path.slice(mine.length);
      if (HIDDEN.test(name) ? tops.some(top => name.startsWith(top)) || folders.has(name.slice(0, name.lastIndexOf('/') + 1)) || stems.has(bare(name)) : of(name)) await account.deleteFile(file.path);
    }
    store.deleteMany(FILE_KIND, gone);
  }
}
