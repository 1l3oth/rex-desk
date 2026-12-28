import { saidBy } from './outside.js';
import { seal } from './sealed.js';
import { doing, step, waitStep } from './stall-watch.js';
import path from 'node:path';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { HUMAN } from './rooms.js';
import { hostName, keepLines, networkCards, savesLater } from './store.js';
import { UnsavedNotice, NONE_LEFT, errorText, plainError, whyUnread, READ_FAILED } from './unsaved-notice.js';
import { effortsFor, modesFor, offeredModel } from './choices.js';
import { MERGED_FILES, mergeNotes, mergeForgotten, parseNotes, noteKey } from './notes-merge.js';
const parseNotesHas = (text, match) => [...parseNotes(text).sections.values()].some(items => items.some(line => match(noteKey(line))));
import { execFile } from 'node:child_process';
import { PhoneHttps } from './phone-https.js';
import { chatLinks } from './chat-links.js';

const now = () => new Date().toISOString();
// What starts or stops work on another computer. After a day it is not done any more; an answer or a result still arrives.
const ORDERS = new Set(['say', 'assign', 'chat-say', 'chat-stop', 'shadow', 'team-start']);
// Typed on another computer is not typed here: a marked chat waits for this computer's person.
const fromAway = ({ typed, ...input } = {}) => input;
const STALE_CHAT_MS = 24 * 3600000, SWEEP_MS = 5 * 60000, SWEEP_BACK_MS = 3 * 3600000;
// Messages sent within one millisecond keep their send order through n, which only grows on the computer that sent them.
let sent = 0;
const sendOrder = () => (sent = Math.max(sent + 1, Date.now() * 1000));
const byTime = commands => commands.filter(Boolean).sort((left, right) => String(left.at || '').localeCompare(String(right.at || '')) || (Number(left.n) || 0) - (Number(right.n) || 0));
const CHAT_DEEP_MS = 6 * 3600000, CHAT_DEEP_SPAN = 24 * 3600000;
const SAFETY_MS = 5 * 60000, SAVE_WAIT_MS = 60000, SETTLE_MS = 60000, MORE_MS = 2000, FALLBACK_MS = 20000, BEAT_MS = 60000, CLOUD_BEAT_MS = 5 * 60000, NOTE_MS = 5000;
// The server drops a note over 64 KB, and sealing makes a text a third longer.
const NOTE_BYTES = 48000;
const emptyNote = () => ({ shared: '', chat: '', rows: [], records: new Map(), size: 0 });
const LOOK_MS = FALLBACK_MS;
const older = (left, right) => !left ? right || '' : !right ? left : left < right ? left : right;
const justBelow = version => Math.max(0, (parseInt(String(version).split('.')[0], 36) || 0) - 1).toString(36).padStart(9, '0');
const statusKey = agents => JSON.stringify(Object.entries(agents || {}).sort(([left], [right]) => left.localeCompare(right)).map(([id, item]) => [id, item?.state || item || '', item?.label || '', item?.runId || '', item?.taskId || '']));
const SWEEP_WAIT_MS = 90000, STEP_MS = 30000, ONLINE_MS = 15000, CLOUD_MS = 90000, PAGE = 400, QUEUE_DAYS = 7, COPY_KEEP = 160, COPY_TEXT = 6000, COPY_TOOL = 1500, REPEAT_MS = 10 * 60000, PICTURE_BYTES = 2 * 1024 * 1024, CARRY_BYTES = 8 * 1024 * 1024, MOVE_BYTES = 1024 * 1024, TURN_MS = 25, CHAT_BIT = 5;
const isPageArtifact = item => Boolean(item.page) || /\.html?$/i.test(item.file);
const PICTURE = /\.(png|jpe?g|gif|webp|bmp)$/i;
// What a chat shared (names, not the files) rides with its copy, so the chat info lists on another computer show every shared
// file and picture, not only those still in the last messages the copy keeps (L765). The file itself comes when it is opened.
const SHARED_KEEP = 300, SHARED_FIELDS = ['id', 'file', 'title', 'type', 'page', 'createdAt', 'from', 'taskId', 'result', 'shared'];
const sharedList = artifacts => artifacts.slice().sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt))).slice(-SHARED_KEEP)
  .map(item => Object.fromEntries(SHARED_FIELDS.filter(key => item[key] !== undefined && item[key] !== '').map(key => [key, item[key]])));
const legacyFileId = file => createHash('sha1').update(path.resolve(String(file)).toLowerCase()).digest('hex');
export const chatFileId = file => {
  const upload = /[\\/]uploads[\\/]([^\\/]+)[\\/]([^\\/]+)$/.exec(String(file || ''));
  return upload ? createHash('sha1').update(`upload:${upload[1].toLowerCase()}/${upload[2].toLowerCase()}`).digest('hex') : legacyFileId(file);
};
const uploadOf = item => /[\\/]uploads[\\/]([0-9a-f-]{36})[\\/][^\\/]+$/i.exec(String(item?.path || ''));
const uploadName = item => path.basename(String(item.name || '')).replace(/[^\p{L}\p{N}._ -]+/gu, '_') || 'file';
export const evidenceId = (runId, file) => createHash('sha1').update(`evidence:${runId}/${path.basename(String(file))}`).digest('hex');
// Tailscale gives every device an address in 100.64.0.0/10.
export const tailscaleAddresses = (interfaces = networkCards()) => Object.values(interfaces).flat().filter(item => item && item.family === 'IPv4' && !item.internal)
  .map(item => item.address).filter(address => { const [first, second] = address.split('.').map(Number); return first === 100 && second >= 64 && second <= 127; });
const same = (left, right) => { const a = Buffer.from(String(left || '')), b = Buffer.from(String(right || '')); return a.length === b.length && a.length > 0 && timingSafeEqual(a, b); };
const cleanUrl = value => { const text = String(value || '').trim().replace(/\/+$/, ''); const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`); if (!url.port) url.port = '4317'; return `${url.protocol}//${url.host}`; };

export class Peers {
  constructor(desk, { transport, tailscale } = {}) {
    this.desk = desk; this.store = desk.store; this.live = new Map(); this.timers = new Map(); this.notes = new Map(); this.unsavedNotice = new UnsavedNotice(this);
    this.transport = transport || ((peer, method, route, data) => this.http(peer, method, route, data));
    this.https = new PhoneHttps({ store: this.store, port: () => this.port, ...(tailscale ? { run: tailscale } : {}), onAddress: url => { this.secure = url; } });
  }
  // Asked for every agent and chat at each page load, so its name comes from the kept list, not from the database.
  get self() { return { id: this.store.nodeId, name: this.store.peek('peers', 'main')?.name || hostName() }; }
  settings() { return this.store.get('peers', 'main') || { name: '', remote: false, peers: [], cursors: {}, files: {} }; }
  save(patch) { return this.store.put('peers', 'main', { ...this.settings(), ...patch }); }
  key() {
    let sealed = this.store.get('secret', 'peer-key');
    if (!sealed) { sealed = this.store.encrypt(randomBytes(24).toString('base64url')); this.store.put('secret', 'peer-key', sealed); }
    return this.store.decrypt(sealed);
  }
  checkKey(value) { return same(value, this.key()); }
  session() { return createHmac('sha256', this.key()).update('rex-desk-session').digest('base64url'); }
  checkSession(cookie) { const value = /(?:^|;\s*)rexdesk=([^;]+)/.exec(String(cookie || ''))?.[1]; return same(value, this.session()); }
  // The private https address "tailscale serve" gives this computer comes first: phones need https for the microphone.
  addresses(port) { return [...(this.secure ? [this.secure] : []), ...tailscaleAddresses().map(address => `http://${address}:${port}`)]; }
  refreshSecure() {
    const command = process.platform === 'win32' && existsSync('C:\\Program Files\\Tailscale\\tailscale.exe') ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale';
    execFile(command, ['serve', 'status', '--json'], { windowsHide: true, timeout: 8000 }, (error, stdout) => {
      let found = '';
      try { const web = JSON.parse(String(stdout || '{}')).Web || {}; const host = Object.keys(web).find(key => this.port && JSON.stringify(web[key]).includes(`:${this.port}`)); found = host ? `https://${host.replace(/:443$/, '')}` : ''; } catch { found = ''; }
      if (!error || found !== this.secure) this.secure = found;
    });
  }

  byNode(nodeId) { return this.settings().peers.find(peer => peer.id === nodeId); }
  direct(nodeId) { const live = this.live.get(nodeId); return Boolean(live && Date.now() - live.at < ONLINE_MS); }
  seen(nodeId) { const heard = this.heard?.get(nodeId); return Boolean(heard && Date.now() - heard < CLOUD_MS); }
  hear(nodeId) { if (!nodeId || nodeId === this.self.id) return; (this.heard ||= new Map()).set(nodeId, Date.now()); }
  lastHeard(nodeId) { return this.heard?.get(nodeId) || 0; }
  online(nodeId) { return this.direct(nodeId) || this.seen(nodeId); }
  deviceName(nodeId) { if (!nodeId || nodeId === this.self.id) return this.self.name; return this.byNode(nodeId)?.name || this.cloudSeen?.get(nodeId)?.name || 'another computer'; }
  followsHere(agent) {
    return Boolean(agent && this.isRemote(agent) && agent.follows !== false && !agent.pinned
      && !(agent.projectSlug && !this.desk.projectRules.folderHere(agent.projectSlug))
      && !['busy', 'replying', 'waiting'].includes(this.statusOf(agent).state));
  }
  isRemote(agent) { return Boolean(agent && agent.kind !== 'main' && agent.node && agent.node !== this.self.id); }
  statusOf(agent) {
    if (this.direct(agent.node)) return this.live.get(agent.node).agents?.[agent.id] || { state: 'idle', label: 'Idle' };
    if (this.seen(agent.node)) return this.cloudSeen.get(agent.node).agents?.[agent.id] || { state: 'idle', label: 'Idle' };
    return { state: 'offline', label: this.cloudSeen?.has(agent.node) || this.byNode(agent.node) ? `Offline · ${this.deviceName(agent.node)} is off` : `Offline · ${this.deviceName(agent.node)} has not checked in` };
  }
  remoteRuns() { return [...this.live].filter(([node]) => this.direct(node)).flatMap(([node, live]) => (live.runs || []).map(run => ({ ...run, remote: node }))); }
  remoteInteractions() { return [...this.live].filter(([node]) => this.direct(node)).flatMap(([node, live]) => (live.interactions || []).map(item => ({ ...item, remote: node }))); }
  runOwner(runId) { return [...this.live].find(([, live]) => (live.runs || []).some(run => run.id === runId))?.[0] || ''; }
  interactionOwner(id) { return [...this.live].find(([, live]) => (live.interactions || []).some(item => item.id === id))?.[0] || ''; }
  status(port) {
    const settings = this.settings();
    return { self: { ...this.self, named: Boolean(settings.name), addresses: port ? this.addresses(port) : [] }, remote: Boolean(settings.remote), https: this.https.view(), key: this.key(), tailscale: tailscaleAddresses().length > 0,
      peers: [...settings.peers.map(peer => ({ id: peer.id, name: peer.name, url: peer.url, online: this.online(peer.id), via: this.direct(peer.id) ? 'tailscale' : this.seen(peer.id) ? 'turso' : '', lastSeen: this.live.get(peer.id)?.at ? new Date(this.live.get(peer.id).at).toISOString() : peer.lastSeen || '', error: peer.error || '', ...this.waitsAt(peer.id) })),
        ...[...(this.cloudSeen || new Map()).values()].filter(row => !settings.peers.some(peer => peer.id === row.node)).map(row => ({ id: row.node, name: row.name, url: 'through Turso', online: this.seen(row.node), via: 'turso', lastSeen: new Date(this.lastHeard(row.node) || row.at).toISOString(), error: '', ...this.waitsAt(row.node) }))],
      join: this.store.get('meta', 'account-join') || null };
  }

  rename(name) { const text = String(name || '').trim().slice(0, 40); if (!text) throw new Error('Name this computer.'); this.save({ name: text }); return this.status(); }
  setRemote(on) { this.save({ remote: Boolean(on) }); this.onRemoteChange?.(); return this.status(); }
  join(key) { const text = String(key || '').trim(); if (text.length < 16) throw new Error('Paste the whole key from your other computer.'); this.store.put('secret', 'peer-key', this.store.encrypt(text)); return this.status(); }
  async add(url) {
    const target = cleanUrl(url), peer = { id: '', name: '', url: target };
    const answer = await this.transport(peer, 'GET', '/api/peer/hello');
    if (answer.id === this.self.id) throw new Error('That address is this computer.');
    this.remember({ id: answer.id, name: answer.name, url: target }); void this.pullFrom(this.byNode(answer.id)).catch(() => {});
    return this.status();
  }
  remove(nodeId) { this.save({ peers: this.settings().peers.filter(peer => peer.id !== nodeId) }); this.live.delete(nodeId); this.dropUnwritten(file => file.node === nodeId); return this.status(); }
  remember({ id, name, url }) {
    if (!id || id === this.self.id) return;
    const peers = this.settings().peers, known = peers.find(peer => peer.id === id);
    if (known && known.url === url && (!name || known.name === name)) return;
    this.save({ peers: known ? peers.map(peer => peer.id === id ? { ...peer, url: url || peer.url, name: name || peer.name } : peer) : [...peers, { id, name: name || 'Computer', url }] });
  }

  serve({ since = 0, filesSince = 0 } = {}) {
    const max = Number(this.store.db.prepare('SELECT COALESCE(MAX(seq),0) AS max FROM changes').get().max);
    const from = Number(since) > max ? 0 : Number(since) || 0;
    const rows = this.store.db.prepare('SELECT seq, kind, id, deleted FROM changes WHERE seq > ? ORDER BY seq LIMIT ?').all(from, PAGE);
    const changes = rows.map(row => ({ kind: row.kind, id: row.id, deleted: Boolean(row.deleted), value: row.deleted ? null : this.store.get(row.kind, row.id) })).filter(item => item.deleted || item.value);
    return { node: this.self, cursor: rows.length ? rows.at(-1).seq : from, more: rows.length === PAGE, changes, live: this.liveNow(), ...this.filesSince(Number(filesSince) || 0) };
  }
  liveNow() {
    const mine = this.desk.specialists.list().filter(agent => !this.isRemote(agent)), ids = new Set(mine.map(agent => agent.id));
    const runs = this.store.list('run').filter(run => ids.has(run.specialistId) || ids.has(run.roomAgent)).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt))).slice(0, 60);
    const runIds = new Set(runs.map(run => run.id));
    // schedIds: a new schedule keeps the id the asking computer gave it.
    return { schedIds: true, agents: { ...Object.fromEntries(mine.map(agent => [agent.id, this.desk.specialists.status(agent)])), ...this.waitingMark() }, runs,
      interactions: this.store.list('interaction').filter(item => item.state === 'pending' && runIds.has(item.runId)) };
  }
  sharedFiles() {
    const memory = this.desk.memory, names = ['forgotten.json', 'user.md', 'chat-style.md'];
    try { for (const name of readdirSync(memory.file('workflows'))) if (name.endsWith('.md')) names.push(`workflows/${name}`); } catch {}
    return names;
  }
  filesSince(since) {
    const files = [];
    let cursor = since;
    for (const name of this.sharedFiles()) {
      const file = this.desk.memory.file(...name.split('/'));
      if (!existsSync(file)) continue;
      const mtime = Math.floor(statSync(file).mtimeMs);
      cursor = Math.max(cursor, mtime);
      if (mtime > since) files.push({ name, mtime, text: readFileSync(file, 'utf8') });
    }
    return { files, filesCursor: cursor };
  }

  // The whole error goes to the local log once an hour for each cause, and for no more than 20 causes an hour of one part. kind: what makes two the same, when the text does not.
  logCause(part, what, error, kind = errorText(error)) {
    if (this.stopped || this.store.closed) return;
    const all = this.causes ||= new Map(), causes = all.get(part) || new Map(), at = Date.now(); all.set(part, causes);
    for (const [name, logged] of causes) if (at - logged >= 3600000) causes.delete(name);
    if (causes.has(kind) || causes.size >= 20) return;
    causes.set(kind, at); console.error(`${now()} ${what}: ${errorText(error)}`);
  }
  async pullFrom(peer) {
    doing('sync: reading another computer');
    if (!peer) return;
    const start = Date.now();
    const settings = this.settings(), merged = Boolean(settings.notesMerged?.[peer.id]);
    let cursor = settings.cursors?.[peer.id] || 0, filesCursor = merged ? settings.files?.[peer.id] || 0 : 0, page;
    try {
      do {
        page = await this.transport(peer, 'GET', `/api/peer/pull?since=${cursor}&files=${filesCursor}`);
        if (page.node?.id && peer.id && page.node.id !== peer.id) throw plainError('A different computer answers at that address now.');
        await this.applyAll(page.changes || [], { part: peer.id }); this.applyFiles(page.files || []);
        cursor = page.cursor; filesCursor = page.filesCursor || filesCursor;
      } while (page.more);
      const fresh = this.settings();
      this.store.put('peers', 'main', { ...fresh, cursors: { ...fresh.cursors, [peer.id]: cursor }, files: { ...fresh.files, [peer.id]: filesCursor }, notesMerged: { ...fresh.notesMerged, [peer.id]: true },
        peers: fresh.peers.map(item => item.id === peer.id ? { ...item, name: page.node?.name || item.name, lastSeen: now(), error: '' } : item) });
      this.unsavedNotice.saved(peer.id, start);
      const was = this.online(peer.id);
      this.live.set(peer.id, { at: Date.now(), ...page.live });
      if (!was) this.store.emit('change', { kind: 'peers' });
    } catch (error) {
      if (this.stopped || this.store.closed) return;
      const was = this.online(peer.id);
      if (was) { this.live.set(peer.id, { ...this.live.get(peer.id), at: 0 }); this.store.emit('change', { kind: 'peers' }); }
      this.logCause(peer.id, `Reading from another computer failed (${peer.name || peer.id})`, error);
      const fresh = this.settings(), words = whyUnread(error, this.unsavedNotice.places());
      if (fresh.peers.find(item => item.id === peer.id)?.error === words) return;
      this.store.put('peers', 'main', { ...fresh, peers: fresh.peers.map(item => item.id === peer.id ? { ...item, error: words, plain: words } : item) });
    }
  }
  // Settles when every change is in. A packet starts only when the one before it is done, so two never mix.
  applyAll(changes, options) {
    const all = changes, damaged = changes.filter(change => change.damaged); if (damaged.length) changes = changes.filter(change => !change.damaged);
    for (const change of changes) { this.store.sawStamp(change.v); this.store.sawStamp(change.value?._v); }
    const job = (this.applying || Promise.resolve()).then(async () => { await this.applyPacket(changes, options); for (const change of damaged) this.leaveOut(change); this.unsavedNotice.came(all); }); this.applying = job.catch(error => { if (savesLater(error)) { this.unsaved = true; this.unsavedNotice.failed(options?.part || 'shared', error, Date.now(), all); } });
    return job;
  }
  // A record that can never be saved does not hold up the others: it is left out and written down once, also after a restart.
  // When that line cannot be saved either, this fails, so the packet comes again and nothing is dropped in silence.
  leaveOut({ kind, id, v, value }) {
    v ||= value?._v; // the direct link sends the version only inside the record
    const key = [kind, id, v].join('|');
    const known = this.store.get('meta', 'sync-damaged')?.keys || []; if (known.includes(key)) return;
    const from = this.deviceName(String(v || '').split('.').slice(2).join('.')), what = kind === 'chat' ? 'A chat message' : 'A record';
    const message = `${what} from ${from} is damaged and cannot be saved here, so it was left out (${kind} ${String(id).slice(0, 80)}). Everything else came in.`;
    try { this.store.transaction(() => { this.store.put('meta', 'sync-damaged', { keys: [...known, key].slice(-500) }); this.store.event('', 'error', { message }); }); }
    catch (error) { if (savesLater(error) || this.stopped || this.store.closed) throw error; console.error(`${now()} ${message}`); }
  }
  // A few messages at a time, so the desk answers in between: on a busy hard disk one page took 9 seconds. One packet after the other.
  takeChat(rows, name = 'sync chat: messages') {
    const job = (this.takingChat || Promise.resolve()).then(async () => {
      const told = new Set(), groups = []; for (let at = 0; at < rows.length; at += CHAT_BIT) groups.push(rows.slice(at, at + CHAT_BIT));
      try {
        await this.inTurns(name, groups, group => {
          const damaged = [];
          this.store.applyChatEvents(group, { told, damaged: row => { damaged.push(row); } });
          for (const row of damaged) this.leaveOut({ kind: 'chat', id: row.uid, v: row.v });
        });
        this.unsavedNotice.came(rows); return told.size;
      } catch (error) { if (savesLater(error)) { this.unsaved = true; this.unsavedNotice.failed('chat', error, Date.now(), rows); } throw error; }
      finally { if (!this.store.closed) for (const runId of told) this.store.emit('change', { kind: 'event', runId }); }
    });
    this.takingChat = job.catch(() => {}); return job;
  }
  // While saving fails, each look at the same place waits longer, up to a minute.
  saveWait(part) {
    const failed = this.saveFails ||= {};
    if (!this.unsaved) { delete failed[part]; return 0; }
    this.unsaved = false; failed[part] = (failed[part] || 0) + 1;
    return Math.min(SAVE_WAIT_MS, (this.moreMs ?? MORE_MS) * 2 ** (failed[part] - 1));
  }
  // The desk answers between two turns. When it closes in between, this fails: the read position is not saved, so the rest comes again.
  async inTurns(name, items, work) {
    for (let at = 0; at < items.length;) {
      if (this.stopped || this.store.closed) throw new Error('The desk is closing.');
      step(`${name} (${at + 1} of ${items.length})`, () => { for (const until = performance.now() + TURN_MS; at < items.length && performance.now() < until;) work(items[at++]); });
      await this.logMoved();
      await new Promise(resolve => { setImmediate(resolve); });
    }
  }
  async applyPacket(changes, { cloud = false } = {}) {
    // A note taken out and put back in one packet: only its last change counts.
    const last = new Map(changes.map((change, at) => [`${change.kind}|${change.id}`, at])); changes = changes.filter((change, at) => change.kind !== 'memnote' || last.get(`memnote|${change.id}`) === at);
    // Removed memory notes arrive by the thousand after a clean-up on another computer: those go 25 in a transaction, and are not sent to the cloud again when they came from it.
    const removed = changes.filter(change => change.kind === 'memnote' && change.deleted), taken = new Set(), groups = [];
    for (let from = 0; from < removed.length; from += 25) groups.push(removed.slice(from, from + 25));
    await this.inTurns('sync: removed notes', groups, group => {
      const gone = group.filter(change => { const note = this.store.get('memnote', change.id); return note && !this.store.keepsNote?.(note) && !this.store.newerThan('memnote', change.id, change.v); }).map(change => change.id);
      if (gone.length < 2) return;
      const drop = () => this.store.deleteMany('memnote', gone, { cloud: !cloud }), copies = this.desk.vaultCopies;
      try { if (copies) copies.quietly(drop); else drop(); } catch (error) { if (savesLater(error)) throw error; return; }
      for (const id of gone) taken.add(id);
    });
    changes = changes.filter(change => !(change.kind === 'memnote' && taken.has(change.id)));
    const listed = this.listFiles(changes);
    try { await this.applyListed(changes, new Set(listed)); } finally { for (const id of listed) this.arriving.delete(id); }
  }
  async applyListed(changes, listed) {
    const uploads = [], arrived = [], toAgent = change => change.kind === 'roommsg' && Array.isArray(change.value?.to) && change.value.to.some(target => target !== HUMAN), command = change => change.kind === 'peercmd';
    const apply = change => {
      let value = change.value, result, had = true;
      try {
        if (value && (typeof value !== 'object' || Array.isArray(value))) throw new TypeError('Not a record.');
        if (change.kind === 'roommsg' && value) { value = { ...value, tasks: this.desk.rooms.tasksIn(value.text) }; had = Boolean(this.store.get('roommsg', change.id)); }
        result = this.store.applyRemote(change.kind, change.id, value, change.deleted, change.v);
      } catch (error) {
        // Saved, and only something that listens for it failed: it counts as in, or a message would never be handed over.
        const saved = had ? null : this.store.get('roommsg', change.id);
        if (saved && saved._v === value._v) result = { changed: true, isNew: true };
        else if (savesLater(error) || this.stopped || this.store.closed) throw error;
        else { this.leaveOut(change); return { changed: false, value }; }
      }
      if (result.changed && change.kind === 'task') this.tasksArrived = true;
      if (result.changed && change.kind === 'chatfile' && value?.data) { uploads.push(value); this.unmoved = (this.unmoved || 0) + value.data.length; }
      return { ...result, value };
    };
    await this.inTurns('sync: records', changes.filter(change => !toAgent(change) && !command(change)), apply);
    try {
      for (const item of uploads) {
        const error = await this.bringUpload(item); if (this.stopped || this.store.closed) throw new Error('The desk is closing.');
        if (!listed.has(item.id) || this.unwritten.has(item.id)) this.fileTried(item.id, error);
      }
    } finally { if (uploads.length) this.keepUnwritten(); }
    for (const change of changes) if (change.kind === 'specialist' && change.deleted && !this.store.get('specialist', change.id)) this.dropUnwritten(file => file.agentId === change.id);
    // Stored and handed over in one turn: a message known here but never handed over would be lost when the desk closes in between.
    await this.inTurns('sync: room messages', changes.filter(toAgent), change => { const { isNew, value } = apply(change); if (isNew) this.handOver(value); });
    // Commands go in together, so a look at the waiting ones never finds the second without the first.
    const commands = changes.filter(command); if (!commands.length) return;
    if (this.stopped || this.store.closed) throw new Error('The desk is closing.');
    step(`sync: commands (${commands.length})`, () => this.store.transaction(() => { for (const change of commands) if (apply(change).changed) arrived.push(change.id); }));
    for (const item of byTime(arrived.map(id => this.store.get('peercmd', id)))) void this.runCommand(item);
  }
  handOver(message) {
    if (Date.now() - Date.parse(message.at) > QUEUE_DAYS * 86400000 || message.paused) return;
    const room = this.store.get('room', message.roomId); if (!room) return;
    const mine = message.to.filter(target => target !== HUMAN && this.owns(target, message));
    if (mine.length) void this.desk.rooms.deliver(room, message, mine).catch(() => {});
  }
  applyFiles(files) {
    const ordered = [...files].sort((left, right) => Number(right.name === 'forgotten.json') - Number(left.name === 'forgotten.json'));
    for (const item of ordered) {
      if (!this.sharedFiles().includes(item.name) && !/^workflows\/[a-z0-9._-]+\.md$/.test(item.name)) continue;
      const file = this.desk.memory.file(...item.name.split('/'));
      if (item.name === 'forgotten.json' || MERGED_FILES(item.name)) { this.mergeFile(file, item); continue; }
      const local = existsSync(file) ? Math.floor(statSync(file).mtimeMs) : 0;
      if (item.mtime <= local) continue;
      mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, item.text); const at = new Date(item.mtime); utimesSync(file, at, at);
    }
  }
  mergeFile(file, item) {
    const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
    let text;
    if (item.name === 'forgotten.json') {
      const parse = value => { try { return JSON.parse(value) || {}; } catch { return {}; } };
      const forgotten = mergeForgotten(parse(before), parse(item.text));
      text = JSON.stringify(forgotten, null, 1);
      if (JSON.stringify(parse(before)) !== JSON.stringify(parse(text))) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); }
      this.dropForgotten(forgotten);
      return;
    } else {
      text = mergeNotes(before, item.text, this.desk.memory.forgotten()[item.name] || {});
      const flat = value => value.replace(/\r\n/g, '\n').trim();
      if (flat(text) === flat(before)) return;
    }
    mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text);
  }
  dropForgotten(forgotten) {
    for (const [name, notes] of Object.entries(forgotten || {})) {
      if (!MERGED_FILES(name)) continue;
      const file = this.desk.memory.file(...name.split('/')); if (!existsSync(file)) continue;
      const before = readFileSync(file, 'utf8');
      if (!parseNotesHas(before, key => notes[key]?.gone === true)) continue;
      const after = before.split(/(?<=\n)/).filter(line => !(/^-\s+/.test(line) && notes[noteKey(line.trimEnd())]?.gone === true)).join('');
      if (after !== before) writeFileSync(file, after);
    }
  }
  // The agent's personal chat here, for a message whose chat id is missing or points to a chat another computer made but never had.
  chatOf(agentId) {
    const agent = agentId && this.owns(agentId) ? this.store.get('specialist', agentId) : null; if (!agent) return null;
    const current = agent.runId && this.store.get('run', agent.runId); if (current) return current;
    const latest = this.store.list('run').filter(run => run.specialistId === agent.id && run.role === 'specialist' && !run.roomAgent && !run.roomOf && !run.teamOf && !run.taskIds?.length)
      .sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || '')))[0];
    if (latest) this.store.put('specialist', agent.id, { ...agent, runId: latest.id, updatedAt: now() });
    return latest || null;
  }
  owns(agentId, message = {}) {
    if (agentId === 'main') return (message.node || this.self.id) === this.self.id;
    const agent = this.store.get('specialist', agentId);
    return Boolean(agent) && !this.isRemote(agent);
  }
  offlineNote(roomId, agent) {
    const key = `${roomId}:${agent.id}`; if (Date.now() - (this.notes.get(key) || 0) < 10 * 60000) return;
    this.notes.set(key, Date.now());
    const known = this.cloudSeen?.has(agent.node) || this.byNode(agent.node);
    this.desk.rooms.system(roomId, known ? `${agent.name} is offline: ${this.deviceName(agent.node)} is off. The message waits, and ${agent.name} answers when it is back.`
      : `${agent.name} works on another computer that has not checked in here yet. The message waits in the shared chat. If that computer is on, update Rex Desk there and use the same Turso database (or add it under Devices).`);
  }

  async forward(nodeId, method, route, data) {
    const peer = this.byNode(nodeId);
    if (!peer || !this.direct(nodeId)) throw new Error(`${this.deviceName(nodeId)} is off. Try again when it is on.`);
    return this.transport(peer, method, route, data);
  }
  async command(agent, action, input) {
    const text = String(input?.text || '');
    const repeat = action === 'say' && text && this.store.list('peercmd').find(item => item.agentId === agent.id && item.action === 'say' && String(item.input?.text || '') === text && Boolean(item.input?.person) === Boolean(input?.person) && Date.now() - Date.parse(item.at || 0) < REPEAT_MS);
    if (repeat) return { queued: true, repeat: true, message: `${agent.name} already has this message.` };
    if (this.direct(agent.node) && this.byNode(agent.node)) {
      const route = action === 'say' ? `/api/specialists/${agent.id}/say` : `/api/specialists/${agent.id}/assign`;
      return this.forward(agent.node, 'POST', route, input);
    }
    const id = randomUUID(), packed = action === 'say' ? { ...input, ...this.packFiles(String(input?.text || ''), agent.node, agent.id) } : input;
    this.store.put('peercmd', id, { id, target: agent.node, action, agentId: agent.id, input: packed, at: now(), n: sendOrder(), done: false });
    return { queued: true, message: this.seen(agent.node) ? `Sent to ${agent.name} on ${this.deviceName(agent.node)} through the shared database. It starts in a few seconds.` : `${agent.name} is offline: ${this.deviceName(agent.node)} is off. It gets this when it is back.` };
  }
  async runCommand(command) {
    if (!command || command.done || command.target !== this.self.id || this.running?.has(command.id)) return;
    (this.running ||= new Set()).add(command.id);
    let result = {}, error = '', late = false;
    try {
      late = ORDERS.has(command.action) && Date.now() - Date.parse(command.at || 0) > STALE_CHAT_MS;
      if (late) throw new Error('it waited more than a day while this computer was off, so it was not passed to the agent. Send it again if it still matters.');
      if (command.action === 'say') result = await this.desk.specialistTurn(command.agentId, { prompt: (await this.unpackFiles(command.input)).slice(0, 8000), ...saidBy(fromAway(command.input)) });
      else if (command.action === 'assign') result = await this.desk.assignTask({ specialistId: command.agentId, ...this.localTask(command.input) });
      else if (command.action === 'chat-stop') { result = await this.desk.stop(command.runId); const agentId = this.store.get('run', command.runId)?.specialistId; if (agentId && !this.desk.shadow.isClone(agentId) && this.desk.shadow.clonesOf(agentId).length) await this.desk.shadow.stopAll({ agentId, by: 'you on another computer' }); }
      else if (command.action === 'shadow') result = await this.desk.shadow.fromPeer(command.input || {});
      else if (command.action === 'handover-save') result = await this.desk.handover.serve(command);
      else if (String(command.action).startsWith('team-')) result = await this.desk.team.remote(command.action, command.input);
      else if (command.action === 'answer' && command.input?.answer?.sealed) result = this.desk.saveSealedFile(command.input.interactionId, command.input.answer.sealed);
      else if (command.action === 'answer') result = this.desk.answer(command.input?.interactionId, command.input?.answer || {});
      else if (command.action === 'chat-say') {
        const run = this.store.get('run', command.runId) || this.chatOf(command.agentId), text = await this.unpackFiles(command.input);
        if (!run) throw new Error('That chat is no longer on this computer.');
        if (/^\/clone(\s|$)/i.test(String(text).trim())) {
          let said; try { said = (await this.desk.shadow.command(run.id, String(text).trim())).said; } catch (failure) { said = failure.message; }
          if (command.input?.echo?.uid) this.store.applyChatEvents([{ ...command.input.echo, run_id: run.id, deleted: 0 }]);
          this.store.event(run.id, 'message', { message: said }, true); result = run;
        } else {
        const echoed = Boolean(command.input?.uid);
        if (command.input?.echo?.uid) this.store.applyChatEvents([{ ...command.input.echo, run_id: run.id, deleted: 0 }]);
        if (run.sentIds?.includes(command.id)) result = run;
        else {
          const picked = { ...this.pickedHere(run, command.input), ...saidBy(fromAway(command.input)) };
          result = await this.inOrder(run.id, () => {
            // A turn still live counts as busy even when its saved state already says it ended: resuming it would refuse the message.
            const busy = this.desk.live.has(run.id) || ['starting', 'running', 'queued', 'waiting', 'verifying'].includes(this.store.get('run', run.id)?.state);
            return busy ? this.desk.say(run.id, text, { ...picked, echoed, sendId: command.id }) : this.desk.resume(run.id, { ...picked, prompt: text, silent: echoed, sendId: command.id });
          });
        }
        }
      }
    } catch (failure) { error = failure.message; }
    if (late && command.action === 'team-start') this.desk.team?.send(command.node, 'team-result', command.agentId, { id: command.input?.id, state: 'failed', answer: `Not started: ${error}`, question: '' });
    if (error && !(late && command.action === 'chat-stop')) { const runId = command.runId || result?.id || (late && this.chatOf(command.agentId)?.id); if (runId && this.store.get('run', runId)) this.store.event(runId, 'error', { message: `A message from ${this.deviceName(command.node) || 'your other computer'} could not be delivered: ${error}` }, true); }
    const sealed = command.action === 'answer' && command.input?.answer?.sealed;
    this.store.put('peercmd', command.id, { ...this.store.get('peercmd', command.id), ...(sealed ? { input: { interactionId: command.input.interactionId } } : {}), done: true, doneAt: now(), error, runId: result?.id || '' });
    this.running.delete(command.id);
  }
  // Messages for one chat are handed over one at a time, in arrival order; a resume holds the line only until its turn is live.
  async inOrder(runId, deliver) {
    const lines = this.chatLines ||= new Map(), before = lines.get(runId) || Promise.resolve();
    let free = () => {};
    const mine = before.then(() => new Promise(resolve => { free = resolve; }));
    lines.set(runId, mine);
    await before;
    try {
      const sent = Promise.resolve().then(deliver);
      const live = new Promise(resolve => { const look = setInterval(() => { if (this.desk.live.has(runId)) { clearInterval(look); resolve(); } }, 20); const done = () => { clearInterval(look); resolve(); }; sent.then(done, done); });
      await Promise.race([live, sent.catch(() => {})]);
      free();
      return await sent;
    } finally { free(); if (lines.get(runId) === mine) lines.delete(runId); }
  }
  pickedHere(run, input = {}) {
    const ai = run.provider || this.store.config().provider || 'claude', { provider, model, effort, permissionMode } = input || {};
    if (provider && provider !== ai) return {};
    return { ...(offeredModel(this.store, ai, model) ? { model } : {}), ...(effort && effortsFor(ai).includes(effort) ? { effort } : {}),
      ...(permissionMode && modesFor(ai).some(item => item.id === permissionMode) ? { permissionMode } : {}) };
  }
  localTask(input = {}) {
    if (this.store.get('task', input.taskId)) return input;
    const number = String(input.taskNumber || ''), task = number && this.store.list('task').find(item => String(item.taskNumber || '') === number || String(item.externalId || '') === number);
    if (!task) throw new Error(`Task #${number || input.taskId} is not on this computer yet. Sync its tracker here first.`);
    return { ...input, taskId: task.id };
  }
  // The shared cursor skips a row uploaded minutes after it was stamped, so messages to this computer are looked for again.
  async sweepCommands() {
    if (!this.store.cloud?.ready || !this.store.cloud.pullCommands) return 0;
    const start = Date.now(), back = this.swept ? SWEEP_BACK_MS : STALE_CHAT_MS, since = (Date.now() - back).toString(36).padStart(9, '0');
    const rows = await this.store.cloud.pullCommands(since);
    if (!Array.isArray(rows)) return 0;
    const missing = rows.filter(row => row.value?.target === this.self.id && !row.value.done && !this.store.get('peercmd', row.id)?.done);
    if (missing.length) await this.applyAll(missing, { part: 'commands' });
    this.unsavedNotice.saved('commands', start); this.swept = true;
    return missing.length;
  }
  pendingCommands() { for (const command of byTime(this.store.list('peercmd').filter(item => !item.done && item.target === this.self.id))) void this.runCommand(command); }

  async pullChats({ from = '', after = '', overlap = 120000 } = {}) {
    if (!this.store.cloud?.ready || !this.store.cloud.pullChat) return false;
    const start = Date.now();
    const settings = step('sync chat: read peer settings', () => this.settings()), again = settings.chatNode !== this.self.id || settings.chatRead !== 2;
    let since = again ? '' : String(settings.chatAt || ''), newest = since, total = 0; const read = String(settings.chatAt || '');
    const safety = overlap > 0, going = safety && !again && settings.chatDeepFrom ? String(settings.chatDeepFrom) : '';
    const deep = safety && !again && (Boolean(going) || Date.now() - (Number(settings.chatDeepAt) || 0) > CHAT_DEEP_MS);
    const settled = safety && !again && !deep && Boolean(since) && String(settings.chatSettled || '') === since;
    if (going) since = going;
    else if (since && !settled) { const time = parseInt(since.split('.')[0], 36) || 0; since = Math.max(0, time - (deep ? CHAT_DEEP_SPAN : overlap)).toString(36).padStart(9, '0'); }
    if (from && since && from <= since) since = justBelow(from);
    if (after) since = String(after);
    let finished = false, failed = null, away = false, pages = 0;
    for (; pages < 40; pages++) {
      let rows;
      try {
        rows = await waitStep(`sync chat: cloud page ${pages + 1}`, () => this.store.cloud.pullChat(since));
        if (Array.isArray(rows) && rows.length) total += await this.takeChat(rows, `sync chat: messages of page ${pages + 1}`);
      } catch (error) { failed = error; break; }
      if (!Array.isArray(rows)) { away = true; break; }
      const count = rows?.scanned ?? rows?.length ?? 0, last = rows?.last || (rows?.length ? String(rows.at(-1).v) : ''), sure = rows?.sure ?? last;
      if (!count) { finished = true; break; }
      step('sync chat: mark computers heard', () => { for (const row of rows) { const [time, , ...node] = String(row.v).split('.'); if (String(row.v) <= read || Date.now() - (parseInt(time, 36) || 0) > CLOUD_MS) continue; this.hear(node.join('.')); } });
      newest = sure > newest ? sure : newest; since = last;
      if (count < 500) { finished = true; break; }
    }
    // What was read before a page failed counts: without that, one lost answer sent the next look back to the first page.
    if ((failed || away) && (!pages || this.stopped || this.store.closed)) { if (failed) throw failed; return false; }
    const begin = after || from, through = !deep && finished && begin && settings.chatDeepFrom && begin <= String(settings.chatDeepFrom);
    const look = deep && !finished ? { chatDeepFrom: since } : again || deep || through ? { chatDeepAt: Date.now(), chatDeepFrom: '' } : {};
    const calm = safety ? { chatSettled: newest && Date.now() >= (parseInt(newest.split('.')[0], 36) || 0) + overlap + SETTLE_MS ? newest : '' } : {};
    if (again || deep || newest !== String(settings.chatAt || '') || (safety && calm.chatSettled !== String(settings.chatSettled || ''))) step('sync chat: save read position', () => this.save({ chatAt: newest, chatNode: this.self.id, chatRead: 2, ...look, ...calm }));
    if (failed) throw failed;
    if (away) return false;
    if (finished) this.unsavedNotice.saved('chat', start);
    return finished ? { done: true, total } : { done: false, next: since, total };
  }
  pushChats() {
    const cloud = this.store.cloud; if (!cloud?.ready || !cloud.chatEvent) return 0;
    let sent = 0;
    for (const agent of this.store.list('specialist')) {
      if (!agent.runId || agent.node !== this.self.id || !this.store.syncedChat(agent.runId) || this.store.get('chatsplit', agent.id)?.open) continue;
      const rows = this.store.unsentEvents(agent.runId);
      if (!rows.length) continue;
      this.store.transaction(() => { for (const row of rows) cloud.chatEvent(row); });
      sent += rows.length;
    }
    if (sent) cloud.schedule();
    return sent;
  }

  async pullTurso({ from = '', after = '', overlap = 120000 } = {}) {
    if (!this.store.cloud?.ready) return false;
    const start = Date.now();
    const settings = step('sync shared: read peer settings', () => this.settings()), again = settings.tursoNode !== this.self.id, at = again ? 0 : settings.tursoAt || 0;
    const settled = overlap > 0 && !again && at > 0 && Boolean(settings.tursoSettled) && (parseInt(String(settings.tursoSettled).split('.')[0], 36) || 0) === at;
    let since = settled ? String(settings.tursoSettled) : `${Math.max(0, at - overlap).toString(36).padStart(9, '0')}`, newest = at, newestV = settled ? since : '';
    if (from && !again && from <= since) since = justBelow(from);
    if (after) since = String(after);
    let finished = false;
    try {
      for (let page = 0; page < 50; page++) {
        const rows = await waitStep(`sync shared: cloud page ${page + 1}`, () => this.store.cloud.pullShared(since));
        if (!Array.isArray(rows)) return false;
        if (rows.filter(row => row.kind === 'memnote' && row.deleted).length > 25) await this.desk.vaultCopies?.load();
        await this.applyAll(rows, { cloud: true }); this.store.cloud.tookIn?.(rows);
        for (const row of rows || []) { const [time, , ...node] = String(row.v).split('.'), stamp = parseInt(time, 36) || 0, from = node.join('.'); if (from && stamp > ((this.newestFrom ||= new Map()).get(from) || 0)) { if (this.newestFrom.has(from)) this.hear(from); this.newestFrom.set(from, stamp); } }
        const count = rows?.scanned ?? rows?.length ?? 0, last = rows?.last || (rows?.length ? String(rows.at(-1).v) : ''), sure = rows?.sure ?? last;
        if (sure) { newest = Math.max(newest, parseInt(sure.split('.')[0], 36) || 0); if (sure > newestV) newestV = sure; }
        if (count < 400) { finished = true; break; }
        since = last;
      }
      const calm = overlap > 0 ? { tursoSettled: newestV && Date.now() >= (parseInt(newestV.split('.')[0], 36) || 0) + overlap + SETTLE_MS ? newestV : '' } : {};
      if (again || newest > at || (overlap > 0 && calm.tursoSettled !== String(settings.tursoSettled || ''))) step('sync shared: save read position', () => this.save({ tursoAt: newest, tursoNode: this.self.id, ...calm }));
      if (finished) this.unsavedNotice.saved('shared', start);
      return finished ? true : { done: false, next: since };
    } catch (error) { this.logCause('shared', 'Reading changes from the cloud failed', error); return false; }
  }
  mineStatus() {
    const mine = this.store.list('specialist').filter(agent => agent.kind !== 'main' && !this.isRemote(agent));
    return { ...Object.fromEntries(mine.map(agent => [agent.id, this.desk.specialists.status(agent)])), ...this.waitingMark() };
  }
  // All another computer learns of a question here: that one waits.
  waitingMark() { return this.desk.question?.someoneWaits() ? { outsideWaiting: 1 } : {}; }
  waitsAt(nodeId) { const row = this.direct(nodeId) ? this.live.get(nodeId) : this.seen(nodeId) ? this.cloudSeen?.get(nodeId) : null; return row?.agents?.outsideWaiting ? { outsideWaiting: true } : {}; }
  async presence({ write = true, read = true } = {}) {
    if (!this.store.cloud?.ready) return;
    try {
      const agents = write ? this.mineStatus() : null;
      const rows = write ? await this.store.cloud.presence(this.self.name, agents, { read }) : await this.store.cloud.readPresence?.();
      if (write) this.sentStatus = statusKey(agents);
      if (!rows || (write && !read)) return;
      const before = new Set([...(this.cloudSeen || new Map())].filter(([node]) => this.seen(node)).map(([node]) => node));
      const was = new Map([...(this.cloudSeen || new Map())].map(([node, row]) => [node, statusKey(row.agents)]));
      for (const row of rows || []) { const before = this.cloudSeen?.get(row.node); if (!Number(row.at)) { this.heard?.delete(row.node); continue; } if (before ? before.at !== row.at : Math.abs(Date.now() - row.at) < CLOUD_MS) this.hear(row.node); }
      this.cloudSeen = new Map((rows || []).map(row => { const noted = this.cloudSeen?.get(row.node); return [row.node, noted?.noted && noted.at >= Number(row.at) ? noted : row]; }));
      if ([...this.cloudSeen.keys()].some(node => this.seen(node) !== before.has(node)) || rows.some(row => was.get(row.node) !== statusKey(row.agents))) this.store.emit?.('change', { kind: 'peers' });
    } catch {}
  }
  copies(run) {
    if (!run || run.roomAgent || run.roomId || !run.specialistId) return false;
    const agent = this.store.get('specialist', run.specialistId);
    return Boolean(agent) && agent.kind !== 'main' && !this.isRemote(agent);
  }
  // A small per-computer mark (copymark) says what was last copied, so a restart does not re-read and rewrite every chat
  // and every picture: on a big database on a hard disk that sweep blocked the server for minutes after each update (L701).
  copyChat(runId, artifacts = null) {
    const run = this.store.get('run', runId); if (!this.copies(run)) return;
    const top = Number(this.store.db.prepare('SELECT max(sequence) AS top FROM events WHERE run_id=?').get(runId)?.top || 0);
    const waiting = this.store.list('interaction').filter(item => item.runId === runId && item.state === 'pending'), pending = waiting.map(item => item.id).join(',');
    const listed = artifacts || this.store.list('artifact').filter(item => item.runId === runId);
    const key = `s2|${top}|${run.updatedAt || run.createdAt || ''}|${run.state || ''}|${pending}|${listed.length}`, mark = this.store.get('copymark', runId);
    if (artifacts && mark?.key === key) return;
    const trim = (value, max) => typeof value === 'string' && value.length > max ? `${value.slice(0, max)}…` : value;
    // Only new messages are read here. The first read of a long chat is done by a worker, and the copy is made when it is in.
    const again = failed => { if (failed) return; try { this.copyChat(runId); } catch { /* the next change copies it */ } };
    const recent = this.store.chats.tail(runId, again), links = chatLinks(this.store, runId, again); if (!recent || !links) return;
    const events = [];
    for (const event of recent) {
      const last = events.at(-1);
      if (event.kind === 'human-message' && last?.kind === 'human-message' && last.text === trim(event.text, COPY_TEXT)) continue;
      const max = /tool/.test(event.kind) ? COPY_TOOL : COPY_TEXT;
      events.push(Object.fromEntries(Object.entries(event).map(([key, value]) => [key, trim(value, max)])));
    }
    events.splice(0, Math.max(0, events.length - COPY_KEEP));
    const slim = Object.fromEntries(Object.entries(this.desk.withActivity?.(run) || run).filter(([key, value]) => !['queued', 'mirror', 'prompt'].includes(key) && JSON.stringify(value ?? '').length < 4000));
    const asks = waiting
      .map(item => Object.fromEntries(Object.entries(item).filter(([, value]) => JSON.stringify(value ?? '').length < 20000)));
    const shared = sharedList(listed);
    const body = JSON.stringify({ slim, events, asks, shared, links }), hash = createHash('sha256').update(body).digest('base64url');
    if ((this.copied ||= new Map()).get(runId) !== hash && mark?.hash !== hash) {
      this.store.put('chatcopy', runId, { id: runId, agentId: run.specialistId, run: slim, events, asks, shared, links, at: now() });
      // The old key stays until the files are in: a quit before that looks at them again, but never sends this copy twice.
      this.store.put('copymark', runId, { key: '', files: {}, ...mark, id: runId, hash });
    }
    this.copied.set(runId, hash);
    return this.shareFiles(runId, async () => {
      await this.sharePictures(events, run.specialistId, runId);
      const was = this.store.get('copymark', runId), files = await this.shareEvidence(runId, run.specialistId, listed, was?.files || {});
      if (!files || !this.stillCopies(runId)) return;
      if (was?.key !== key || was?.hash !== hash || JSON.stringify(was?.files || {}) !== JSON.stringify(files)) this.store.put('copymark', runId, { id: runId, key, hash, files });
    });
  }
  // One look at a chat's files at a time: a change meanwhile asks for one more, with the newest list. Settles when the files are in, and never fails.
  shareFiles(runId, look) {
    const looks = this.looks ||= new Map(), open = looks.get(runId);
    if (open) { open.next = look; return open.done; }
    const job = { next: look }; looks.set(runId, job);
    job.done = (async () => {
      while (job.next) { const run = job.next; job.next = null; try { await run(); } catch { /* the next change looks again */ } }
      looks.delete(runId);
    })();
    return job.done;
  }
  // The desk can close, or the chat can go or move to another computer, while a file is read.
  stillCopies(runId) { return !this.stopped && !this.store.closed && this.copies(this.store.get('run', runId)); }
  // Looked at and read off this thread: on a busy disk each file is a wait, and a chat can hold hundreds.
  async fileSize(file) { try { const found = await stat(file); return found.isFile() ? found.size : null; } catch { return null; } }
  async shareFile(id, file, size, record, wanted = () => !this.store.closed) {
    const has = () => this.store.field('chatfile', id, 'size') === size;
    if (!wanted() || has()) return;
    const data = (await readFile(file)).toString('base64');
    if (!wanted() || has()) return;
    this.store.put('chatfile', id, { id, ...record, size, data, at: now() });
    this.unmoved = (this.unmoved || 0) + size;
  }
  // Many big writes in a row wait here for the database log to be moved.
  async logMoved() { if (this.unmoved > MOVE_BYTES) { this.unmoved = 0; await this.store.mover?.moved(); } }
  // runId: a look at a whole chat, which ends when the chat goes. A message being sent has none and does not wait for the log.
  async sharePictures(events, agentId = '', runId = '') {
    const wanted = runId ? () => this.stillCopies(runId) : undefined;
    const uploads = path.resolve(this.store.media('uploads')).toLowerCase();
    for (const event of events) {
      for (const match of String(event.text || '').matchAll(/^- (.+)$/gm)) {
        const file = path.resolve(match[1].trim());
        if (!file.toLowerCase().startsWith(uploads + path.sep)) continue;
        const size = await this.fileSize(file); if (wanted && !wanted()) return;
        if (size === null || size > PICTURE_BYTES) continue;
        await this.shareFile(chatFileId(file), file, size, { path: file, name: path.basename(file), agentId }, wanted);
        if (runId) await this.logMoved();
      }
    }
  }
  packFiles(text, target, agentId = '') {
    const uploads = path.resolve(this.store.media('uploads')).toLowerCase(), files = [];
    let note = '';
    for (const match of String(text).matchAll(/^- (.+)$/gm)) {
      const file = path.resolve(match[1].trim());
      if (!file.toLowerCase().startsWith(uploads + path.sep) || !existsSync(file)) continue;
      const size = statSync(file).size;
      if (size > CARRY_BYTES) { note += `\n(${path.basename(file)} is ${Math.round(size / 1048576)} MB, too big to send to another computer; it stays on ${this.self.name}.)`; continue; }
      const id = chatFileId(file);
      if (this.store.field('chatfile', id, 'size') !== size) this.store.put('chatfile', id, { id, path: file, name: path.basename(file), size, data: readFileSync(file).toString('base64'), for: target, agentId, at: now() });
      files.push({ id, path: match[1].trim(), name: path.basename(file) });
    }
    return { text: text + note, files };
  }
  async unpackFiles(input = {}) {
    let text = String(input.text || '');
    for (const file of input.files || []) {
      let item;
      for (let attempt = 0; attempt < 40 && !(item = this.store.get('chatfile', file.id))?.data; attempt++) await new Promise(resolve => setTimeout(resolve, 750));
      if (!item?.data) { text = text.split(file.path).join(`${file.path} (this file did not arrive from the other computer)`); continue; }
      const sent = /[\\/]uploads[\\/]([0-9a-f-]{36})[\\/][^\\/]+$/i.exec(String(file.path || ''));
      const folder = path.join(this.store.media('uploads'), sent ? sent[1] : randomUUID()), target = path.join(folder, path.basename(file.name).replace(/[^\p{L}\p{N}._ -]+/gu, '_') || 'file');
      const data = Buffer.from(item.data, 'base64'); let saved = target;
      if (existsSync(target) && !readFileSync(target).equals(data)) saved = path.join(this.store.media('uploads'), randomUUID(), path.basename(target));
      if (!existsSync(saved)) { mkdirSync(path.dirname(saved), { recursive: true }); writeFileSync(saved, data, { flag: 'wx' }); }
      text = text.split(file.path).join(saved);
    }
    return text;
  }
  saveUpload(item, failed = {}) {
    const sent = uploadOf(item);
    if (!sent || !item.data) return '';
    const name = uploadName(item), data = Buffer.from(item.data, 'base64');
    const same = file => { try { return readFileSync(file).equals(data); } catch { return false; } };
    let target;
    try { target = path.join(this.store.media('uploads'), sent[1], name); } catch (error) { failed.error = error.code || error.message; failed.cause = error; return ''; }
    if (existsSync(target) && !same(target)) target = path.join(this.store.media('uploads'), `${sent[1]}-${createHash('sha256').update(data).digest('hex').slice(0, 12)}`, name);
    if (existsSync(target)) { if (same(target)) return target; failed.error = 'a different file is already in its place'; failed.cause = Object.assign(new Error(failed.error), { code: 'EEXIST', syscall: 'open' }); return ''; }
    try { mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, data, { flag: 'wx' }); return target; } catch (error) { if (same(target)) return target; failed.error = error.code || error.message; failed.cause = error; return ''; }
  }
  // The usual case, a file that is not here yet, is written off this thread and shows only once it is whole. saveUpload settles every other case.
  // Gives back why the file is not on the disk, or nothing.
  async bringUpload(item) {
    const sent = uploadOf(item); if (!sent) return null;
    let folder; try { folder = this.store.media('uploads'); } catch (error) { return error; }
    const target = path.join(folder, sent[1], uploadName(item)), part = `${target}.${randomUUID()}.part`, data = Buffer.from(item.data, 'base64');
    try {
      const here = await readFile(target).catch(() => null); if (here?.equals(data)) return null;
      if (!here) { await mkdir(path.dirname(target), { recursive: true }); await writeFile(part, data, { flag: 'wx' }); await link(part, target); return null; }
    } catch { /* a disk without links, or another file came first */ } finally { await rm(part, { force: true }).catch(() => {}); }
    if (this.store.closed) return null;
    const failed = {}; this.saveUpload(item, failed); return failed.cause || null;
  }
  // Chat files whose record is in but that are not on the disk yet. Their record does not come a second time, so they are kept by name, also over a restart.
  get unwritten() {
    if (!this.unwrittenIds) { const ids = this.store.get('unwritten', 'files')?.ids || []; this.unwrittenIds = new Set(ids); this.unwrittenKept = [...ids].sort().join(); }
    return this.unwrittenIds;
  }
  // Once for all that changed, and only when something did.
  keepUnwritten({ strict = false } = {}) {
    const ids = [...this.unwritten], text = [...ids].sort().join(); if (text === this.unwrittenKept || this.store.closed) return;
    try { this.store.put('unwritten', 'files', { ids }); this.unwrittenKept = text; } catch (error) { if (strict) throw error; this.logCause('files list', 'The list of files to write cannot be saved', error); }
  }
  // On the list before their records are saved, so none is forgotten when Rex Desk closes in between.
  listFiles(changes) {
    const files = changes.filter(({ kind, id, value, deleted }) => kind === 'chatfile' && !deleted && value?.data && uploadOf(value) && (!this.store.field('chatfile', id, 'size') || String(this.store.field('chatfile', id, '_v') || '') < String(value._v || ''))).map(change => change.id);
    this.arriving ||= new Set(); if (!files.length) return files;
    for (const id of files) { this.unwritten.add(id); this.arriving.add(id); }
    try { this.keepUnwritten({ strict: true }); } catch (error) { for (const id of files) this.arriving.delete(id); throw error; }
    return files;
  }
  // Files of a chat or a computer that was removed are not tried any more.
  dropUnwritten(gone) {
    const before = this.unwritten.size; if (!before) return;
    for (const id of [...this.unwritten]) { const file = this.store.get('chatfile', id); if (file && gone(file)) this.unwritten.delete(id); }
    if (this.unwritten.size === before) return;
    this.keepUnwritten(); if (!this.unwritten.size) this.unsavedNotice.files.dropped();
  }
  fileTried(id, error) {
    const ids = this.unwritten;
    if (ids.has(id) || error) this.savedLast = !error;
    if (error) { ids.delete(id); ids.add(id); this.logCause('files', 'A file from another computer cannot be saved', error, `${error.code} ${error.syscall}`); this.unsavedNotice.failed('files', error); } else if (!ids.delete(id)) return;
    if (!ids.size) this.unsavedNotice.saved('files', Infinity);
  }
  // Again until each is written. After a few that fail the rest waits for the next time, and those go first then.
  async writeFiles() {
    if (!this.unwritten.size) { this.keepUnwritten(); this.unsavedNotice.saved('files', Infinity); return; }
    let failures = 0;
    try {
      for (const id of [...this.unwritten].filter(name => !this.arriving?.has(name))) {
        if (failures >= 3 || this.stopped || this.store.closed) return;
        if (!this.unwritten.has(id)) continue; // taken off meanwhile
        const item = this.store.get('chatfile', id);
        if (!item?.data) { this.unwritten.delete(id); if (!this.unwritten.size) { if (this.savedLast) this.unsavedNotice.saved('files', Infinity); else this.unsavedNotice.files.dropped(NONE_LEFT); } continue; }
        const error = await this.bringUpload(item);
        if (this.stopped || this.store.closed) return;
        if (!this.unwritten.has(id)) continue;
        this.fileTried(id, error); if (error) failures += 1;
      }
    } finally { this.keepUnwritten(); }
  }
  async arrivedFiles(text, { wait = 15000, step = 500, remote = false } = {}) {
    const missing = () => [...String(text ?? '').matchAll(/^- (.+)$/gm)].map(match => match[1].trim())
      .filter(file => /[\\/]uploads[\\/][0-9a-f-]{36}[\\/][^\\/]+$/i.test(file) && (remote || !existsSync(file)) && ![chatFileId(file), legacyFileId(file)].some(id => this.store.get('chatfile', id)?.data));
    for (const until = Date.now() + wait; missing().length && Date.now() < until;) await new Promise(resolve => setTimeout(resolve, step));
    const late = new Set(missing());
    return this.localFiles(text, { remote }).replace(/^- (.+)$/gm, (line, named) => late.has(named.trim()) ? `${line} (this file did not arrive from the other computer)` : line);
  }
  localFiles(text, { remote = false } = {}) {
    return String(text ?? '').replace(/^- (.+)$/gm, (line, named) => {
      const file = named.trim();
      if (!/[\\/]uploads[\\/][0-9a-f-]{36}[\\/][^\\/]+$/i.test(file)) return line;
      const item = [chatFileId(file), legacyFileId(file)].map(id => this.store.get('chatfile', id)).find(found => found?.data);
      if (!item) return remote ? `- ${file.split(/[\\/]/).pop()} (this file did not arrive from the other computer; it is not on this one)` : line;
      const failed = {}, saved = this.saveUpload({ ...item, path: file }, failed);
      if (saved) { this.fileTried(item.id, null); this.keepUnwritten(); }
      return saved ? `- ${saved}` : `- ${file.split(/[\\/]/).pop()} (this file came from the other computer but could not be saved on this one: ${failed.error || 'unknown error'})`;
    });
  }
  // known: the sizes already copied (from the copymark), so the stored picture is not read back only to learn its size.
  async shareEvidence(runId, agentId, artifacts, known = {}) {
    const files = {}, folder = this.store.media('artifacts');
    for (const artifact of artifacts.filter(item => PICTURE.test(item.file) || isPageArtifact(item))) {
      const file = path.join(folder, runId, path.basename(artifact.file));
      const size = await this.fileSize(file); if (!this.stillCopies(runId)) return null;
      if (size === null || size > PICTURE_BYTES) continue;
      const id = evidenceId(runId, artifact.file); files[id] = size;
      if (known[id] !== size) await this.shareFile(id, file, size, { path: `evidence:${runId}/${artifact.file}`, name: path.basename(artifact.file), agentId }, () => this.stillCopies(runId));
      await this.logMoved();
    }
    return files;
  }
  restoreEvidence(runId, file) {
    const item = this.store.get('chatfile', evidenceId(runId, file)); if (!item?.data) return false;
    const folder = path.join(this.store.media('artifacts'), runId), target = path.join(folder, path.basename(file));
    mkdirSync(folder, { recursive: true }); writeFileSync(target, Buffer.from(item.data, 'base64')); return true;
  }
  // A picture or page of a chat as it is in the database, for when the drive with the files cannot be reached.
  evidenceKept(runId, file) { const item = this.store.get('chatfile', evidenceId(runId, file)); return item?.data ? Buffer.from(item.data, 'base64') : null; }
  evidencePicture(runId, file) {
    const item = this.store.get('chatfile', evidenceId(runId, file));
    return item?.data && PICTURE.test(item.name) ? { name: item.name, data: Buffer.from(item.data, 'base64') } : null;
  }
  chatPicture(file) {
    const item = [chatFileId(file), legacyFileId(file)].map(id => this.store.get('chatfile', id)).find(found => found?.data);
    return item?.data ? { name: item.name, data: Buffer.from(item.data, 'base64'), picture: PICTURE.test(item.name) } : null;
  }
  watchChats() {
    if (this.watching) return; this.watching = true;
    const waiting = new Map();
    this.store.on?.('change', event => {
      const runId = event.kind === 'event' ? event.runId : event.kind === 'run' || event.kind === 'activity' ? event.id : event.kind === 'interaction' ? this.store.get('interaction', event.id)?.runId || '' : '';
      if (!runId || waiting.has(runId)) return;
      const timer = setTimeout(() => { waiting.delete(runId); try { this.copyChat(runId); } catch {} }, 4000);
      timer.unref?.(); waiting.set(runId, timer);
    });
    const since = Date.now() - 30 * 86400000;
    const runs = this.store.list('run').filter(run => this.copies(run) && Date.parse(run.updatedAt || run.createdAt || 0) > since).map(run => run.id);
    if (!runs.length) return;
    const byRun = new Map();
    for (const artifact of this.store.list('artifact')) { if (!byRun.has(artifact.runId)) byRun.set(artifact.runId, []); byRun.get(artifact.runId).push(artifact); }
    // The sweep waits until the desk has opened and settled: right after an update it read every chat at the moment people wait for the app (L701).
    this.sharing = (async () => {
      await new Promise(resolve => { const timer = setTimeout(resolve, SWEEP_WAIT_MS); timer.unref?.(); });
      for (const runId of runs) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (this.stopped) return;
        try { await this.copyChat(runId, byRun.get(runId) || []); } catch {}
      }
    })();
  }
  copyWins(copy) {
    if (!copy || !copy.node || copy.node === this.self.id) return false;
    const local = this.store.get('run', copy.id);
    if (!local) return true;
    const agent = local.specialistId ? this.store.get('specialist', local.specialistId) : null;
    return Boolean(agent && this.isRemote(agent) && copy.node === agent.node);
  }
  chatCopy(runId) {
    if (this.runOwner(runId)) return null;
    const copy = this.store.get('chatcopy', runId);
    return this.copyWins(copy) ? copy : null;
  }
  cloudRuns() {
    const direct = new Set(this.remoteRuns().map(run => run.id));
    return this.store.list('chatcopy').filter(copy => copy.run && !direct.has(copy.id) && this.copyWins(copy))
      .map(copy => ({ ...copy.run, remote: copy.node, cloudCopy: true }));
  }
  cloudInteractions() {
    const direct = new Set(this.remoteInteractions().map(item => item.id));
    return this.store.list('chatcopy').filter(copy => !direct.has(copy.id) && !this.runOwner(copy.id) && this.copyWins(copy))
      .flatMap(copy => (copy.asks || []).filter(item => !direct.has(item.id) && !(this.answered ||= new Set()).has(item.id)).map(item => ({ ...item, remote: copy.node, cloudCopy: true })));
  }
  // The shared files of chats that run on another computer, for the chat info lists here. A chat that runs here lists its own.
  copiedArtifacts() {
    return this.store.list('chatcopy').filter(copy => copy.node && copy.node !== this.self.id && Array.isArray(copy.shared) && !this.store.get('run', copy.id))
      .flatMap(copy => copy.shared.map(item => ({ ...item, runId: copy.id, remote: copy.node })));
  }
  askCopy(interactionId) {
    if (this.store.get('interaction', interactionId) || this.interactionOwner(interactionId)) return null;
    return this.store.list('chatcopy').find(copy => copy.node && copy.node !== this.self.id && (copy.asks || []).some(item => item.id === interactionId)) || null;
  }
  sealFileAnswer(copy, interactionId, values = {}) {
    const ask = (copy.asks || []).find(item => item.id === interactionId);
    if (!ask || ask.kind !== 'file' || !ask.request?.lockKey) throw new Error(`Open this file on ${this.deviceName(copy.node)} to fill it in.`);
    const wanted = new Set(ask.request.keys || []), chosen = Object.fromEntries(Object.entries(values || {}).filter(([key, value]) => wanted.has(key) && typeof value === 'string' && value.trim()).map(([key, value]) => [key, value.trim()]));
    if (!Object.keys(chosen).length) throw new Error('Fill in at least one value first.');
    return this.answerAsk(copy, interactionId, { action: 'accept', sealed: seal(ask.request.lockKey, chosen) });
  }
  answerAsk(copy, interactionId, answer) {
    const id = randomUUID();
    this.store.put('peercmd', id, { id, target: copy.node, action: 'answer', runId: copy.id, agentId: copy.agentId, input: { interactionId, answer }, at: now(), done: false });
    (this.answered ||= new Set()).add(interactionId);
    return { queued: true, message: this.online(copy.node) ? `Answer sent to ${this.deviceName(copy.node)}.` : `${this.deviceName(copy.node)} is off. The answer reaches it when it is back on.` };
  }
  async chatAction(copy, action, input = {}, { shown = null, sendId = '' } = {}) {
    if (!['say', 'resume', 'stop'].includes(action)) throw new Error(`Open this chat on ${this.deviceName(copy.node)} to do that.`);
    const text = String(input.text || input.prompt || '').slice(0, 20000);
    if (action !== 'stop' && !text.trim()) throw new Error('Write a message first.');
    if (sendId && this.store.get('peercmd', `send-${sendId}`)) return { queued: true };
    if (action !== 'stop' && this.store.get('chatsplit', copy.agentId)?.open) throw new Error('This agent has two different chats on your computers. Pick the one to keep first.');
    const id = sendId ? `send-${sendId}` : randomUUID(), packed = action === 'stop' ? { text, files: [] } : this.packFiles(text, copy.node, copy.agentId);
    const options = action === 'stop' ? {} : Object.fromEntries(['model', 'effort', 'permissionMode'].filter(key => input[key]).map(key => [key, String(input[key])]));
    if (Object.keys(options).length) Object.assign(packed, options, { provider: String(input.provider || '') });
    Object.assign(packed, saidBy(input));
    if (action !== 'stop' && this.store.syncedChat(copy.id)) {
      if (!shown?.uid) this.store.event(copy.id, 'human-message', { text: keepLines(text), via: 'rex', from: this.self.id, ...saidBy(input) }, true);
      const row = shown?.uid ? shown : this.store.db.prepare('SELECT uid, kind, visible, value, created_at FROM events WHERE run_id=? ORDER BY sequence DESC LIMIT 1').get(copy.id);
      if (row?.uid) { packed.uid = row.uid; packed.echo = { ...row }; }
    }
    this.store.put('peercmd', id, { id, target: copy.node, action: `chat-${action === 'stop' ? 'stop' : 'say'}`, runId: copy.id, agentId: copy.agentId, input: packed, at: now(), n: sendOrder(), done: false });
    const name = this.store.get('specialist', copy.agentId)?.name || 'The agent';
    return { queued: true, message: this.online(copy.node) ? `Sent to ${name} on ${this.deviceName(copy.node)}. The reply shows here in a few seconds.` : `${this.deviceName(copy.node)} is off. ${name} gets this when it is back on.` };
  }

  linked() { return Boolean(this.store.cloud?.ready && this.desk.phoneRelay?.online); }
  note(extra = {}) {
    const cloud = this.store.cloud; if (this.left || !cloud?.ready || !this.desk.phoneRelay?.online) return false;
    const body = { w: cloud.workspace, n: this.self.id, at: Date.now(), ...extra };
    let text = JSON.stringify(body);
    if (Buffer.byteLength(text) > NOTE_BYTES) { delete body.rows; delete body.records; body.more = true; text = JSON.stringify(body); }
    if (!this.desk.phoneRelay.sync(this.store.encrypt(text))) return false;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { this.noteTimer = null; this.sendWaiting(); }, this.noteMs ?? NOTE_MS); this.noteTimer.unref?.();
    return true;
  }
  // Every note costs the server calls: the first change after a quiet moment goes at once, what follows within NOTE_MS goes together.
  uploaded({ shared = '', chat = '', rows = [], records = [] } = {}) {
    if (!shared && !chat) return;
    const wait = this.waiting ||= emptyNote();
    wait.shared = older(wait.shared, shared); wait.chat = older(wait.chat, chat);
    for (const [list, keep] of [[records, item => {
      const key = JSON.stringify([item.kind, item.id]), had = wait.records.get(key);
      if (had && item.v < had.v) return;
      wait.records.delete(key); wait.records.set(key, item);
    }], [rows, item => wait.rows.push(item)]]) for (const item of list) {
      if (wait.size > NOTE_BYTES) break;
      wait.size += Buffer.byteLength(JSON.stringify(item)); keep(item);
    }
    if (!this.noteTimer || !this.linked() || records.some(item => this.urgent(item))) this.sendWaiting();
  }
  // What a person sent to an agent on another computer does not wait, also in a room. What agents say to each other there does.
  urgent({ kind, value, deleted }) {
    if (deleted) return false;
    return kind === 'peercmd' || (kind === 'roommsg' && ['human', 'telegram'].includes(value?.from?.type) && Array.isArray(value.to) && value.to.some(target => target !== HUMAN && this.isRemote(this.store.get('specialist', target))));
  }
  beat(p) {
    if (!this.linked()) return false;
    if (!this.noteTimer) return this.note({ p });
    (this.waiting ||= emptyNote()).p = p;
    return true;
  }
  sendWaiting() {
    const wait = this.waiting; this.waiting = null; if (!wait) return;
    const { shared, chat, rows, records, size, p } = wait, changes = !shared && !chat ? {} : size > NOTE_BYTES ? { shared, chat, more: true } : { shared, chat, rows, records: [...records.values()] };
    if (!this.note({ ...changes, ...(p ? { p } : {}) })) this.keepUnsent(wait);
  }
  keepUnsent({ shared, chat }) { if (shared || chat) this.unsent = { shared: older(this.unsent?.shared, shared), chat: older(this.unsent?.chat, chat) }; }
  relayUp() {
    if (this.waiting) this.keepUnsent(this.waiting);
    const kept = this.unsent || {}; this.waiting = this.unsent = null;
    if (!this.note({ shared: kept.shared || '', chat: kept.chat || '', p: { name: this.self.name, agents: this.mineStatus() } })) this.keepUnsent(kept);
    this.catchUp = true; this.kick?.();
  }
  // What waits goes before the goodbye: a computer that hears the goodbye reads nothing else in that note.
  goodbye() { try { this.sendWaiting(); this.note({ bye: true }); } catch {} this.left = true; clearTimeout(this.noteTimer); }
  onSync(text) {
    let body; try { body = JSON.parse(this.store.decrypt(String(text))); } catch { return; }
    if (!body || body.w !== this.store.cloud?.workspace || !body.n || body.n === this.self.id) return;
    const node = String(body.n);
    (this.noted ||= new Map()).set(node, Date.now());
    if (body.bye) { this.heard?.delete(node); this.store.emit?.('change', { kind: 'peers' }); return; }
    const was = this.seen(node); this.hear(node);
    if (body.p) {
      const before = this.cloudSeen?.get(node);
      (this.cloudSeen ||= new Map()).set(node, { node, name: String(body.p.name || before?.name || ''), at: Date.now(), agents: body.p.agents || {}, noted: true });
      if (!was || statusKey(before?.agents) !== statusKey(body.p.agents)) this.store.emit?.('change', { kind: 'peers' });
    } else if (!was) this.store.emit?.('change', { kind: 'peers' });
    const due = this.due ||= {};
    if (Array.isArray(body.records) && body.records.length) {
      // Marked as read only once they are in: until then the next read of the cloud still brings them.
      this.applyAll(body.records).then(() => { this.store.cloud?.tookIn?.(body.records.map(item => ({ kind: item.kind, id: item.id, read: item.v }))); }, () => { if (body.shared && !this.stopped) this.hint('shared', String(body.shared)); });
    }
    if (Array.isArray(body.rows) && body.rows.length) {
      this.takeChat(body.rows, 'sync note: chat messages').catch(() => { if (body.chat && !this.stopped) this.hint('chat', String(body.chat)); });
    }
    if (body.shared && (body.more || !Array.isArray(body.records))) this.hint('shared', String(body.shared));
    if (body.chat && (body.more || !Array.isArray(body.rows))) this.hint('chat', String(body.chat));
    if ('shared' in due || 'chat' in due) this.kick?.();
  }
  hint(part, at) {
    if ((this.reading || {})[part]) { const late = this.lateHint ||= {}; late[part] = older(late[part], at); return; }
    const due = this.due ||= {}, cursor = this.cursor ||= {};
    if (cursor[part]) { if (at < cursor[part]) { delete cursor[part]; due[part] = at; } else due[part] ||= at; return; }
    due[part] = older(due[part], at);
  }
  quietPeer() {
    const noted = this.noted || new Map();
    return [...(this.cloudSeen?.keys() || [])].some(node => this.seen(node) && Date.now() - (noted.get(node) || 0) > 3 * BEAT_MS);
  }

  start() {
    // What an older version stored here gets the plain words too.
    const known = this.settings(), old = peer => peer.error && peer.plain !== peer.error;
    if (known.peers.some(old)) this.save({ peers: known.peers.map(peer => old(peer) ? { ...peer, error: READ_FAILED, plain: READ_FAILED } : peer) });
    this.pendingCommands(); this.watchChats(); this.refreshSecure();
    const bounded = (step, ms = this.stepMs ?? STEP_MS) => Promise.race([Promise.resolve().then(step).catch(() => {}), new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.(); })]);
    const tick = async () => {
      for (const peer of this.settings().peers) {
        if (this.timers.get(peer.id) > Date.now()) continue;
        await bounded(() => this.pullFrom(peer));
        this.timers.set(peer.id, Date.now() + Math.max(this.saveWait(peer.id), this.direct(peer.id) ? 2500 : 10000));
      }
      this.desk.phoneRelay?.ensure?.();
      const linked = this.linked(), safety = linked && !this.quietPeer() ? SAFETY_MS : FALLBACK_MS, due = this.due ||= {}, catchUp = this.catchUp; this.catchUp = false;
      for (const [part, pull] of [['shared', options => this.pullTurso(options)], ['chat', options => this.pullChats(options).catch(error => { this.logCause('chat', 'Reading chat messages from the cloud failed', error); throw error; })]]) {
        // A look that takes longer than this loop waits for it goes on by itself. A second one beside it would read the same pages.
        const looks = this.looks ||= {}; if (part === 'chat' && looks.chat) continue;
        const timer = part === 'shared' ? 'turso' : 'chat', from = due[part], more = this.more ||= {}, cursor = this.cursor ||= {}, after = cursor[part];
        const read = async options => {
          const reading = this.reading ||= {}, late = this.lateHint ||= {};
          reading[part] = true; delete late[part];
          let result;
          try { result = await bounded(async () => { looks[part] = Promise.resolve(pull(options)); const answer = await looks[part].finally(() => { delete looks[part]; }); return answer === false ? null : answer && typeof answer === 'object' ? answer : { done: true }; }); }
          finally { reading[part] = false; doing(''); }
          const later = late[part], wait = this.saveWait(part); delete late[part];
          if (result?.done) { delete cursor[part]; if (due[part] === from) delete due[part]; }
          else if (result?.next) { cursor[part] = String(result.next); due[part] ||= String(result.next); more[part] = Date.now() + (this.moreMs ?? MORE_MS); }
          if (later) this.hint(part, later);
          if (wait) more[part] = Date.now() + wait;
        };
        const options = after ? { after } : from ? { from } : undefined;
        if (catchUp || (this.timers.get(timer) || 0) <= Date.now()) { this.timers.set(timer, Date.now() + safety); await read(options); }
        else if ((part in due || after) && (more[part] || 0) <= Date.now()) await read({ ...options, overlap: 0 });
        else if ((this.timers.get(timer) || 0) > Date.now() + safety) this.timers.set(timer, Date.now() + safety);
      }
      if ((this.timers.get('chatpush') || 0) <= Date.now()) { this.timers.set('chatpush', Date.now() + 60000); await bounded(async () => { step('sync: settling split chats', () => this.desk.chatSplits?.settleAll()); await this.desk.chatSplits?.detect(); step('sync: pushing chat messages', () => this.pushChats()); }); }
      if (this.tasksArrived || (this.timers.get('tasks') || 0) <= Date.now()) { this.tasksArrived = false; this.timers.set('tasks', Date.now() + 60000); await bounded(() => this.desk.localTasks?.settle()); }
      if ((this.timers.get('commands') || 0) <= Date.now()) { this.timers.set('commands', Date.now() + 3000); this.pendingCommands(); }
      if (this.store.cloud?.ready && (this.timers.get('sweep') || 0) <= Date.now()) { this.timers.set('sweep', Date.now() + SWEEP_MS); await bounded(() => this.sweepCommands().catch(error => this.logCause('commands', 'Looking for messages from the cloud failed', error))); }
      const cloud = this.store.cloud?.ready, changed = cloud && this.sentStatus !== undefined && statusKey(this.mineStatus()) !== this.sentStatus;
      if (linked && (changed || (this.timers.get('beat') || 0) <= Date.now())) { this.timers.set('beat', Date.now() + BEAT_MS); const agents = this.mineStatus(); if (this.beat({ name: this.self.name, agents })) this.sentStatus = statusKey(agents); }
      if (changed || catchUp || (this.timers.get('presence') || 0) <= Date.now()) {
        const read = !linked || catchUp || this.quietPeer() || (this.timers.get('presence') || 0) <= Date.now();
        this.timers.set('presence', Date.now() + (linked ? CLOUD_BEAT_MS : 30000)); this.timers.set('look', Date.now() + LOOK_MS); await bounded(() => this.presence({ read }));
      }
      else if (cloud && (this.timers.get('look') || 0) <= Date.now() && (linked ? this.quietPeer() : [...(this.cloudSeen?.keys() || [])].some(node => this.seen(node)))) { this.timers.set('look', Date.now() + LOOK_MS); await bounded(() => this.presence({ write: false })); }
      if ((this.timers.get('files') || 0) <= Date.now()) { this.timers.set('files', Date.now() + 60000); await bounded(() => this.writeFiles()); }
      if ((this.timers.get('secure') || 0) <= Date.now()) { this.timers.set('secure', Date.now() + 300000); void this.https.check(); }
    };
    const run = () => { if (this.ticking) { this.again = true; return; } this.ticking = true; void tick().finally(() => { this.ticking = false; if (this.again) { this.again = false; run(); } }); };
    this.kick = () => { if (!this.stopped) run(); };
    if (this.store.cloud) this.store.cloud.onUploaded = info => this.uploaded(info);
    this.loop = setInterval(run, 1000);
    this.loop.unref?.();
  }
  stop() { clearInterval(this.loop); clearTimeout(this.noteTimer); this.stopped = true; if (this.store.cloud?.onUploaded) this.store.cloud.onUploaded = null; }
  selfUrl() { return this.port ? this.addresses(this.port).find(address => address.startsWith('http://')) || '' : ''; }
  async http(peer, method, route, data) {
    const response = await fetch(`${peer.url}${route}`, { method, signal: AbortSignal.timeout(6000),
      headers: { 'content-type': 'application/json', 'x-rex-desk': '1', 'x-rex-peer-key': this.key(), 'x-rex-peer-node': this.self.id, 'x-rex-peer-name': encodeURIComponent(this.self.name), 'x-rex-peer-url': this.selfUrl() },
      body: data === undefined || method === 'GET' ? undefined : JSON.stringify(data) });
    const text = await response.text(); let answer = {}; try { answer = text ? JSON.parse(text) : {}; } catch { throw plainError(`${peer.url} is not a Rex Desk.`); }
    if (response.status === 401) throw plainError('That computer has a different key. Copy the key from it and press Join.');
    if (!response.ok) throw new Error(answer.error || `${peer.url} answered ${response.status}.`);
    return answer;
  }
}
