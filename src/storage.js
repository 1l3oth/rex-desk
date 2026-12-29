import { existsSync, readFileSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { showInFolder } from './open-default.js';
import * as scan from './storage-scan.js';
import { sizeOf, inside } from './storage-scan.js';

const FILE_PLACES = [
  ['uploads', 'Files you attached', 'uploads'],
  ['artifacts', 'Agent files and evidence', 'artifacts'],
  ['room-images', 'Group chat pictures', 'room-images'],
];
const DATA_PLACES = [
  ['old-artifacts', 'Older agent files', 'artifacts'],
  ['backups', 'Database backups', 'backups'],
  ['handoffs', 'Chat handoffs', 'handoffs'],
  ['runtime', 'Agent copies of the app', 'runtime'],
];
const HISTORY_DAYS = [0, 365, 180, 90, 30];
const RAW_DAYS = 7;
const SLICE_MS = 20;
// Past this many pages (2 MB) of unmoved log, a clean-up waits for the worker that moves it (db-tidy.js). Past 64 MB the desk's own
// thread would have to: 10 seconds without an answer, each time, on a slow disk.
const LOG_OWED = 500;
// How long a click on Clean up waits for its answer; on a very big desk the work goes on after it.
const ANSWER_MS = 5 * 60000;
// How long the page still says how the last clean-up ended.
const TOLD_MS = 24 * 3600000;
const CLEAR_TRIES = 3;
const CHAT_KINDS = ['human-message', 'message', 'app-message', 'turn-start', 'agent-text', 'agent-text-partial', 'agent-tool', 'agent-tool-result', 'agent-result', 'agent-operation', 'agent-file', 'subagent-text', 'subagent-done'];
const FRESH_MS = 30000;

export class Storage {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.calls = new Map(); this.nextCall = 0; this.cache = null; this.twins = null; }
  get version() { return process.env.REX_DESK_VERSION || ''; }

  places() {
    const seen = new Set(), list = [];
    const add = (id, label, directory, cloud) => { const key = path.resolve(directory); if (seen.has(key) || !existsSync(directory)) return; seen.add(key); list.push({ id, label, directory, cloud }); };
    for (const [id, label, folder] of FILE_PLACES) add(id, label, path.join(this.store.filesFolder(), folder), `data/${folder}/`);
    for (const [id, label, folder] of DATA_PLACES) add(id, label, path.join(this.store.directory, folder), '');
    return list;
  }
  place(id) { const place = this.places().find(item => item.id === id); if (!place) throw new Error('That folder is not one of Rex Desk\'s.'); return place; }

  owner(placeId, relative) {
    if (!['artifacts', 'old-artifacts'].includes(placeId)) return null;
    const runId = relative.split(/[\\/]/)[0], run = runId ? this.store.get('run', runId) : null; if (!run) return null;
    const agent = this.store.get('specialist', run.specialistId || run.roomAgent || ''), room = run.roomId ? this.store.get('room', run.roomId) : null;
    return { runId, agentId: agent?.id || '', name: agent?.name || room?.name || run.title || '' };
  }
  protectedPath(place, relative) { return place.id === 'runtime' && this.version && relative.split(/[\\/]/)[0] === this.version; }

  scope() {
    return { places: this.places().map(({ id, label, directory }) => ({ id, label, directory })), databaseDirectory: this.store.directory, voiceDirectory: process.env.REX_VOICE_DIR || path.join(this.store.directory, 'voice'), version: this.version };
  }
  run(op, args = {}) {
    args = { scope: this.scope(), ...args };
    if (!this.worker && !this.noWorker) {
      try {
        const worker = new Worker(this.workerFile || new URL('./storage-worker.js', import.meta.url));
        worker.unref();
        worker.on('message', ({ id, result, error }) => { const call = this.calls.get(id); if (!call) return; this.calls.delete(id); if (error) call.reject(new Error(error)); else call.resolve(result); });
        const fail = error => {
          if (this.worker === worker) this.worker = null;
          // Its file is gone: counted here instead.
          if (/MODULE_NOT_FOUND/.test(error?.code)) { this.noWorker = true; const calls = [...this.calls.values()]; this.calls.clear(); for (const call of calls) this.runHere(call.op, call.args).then(call.resolve, call.reject); return; }
          for (const call of this.calls.values()) call.reject(error instanceof Error ? error : new Error('Storage counting stopped.')); this.calls.clear(); };
        worker.on('error', fail); worker.on('exit', fail);
        this.worker = worker;
      } catch { this.noWorker = true; }
    }
    if (!this.worker) return this.runHere(op, args);
    const id = ++this.nextCall;
    return new Promise((resolve, reject) => { this.calls.set(id, { resolve, reject, op, args }); this.worker.postMessage({ id, op, args }); });
  }
  async runHere(op, args) {
    if (op === 'summary') return { usage: scan.usage(args.scope), suggestions: await scan.suggestions(args.scope, args.now, { findDuplicates: args.findDuplicates }) };
    if (op === 'usage') return scan.usage(args.scope);
    if (op === 'duplicates') return scan.duplicates(args.scope);
    if (op === 'list') return scan.list(args.scope, args.place, args.folder);
    if (op === 'search') return scan.search(args.scope, args.query);
    if (op === 'oldMedia') return scan.oldMedia(args.scope, args.now);
    if (op === 'oldBackups') return scan.oldBackups(args.scope, args.now);
    if (op === 'oldCopies') return scan.oldCopies(args.scope);
    throw new Error('No such storage job.');
  }
  close() { this.stopWaiting(); const worker = this.worker; this.worker = null; this.noWorker = true; void worker?.terminate().catch(() => {}); }

  async summary({ findDuplicates = false, fresh = false, wait = true } = {}) {
    const kept = path.join(this.store.directory, 'storage-count.json');
    if (!this.cache) { try { const saved = JSON.parse(readFileSync(kept, 'utf8')); if (saved?.data?.usage) this.cache = { at: 0, data: saved.data }; } catch {} }
    const count = () => {
      if (this.counting) return this.counting;
      const { forgotten } = this;
      this.counting = this.run('summary', { now: Date.now() }).then(data => {
        // Something went while this was counted: it is shown, and counted again.
        this.cache = { at: this.forgotten === forgotten ? Date.now() : 0, data };
        try { writeFileSync(kept, JSON.stringify({ at: new Date().toISOString(), data })); } catch {}
        return data;
      }).finally(() => { this.counting = null; });
      return this.counting;
    };
    let data = null;
    if (this.cache && !fresh) { data = this.cache.data; if (!this.clearing && !this.waiting && Date.now() - this.cache.at > FRESH_MS) count().catch(() => {}); }
    else if (wait) data = await count();
    else count().catch(() => {});
    if (findDuplicates) { const twins = await this.run('duplicates'); this.twins = { bytes: twins.reduce((sum, item) => sum + item.size, 0), count: twins.length }; }
    const suggestions = (data?.suggestions || []).map(item => item.id === 'duplicates' && this.twins ? { ...item, ...this.twins } : item);
    return { usage: data?.usage || null, suggestions, places: this.places().map(({ id, label, directory }) => ({ id, label, directory })), counting: Boolean(this.counting), waiting: this.waitingFor(), clearing: Boolean(this.clearing), ...this.lastClearing() };
  }
  forget() { this.forgotten = (this.forgotten || 0) + 1; if (this.cache) this.cache.at = 0; this.twins = null; }
  async usage() { return this.run('usage'); }
  async suggestions({ findDuplicates = true } = {}) { return (await this.run('summary', { now: Date.now(), findDuplicates })).suggestions; }

  async list(placeId, folder = '') {
    const place = this.place(placeId), directory = inside(place.directory, folder);
    if (!directory || !existsSync(directory)) throw new Error('That folder is gone.');
    const items = (await this.run('list', { place: placeId, folder })).map(item => ({ ...item, owner: this.owner(placeId, item.path), locked: this.protectedPath(place, item.path) }));
    return { place: { id: place.id, label: place.label, directory: place.directory }, folder, items };
  }
  async search(query) { return (await this.run('search', { query })).map(item => ({ ...item, owner: this.owner(item.place, item.path) })); }

  file(placeId, relative) {
    const place = this.place(placeId), full = inside(place.directory, relative);
    if (!full || full === path.resolve(place.directory) || !existsSync(full) || !statSync(full).isFile()) throw new Error('That file is gone.');
    return full;
  }
  reveal(placeId, relative) {
    const place = this.place(placeId), full = inside(place.directory, relative);
    if (!full || !existsSync(full)) throw new Error('That file is gone.');
    return showInFolder(full);
  }

  remove(items = []) {
    let freed = 0, removed = 0; const keys = [];
    for (const item of [].concat(items).slice(0, 5000)) {
      const place = this.place(String(item.place || '')), relative = String(item.path || ''), full = inside(place.directory, relative);
      if (!full || full === path.resolve(place.directory)) throw new Error('A whole Rex Desk folder cannot be deleted; open it and pick what to delete.');
      if (this.protectedPath(place, relative)) throw new Error('Agents run from this copy of the app now, so it stays.');
      if (!existsSync(full)) continue;
      const info = statSync(full), size = info.isDirectory() ? sizeOf(full).bytes : info.size;
      try { rmSync(full, { recursive: true, force: true }); } catch (error) { throw new Error(`${path.basename(full)} could not be deleted: ${error.code === 'EBUSY' || error.code === 'EPERM' ? 'something is using it' : error.message}`); }
      freed += size; removed += 1;
      const key = `${place.cloud || `local/${place.id}/`}${relative.split(path.sep).join('/')}${info.isDirectory() ? '/' : ''}`;
      if (place.cloud) keys.push(key);
      this.store.put('storage-gone', key, { id: key, at: new Date().toISOString() });
      if (['artifacts', 'old-artifacts'].includes(place.id)) for (const artifact of this.store.list('artifact')) {
        const file = path.join(place.directory, artifact.runId || '', artifact.file || '');
        if (path.resolve(file) === path.resolve(full) || path.resolve(file).startsWith(path.resolve(full) + path.sep)) this.store.delete('artifact', artifact.id);
      }
    }
    this.dropFromCloud(keys);
    if (removed) this.forget();
    return { freed, removed };
  }
  gone(key) { const want = String(key || ''); return Boolean(want) && this.store.list('storage-gone').some(item => item.id === want || (item.id.endsWith('/') && want.startsWith(item.id))); }
  dropFromCloud(keys) {
    const cloud = this.store.cloud; if (!cloud?.enabled || !keys.length) return;
    this.store.transaction(() => { for (const key of keys) cloud.enqueue(key.endsWith('/') ? 'DELETE FROM rex_files WHERE workspace=? AND path LIKE ?' : 'DELETE FROM rex_files WHERE workspace=? AND path=?', [cloud.workspace, key.endsWith('/') ? `${key}%` : key]); });
    cloud.files?.forget(keys);
    cloud.schedule?.();
  }

  async clean(id, now = Date.now(), { answerMs = ANSWER_MS, stop = false } = {}) {
    if (!['raw-output', 'old-media', 'duplicates', 'old-backups', 'old-copies'].includes(id)) throw new Error('No such clean-up.');
    let work;
    if (id === 'raw-output') {
      if (stop) { this.stopWaiting(); return { id, waiting: 0, running: Boolean(this.clearing) }; }
      if (this.waitForAgents(now)) return { id, waiting: this.waitingFor() };
      work = this.startClearing(now); work.catch(() => {});
    }
    const before = this.cache?.data?.usage?.total ?? (await this.usage()).total;
    let freed = 0, kept = 0, running = false;
    if (id === 'raw-output') {
      let timer, done; try { done = await Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, answerMs, null); })]); } finally { clearTimeout(timer); }
      if (done) return { id, ...done, running }; running = true;
    }
    else if (id === 'old-media') freed = this.remove(await this.run('oldMedia', { now })).freed;
    else if (id === 'duplicates') freed = this.remove(await this.run('duplicates')).freed;
    else if (id === 'old-backups') freed = this.remove(await this.run('oldBackups', { now })).freed;
    else if (id === 'old-copies') { for (const item of await this.run('oldCopies')) { try { freed += this.remove([item]).freed; } catch {} } }
    this.forget();
    return { id, before, after: Math.max(0, before - freed), freed, kept, running };
  }
  startClearing(at, options) {
    if (this.clearing) return this.clearing;
    const now = Math.min(at, Date.now()); // a clock that ran ahead at the click and was put right since must not make newer output old enough
    this.stopWaiting(); this.ended = null;
    const clear = async () => { const before = this.cache?.data?.usage?.total ?? (await this.usage()).total, done = await this.dropRawOutput(now, options); return { before, after: Math.max(0, before - done.freed), ...done }; };
    this.clearing = clear().then(result => {
      this.ended = { at: Date.now(), cleared: result }; const item = this.cache?.data?.suggestions?.find(one => one.id === 'raw-output'); if (item) Object.assign(item, { bytes: 0, count: 0 });
      return result;
    }, error => { this.ended = { at: Date.now(), failed: true }; throw error; }).finally(() => { this.clearing = null; if (!this.store.closed) this.forget(); });
    return this.clearing;
  }
  lastClearing() { const { at, cleared = null, failed = false } = this.ended || {}; return at && Date.now() - at < TOLD_MS ? { cleared, clearFailed: failed } : { cleared: null, clearFailed: false }; }
  // The turns agents are in right now. One that stands still for the person's answer is not working, nor is a chat open in the Claude app.
  workingTurns() {
    return [...(this.desk.live || [])].flatMap(([runId, { controller }]) => {
      const run = this.store.get('run', runId); if (!run || run.inApp || run.state === 'waiting') return [];
      return [{ runId, controller, agent: run.roomAgent || run.specialistId || (run.main ? 'main' : runId) }];
    });
  }
  // A clean-up starts once the turns that ran at the click have ended; one that starts later is not waited for. Only in memory: after a restart
  // nothing waits, nothing is gone, and the button is back.
  waitForAgents(now) {
    if (this.waiting) return true;
    const turns = this.clearing ? [] : this.workingTurns(); if (!turns.length) return false;
    const look = () => {
      if (this.store.closed) return this.stopWaiting();
      const working = new Set(this.workingTurns().map(turn => turn.controller)); this.waiting.turns = this.waiting.turns.filter(turn => working.has(turn.controller));
      if (!this.waiting.turns.length) void this.startClearing(now).catch(error => console.error('clean-up:', error.message));
    };
    this.waiting = { turns, timer: setInterval(look, 500) }; this.waiting.timer.unref?.(); return true;
  }
  waitingFor() { return new Set((this.waiting?.turns || []).map(turn => turn.agent)).size; }
  stopWaiting() { clearInterval(this.waiting?.timer); this.waiting = null; }
  // The time of a click on Clean up that is not finished yet. A file, because records go to the cloud and this is about the database here only.
  get clearMark() { return path.join(this.store.directory, 'storage-clearing.json'); }
  // A clean-up cut off by a close, or failed, goes on after the next start, for what was old enough at that click. Without a click nothing happens here.
  async clearTick(now = Date.now(), { rest = 100 } = {}) {
    if (this.clearing || this.waiting || this.trimming || this.ended?.failed || now - (this.clearAt || 0) < 600000 || !existsSync(this.clearMark)) return null;
    this.clearAt = now; let mark = { cloud: true }; try { mark = JSON.parse(readFileSync(this.clearMark, 'utf8')); } catch { /* cut off while it was written: only the space is given back */ }
    return this.startClearing(Number(mark.at) || 0, { rest, mark });
  }
  historyDays() { const days = Number(this.store.config().keepHistory) || 0; return HISTORY_DAYS.includes(days) ? days : 0; }
  setHistory(days) {
    const value = Number(days) || 0; if (!HISTORY_DAYS.includes(value)) throw new Error('Pick how long to keep chat history.');
    this.store.saveConfig({ ...this.store.config(), keepHistory: value });
    return { keepHistory: value, ...this.dropOldHistory() };
  }
  historyTick(now = Date.now()) {
    if (!this.historyDays() || now - (this.historyAt || 0) < 6 * 3600000) return null;
    this.historyAt = now; return this.dropOldHistory(now);
  }
  dropOldHistory(now = Date.now()) {
    const days = this.historyDays(); if (!days) return { removed: 0 };
    const before = new Date(now - days * scan.DAY).toISOString(), cloud = this.store.cloud;
    let removed = 0;
    this.store.transaction(() => {
      const kinds = CHAT_KINDS.map(() => '?').join(',');
      removed = Number(this.store.db.prepare(`DELETE FROM events WHERE created_at < ? AND kind IN (${kinds})`).run(before, ...CHAT_KINDS).changes) || 0;
      if (cloud?.enabled) cloud.enqueue(`DELETE FROM rex_events WHERE workspace=? AND created_at < ? AND kind IN (${kinds})`, [cloud.workspace, before, ...CHAT_KINDS]);
      if (cloud?.enabled) cloud.enqueue(`DELETE FROM rex_chat WHERE workspace=? AND created_at < ? AND kind IN (${kinds})`, [cloud.workspace, before, ...CHAT_KINDS]);
    });
    if (removed) { cloud?.schedule?.(); this.forget(); }
    return { removed, before };
  }
  // Hidden work output fills the database by itself (a busy desk wrote 1.1 GB of raw agent operations in a month) and nothing reads it back:
  // raw agent operations go after 7 days, other hidden output after 30. Chat and task history people see (visible rows) is never touched.
  // The rows are found and read by a worker; here they go a few at a time, for SLICE_MS and then a rest, so the desk never waits for the disk.
  // It carries on until nothing is left, then looks again after 6 hours.
  async trimHidden(now = Date.now(), { batch = 200, rest = 250, rawDays = RAW_DAYS, giveBack = true } = {}) {
    const { store } = this, { db, cloud } = store, raw = new Date(now - rawDays * scan.DAY).toISOString(), hidden = new Date(now - 30 * scan.DAY).toISOString();
    const drop = db.prepare('DELETE FROM events WHERE sequence=? AND visible=0');
    let removed = 0, from = '', told = false, failed = false;
    while (!store.closed) {
      const rows = await store.chats.hidden(raw, hidden, from, batch); if (store.closed || !rows?.length) { failed = !rows; break; }
      if (!told && cloud?.enabled) {
        told = true;
        // Hidden rows are not uploaded any more, so the cloud holds only old ones and is not searched for them every few hours.
        if (now - (store.get('meta', 'cloud-hidden-swept')?.at || 0) > 7 * scan.DAY) cloud.enqueue("DELETE FROM rex_events WHERE workspace=? AND visible=0 AND ((kind='agent-operation' AND created_at < ?) OR created_at < ?)", [cloud.workspace, raw, hidden]);
        cloud.schedule?.();
      }
      const gone = await this.dropRows(drop, rows, { rest, giveBack });
      removed += gone; from = rows.at(-1).created_at;
      // Nothing went although the rows are there: stop. When another clean-up took them first, look for the next ones.
      if (!gone && !store.closed && db.prepare('SELECT 1 FROM events WHERE sequence=?').get(rows[0].sequence)) break;
    }
    return { removed, ...(failed && !store.closed ? { failed } : {}) };
  }
  // `drop` removes one row by its number. Gives how many went; a desk that closes in between leaves the rest.
  async dropRows(drop, rows, { rest = 250, giveBack = true } = {}) {
    const { store } = this;
    let gone = 0;
    for (let at = 0; at < rows.length && !store.closed;) {
      const until = performance.now() + SLICE_MS;
      store.transaction(() => { do { gone += Number(drop.run(rows[at++].sequence).changes); } while (at < rows.length && performance.now() < until); });
      if (giveBack) this.giveBack(); await this.pause(rest);
    }
    return gone;
  }
  // Every message of a chat that is gone, in the same small steps. true once nothing is left of it.
  async dropChat(runId, { batch = 200, rest = 100 } = {}) {
    const { store } = this, drop = store.db.prepare('DELETE FROM events WHERE sequence=?');
    while (!store.closed) {
      const rows = await store.chats.oldest(runId, batch);
      if (store.closed) return false;
      if (!rows) throw new Error('The old chat could not be read.');
      if (!rows.length) return true;
      if (!await this.dropRows(drop, rows, { rest }) && !store.closed) throw new Error('The old chat could not be removed.');
    }
    return false;
  }
  async pause(rest) {
    const { store } = this, sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });
    await sleep(rest); while (!store.closed && store.mover?.owed() > LOG_OWED) { store.mover.now(); await sleep(100); }
  }
  // Freed pages go back to the disk a little at a time in incremental mode (every new database); an older one reuses them, so it stops growing.
  giveBack() {
    try {
      const { db } = this.store; if (db.isOpen === false || Number(db.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum) !== 2) return;
      for (const until = performance.now() + SLICE_MS; performance.now() < until && Number(db.prepare('PRAGMA freelist_count').get()?.freelist_count);) db.exec('PRAGMA incremental_vacuum(10)');
    } catch { /* the next slice tries again */ }
  }
  async hiddenTick(now = Date.now(), options) {
    if (this.trimming || now - (this.hiddenAt || 0) < 6 * 3600000) return null;
    this.trimming = true; this.hiddenAt = now;
    try { const result = await this.trimHidden(now, options); if (result.removed) this.forget(); return result; } finally { this.trimming = false; }
  }
  // Gives back every empty page; true once none is left. SQLite moves what stands at the end of the file: that part is read into Windows'
  // memory first, off this thread, so a step doesn't wait for the disk.
  async giveAllBack(rest) {
    const { store } = this, { db } = store, number = name => Number(Object.values(db.prepare(`PRAGMA ${name}`).get() || {})[0] || 0);
    const page = number('page_size'), part = Buffer.allocUnsafe(1024 * 1024); let file, tries = 0, warm = number('page_count') * page;
    try {
      file = await open(path.join(store.directory, 'desk.sqlite')).catch(() => null);
      while (!store.closed) {
        const left = number('freelist_count'); if (!left) return true;
        for (const end = number('page_count') * page; file && warm > 0 && end - warm < 8 * part.length;) { warm = Math.max(0, warm - part.length); await file.read(part, 0, part.length, warm).catch(() => {}); }
        if (store.closed) break;
        // No page went: something else is writing to the file. Try again for a while.
        this.giveBack(); tries = number('freelist_count') < left ? 0 : tries + 1; if (tries > 20) break;
        await this.pause(rest);
      }
    } finally { await file?.close(); }
    return false;
  }
  // The person's own clean-up: the same small steps with short rests, so the desk keeps answering however big the database is. The file is never
  // written anew. freed: what the disk gets back; kept: what stays in the file (one from before incremental mode) and is used again there; stuck: the
  // file should have got smaller and did not. mark: the click this goes on for. One click gets CLEAR_TRIES tries and asks the cloud once.
  async dropRawOutput(now = Date.now(), { rest = 20, mark = {} } = {}) {
    const { store } = this, { db, cloud } = store, number = name => Number(Object.values(db.prepare(`PRAGMA ${name}`).get() || {})[0] || 0);
    const page = number('page_size'), pages = number('page_count'), free = number('freelist_count');
    const note = { at: now, tries: Number(mark.tries) || 0, cloud: Boolean(mark.cloud) }, keep = () => { try { writeFileSync(this.clearMark, JSON.stringify(note)); } catch { /* it still clears; only a close in the middle is not made up for */ } };
    const missed = () => { if (++note.tries < CLEAR_TRIES) keep(); else rmSync(this.clearMark, { force: true }); };
    keep();
    if (cloud?.enabled && !note.cloud) { cloud.enqueue('DELETE FROM rex_events WHERE workspace=? AND visible=0 AND created_at < ?', [cloud.workspace, new Date(now - 30 * scan.DAY).toISOString()]); note.cloud = true; keep(); cloud.schedule?.(); }
    // First all of it goes, then space is given back: else pages are moved that go a moment later.
    const { failed } = await this.trimHidden(now, { rest, rawDays: 30, giveBack: false });
    if (failed) { missed(); throw new Error('The old output could not be read, so not all of it was cleared. Try again.'); }
    const all = store.closed || number('auto_vacuum') !== 2 || await this.giveAllBack(rest);
    if (store.closed) return { freed: 0, kept: 0 };
    if (!all) { missed(); return { freed: Math.max(0, pages - number('page_count')) * page, kept: number('freelist_count') * page, stuck: true }; }
    rmSync(this.clearMark, { force: true });
    return { freed: Math.max(0, pages - number('page_count')) * page, kept: Math.max(0, number('freelist_count') - free) * page };
  }
}
