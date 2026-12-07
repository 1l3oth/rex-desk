import http from 'node:http';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { relayFrame, readRelayFrame, RELAY_OP } from './phone-relay-frame.js';

export const RELAY_URL = 'wss://api.rexdesk.dev/v1/relay/desk';
const PENDING_MS = 10 * 60000, MAX_PENDING = 5, MAX_BODY = 50 * 1024 * 1024, CHUNK = 64 * 1024;
const RETRY_MS = [2000, 5000, 15000, 30000, 60000];
const REPLACED_MS = 30000, MAX_REPLACED = 3, STABLE_MS = 60000, REPLACED_SLOW_MS = 5 * 60000;
const PING_MS = 20000, DEAD_MS = 70000, STALL_MS = 2000;
// Headers that belong to one hop, or that only this desk may set on a relayed request.
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer', 'content-length']);
const OWN = /^x-rex-relay/i;
const same = (left, right) => { const a = Buffer.from(String(left || '')), b = Buffer.from(String(right || '')); return a.length === b.length && a.length > 0 && timingSafeEqual(a, b); };
const cleanId = value => String(value || '').replace(/[^\w.-]/g, '').slice(0, 80);
const cleanName = value => String(value || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'A phone';
const json = value => Buffer.from(JSON.stringify(value));
// A phone id works like a key, so the desk keeps only its hash and screens see a short reference that cannot be sent back.
const keyOf = id => createHash('sha256').update(`rex-phone:${id}`).digest('hex');
const refOf = key => key.slice(0, 20);

const STOP_CODES = { 4001: 'replaced', 4002: 'not-paid', 4003: 'signed-out' };
export function relayProblem({ code, reason = '', error = '', opened = false } = {}) {
  if (STOP_CODES[code]) return { reason: STOP_CODES[code], detail: '' };
  const words = String(reason || error || '').trim(), detail = (words && code ? `${words}, code ${code}` : words || (code ? `closed with code ${code}` : '')).slice(0, 200);
  return { reason: opened ? 'other' : 'unreachable', detail };
}
export class PhoneRelay {
  constructor(desk, { url = RELAY_URL, socket = (target, token) => new WebSocket(target, { headers: { authorization: `Bearer ${token}` } }), port = () => desk.port } = {}) {
    this.desk = desk; this.url = url; this.makeSocket = socket; this.port = port;
    // Only requests carrying this secret count as relayed. It never leaves this process.
    this.secret = randomBytes(24).toString('base64url');
    this.streams = new Map(); this.socket = null; this.state = 'off'; this.tries = 0; this.timer = null; this.publicUrl = ''; this.problem = null; this.account = ''; this.replacedTries = 0; this.timers = new Map();
  }
  get store() { return this.desk.store; }
  settings() { return this.store.get('phone-relay', 'main') || { enabled: false, devices: [], pending: [] }; }
  save(patch) { return this.store.put('phone-relay', 'main', { ...this.settings(), ...patch }); }

  isRelayed(request) { return same(request.headers['x-rex-relay'], this.secret); }
  device(request) { return { id: cleanId(request.headers['x-rex-relay-device']), name: cleanName(decodeURIComponent(String(request.headers['x-rex-relay-name'] || ''))) }; }
  // Both accounts come from the relay (WELCOME for the desk, the frame for the phone), never from the phone; its x-rex-relay-* headers are dropped.
  sameAccount(request) {
    const account = cleanId(request.headers['x-rex-relay-account']);
    return this.isRelayed(request) && Boolean(account) && account === this.account && !this.settings().askCode;
  }
  // Name and account come from the relay's checked Bearer sign-in, never the caller; a phone id is random hex so it never reads as a desk.
  fromOwnDesk(request) {
    const account = cleanId(request.headers['x-rex-relay-account']);
    return this.isRelayed(request) && Boolean(account) && account === this.account && /^desk\.[\w-]+$/.test(cleanId(request.headers['x-rex-relay-device']));
  }
  // The cookie id cannot be checked, so an approval also keeps the account seen then: another account needs a new code.
  approved(deviceId, account = '') {
    const key = deviceId ? keyOf(deviceId) : '', who = cleanId(account); if (!key || !who) return false;
    return this.settings().devices.some(item => item.key === key && Boolean(item.account) && item.account === who);
  }
  // For the same account, trust rests on the relay's checked account alone, never on the phone's id.
  admit(request) {
    if (this.sameAccount(request)) return { ok: true };
    const phone = this.device(request), account = cleanId(request.headers['x-rex-relay-account']);
    // Approvals are bound to an account, so a phone the relay names no account for can never be let in by a code.
    if (!phone.id || !account) return { ok: false, missing: true };
    if (this.approved(phone.id, account)) return { ok: true };
    return { ok: false, phone: { ...phone, account } };
  }
  // The line stays up for sync with the switch off, so a phone request is refused here instead of closing the line.
  phonesOn() { return Boolean(this.settings().enabled); }
  setAskCode(on) { this.save({ askCode: Boolean(on) }); return this.view(); }
  // The same id under another account gets its own code, never this one.
  pendingFor({ id, name, account = '' }) {
    const at = Date.now(), live = this.settings().pending.filter(item => item.until > at);
    const key = keyOf(id), who = cleanId(account); let item = live.find(entry => entry.key === key && (entry.account || '') === who);
    if (!item) {
      item = { key, ref: refOf(createHash('sha256').update(`${key}:${who}`).digest('hex')), name, account: who, code: String(randomInt(0, 1000000)).padStart(6, '0'), createdAt: new Date(at).toISOString(), until: at + PENDING_MS };
      live.push(item); while (live.length > MAX_PENDING) live.shift();
      this.store.event('', 'phone-approval', { device: item.ref, name, code: item.code }, true);
    }
    this.save({ pending: live }); return item;
  }
  pending() { const at = Date.now(); return this.settings().pending.filter(item => item.until > at).map(({ ref, name, code, createdAt }) => ({ id: ref, name, code, createdAt })); }
  approve(ref, code) {
    const settings = this.settings(), item = settings.pending.find(entry => entry.ref === ref && entry.until > Date.now());
    if (!item || !same(String(code || ''), item.code)) throw new Error('That phone is no longer waiting. Open Rex Desk on the phone again for a new code.');
    this.save({ pending: settings.pending.filter(entry => entry.ref !== ref), devices: [...settings.devices.filter(entry => entry.key !== item.key), { key: item.key, ref: item.ref, name: item.name, account: item.account || '', at: new Date().toISOString() }] });
    return { approved: true };
  }
  deny(ref) { this.save({ pending: this.settings().pending.filter(entry => entry.ref !== ref) }); return { denied: true }; }
  // A removed phone is cut off at once: its open requests (the live updates stay open) end too.
  forget(ref) {
    const gone = this.settings().devices.filter(entry => entry.ref === ref);
    this.save({ devices: this.settings().devices.filter(entry => entry.ref !== ref) });
    for (const [streamId, stream] of this.streams) if (gone.some(entry => entry.key === stream.key)) { this.streams.delete(streamId); stream.request?.destroy(); this.send(RELAY_OP.ABORT, streamId); }
    return { removed: true };
  }
  view() { const settings = this.settings(); return { enabled: Boolean(settings.enabled), askCode: Boolean(settings.askCode), state: this.state, problem: this.state === 'online' ? null : this.problem, url: this.publicUrl, devices: settings.devices.map(({ ref, name, at }) => ({ id: ref, name, at })), pending: this.pending() }; }

  // The phone switch changes what HELLO says (phones or not), so an open line is dialled again; with sync still wanted it stays up.
  setEnabled(on) { this.save({ enabled: Boolean(on) }); this.stop(); if (this.wanted()) this.start(); return this.view(); }
  // Wanted for phones and, for a paid account with cloud backup, to tell other computers at once instead of polling the cloud.
  syncWanted() { return Boolean(this.desk.store?.cloud?.ready); }
  wanted() { return this.phonesOn() || this.syncWanted(); }
  // A "not paid" close stays closed until the switch or a new sign-in.
  ensure() {
    if (this.socket || this.timer || this.desk.closed || !this.wanted() || ['not-paid', 'replaced'].includes(this.state)) return;
    if (this.state === 'signed-out' && !this.desk.net?.token?.()) return;
    this.start();
  }
  get online() { return this.state === 'online' && this.socket?.readyState === 1; }
  // Sealed with the account's own key before it gets here, so the relay only passes it on; false when the line is down.
  sync(payload) { if (!this.online) return false; this.send(RELAY_OP.SYNC, 0, Buffer.from(String(payload))); return true; }
  start() {
    if (this.socket || !this.wanted() || this.desk.closed) return;
    const token = this.desk.net?.token?.(); if (!token) { this.state = 'signed-out'; return; }
    this.state = 'connecting';
    // The token rides on the handshake (the relay checks it on upgrade); id and name ride on the address so a second desktop does not replace the first.
    let socket; try { socket = this.makeSocket(this.dialUrl(), token); } catch (error) { this.failed({ error: error.message }); this.state = 'offline'; return this.retry(); }
    this.socket = socket; socket.binaryType = 'arraybuffer';
    let opened = false, error = '';
    socket.addEventListener('open', () => { opened = true; this.heard = Date.now(); this.keepAlive(socket); this.send(RELAY_OP.HELLO, 0, json({ token, desk: this.store.nodeId, name: this.desk.peers?.self?.name || '', phones: this.phonesOn() })); });
    socket.addEventListener('message', event => { if (this.socket !== socket) return; this.heard = Date.now();
      // The relay answers a text ping with a text pong by itself, without waking up (L88): from then on only text pings go.
      if (typeof event.data === 'string') { if (event.data === 'pong') { const own = this.timers.get(socket); if (own) own.textPong = true; } return; }
      try { this.onFrame(readRelayFrame(Buffer.from(event.data))); } catch (error) { this.store.event('', 'phone-relay-error', { message: error.message }); } });
    // 4001: a newer connection took over; 4002: plan has no relay; 4003: sign-in no longer good. Dialling again does not help.
    socket.addEventListener('close', event => { this.release(socket); if (this.socket !== socket) return; this.socket = null; this.account = ''; this.dropStreams(); this.failed({ code: event?.code, reason: event?.reason, error, opened }); const stay = STOP_CODES[event?.code]; this.state = stay || 'offline'; if (!stay) this.retry(); else if (event?.code === 4001) this.retryReplaced(); });
    // The error itself is kept for the close that always follows it, which says what went wrong.
    socket.addEventListener('error', event => { error = String(event?.message || event?.error?.message || 'connection error'); });
  }
  // When this desk's server froze, the relay's answers wait unread, so the late beat's stall after the last reply is added back before judging dead.
  keepAlive(socket) {
    // Each socket owns its own timers, so an old socket closing late never stops the heartbeat of the one that replaced it.
    this.release(socket);
    let last = Date.now();
    const beat = setInterval(() => {
      if (this.socket !== socket) return this.release(socket);
      const now = Date.now(), late = now - last - PING_MS; last = now;
      // Only the stall after the latest reply is credited, else the last-reply time would land in the future.
      if (late > STALL_MS) this.heard += Math.max(0, Math.min(late, now - this.heard));
      if (now - this.heard > DEAD_MS) { try { socket.close(); } catch {} return; }
      // Text pings are free on an idle line; the old ping goes too until a relay answers one, for older relays.
      try { socket.send('ping'); } catch {}
      if (!this.timers.get(socket)?.textPong) this.send(RELAY_OP.PING, 0, json({ at: Date.now() }));
    }, PING_MS); beat.unref?.();
    this.timers.set(socket, { beat });
  }
  release(socket) { const own = this.timers.get(socket); if (!own) return; clearInterval(own.beat); clearTimeout(own.stable); this.timers.delete(socket); }
  // The replaced budget returns only after STABLE_MS up, so two desks taking the line from each other cannot go on for ever.
  markStable(socket) {
    const own = this.timers.get(socket); if (!own) return; clearTimeout(own.stable);
    own.stable = setTimeout(() => { if (this.socket === socket) this.replacedTries = 0; }, STABLE_MS); own.stable.unref?.();
  }
  failed(what) {
    this.problem = relayProblem(what);
    const message = [this.problem.reason, this.problem.detail].filter(Boolean).join(': ');
    this.store.event('', 'phone-relay-error', { message }); console.warn(`Phone relay: ${message}`);
  }
  stop() {
    clearTimeout(this.timer); this.timer = null; const socket = this.socket; this.release(socket); this.socket = null; this.account = ''; this.dropStreams();
    try { socket?.close(); } catch {} this.state = 'off';
  }
  // "replaced" is often this desk's own older link: a few quick redials, then one per REPLACED_SLOW_MS while the switch is on.
  retryReplaced() {
    if (!this.settings().enabled || this.desk.closed || this.timer) return;
    const wait = this.replacedTries < MAX_REPLACED ? REPLACED_MS : REPLACED_SLOW_MS;
    this.replacedTries = Math.min(this.replacedTries + 1, MAX_REPLACED);
    this.timer = setTimeout(() => { this.timer = null; this.start(); }, wait); this.timer.unref?.();
  }
  retry() {
    if (!this.settings().enabled || this.desk.closed || this.timer) return;
    const wait = RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)];
    this.timer = setTimeout(() => { this.timer = null; this.start(); }, wait); this.timer.unref?.();
  }
  send(op, streamId, payload) { if (this.socket?.readyState === 1) this.socket.send(relayFrame(op, streamId, payload)); }
  dropStreams() { for (const stream of this.streams.values()) stream.request?.destroy(); this.streams.clear(); }

  onFrame({ op, streamId, payload }) {
    if (op === RELAY_OP.WELCOME) { this.state = 'online'; this.tries = 0; this.markStable(this.socket); this.problem = null; try { const hello = JSON.parse(payload.toString('utf8')); this.publicUrl = String(hello.url || ''); this.account = cleanId(hello.account); } catch {} this.desk.peers?.relayUp?.(); return; }
    if (op === RELAY_OP.SYNC) { this.desk.peers?.onSync?.(payload.toString('utf8')); return; }
    if (op === RELAY_OP.PING) return this.send(RELAY_OP.PONG, streamId, payload);
    if (op === RELAY_OP.REQ) return this.openStream(streamId, JSON.parse(payload.toString('utf8')));
    if (op === RELAY_OP.REQ_BODY) return this.bodyChunk(streamId, payload);
    if (op === RELAY_OP.ABORT) { this.streams.get(streamId)?.request?.destroy(); this.streams.delete(streamId); return; }
    // The app's live updates use server-sent events over plain HTTP, so a WebSocket from the phone is refused.
    if (op === RELAY_OP.WS_OPEN) return this.send(RELAY_OP.WS_CLOSE, streamId, json({ code: 1003, reason: 'Not used by Rex Desk.' }));
  }
  dialUrl() {
    const target = new URL(this.url); target.searchParams.set('device', this.store.nodeId || ''); target.searchParams.set('name', this.desk.peers?.self?.name || '');
    return target.toString();
  }
  openStream(streamId, meta) {
    if (this.streams.has(streamId)) return;
    const headers = {};
    for (const [key, value] of Object.entries(meta.headers || {})) if (!HOP.has(key.toLowerCase()) && !OWN.test(key)) headers[key.toLowerCase()] = String(value);
    Object.assign(headers, { 'x-rex-relay': this.secret, 'x-rex-relay-device': cleanId(meta.device?.id), 'x-rex-relay-name': encodeURIComponent(cleanName(meta.device?.name)), 'x-rex-relay-account': cleanId(meta.account?.id ?? meta.account) });
    const method = /^[A-Z]{3,7}$/.test(String(meta.method)) ? meta.method : 'GET', route = String(meta.path || '/');
    if (!route.startsWith('/')) return this.send(RELAY_OP.ABORT, streamId);
    const device = cleanId(meta.device?.id), stream = { size: 0, key: device ? keyOf(device) : '' }; this.streams.set(streamId, stream);
    stream.request = http.request({ host: '127.0.0.1', port: this.port(), method, path: route, headers }, response => {
      const out = {}; for (const [key, value] of Object.entries(response.headers)) if (!HOP.has(key)) out[key] = value;
      this.send(RELAY_OP.RES, streamId, json({ status: response.statusCode, headers: out }));
      response.on('data', chunk => { for (let at = 0; at < chunk.length; at += CHUNK) this.send(RELAY_OP.RES_BODY, streamId, chunk.subarray(at, at + CHUNK)); });
      response.on('end', () => { this.send(RELAY_OP.RES_BODY, streamId); this.streams.delete(streamId); });
      response.on('error', () => this.fail(streamId));
    });
    stream.request.on('error', () => this.fail(streamId));
    if (meta.end) stream.request.end();
  }
  bodyChunk(streamId, chunk) {
    const stream = this.streams.get(streamId); if (!stream?.request) return;
    if (!chunk.length) return void stream.request.end();
    stream.size += chunk.length;
    if (stream.size > MAX_BODY) return this.fail(streamId);
    stream.request.write(chunk);
  }
  fail(streamId) { const stream = this.streams.get(streamId); if (!stream) return; this.streams.delete(streamId); stream.request?.destroy(); this.send(RELAY_OP.ABORT, streamId); }
}

export function phoneOffPage(name) {
  const computer = String(name || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]).slice(0, 120) || 'This computer';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Phone link is off</title><link rel="stylesheet" href="/login.css"></head><body><form method="get" action="/__app/leave"><h1>Phone link is off on ${computer}</h1><p>Open another computer, or turn the phone link on there in Settings, Devices.</p><button type="submit">Pick another computer</button><a class="quiet" href="/">Try again</a></form></body></html>`;
}

export function waitingPage(code) {
  const digits = String(code).replace(/\D/g, '').slice(0, 6);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta http-equiv="refresh" content="4"><title>Approve this phone</title><link rel="stylesheet" href="/login.css"></head><body><main class="login"><h1>Approve this phone on your desk</h1><p>Rex Desk on your computer shows the same code. Check it matches, then press Approve there.</p><p class="code" aria-label="Code">${digits.slice(0, 3)} ${digits.slice(3)}</p></main></body></html>`;
}
