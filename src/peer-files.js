import { constants, copyFileSync, createWriteStream, existsSync, linkSync, mkdirSync, fstatSync, realpathSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ACCOUNT_API } from './rexdesk-account.js';
import { chatFileId, evidenceId } from './peers.js';

export const KEEP_BYTES = 8 * 1024 * 1024;
export const PEER_FILE_MAX = 1024 * 1024 * 1024;
const FOLDERS = ['artifacts', 'uploads', 'room-images'];
const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];
const MB = bytes => `${Math.round(bytes / 1048576)} MB`;
function byteLimit(max) {
  const counter = new Transform({ transform(chunk, _encoding, done) { counter.seen += chunk.length; if (counter.seen > max) return done(Object.assign(new Error(`More than ${MB(max)} came.`), { code: 'TOO_BIG', seen: counter.seen })); done(null, chunk); } });
  counter.seen = 0; return counter;
}

export function dataKey(store, file) {
  const full = path.resolve(String(file || ''));
  for (const folder of FOLDERS) {
    const root = path.resolve(store.media(folder)), relative = path.relative(root, full);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) return `data/${folder}/${relative.split(path.sep).join('/')}`;
  }
  return '';
}
export function dataFile(store, key) {
  const match = /^data\/([a-z-]+)\/(.+)$/.exec(String(key || ''));
  if (!match || !FOLDERS.includes(match[1])) return '';
  const parts = match[2].split('/'); if (parts.some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))) return '';
  const root = path.resolve(store.media(match[1])), file = path.resolve(root, ...parts);
  return file.startsWith(root + path.sep) ? file : '';
}
const within = (root, full) => { const relative = path.relative(root, full); return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative); };
export function servableFile(store, key) {
  const file = dataFile(store, key); if (!file) return null;
  const folder = /^data\/([a-z-]+)\//.exec(key)[1], media = store.media(folder);
  let data, root, real, stat;
  try { data = realpathSync.native(store.filesFolder?.() || path.dirname(media)); root = realpathSync.native(media); real = realpathSync.native(file); stat = statSync(real); } catch { return null; }
  if (!within(data, root) || !within(root, real) || !stat.isFile()) return null;
  return { file: real, size: stat.size };
}

export function openedInside(store, key, fd) {
  const found = servableFile(store, key); if (!found) return false;
  const opened = fstatSync(fd, { bigint: true }), inside = statSync(found.file, { bigint: true });
  return opened.isFile() && opened.ino === inside.ino && opened.dev === inside.dev && opened.ino !== 0n;
}

// The computer this file is known to come from (the chat it was shared in), not just any computer that was asked.
const hinted = (store, key, node) => {
  const artifact = /^data\/artifacts\/([^/]+)\/(.+)$/.exec(key), upload = /^data\/uploads\/([^/]+)\/([^/]+)$/.exec(key);
  const nodes = artifact ? [store.get('chatcopy', artifact[1])?.node, store.get('chatfile', evidenceId(artifact[1], artifact[2]))?.node] : upload ? [store.get('chatfile', chatFileId(`/uploads/${upload[1]}/${upload[2]}`))?.node] : [];
  return nodes.includes(node);
};
// Reasons worth a Try again: the other computer is on, the link just failed this time.
export const RETRY_REASONS = ['no-answer', 'failed'];

export class PeerFiles {
  constructor(desk, { fetcher = (...args) => fetch(...args), base = ACCOUNT_API, max = PEER_FILE_MAX } = {}) { this.desk = desk; this.fetcher = fetcher; this.base = base; this.max = max; this.missing = new Map(); this.inflight = new Map(); }
  get store() { return this.desk.store; }
  holders(key) {
    const self = this.store.nodeId, peers = this.desk.peers, hints = [];
    const artifact = /^data\/artifacts\/([^/]+)\/(.+)$/.exec(key);
    if (artifact) hints.push(this.store.get('chatcopy', artifact[1])?.node, this.store.get('chatfile', evidenceId(artifact[1], artifact[2]))?.node);
    const upload = /^data\/uploads\/([^/]+)\/([^/]+)$/.exec(key);
    if (upload) hints.push(this.store.get('chatfile', chatFileId(`/uploads/${upload[1]}/${upload[2]}`))?.node);
    const heard = [...(peers?.cloudSeen?.keys?.() || [])].sort((left, right) => (peers?.lastHeard?.(right) || 0) - (peers?.lastHeard?.(left) || 0));
    const known = (peers?.settings?.().peers || []).map(peer => peer.id);
    return [...new Set([...hints, ...heard, ...known].filter(node => node && node !== self))].slice(0, 6);
  }
  nameOf(node) { const peers = this.desk.peers; return peers?.cloudSeen?.get?.(node)?.name || peers?.byNode?.(node)?.name || ''; }
  why(key) { return this.missing.get(key) || null; }
  miss(key, reason, extra = {}) { this.missing.set(key, { reason, ...extra }); return null; }
  async ask(key, { range = '' } = {}) {
    const token = this.desk.net?.token?.();
    if (!token) return this.miss(key, 'signed-out');
    // Without Rex Desk Plus nothing comes from another computer: no call at all, just the note.
    if (this.store.cloud?.files?.plus && !this.store.cloud.files.plus()) return this.miss(key, 'not-paid');
    const holders = this.holders(key); if (!holders.length) { this.missing.delete(key); return null; }
    // What each computer answered: off (503), on but silent (504), phone link off (403), no such file (404), or the link broke.
    let offline = '', silent = '', phonesOff = '', gone = '', broken = '', lastError = '';
    for (const node of holders) {
      const url = `${this.base}/v1/relay/peer/${encodeURIComponent(node)}/file?key=${encodeURIComponent(key)}&from=${encodeURIComponent(this.store.nodeId || '')}`;
      let response;
      try { response = await this.fetcher(url, { headers: { authorization: `Bearer ${token}`, ...(range ? { range } : {}) } }); }
      catch (error) { lastError = error.message || String(error); broken ||= node; continue; }
      if (response.status === 200 || response.status === 206) {
        const total = Number(/\/(\d+)$/.exec(response.headers.get('content-range') || '')?.[1] || response.headers.get('content-length') || 0);
        if (total > this.max) { await response.body?.cancel?.().catch(() => {}); return this.miss(key, 'too-big', { holder: this.nameOf(node), size: total }); }
        this.missing.delete(key); response.holder = node; response.total = total; return response;
      }
      await response.body?.cancel?.().catch(() => {});
      if (response.status === 401) return this.miss(key, 'signed-out');
      if (response.status === 402) return this.miss(key, 'not-paid');
      if (response.status === 413) return this.miss(key, 'too-big', { holder: this.nameOf(node), size: Number(response.headers.get('x-rex-file-size')) || 0 });
      if (response.status === 416) return response;
      if (response.status === 503) { offline ||= node; continue; }
      if (response.status === 504) { silent ||= node; continue; }
      if (response.status === 403) { phonesOff ||= node; continue; }
      if (response.status === 404) { if (node === holders[0] && hinted(this.store, key, node)) gone = node; continue; }
      lastError = `HTTP ${response.status}`; broken ||= node;
    }
    if (silent) return this.miss(key, 'no-answer', { holder: this.nameOf(silent) });
    if (broken) return this.miss(key, 'failed', { holder: this.nameOf(broken), detail: lastError.slice(0, 200) });
    if (phonesOff) return this.miss(key, 'phones-off', { holder: this.nameOf(phonesOff) });
    if (offline) return this.miss(key, 'offline', { holder: this.nameOf(offline) });
    return gone ? this.miss(key, 'deleted', { holder: this.nameOf(gone) }) : this.miss(key, 'not-found');
  }
  keep(key, { limit = KEEP_BYTES } = {}) {
    const file = dataFile(this.store, key); if (!file) return Promise.resolve(false);
    if (existsSync(file)) return Promise.resolve(true);
    const running = this.inflight.get(key); if (running) return running;
    const work = (async () => {
      // Always as a range from the start: the relay drops Content-Length, and Content-Range still says how big the file is.
      const response = await this.ask(key, { range: 'bytes=0-' }); if (!response) return false;
      const span = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || ''), total = Number(span?.[2]);
      if (response.status !== 206 || !span || !total || Number(span[1]) !== total - 1 || total > limit) { await response.body?.cancel?.().catch(() => {}); return false; }
      return this.saveBody(file, response, limit, total);
    })().catch(error => { this.miss(key, 'failed', { detail: String(error.message || error).slice(0, 200) }); return false; }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, work); return work;
  }
  async saveBody(file, response, limit = KEEP_BYTES, expected = 0) {
    mkdirSync(path.dirname(file), { recursive: true });
    const partial = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      const counter = byteLimit(Math.min(limit, this.max, expected || Infinity));
      try { await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(partial, { flags: 'wx' })); }
      catch (error) { if (error.code === 'TOO_BIG') return false; throw error; }
      if (expected && counter.seen !== expected) return false;
      try { linkSync(partial, file); }
      catch (error) {
        if (error.code === 'EEXIST') return true;
        // A drive without hard links: a copy that still refuses to replace an existing file.
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(error.code)) throw error;
        try { copyFileSync(partial, file, constants.COPYFILE_EXCL); } catch (copy) { if (copy.code !== 'EEXIST') throw copy; }
      }
      return true;
    } finally { rmSync(partial, { force: true }); }
  }
  async peek(key) {
    const response = await this.ask(key, { range: 'bytes=0-0' }); if (!response) return null;
    await response.body?.cancel?.().catch(() => {});
    return { size: response.total, holder: response.holder, type: response.headers.get('content-type') || '' };
  }
  async pipe(key, request, response, { download = false, headers: extra = {} } = {}) {
    const range = /^bytes=\d*-\d*$/.test(String(request.headers.range || '')) ? request.headers.range : '';
    // A request for the whole file is asked as bytes=0- and answered 200 with its length, which the relay would drop otherwise.
    const got = await this.ask(key, { range: range || 'bytes=0-' }); if (!got) return false;
    const whole = !range && got.status === 206;
    const headers = { 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'X-Rex-From-Computer': encodeURIComponent(this.nameOf(got.holder) || 'other'), ...extra };
    for (const name of PASS) { const value = got.headers.get(name); if (value) headers[name.replace(/(^|-)\w/g, part => part.toUpperCase())] = value; }
    if (whole) { delete headers['Content-Range']; headers['Content-Length'] = String(got.total); headers['Accept-Ranges'] = 'bytes'; }
    if (download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(dataFile(this.store, key) || key).replace(/^\d{10,}-/, ''))}`;
    response.writeHead(whole ? 200 : got.status, headers);
    if (!got.body || request.method === 'HEAD') { await got.body?.cancel?.().catch(() => {}); response.end(); return true; }
    const span = /^bytes (\d+)-(\d+)\//.exec(got.headers.get('content-range') || ''), said = span ? Number(span[2]) - Number(span[1]) + 1 : 0;
    const source = Readable.fromWeb(got.body);
    request.once?.('close', () => { if (!response.writableEnded) source.destroy(); });
    try { await pipeline(source, byteLimit(said ? Math.min(said, this.max) : this.max), response); }
    catch (error) {
      if (error.code === 'TOO_BIG') { this.miss(key, 'too-big', { holder: this.nameOf(got.holder), size: error.seen }); response.destroy?.(); }
    }
    return true;
  }
  // The name as the person knows it: without the time stamp the data folder puts in front.
  say(key, name = path.basename(key).replace(/^\d{10,}-/, '')) {
    const why = this.why(key); if (!why) return '';
    const where = why.holder ? `on ${why.holder}` : 'on your other computer';
    const there = why.holder || 'your other computer';
    if (why.reason === 'offline') return `${name} is ${where}, which is offline. Turn that computer on with Rex Desk open, then try again.`;
    if (why.reason === 'no-answer') return `${there} is on, but it did not send ${name} in time. Try again in a moment.`;
    if (why.reason === 'phones-off') return `${there} has its phone link turned off, so it cannot send ${name}. Turn the phone link on there in Settings, Devices, or open the file on that computer.`;
    if (why.reason === 'deleted') return `${name} is no longer ${where}: it was removed there, and the cloud backup does not have a copy.`;
    if (why.reason === 'too-big') return `${name} is too large to open from another computer (${why.size ? `${MB(why.size)}, ` : ''}the limit is ${MB(this.max)}). Open it ${where}.`;
    if (why.reason === 'signed-out') return `${name} is on your other computer. Sign this computer in to your Rex Desk account to open it here.`;
    if (why.reason === 'not-paid') return `${name} is on another computer. Open it there, or turn on Rex Desk Plus to open files from your other computers here.`;
    if (why.reason === 'not-found') return `${name} is not on any of your computers that are on right now, and it is not in the cloud backup.`;
    return `${there} is on, but the link to it failed before ${name} came over${why.detail ? ` (${why.detail})` : ''}. Try again in a moment.`;
  }
}
