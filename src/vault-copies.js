import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { logElsewhere } from './db-tidy.js';
import { openDefault } from './open-default.js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';

// Versions 0.0.206 to 0.0.209 copied the person's whole notes vault into memory. This takes those copies out again, only when
// the person asks: a full backup first, checked by reading it back, then small batches so the app keeps answering.
// The vault itself is never opened here.
const KINDS = ['memnote', 'memversion', 'memcheck'], BATCH = 100;
const COPIER = new Set(['Rex Desk', 'merge']);
const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
// How many records the next piece of work takes. On a busy hard disk 500 rows took 4 seconds, and the app cannot answer meanwhile, so each piece is sized by how long the last one took.
export const nextSize = (size, took) => (took > 100 ? Math.max(1, Math.floor(size * 50 / took)) : took < 30 ? Math.min(BATCH, size * 2) : size);

// A copy nobody changed: still from the vault, never confirmed or answered, and every text it ever had came from the copy itself.
const untouchedCopy = (note, changed = new Set()) => Boolean(note && !note.deleted && note.source === 'vault' && note.layer === 'user' && (note.status || 'active') === 'active' && COPIER.has(note.by) && !changed.has(note.id));

export class VaultCopies {
  constructor(desk, { wait = 25 } = {}) {
    this.desk = desk; this.store = desk.store; this.linked = desk.linked; this.wait = wait; this.job = null; this.back = null; this.stopping = false; this.edited = null; this.links = null; this.own = false;
    this.store.on('change', event => {
      if (event?.kind === 'memnote' && !this.own) this.links = null;
      if (event?.kind === 'memversion' && !event.id) this.forget();
      else if (event?.kind === 'memversion' && this.edited) { const version = this.store.get('memversion', event.id); if (version && !COPIER.has(version.by)) this.edited.add(version.noteId); }
    });
    // Another computer that still runs an older version copies its vault again: those notes are not taken in once they were removed here.
    this.store.refuseNote = note => ['removing', 'stopped', 'done'].includes(this.saved().state) && untouchedCopy(note);
    this.store.keepsNote = note => note?.source === 'vault' && !note.deleted && (!untouchedCopy(note, this.changed()) || this.linkedTo().has(note.id));
  }
  // Kept on this computer: the backups it names are files here (see isPrivate in store.js).
  saved() { return this.store.get('vaultcopies', 'state') || {}; }
  save(patch) { return this.store.put('vaultcopies', 'state', { ...this.saved(), ...patch, at: new Date().toISOString() }); }
  // Records of one kind in small reads, with room for the app between them.
  async* pages(kind, columns = 'value') {
    const read = new Map(); let after = '', size = 10;
    for (;;) {
      const began = performance.now(); if (!read.has(size)) read.set(size, this.store.db.prepare(`SELECT id, ${columns} FROM records WHERE kind=? AND id>? ORDER BY id LIMIT ${size}`));
      const rows = read.get(size).all(kind, after); if (!rows.length) return;
      size = nextSize(size, performance.now() - began); after = rows.at(-1).id; yield rows; await pause(Math.min(this.wait, 5));
    }
  }
  forget() { this.links = null; this.edited = null; this.loaded = false; }
  // Notes a person or an agent changed at some point: their earlier versions say who wrote them. Read once, then kept up to date.
  async load() {
    while (!this.loaded) await (this.loading ??= (async () => {
      const seen = this.edited = new Set();
      try {
        for await (const rows of this.pages('memversion', "json_extract(value, '$.by') AS by, json_extract(value, '$.noteId') AS note")) { if (this.desk.closed) throw new Error('Rex Desk is closing.'); for (const row of rows) if (!COPIER.has(row.by)) seen.add(row.note); }
        this.loaded = this.edited === seen; // Not when everything was rewritten meanwhile: then it reads again.
      } finally { this.loading = null; }
    })());
  }
  changed() {
    if (!this.loaded) { this.edited = new Set(this.store.list('memversion').filter(version => !COPIER.has(version.by)).map(version => version.noteId)); this.loaded = true; }
    return this.edited;
  }
  // What stays: copies someone changed, and copies a note from outside the vault links to. Links between copies do not count.
  linkedTo() {
    if (this.links) return this.links;
    const ids = new Set();
    for (const note of this.linked.notes()) if (note.source !== 'vault') for (const link of this.linked.linksOf(note)) { const id = this.linked.resolve(link.slug, note); if (id) ids.add(id); }
    this.links = ids; return ids;
  }
  plan() {
    const changed = this.changed(), linkedTo = this.linkedTo(), plan = { remove: [], changed: [], linked: [] };
    for (const note of this.linked.notes()) if (note.source === 'vault') (!untouchedCopy(note, changed) ? plan.changed : linkedTo.has(note.id) ? plan.linked : plan.remove).push(note.id);
    return plan;
  }
  status() {
    const { state = '', backups = [], removed = 0, restored = 0, total = 0, problem = '', kept = null, others = null, at = '' } = this.saved(), plan = this.job ? null : this.plan();
    return { state: !this.job && ['backup', 'removing', 'restoring'].includes(state) ? 'stopped' : state, running: Boolean(this.job), backup: backups.length > 1 ? path.dirname(backups[0]) : backups[0] || '', removed, restored: this.back ?? restored, total, problem, kept: plan ? { changed: plan.changed.length, linked: plan.linked.length } : kept, left: plan ? plan.remove.length : null, others, at };
  }
  start(action) {
    if (action === 'stop') { this.stopping = true; return this.status(); }
    if (this.job) throw new Error('Rex Desk is still working on these notes. Stop it first, or wait until it is done.');
    if (action === 'restore' && !this.saved().backups?.length) throw new Error('There is no backup to put back.');
    if (!['remove', 'restore'].includes(action)) throw new Error('Pick remove, stop or restore.');
    this.stopping = false;
    const work = async () => (action === 'remove' ? this.remove() : this.restore());
    this.job = (this.store.mover ? work() : logElsewhere(this.store.db, path.join(this.store.directory, 'desk.sqlite'), work)).catch(error => { this.save({ state: 'stopped', problem: error.message }); console.error('vault copies:', error.message); }).finally(() => { this.job = null; this.back = null; this.store.emit('change', { kind: 'meta' }); });
    return this.status();
  }
  // Shows the backup on this computer: the one file in its folder, or the folder when there are more.
  show(spawner = spawn) {
    const { backups = [] } = this.saved(), file = backups[0]; if (!file) throw new Error('There is no backup to show.');
    const target = backups.length > 1 ? path.dirname(file) : file; if (!existsSync(target)) throw new Error('That file is gone.');
    if (backups.length > 1 || !['win32', 'darwin'].includes(process.platform)) return openDefault(path.dirname(file), { spawner });
    const [command, args] = process.platform === 'win32' ? ['explorer.exe', [`/select,${file}`]] : ['open', ['-R', file]];
    spawner(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return { opened: true };
  }
  halted() { return this.stopping || this.desk.closed; }
  async close() { this.stopping = true; await this.job; }

  // Every memory note, version and question, one JSON line each, in the data folder. Read back and compared before anything goes.
  async backup() {
    const folder = path.join(this.store.directory, 'memory-backups'), file = path.join(folder, `memory-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson.gz`), wrote = createHash('sha256'), counts = {}, held = new Map();
    await mkdir(folder, { recursive: true });
    const pages = kind => this.pages(kind), halted = () => this.halted();
    const lines = async function* () {
      for (const kind of KINDS) for await (const rows of pages(kind)) {
        if (halted()) throw new Error('Stopped before the backup was finished. Nothing was taken out.');
        const text = rows.map(row => `${JSON.stringify({ kind, id: row.id, value: row.value })}\n`).join('');
        counts[kind] = (counts[kind] || 0) + rows.length; wrote.update(text); yield text;
      }
    };
    await pipeline(Readable.from(lines()), createGzip(), createWriteStream(file, { mode: 0o600 }));
    const read = createHash('sha256'), found = {}; let seen = 0;
    for await (const { line, row } of this.rows(file)) {
      if (++seen % 200 === 0) await pause(0); read.update(`${line}\n`); found[row.kind] = (found[row.kind] || 0) + 1; if (row.kind === 'memnote') held.set(row.id, JSON.parse(row.value).version);
    }
    if (read.digest('hex') !== wrote.digest('hex') || KINDS.some(kind => found[kind] !== counts[kind])) throw new Error('The backup did not read back the same. Nothing was taken out.');
    return { file, counts, held, bytes: (await stat(file)).size };
  }
  // Split on newlines only: node's readline also breaks a line at U+2028, which text pasted from the web often holds.
  async* rows(file) {
    const zipped = createReadStream(file), text = createGunzip(); zipped.on('error', error => text.destroy(error)); zipped.pipe(text).setEncoding('utf8');
    let rest = '';
    try {
      for await (const chunk of text) { const lines = (rest + chunk).split('\n'); rest = lines.pop(); for (const line of lines) if (line) yield { line, row: JSON.parse(line) }; }
      if (rest) yield { line: rest, row: JSON.parse(rest) };
    } finally { zipped.destroy(); text.destroy(); }
  }

  async remove() {
    const before = this.saved(), kept = before.state === 'restored' ? [] : before.backups || [];
    let removed = kept.length ? before.removed || 0 : 0;
    this.save({ state: 'backup', problem: '', removed, restored: 0 });
    this.forget(); await this.load();
    // Every backup since the last put-back is kept: what an earlier run took out is only in the earlier ones.
    const made = await this.backup(), plan = this.plan(), others = new Map(this.store.list('memnote').filter(note => note.source !== 'vault').map(note => [note.id, note.version]));
    this.save({ state: 'removing', backups: [...kept, made.file], total: removed + plan.remove.length, kept: { changed: plan.changed.length, linked: plan.linked.length }, others: others.size });
    for (let at = 0, size = 10, turn = 0; at < plan.remove.length; turn++) {
      if (this.halted()) { this.save({ state: 'stopped', removed }); return; }
      // Asked again for each batch: a note someone changed or linked to since the start stays, and one the backup lacks is never taken out.
      const began = performance.now(), linkedTo = this.linkedTo(), changed = this.changed(), gone = plan.remove.slice(at, at + size).filter(id => { const note = this.linked.get(id); return untouchedCopy(note, changed) && !linkedTo.has(id) && made.held.get(id) === note.version; });
      this.quietly(() => this.store.deleteMany('memnote', gone)); removed += gone.length; at += size; size = nextSize(size, performance.now() - began);
      if (turn % 10 === 0) this.save({ removed });
      await pause(this.wait);
    }
    const missing = [...others.keys()].filter(id => !this.store.get('memnote', id));
    if (missing.length) { this.save({ removed, problem: `${missing.length} other notes went missing, so everything was put back.` }); await this.restore(); return; }
    const left = this.plan(); this.save({ state: 'done', removed, kept: { changed: left.changed.length, linked: left.linked.length }, left: left.remove.length });
  }
  // Its own removals do not change who links to what, so what it knows about the links stays.
  quietly(work) { this.own = true; try { return work(); } finally { this.own = false; } }
  // Puts back what is missing. A note that is there now stays as it is, so nothing written since is lost.
  async restore() {
    const { backups = [], problem = '', removed = 0 } = this.saved(); let restored = 0, batch = [], size = 10, spent = 0;
    this.save({ state: 'restoring', restored: 0 });
    const flush = async () => { const began = performance.now(); this.store.putMany(batch); size = nextSize(size, performance.now() - began + spent); spent = 0; this.back = restored += batch.filter(item => item.kind === 'memnote').length; batch = []; await pause(this.wait); };
    // Newest first, so a note in several backups comes back as it was last.
    for (const file of [...backups].reverse()) for await (const { row } of this.rows(file)) {
      if (this.halted()) { this.save({ state: 'stopped', restored, removed: Math.max(0, removed - restored) }); return; }
      const began = performance.now(), there = !KINDS.includes(row.kind) || batch.some(item => item.id === row.id && item.kind === row.kind) || this.store.get(row.kind, row.id); spent += performance.now() - began;
      if (there) { if (spent > 50) { spent = 0; await pause(this.wait); } continue; }
      batch.push({ kind: row.kind, id: row.id, value: JSON.parse(row.value) }); if (batch.length >= size) await flush();
    }
    if (batch.length) await flush();
    this.save({ state: 'restored', restored, removed: 0, problem });
  }
}
