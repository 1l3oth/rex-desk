import http from 'node:http';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { relayFrame, readRelayFrame, RELAY_OP } from './phone-relay-frame.js';
import { PhoneList } from './phone-list.js';
import { AI } from './outside/line.js';

const RELAY_URL = 'wss://api.rexdesk.dev/v1/relay/desk';
const PENDING_MS = 10 * 60000, MAX_PENDING = 5, SAY_AGAIN_MS = 60 * 60000, MAX_PHONES_SAID = 50, MAX_BODY = 50 * 1024 * 1024, CHUNK = 64 * 1024;
const SIGN_OUT_MS = 8000, SIGN_OUT_AGAIN_MS = 30000, SIGN_OUT_SLOW_MS = 60 * 60000;
const RETRY_MS = [2000, 5000, 15000, 30000, 60000], QUICK_MS = 500;
const REPLACED_MS = 30000, MAX_REPLACED = 3, STABLE_MS = 60000, REPLACED_SLOW_MS = 5 * 60000;
const PING_MS = 20000, DEAD_MS = 70000, STALL_MS = 2000;
const WELCOME_MS = 30000, WELCOME_LOOKS = 6;
// An answer waits while this much of the line is not sent yet, so a small message never stands behind a large file.
const HELD = 1024 * 1024, HELD_LOOK_MS = 20;
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer', 'content-length']);
const OWN = /^x-rex-relay/i;
const same = (left, right) => { const a = Buffer.from(String(left || '')), b = Buffer.from(String(right || '')); return a.length === b.length && a.length > 0 && timingSafeEqual(a, b); };
const cleanId = value => String(value || '').replace(/[^\w.-]/g, '').slice(0, 80);
const cleanText = value => String(value || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
const cleanName = value => cleanText(value) || 'A phone';
const json = value => Buffer.from(JSON.stringify(value));
const keyOf = id => createHash('sha256').update(`rex-phone:${id}`).digest('hex');
const refOf = (key, account) => createHash('sha256').update(`${key}:${account}`).digest('hex').slice(0, 20);

const STOP_CODES = { 4001: 'replaced', 4002: 'not-paid', 4003: 'signed-out' };
export function relayProblem({ code, reason = '', error = '', opened = false } = {}) {
  if (STOP_CODES[code]) return { reason: STOP_CODES[code], detail: '' };
  const words = String(reason || error || '').trim(), detail = (words && code ? `${words}, code ${code}` : words || (code ? `closed with code ${code}` : '')).slice(0, 200);
  return { reason: opened ? 'other' : 'unreachable', detail };
}
const say = text => console.warn(`${new Date().toISOString()} Phone relay: ${text}`);

export class PhoneRelay {
  constructor(desk, { url = RELAY_URL, socket = (target, token) => new WebSocket(target, { headers: { authorization: `Bearer ${token}` } }),
    port = () => desk.port, spread = Math.random, welcomeMs = WELCOME_MS } = {}) {
    this.desk = desk; this.url = url; this.makeSocket = socket; this.port = port; this.spread = spread; this.welcomeMs = welcomeMs; this.greeting = null;
    this.secret = randomBytes(24).toString('base64url');
    this.streams = new Map(); this.socket = null; this.state = 'off'; this.tries = 0; this.timer = null; this.publicUrl = ''; this.problem = null; this.account = ''; this.replacedTries = 0; this.timers = new Map();
    this.list = desk.phoneList || new PhoneList(desk.store); this.waiting = new Map(); this.saidAt = new Map();
  }
  get store() { return this.desk.store; }
  // Shared with the other computers of the desk; one on an older version still reads its phones here, so devices and pending stay.
  settings() { return this.store.get('phone-relay', 'main') || { enabled: false, devices: [], pending: [] }; }
  save(patch) { return this.store.put('phone-relay', 'main', { ...this.settings(), ...patch }); }

  isRelayed(request) { return same(request.headers['x-rex-relay'], this.secret); }
  device({ headers }) {
    const text = key => decodeURIComponent(String(headers[key] || ''));
    return { id: cleanId(headers['x-rex-relay-device']), name: cleanName(text('x-rex-relay-name')), signin: cleanId(headers['x-rex-relay-signin']), place: cleanText(text('x-rex-relay-place')) };
  }
  // The sign-in a phone's request came with (its id, never its key); nothing for one that did not come through our relay.
  signinOf(request) { return this.isRelayed(request) ? this.device(request).signin : ''; }
  fromOwnDesk(request) {
    const account = cleanId(request.headers['x-rex-relay-account']);
    return this.isRelayed(request) && Boolean(account) && account === this.account && /^desk\.[\w-]+$/.test(cleanId(request.headers['x-rex-relay-device']));
  }
  admit(request) {
    const { id, name, signin, place } = this.device(request), account = cleanId(request.headers['x-rex-relay-account']);
    if (!id || !account || id.startsWith('desk.')) return { ok: false, missing: true };
    // First: the file may be free again a moment later, and then a phone that was not found yet is no "no".
    const held = this.list.held, key = keyOf(id), known = this.list.find(key, account), phone = { id, name, account, signin, place }, ending = this.list.ending().some(item => item.signin === signin && item.account === account);
    if (known && known.how !== 'out') { if (signin && known.signin !== signin) this.list.note(known, { signin }); return { ok: true, approved: known.how === 'yes' }; }
    if (!known && !ending && account === this.account && this.list.open()) { this.cameIn(key, phone); return { ok: true, approved: false }; }
    if (known && signin && !known.signin) { this.list.note(known, { signin }); this.signOutSoon(); }
    // Told no, until it signs in anew: then it asks again.
    const told = Boolean(known) && (known.signin || '') === signin;
    return { ok: false, held, out: told || (Boolean(known) && ending), ended: told && Boolean(known.ended), phone };
  }
  // Did this phone (the id the relay gives it) get its yes on this computer? One that came in by itself did not.
  approved(phoneId) { const id = cleanId(phoneId); return Boolean(id && this.account) && this.list.find(keyOf(id), this.account)?.how === 'yes'; }
  cameIn(key, { name, account, signin }) {
    try { this.list.put({ key, ref: refOf(key, account), name, account, signin, at: new Date().toISOString(), how: 'came' }); } catch (error) { this.failedTo('phone-list-error', error); }
    this.say({ title: `${name} came in`, body: 'Not yours? Sign it out on your computer, in Devices.', target: { type: 'devices', id: '' }, from: name }); this.changed();
  }
  say(notice) { this.desk.notifier?.notify({ kind: 'phone', ...notice }); }
  changed() { this.store.emit?.('change', { kind: 'phones', id: '' }); }
  phonesOn() { return Boolean(this.settings().enabled); }
  askNow() { this.stored(() => this.list.save({ until: 0 })); this.changed(); return this.view(); }
  // A question whose phone went away leaves the screen by itself.
  sweep() {
    clearTimeout(this.sweeper); const next = Math.min(...[...this.live().values()].map(item => item.until)); if (!Number.isFinite(next)) return;
    this.sweeper = setTimeout(() => { const asked = this.waiting.size; if (this.live().size !== asked) this.changed(); this.sweep(); }, next - Date.now() + 1000); this.sweeper.unref?.();
  }
  live() { for (const [ref, item] of this.waiting) if (item.until <= Date.now()) this.waiting.delete(ref); return this.waiting; }
  // The question and its number live in memory only. A phone that keeps asking keeps its question; a page load may push the oldest out.
  pendingFor({ id, name, account, signin = '', place = '', known = false, since = '', ref = refOf(keyOf(id), cleanId(account)) }, { push = true } = {}) {
    const key = keyOf(id), who = cleanId(account), at = Date.now(), live = this.live();
    let item = live.get(ref); if (item) { Object.assign(item, { until: at + PENDING_MS, signin, place }); return item; }
    if (live.size >= MAX_PENDING) { if (!push) return null; live.delete(live.keys().next().value); }
    item = { key, ref, name: cleanName(name), account: who, signin, place, code: String(randomInt(0, 1000000)).padStart(6, '0'), createdAt: new Date(at).toISOString(), until: at + PENDING_MS, known, since };
    live.set(ref, item); this.changed(); this.sweep();
    this.sayWaits(item, at);
    return item;
  }
  // The window in front shows the question itself. Not saved as a notice: the phones that are in would see it too.
  sayWaits({ ref, name, known }, at) {
    if (at - (this.saidAt.get(ref) || 0) < SAY_AGAIN_MS || this.desk.notifier?.focused?.()) return;
    this.saidAt.set(ref, at); if (this.saidAt.size > MAX_PHONES_SAID) this.saidAt.delete(this.saidAt.keys().next().value);
    this.say({ title: 'Let this phone in?', body: known ? `${name} asks for your yes.` : `${name} wants to open your desk.`, target: { type: 'inbox', id: `phone:${ref}` }, save: false });
  }
  pending() { return [...this.live().values()].map(({ ref, name, place, code, createdAt, known, since }) => ({ id: ref, name, place, code, createdAt, ...(known ? { known, since } : {}) })); }
  // The phone of this request, when it is in without a yes.
  cameBefore(request) {
    const { id } = this.device(request), account = cleanId(request.headers['x-rex-relay-account']);
    const phone = this.isRelayed(request) && id && account && account === this.account && this.list.find(keyOf(id), account);
    return phone?.how === 'came' ? phone : null;
  }
  // Such a phone asks for its yes from its open page. Only that phone starts it, only the window on this computer answers it.
  ownYes(request, action = '') {
    const phone = this.cameBefore(request), computer = this.desk.peers?.self?.name || '';
    if (!phone) return { state: this.isRelayed(request) && this.approved(this.device(request).id) ? 'yes' : 'none', computer };
    if (action === 'stop' && this.waiting.delete(phone.ref)) this.changed();
    if (action !== 'ask' && !this.live().has(phone.ref)) return { state: 'came', computer };
    // Its name and ref as in Devices, not as it says now: the question and the list speak of the same phone.
    return { state: 'asks', number: this.pendingFor({ ...this.device(request), ref: phone.ref, name: phone.name, account: phone.account, known: true, since: phone.at || '' }).code, computer };
  }
  // What the waiting page of a phone asks (src/phone-door.js).
  door(request, action = '') {
    const entry = this.admit(request); if (entry.ok) return { state: 'in' };
    if (entry.missing) return { state: 'missing' };
    const ref = refOf(keyOf(entry.phone.id), entry.phone.account);
    if (action === 'stop') { if (this.waiting.delete(ref)) this.changed(); return { state: 'stopped' }; }
    const computer = this.desk.peers?.self?.name || '';
    if (entry.ended || (entry.out && action !== 'again' && !this.live().has(ref))) return { state: 'no', computer };
    return { state: 'waiting', number: this.pendingFor(entry.phone, { push: action === 'again' || action === 'open' })?.code || '', computer };
  }
  approve(ref, code) {
    const item = this.live().get(ref);
    if (!item || !same(String(code || ''), item.code)) throw new Error('That phone is no longer waiting. Open Rex Desk on the phone again for a new number.');
    this.keep(item, 'yes'); this.waiting.delete(ref); this.changed();
    return { approved: true };
  }
  deny(ref) {
    const item = this.live().get(ref); if (!item) return { denied: true };
    if (item.known && this.inUse(ref)) { this.forget(ref); return { denied: true }; }
    this.waiting.delete(ref); this.changed(); try { this.keep(item, 'out'); } finally { this.signOutSoon(); }
    return { denied: true };
  }
  keep({ key, ref, name, account, signin = '' }, how, more) { this.stored(() => this.list.put({ key, ref, name, account, signin, at: new Date().toISOString(), how }, more)); }
  // A full disk refuses this line too, and what comes after it still has to happen.
  failedTo(kind, error) { try { this.store.event('', kind, { message: error.message }); } catch { console.warn(`${kind}: ${error.message}`); } }
  stored(change) {
    try { change(); }
    catch (error) { this.failedTo('phone-list-error', error); throw new Error('Your answer could not be saved on this computer. Check that its disk has free space, then try again.'); }
  }
  inUse(ref) { return this.list.phones().find(item => item.ref === ref && item.how !== 'out'); }
  // Also ends the 14 days: from then on every new phone asks.
  forget(ref) {
    const gone = this.inUse(ref), asked = this.waiting.delete(ref); if (!gone) { if (asked) this.changed(); return { removed: true }; }
    try { this.keep(gone, 'out', { until: 0 }); } finally {
      for (const [streamId, stream] of this.streams) if (stream.key === gone.key) { this.streams.delete(streamId); stream.request?.destroy(); this.send(RELAY_OP.ABORT, streamId); }
      this.changed(); this.signOutSoon();
      const { devices = [] } = this.settings(); if (devices.some(item => item.key === gone.key)) this.stored(() => this.save({ devices: devices.filter(item => item.key !== gone.key) }));
    }
    return { removed: true };
  }
  // A phone that is out is signed out on the account's server too: a few seconds later, so its page can still say why and a yes
  // can take back a no by mistake. What the server did not hear stays on the list and is tried again, also after a restart.
  signOutSoon(wait = SIGN_OUT_MS) { clearTimeout(this.signer); this.signer = setTimeout(() => void this.signOutLeft(), wait); this.signer.unref?.(); }
  async signOutLeft() {
    let missed = false;
    for (const left of this.list.ending().filter(item => item.account === this.account)) {
      if (!this.list.ending().some(item => item.signin === left.signin)) continue; // it got its yes while another one was being signed out
      try { await this.desk.net.api('DELETE', `/v1/signing/devices/${encodeURIComponent(left.signin)}`); this.list.ended(left); this.dropQuestions(left.signin); }
      catch (error) { if (this.desk.closed) return; missed = true; this.failedTo('phone-sign-out-error', error); }
    }
    this.signOutWait = missed ? Math.min((this.signOutWait || SIGN_OUT_AGAIN_MS) * 2, SIGN_OUT_SLOW_MS) : 0; if (missed) this.signOutSoon(this.signOutWait);
  }
  dropQuestions(signin) { const asked = this.waiting.size; for (const [ref, item] of this.waiting) if (item.signin === signin) this.waiting.delete(ref); if (this.waiting.size !== asked) this.changed(); }
  view() {
    const settings = this.settings();
    const free = this.aiOnly && this.state === 'online';
    return { enabled: Boolean(settings.enabled), until: this.list.open() ? this.list.until : 0, state: free ? 'not-paid' : this.state, problem: free ? { reason: 'not-paid', detail: '' } : this.state === 'online' ? null : this.problem, url: this.publicUrl,
      devices: this.list.phones().filter(item => item.how !== 'out').map(({ ref, name, at, how }) => ({ id: ref, name, at, how })), pending: this.pending() };
  }

  setEnabled(on) { this.save({ enabled: Boolean(on) }); if (!on) { this.waiting.clear(); void this.signOutLeft(); } this.stop(); if (this.wanted()) this.start(); return this.view(); }
  // Only a switch nobody ever set may be turned on from a phone; one turned off here stays off.
  untouched() { return !this.store.get('phone-relay', 'main'); }
  sayName() { if (this.online) this.send(RELAY_OP.COMPUTER, 0, json({ name: this.desk.peers?.self?.name || '' })); }
  told({ name, phones, signing }) {
    if (signing === true) this.desk.onSigning?.();
    if (typeof name === 'string' && name.trim()) this.desk.peers?.rename?.(name);
    if (phones === true && this.untouched()) { this.setEnabled(true); this.store.event('', 'phone-relay-on', {}, true); }
  }
  syncWanted() { return Boolean(this.desk.store?.cloud?.ready); }
  outsideWanted() { return Boolean(this.desk.outside?.wanted()); }
  wanted() { return this.phonesOn() || this.syncWanted() || this.outsideWanted(); }
  // A free account has no phone relay but may keep a line for one outside AI: it says so when it dials.
  freeForAi() { return this.state === 'not-paid' && !this.dialedAi && this.outsideWanted(); }
  // A line that was open before outside AIs were switched on has no door on it: it is dialled again.
  dialForAi() { if (this.socket) { if (this.state === 'online' && !this.desk.outside?.line.ai) this.redial(); return; } clearTimeout(this.timer); this.timer = null; this.state = 'off'; this.start(); }
  redial() { this.stop(); if (this.wanted()) this.start(); }
  ensure() {
    if (this.socket || this.timer || this.desk.closed || !this.wanted() || (['not-paid', 'replaced'].includes(this.state) && !this.freeForAi())) return;
    if (this.state === 'signed-out' && !this.desk.net?.token?.()) return;
    this.start();
  }
  get online() { return this.state === 'online' && !this.aiOnly && this.socket?.readyState === 1; }
  sync(payload) { if (!this.online) return false; this.send(RELAY_OP.SYNC, 0, Buffer.from(String(payload))); return true; }
  start() {
    if (this.socket || !this.wanted() || this.desk.closed) return;
    const token = this.desk.net?.token?.(); if (!token) { this.state = 'signed-out'; return; }
    this.state = 'connecting';
    // The token rides on the handshake (the relay checks it on upgrade); id and name ride on the address so a second desktop does not replace the first.
    let socket; try { socket = this.makeSocket(this.dialUrl(), token); } catch (error) { this.failed({ error: error.message }); this.state = 'offline'; return this.retry(); }
    this.socket = socket; socket.binaryType = 'arraybuffer';
    let opened = false, error = '';
    this.awaitWelcome(socket, () => opened);
    socket.addEventListener('open', () => { opened = true; this.heard = Date.now(); this.keepAlive(socket); this.send(RELAY_OP.HELLO, 0, json({ token, desk: this.store.nodeId, name: this.desk.peers?.self?.name || '', phones: this.phonesOn(), computer: true, mayTurnOn: this.untouched() })); });
    socket.addEventListener('message', event => { if (this.socket !== socket) return; this.heard = Date.now();
      // The relay answers a text ping with a text pong by itself, without waking up (L88): from then on only text pings go.
      if (typeof event.data === 'string') { if (event.data === 'pong') { const own = this.timers.get(socket); if (own) own.textPong = true; } return; }
      try { this.onFrame(readRelayFrame(Buffer.from(event.data))); } catch (error) { this.store.event('', 'phone-relay-error', { message: error.message }); } });
    // 4001: a newer connection took over; 4002: plan has no relay; 4003: sign-in no longer good. Dialling again does not help.
    socket.addEventListener('close', event => this.closed(socket, { code: event?.code, reason: event?.reason, error, opened }));
    socket.addEventListener('error', event => { error = String(event?.message || event?.error?.message || 'connection error'); });
  }
  closed(socket, what) {
    this.release(socket); if (this.socket !== socket) return;
    const held = this.state === 'online' && Date.now() - this.onlineAt >= STABLE_MS;
    clearTimeout(this.greeting);
    this.socket = null; this.account = ''; this.aiOnly = false; this.desk.outside?.line.lost(); this.dropStreams(); this.failed(what);
    // Not paid, but we did not say the line is for an outside AI: once more, saying so.
    const stay = what.code === 4002 && !this.dialedAi && this.outsideWanted() ? '' : STOP_CODES[what.code]; this.state = stay || 'offline';
    // The relay's edge cuts a working line every hour or two: dial back at once so phones barely notice. Only a line that held,
    // so a relay that drops each desk right after letting it in is not dialled every half second by all of them.
    if (!stay) this.retry(held ? QUICK_MS : 0); else if (what.code === 4001) this.retryReplaced();
  }
  // From the dial to the welcome. A line that opens and answers pings can still be one our server never let in, and a dial can stay without any answer.
  // A look that comes late means this computer was busy, and the welcome may wait unread: it never ends the line, unless every look is late.
  awaitWelcome(socket, opened) {
    const every = this.welcomeMs / WELCOME_LOOKS; let left = WELCOME_LOOKS;
    const look = () => {
      clearTimeout(this.greeting); const last = Date.now();
      this.greeting = setTimeout(() => {
        if (this.socket !== socket) return;
        const late = Date.now() - last - every; left--;
        if (left > 0 || (late > STALL_MS && left > -WELCOME_LOOKS)) { look(); return; }
        // First, so the log has our words and not those of the socket.
        this.closed(socket, { reason: opened() ? 'no welcome from the relay' : 'no answer to the dial', opened: opened() });
        try { socket.close(); } catch { /* it is given up anyway */ }
      }, every); this.greeting.unref?.();
    };
    look();
  }
  keepAlive(socket) {
    this.release(socket);
    let last = Date.now();
    const beat = setInterval(() => {
      if (this.socket !== socket) return this.release(socket);
      const now = Date.now(), late = now - last - PING_MS; last = now;
      if (late > STALL_MS) this.heard += Math.max(0, Math.min(late, now - this.heard));
      // A dead line can take minutes to report its close, so the desk lets go of it now and dials again.
      if (now - this.heard > DEAD_MS) { try { socket.close(); } catch {} return this.closed(socket, { reason: 'no answer from the relay', opened: true }); }
      try { socket.send('ping'); } catch {}
      if (!this.timers.get(socket)?.textPong) this.send(RELAY_OP.PING, 0, json({ at: Date.now() }));
    }, PING_MS); beat.unref?.();
    this.timers.set(socket, { beat });
  }
  release(socket) { const own = this.timers.get(socket); if (!own) return; clearInterval(own.beat); clearTimeout(own.stable); this.timers.delete(socket); }
  markStable(socket) {
    const own = this.timers.get(socket); if (!own) return; clearTimeout(own.stable);
    own.stable = setTimeout(() => { if (this.socket === socket) this.replacedTries = 0; }, STABLE_MS); own.stable.unref?.();
  }
  failed(what) {
    this.downAt ??= Date.now();
    this.problem = relayProblem(what);
    const message = [this.problem.reason, this.problem.detail].filter(Boolean).join(': ');
    this.store.event('', 'phone-relay-error', { message }); say(message);
  }
  stop() {
    clearTimeout(this.greeting);
    clearTimeout(this.timer); clearTimeout(this.signer); this.timer = null; const socket = this.socket; this.release(socket); this.socket = null; this.account = ''; this.aiOnly = false; this.desk.outside?.line.lost(); this.dropStreams();
    try { socket?.close(); } catch {} this.state = 'off';
  }
  retryReplaced() {
    if (!this.wanted() || this.desk.closed || this.timer) return;
    const wait = this.replacedTries < MAX_REPLACED ? REPLACED_MS : REPLACED_SLOW_MS;
    this.replacedTries = Math.min(this.replacedTries + 1, MAX_REPLACED);
    this.timer = setTimeout(() => { this.timer = null; this.start(); }, wait); this.timer.unref?.();
  }
  retry(quick = 0) {
    if (!this.wanted() || this.desk.closed || this.timer) return;
    // A little spread, so desks cut off together do not all dial back in the same second.
    const base = quick || RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)], wait = Math.round(base * (0.8 + this.spread() * 0.4));
    this.timer = setTimeout(() => { this.timer = null; this.start(); }, wait); this.timer.unref?.();
  }
  send(op, streamId, payload) { if (this.socket?.readyState === 1) this.socket.send(relayFrame(op, streamId, payload)); }
  dropStreams() { for (const stream of this.streams.values()) stream.request?.destroy(); this.streams.clear(); }

  onFrame({ op, streamId, payload }) {
    if (op === RELAY_OP.WELCOME) clearTimeout(this.greeting);
    if (op === RELAY_OP.WELCOME) { this.gzip = false; this.state = 'online'; this.onlineAt = Date.now(); this.tries = 0; this.markStable(this.socket); this.problem = null; let ai; try { const hello = JSON.parse(payload.toString('utf8')); this.publicUrl = String(hello.url || ''); this.account = cleanId(hello.account); this.gzip = hello.gzip === true; ai = hello.ai; } catch {} this.aiOnly = ai?.only === true; this.desk.outside?.line.welcome(ai); if (!this.aiOnly) this.desk.peers?.relayUp?.(); this.list.begin(); this.signOutSoon();
      if (this.downAt != null) { this.lastGapMs = Date.now() - this.downAt; this.downAt = null; say(`back after ${(this.lastGapMs / 1000).toFixed(1)}s`); }
      return; }
    if (op === AI.CALL || op === AI.STATE) return this.desk.outside?.line.frame(op, payload);
    if (op === RELAY_OP.SYNC) { this.desk.peers?.onSync?.(payload.toString('utf8')); return; }
    if (op === RELAY_OP.COMPUTER) return this.told(JSON.parse(payload.toString('utf8')));
    if (op === RELAY_OP.PING) return this.send(RELAY_OP.PONG, streamId, payload);
    if (op === RELAY_OP.REQ) return this.openStream(streamId, JSON.parse(payload.toString('utf8')));
    if (op === RELAY_OP.REQ_BODY) return this.bodyChunk(streamId, payload);
    if (op === RELAY_OP.ABORT) { this.streams.get(streamId)?.request?.destroy(); this.streams.delete(streamId); return; }
    if (op === RELAY_OP.WS_OPEN) return this.send(RELAY_OP.WS_CLOSE, streamId, json({ code: 1003, reason: 'Not used by Rex Desk.' }));
  }
  dialUrl() {
    const target = new URL(this.url); target.searchParams.set('device', this.store.nodeId || ''); target.searchParams.set('name', this.desk.peers?.self?.name || '');
    this.dialedAi = this.outsideWanted(); if (this.dialedAi) target.searchParams.set('ai', '1');
    return target.toString();
  }
  openStream(streamId, meta) {
    if (this.streams.has(streamId)) return;
    const headers = {};
    for (const [key, value] of Object.entries(meta.headers || {})) if (!HOP.has(key.toLowerCase()) && !OWN.test(key)) headers[key.toLowerCase()] = String(value);
    // Cloudflare drops the phone's Accept-Encoding; a relay that passes compressed answers on as they are says gzip in WELCOME.
    if (this.gzip && !headers['accept-encoding']) headers['accept-encoding'] = 'gzip';
    Object.assign(headers, { 'x-rex-relay': this.secret, 'x-rex-relay-device': cleanId(meta.device?.id), 'x-rex-relay-name': encodeURIComponent(cleanName(meta.device?.name)), 'x-rex-relay-account': cleanId(meta.account?.id ?? meta.account),
      'x-rex-relay-signin': cleanId(meta.device?.signin), 'x-rex-relay-place': encodeURIComponent(cleanText(meta.device?.place)) });
    const method = /^[A-Z]{3,7}$/.test(String(meta.method)) ? meta.method : 'GET', route = String(meta.path || '/');
    if (!route.startsWith('/')) return this.send(RELAY_OP.ABORT, streamId);
    const device = cleanId(meta.device?.id), stream = { size: 0, key: device ? keyOf(device) : '' }; this.streams.set(streamId, stream);
    stream.request = http.request({ host: '127.0.0.1', port: this.port(), method, path: route, headers }, response => {
      const out = {}; for (const [key, value] of Object.entries(response.headers)) if (!HOP.has(key)) out[key] = value;
      this.send(RELAY_OP.RES, streamId, json({ status: response.statusCode, headers: out }));
      response.on('data', chunk => { for (let at = 0; at < chunk.length; at += CHUNK) this.send(RELAY_OP.RES_BODY, streamId, chunk.subarray(at, at + CHUNK)); this.hold(streamId, stream, response); });
      response.on('end', () => { this.send(RELAY_OP.RES_BODY, streamId); this.streams.delete(streamId); });
      response.on('error', () => this.fail(streamId));
    });
    stream.request.on('error', () => this.fail(streamId));
    if (meta.end) stream.request.end();
  }
  // Looked at again and again, as a socket does not say when it has sent. A stream that ended or broke is not looked at again.
  hold(streamId, stream, response) {
    if (!(this.socket?.bufferedAmount > HELD)) return;
    response.pause();
    const look = () => {
      if (this.streams.get(streamId) !== stream || response.destroyed) return;
      if (this.socket?.bufferedAmount > HELD) setTimeout(look, HELD_LOOK_MS).unref?.(); else response.resume();
    };
    setTimeout(look, HELD_LOOK_MS).unref?.();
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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Phone link is off</title><link rel="stylesheet" href="/login.css"></head><body><form method="get" action="/__rd/"><h1>Phone link is off on ${computer}</h1><p>Open another computer, or turn the phone link on there in Settings, Devices.</p><button type="submit">Pick another computer</button><a class="quiet" href="/">Try again</a></form></body></html>`;
}
