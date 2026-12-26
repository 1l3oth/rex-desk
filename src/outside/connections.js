// This computer's own list of the AIs from outside: who may call, what each may do, the limits and Off.
// Everything here is sealed: it never goes into the cloud copy or to another computer.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomInt, sign, timingSafeEqual } from 'node:crypto';
import { callAccountApi } from '../rexdesk-account.js';
import { headOf, open } from './box.js';
import { Calls } from './calls.js';
import { OutsideLine } from './line.js';

export const NAMES = { claude: 'Claude', codex: 'Codex', 'claude-code': 'Claude Code', chatgpt: 'ChatGPT', other: 'Another AI' };
export const LIMITS = { usd: 10, questions: 60, tasks: 5 };
const HOUR = 3600_000, DAY = 24 * HOUR, KEEP = 30 * DAY, CLOCK = 120_000, WRONG = 5, NOES = 3, PER_HOUR = 20, BUSY = 10;
const RANK = { paused: 1, off: 2 };
const WHY = { three_no: 'you said No three times in a row', five_wrong: 'a wrong code was typed five times', unused: 'it was not used for 30 days', used_key: 'its key was used twice', door_over: 'the door closed before it was done', not_me: 'you said it was not you', signed_out: 'you signed out everywhere', revoked: 'the other app signed out', person: 'you asked for it on another device' };

const fail = why => ({ why });
const digits = value => String(value ?? '').replace(/\D/g, '');
const equal = (left, right) => left.length === right.length && left.length > 0 && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const backFits = (app, back) => {
  if (app === 'claude') return back === 'claude.ai';
  if (app === 'chatgpt') return back === 'chatgpt.com';
  if (app === 'claude-code' || app === 'codex') return back === 'localhost' || back === '127.0.0.1';
  try { const url = new URL(back); return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)); } catch { return false; }
};

export class Outside {
  // question is the one place that takes a yes: askPerson, isPressed, signUp. Without it nothing can be widened.
  constructor(desk, { question = desk.question, now = Date.now, waitMs = 10_000, tidy = !process.env.NODE_TEST_CONTEXT } = {}) {
    // widening: what we are just opening again, a connection or '' for all.
    // narrowed: how often each connection, or '' for all, was paused or switched off since the start.
    Object.assign(this, { desk, question, now, waitMs, used: new WeakSet(), widening: new Set(), narrowed: new Map() });
    this.line = new OutsideLine(this); this.calls = new Calls(this);
    for (const [action, handler] of Object.entries(this.presses())) question?.signUp(action, handler);
    if (tidy) { this.tidier = setInterval(() => void this.tidy(), HOUR); this.tidier.unref?.(); }
  }
  stop() { clearInterval(this.tidier); this.calls.close(); this.line.close(); }
  get store() { return this.desk.store; }
  get home() { return this.store.nodeId; }
  get account() { return this.desk.phoneRelay?.account || ''; }

  settings() { return this.store.get('outside-settings', 'main') || { off: false, limits: LIMITS, answers: {}, day: {} }; }
  set(patch) { this.store.put('outside-settings', 'main', { ...this.settings(), ...patch, sealed: true }); }
  list() { return this.store.list('outside-connection'); }
  get(cn) { return this.store.get('outside-connection', String(cn || '')); }
  save(connection, patch) {
    const next = { ...(this.get(connection.id) || connection), ...patch, sealed: true };
    this.store.put('outside-connection', next.id, next);
    this.calls?.trim(next);
    this.changed();
    return next;
  }
  // The page only hears that it should look again.
  changed() { this.desk.store.emit?.('change', { kind: 'outside', id: '' }); }
  secretOf(connection) { return connection?.secret ? Buffer.from(this.store.decrypt(connection.secret), 'hex') : null; }
  // A line to our server is kept while there is a connection that is not off.
  // Also while the server does not yet know that one was narrowed.
  wanted() { return this.list().some(connection => connection.state !== 'off' || connection.untold); }
  tell(title, body) { this.desk.notifier?.notify({ kind: 'important', title, body, target: { type: 'net', id: '' } }); }

  // ---------- our server ----------

  async server(pathname, body, { home = false } = {}) {
    const { net } = this.desk, token = net.token();
    if (!token) throw new Error('Sign in to your Rex Desk account first.');
    return callAccountApi(net.fetcher, net.base, body ? 'POST' : 'GET', pathname, { token, body, headers: home ? { 'x-rd-node': this.home } : {} });
  }
  // The server must never be wider than this computer. What did not reach it is said again at the next AI_STATE.
  say(connection, state = connection.state) {
    const why = state === 'paused' && connection.why === 'three_no' || state === 'off' && connection.why === 'five_wrong' ? connection.why : undefined;
    return this.server('/v1/ai/connection', { cn: connection.id, state, ...(why ? { why } : {}) }, { home: true }).then(() => true, () => false)
      .then(told => { if (state !== 'live') this.untold(connection.id, !told); return told; });
  }
  untold(cn, is) {
    const connection = !this.calls.over && this.get(cn);
    if (!connection || Boolean(connection.untold) === is) return;
    this.save(connection, { untold: is });
    if (is) this.desk.phoneRelay?.ensure?.();
  }
  homeKey() {
    let saved = this.settings().homeKey;
    if (!saved) {
      const { privateKey } = generateKeyPairSync('ed25519');
      saved = this.store.encrypt(privateKey.export({ format: 'pem', type: 'pkcs8' })); this.set({ homeKey: saved });
    }
    const key = createPrivateKey(this.store.decrypt(saved));
    return { publicKey: createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'), sign: text => sign(null, Buffer.from(text), key).toString('base64url') };
  }

  // ---------- the questions to the person ----------

  // then is plain data, so the yes still works after a restart. The person's choice comes back inside values.
  async ask(action, { cn = '', name = '', facts, details = [], yes, hours, data = {} }) {
    if (!this.question) return null;
    return this.question.askPerson({ action, from: { cn, name }, facts, details, choices: [{ id: 'yes', label: yes }, { id: 'no', label: 'No' }], ...(hours ? { hours } : {}), then: { do: action, cn, ...data } });
  }
  // Only a press that the question itself made widens anything, and only once.
  take1(pressed, action, cn = pressed?.cn) {
    if (!this.question?.isPressed(pressed, action, cn) || this.used.has(pressed)) throw new Error(`Answer this in Rex Desk on ${this.desk.peers?.self?.name || 'this computer'}.`);
    this.used.add(pressed);
    return pressed.values || {};
  }
  presses() {
    const yes = run => pressed => (pressed.values?.choice === 'yes' ? run(pressed) : null);
    return {
      'door.open': yes(pressed => this.openDoor(pressed)),
      'door.longer': yes(pressed => this.longer(pressed)),
      'connection.let-in': pressed => this.letIn(pressed),
      'connection.more': yes(pressed => this.change(pressed)),
      'connection.go-on': yes(pressed => this.goOn(pressed)),
      'all.on': yes(pressed => this.allOn(pressed)),
      'limits.raise': yes(pressed => this.raise(pressed)),
      'answer.send': pressed => this.calls.send(pressed),
    };
  }

  // ---------- what widens: each takes its yes ----------

  async openDoor(pressed) {
    const values = this.take1(pressed, 'door.open'), { app, agents = [], rights = {} } = values, cn = pressed.cn;
    if (!/^cn_[0-9a-f]{24}$/.test(cn) || !NAMES[app] || !agents.length || this.get(cn)) return fail('failed');
    if (!await this.line.ready()) return fail('no_line');
    const key = this.homeKey(), project = rights.project || null;
    let made;
    try {
      made = await this.server('/v1/ai/door', { cn, app, home: { id: this.home, name: this.desk.peers?.self?.name || 'This computer', key: key.publicKey }, agents: agents.map(id => this.agentName(id)).filter(Boolean), rights: { ask: rights.ask !== false, task: rights.task === true } });
    } catch (error) { return this.refused(error, pressed); }
    const connection = this.save({ id: cn, app, name: NAMES[app], back: '', account: this.account, state: 'door', why: '', agents, rights: { ask: rights.ask !== false, task: rights.task === true, project },
      secret: this.store.encrypt(randomBytes(32).toString('hex')), until: Date.parse(made.until), address: made.address, createdAt: new Date(this.now()).toISOString(), lastAt: '', wrong: 0, noes: 0, recent: [] });
    this.line.prove();
    // The door counts as open for the person only when the server names it to this computer.
    if (!await this.line.named(cn, this.waitMs)) { this.off(connection.id, 'door_over'); return fail('no_line'); }
    if (project) this.readProject(project);
    return { ok: true };
  }
  refused(error, pressed) {
    const body = error.body || {};
    // Not used up: after the second step the same press is sent again.
    if (error.code === 'confirm_needed') { this.used.delete(pressed); return { why: 'confirm_needed', by: error.by }; }
    if (body.error === 'door_open' || body.error === 'one_on_free') return { why: body.error, cn: body.cn, app: body.app, computer: body.computer };
    return fail('failed');
  }
  async longer(pressed) {
    this.take1(pressed, 'door.longer');
    const connection = this.get(pressed.cn);
    if (!['door', 'asks', 'code'].includes(connection?.state)) return fail('failed');
    try { const made = await this.server('/v1/ai/door/longer', { cn: connection.id }); this.save(connection, { until: Date.parse(made.until) }); return { ok: true }; }
    catch (error) { return this.refused(error, pressed); }
  }
  letIn(pressed) {
    const values = this.take1(pressed, 'connection.let-in'), connection = this.get(pressed.cn);
    if (connection?.state !== 'asks') return fail('failed');
    if (values.choice !== 'yes') { this.off(connection.id, 'person'); return { ok: true }; }
    this.save(connection, { state: 'code', wrong: 0, code: this.store.encrypt(String(randomInt(0, 1_000_000)).padStart(6, '0')) });
    return { ok: true };
  }
  async change(pressed) {
    const { agents, rights } = this.take1(pressed, 'connection.more'), connection = this.get(pressed.cn);
    if (!connection || connection.state === 'off') return fail('failed');
    try { await this.server('/v1/ai/more', { cn: connection.id, agents: agents.map(id => this.agentName(id)).filter(Boolean), rights: { ask: rights.ask !== false, task: rights.task === true } }); }
    catch (error) { return this.refused(error, pressed); }
    // Off while the server was asked: nothing more is kept or copied for it.
    if (this.get(connection.id).state === 'off') return fail('failed');
    this.save(connection, { agents, rights: { ask: rights.ask !== false, task: rights.task === true, project: rights.project || null } });
    if (rights.project) this.readProject(rights.project);
    return { ok: true };
  }
  // The server hears it first, or its next AI_STATE would pause the connection again. Its news of this very change comes
  // before its answer: that is not a server that is wider than we are.
  // What was paused or switched off while we waited for the server stays so.
  async opening(what, run) {
    const count = () => (this.narrowed.get(what) || 0) + (what && this.narrowed.get('') || 0), was = count();
    this.widening.add(what);
    try { return await run(() => count() === was); } finally { this.widening.delete(what); }
  }
  narrow(what) { this.narrowed.set(what, (this.narrowed.get(what) || 0) + 1); }
  async goOn(pressed) {
    this.take1(pressed, 'connection.go-on');
    const connection = this.get(pressed.cn);
    if (connection?.state !== 'paused') return fail('failed');
    return this.opening(connection.id, async still => {
      if (!await this.say(connection, 'live')) { this.used.delete(pressed); return fail('failed'); }
      if (!still()) { void this.say(this.get(connection.id)); return fail('failed'); }
      if (this.get(connection.id).state === 'paused') this.save(connection, { state: 'live', why: '', noes: 0 });
      return { ok: true };
    });
  }
  async allOn(pressed) {
    this.take1(pressed, 'all.on', '');
    return this.opening('', async still => {
      try { await this.server('/v1/ai/all', { on: true }); } catch (error) { return this.refused(error, pressed); }
      if (!still()) { void this.server('/v1/ai/all', { on: false }).catch(() => {}); return fail('failed'); }
      this.set({ off: false }); this.changed(); this.tasks?.askAgain();
      return { ok: true };
    });
  }
  raise(pressed) {
    const values = this.take1(pressed, 'limits.raise', '');
    this.set({ limits: this.cleanLimits(values) }); this.changed();
    return { ok: true };
  }
  cleanLimits(input = {}) {
    const now = this.settings().limits;
    // Never "none": each is a number, at least 0.
    return Object.fromEntries(Object.keys(LIMITS).map(key => [key, Number.isFinite(Number(input[key])) && input[key] !== null && input[key] !== '' ? Math.min(10_000, Math.max(0, Number(input[key]))) : now[key]]));
  }
  projectPath(id) { return this.store.config().repositories.find(item => item.id === id)?.path || ''; }
  readProject(id) { const folder = this.projectPath(id); if (folder) void this.desk.net.copies.make(folder).catch(() => {}); }
  // A copy stays only while some connection may still read its project.
  dropProject(id) {
    const folder = this.projectPath(id);
    if (folder && !this.list().some(connection => connection.state !== 'off' && connection.rights.project === id)) void this.desk.net.copies.drop(folder).catch(() => {});
  }
  agentName(id) { return id === 'main' ? 'Rex Agent' : this.store.get('specialist', id)?.name || ''; }

  // ---------- what narrows: at once ----------

  pause(cn, why = 'person', { tellServer = true } = {}) {
    this.narrow(String(cn || ''));
    const connection = this.get(cn);
    if (connection?.state !== 'live') return false;
    const paused = this.save(connection, { state: 'paused', why, noes: 0 });
    if (tellServer) void this.say(paused);
    return true;
  }
  off(cn, why = 'person', { tellServer = true } = {}) {
    this.narrow(String(cn || ''));
    const connection = this.get(cn);
    if (!connection || connection.state === 'off') return false;
    const gone = this.save(connection, { state: 'off', why, secret: '', code: '', askId: '' });
    this.calls.stop(cn); this.question?.close?.(cn);
    if (connection.rights.project) this.dropProject(connection.rights.project);
    if (tellServer) void this.say(gone);
    return true;
  }
  async allOff({ tellServer = true } = {}) {
    this.narrow('');
    if (this.settings().off) return;
    this.set({ off: true }); this.calls.stop(); this.question?.close?.(); this.changed();
    if (tellServer) await this.server('/v1/ai/all', { on: false }).catch(() => {});
  }
  setAnswers(agentId, ai) {
    if (!['', 'claude', 'openrouter', 'codex'].includes(ai)) return false;
    this.set({ answers: { ...this.settings().answers, [agentId]: ai } }); this.changed();
    return true;
  }
  // Three No's in a row pause the connection: saying yes to make it stop must never pay.
  answered(cn, yes) {
    const connection = this.get(cn); if (!connection) return;
    const noes = yes ? 0 : (connection.noes || 0) + 1;
    this.save(connection, { noes });
    if (noes >= NOES && this.pause(cn, 'three_no')) this.tell(`${connection.name} is paused`, `It was paused because ${WHY.three_no}.`);
  }

  // ---------- the code ----------

  showCode(cn) {
    const connection = this.get(cn);
    if (connection?.state !== 'code') return '';
    const code = this.store.decrypt(connection.code);
    return `${code.slice(0, 3)} ${code.slice(3)}`;
  }
  // The code is the proof that the person at the other AI is the one at this computer. It needs no press.
  async tryCode(cn, input) {
    const connection = this.expired(this.get(cn));
    if (connection?.state === 'live') return { state: 'connected' };
    if (connection?.state !== 'code') return { refuse: 'need_code' };
    if (!equal(digits(input), this.store.decrypt(connection.code))) {
      const wrong = connection.wrong + 1;
      this.save(connection, { wrong });
      if (wrong >= WRONG) { this.off(cn, 'five_wrong'); this.tell(`${connection.name} was not let in`, `It was closed because ${WHY.five_wrong}.`); }
      return { refuse: 'wrong_code' };
    }
    if (!await this.say(connection, 'live')) return { refuse: 'try_again' };
    const now = this.get(cn);
    if (now.state === 'live') return { state: 'connected' };
    if (now.state !== 'code') return { refuse: 'need_code' };
    this.save(now, { state: 'live', why: '', code: '', until: 0, askId: '' });
    this.tell(`${now.name} is connected`, `It can reach: ${now.agents.map(id => this.agentName(id)).filter(Boolean).join(', ')}.`);
    return { state: 'connected' };
  }
  // A door that ran out of time takes everything that is not live with it.
  expired(connection) {
    if (!connection || !['door', 'asks', 'code'].includes(connection.state) || connection.until > this.now()) return connection;
    this.off(connection.id, 'door_over');
    return this.get(connection.id);
  }

  // ---------- what the server says ----------

  // Somebody signed in at the open door: the keys need the secret. The same question to the server gets the same secret again.
  secretAsked({ ask, cn, app, back } = {}) {
    const connection = this.expired(this.get(cn));
    if (!connection || !['door', 'asks', 'code'].includes(connection.state) || typeof ask !== 'string' || !ask || (connection.askId && connection.askId !== ask) || this.settings().off) return '';
    if (app !== connection.app || !backFits(app, String(back || ''))) { this.off(cn, 'door_over'); return ''; }
    const first = connection.state === 'door';
    const saved = this.save(connection, { askId: ask, back, ...(first ? { state: 'asks' } : {}) });
    if (first) void this.ask('connection.let-in', { cn, name: saved.name, yes: 'Let it in', hours: 1, facts: [`${saved.name} wants to come in.`, `Its keys go to ${back}.`, 'Let it in only if you just signed in there yourself.'] });
    return this.store.decrypt(connection.secret);
  }
  // Only the narrower state counts. Where the server is wider than this computer, it is told again.
  stated({ on, list } = {}) {
    if (on === false && !this.settings().off) void this.allOff({ tellServer: false }).then(() => this.tell('Outside AIs are off', 'All connections were switched off on another device.'));
    else if (on === true && this.settings().off && !this.widening.has('')) void this.server('/v1/ai/all', { on: false }).catch(() => {});
    // One the server no longer lists has nothing left to be told.
    if (Array.isArray(list)) for (const mine of this.list()) if (mine.untold && !list.some(each => each?.cn === mine.id)) this.untold(mine.id, false);
    for (const told of Array.isArray(list) ? list : []) {
      const mine = this.get(told?.cn); if (!mine) continue;
      const theirs = RANK[told.state] || 0, ours = RANK[mine.state] || 0;
      if (theirs < ours) { if (!this.widening.has(mine.id)) void this.say(mine); continue; }
      if (theirs === ours) { this.untold(mine.id, false); continue; }
      const why = WHY[told.why] ? told.why : 'person';
      const closed = told.state === 'off' ? this.off(mine.id, why, { tellServer: false }) : this.pause(mine.id, why, { tellServer: false });
      if (closed) this.tell(`${mine.name} is ${told.state === 'off' ? 'off' : 'paused'}`, `It was ${told.state === 'off' ? 'closed' : 'paused'} because ${WHY[why]}.`);
    }
  }

  // ---------- a call ----------

  // The checks before anything is believed: ours, alive, fresh, and locked with our own secret. The first No ends it.
  async take(bytes) {
    const head = headOf(bytes);
    if (!head) return { no: '' };
    if (head.v !== 1) return { head, no: 'version' };
    const connection = this.get(head.cn);
    if (!connection || connection.state === 'off' || head.home !== this.home || head.account !== connection.account || head.account !== this.account) return { head, no: 'unknown' };
    const now = this.line.time();
    // Without the server's time the difference is not a number, and that is a no.
    if (!(Math.abs(now - head.at) <= CLOCK)) return { head, no: 'time' };
    const secret = this.secretOf(connection), opened = await open(secret, 'down', bytes);
    if (!opened) return { head, no: 'box' };
    return { head, body: opened.body, connection, secret };
  }

  // ---------- the limits ----------

  today() {
    const day = new Date(this.now()).toDateString(), saved = this.settings().day;
    return saved.day === day ? saved : { day, questions: 0, tasks: 0, usd: 0, by: {} };
  }
  count(cn, patch) {
    const day = this.today(), mine = day.by[cn] || { questions: 0, tasks: 0, usd: 0 };
    const add = (into, key) => (into[key] || 0) + (patch[key] || 0);
    this.set({ day: { ...day, ...Object.fromEntries(['questions', 'tasks', 'usd'].map(key => [key, add(day, key)])), by: { ...day.by, [cn]: Object.fromEntries(['questions', 'tasks', 'usd'].map(key => [key, add(mine, key)])) } } });
  }
  spend(cn, used = {}) { this.count(cn, { usd: Number(used.usd) || 0 }); this.changed(); }
  // '' when one more question or task may start now, else the word that says why not.
  left(cn, kind = 'question') {
    const day = this.today(), { limits } = this.settings();
    if (day.usd >= limits.usd || day[`${kind}s`] >= limits[`${kind}s`]) return 'limit';
    if ((this.get(cn)?.recent || []).filter(at => at > this.now() - HOUR).length >= PER_HOUR) return 'busy';
    return this.calls.busy(cn, kind) ? 'busy' : '';
  }
  started(cn, kind) {
    const connection = this.get(cn);
    this.save(connection, { recent: [...(connection.recent || []).filter(at => at > this.now() - HOUR), this.now()], lastAt: new Date(this.now()).toISOString() });
    this.count(cn, { [`${kind}s`]: 1 });
    this.watch(cn);
  }
  // Said once a day: ten or more, and three times what this AI did on an average day of the last week.
  watch(cn) {
    const connection = this.get(cn), today = Math.floor(this.now() / DAY), week = Object.fromEntries(Object.entries(connection.week || {}).filter(([day]) => day > today - 8));
    const count = (week[today] || 0) + 1, average = Object.entries(week).reduce((sum, [day, each]) => sum + (Number(day) === today ? 0 : each), 0) / 7;
    const loud = count >= BUSY && count > 3 * average && connection.saidBusy !== today;
    this.save(connection, { week: { ...week, [today]: count }, ...(loud ? { saidBusy: today } : {}) });
    if (loud) this.tell(`${connection.name} is very busy today`, 'It asks much more than usual. Pause it if that was not you.');
  }

  run(connection, call) { return this.calls.run(connection, call); }

  // ---------- the log ----------

  note(line) {
    const id = `${this.now()}-${randomBytes(6).toString('hex')}`;
    this.store.put('outside-log', id, { id, at: this.now(), ...line, sealed: true });
  }
  log(cn) { return this.store.list('outside-log').filter(line => !cn || line.cn === cn).sort((a, b) => a.at - b.at); }

  // ---------- old things ----------

  async tidy() {
    for (const connection of this.list()) {
      this.expired(connection);
      if (connection.untold) void this.say(connection);
      else if (connection.state === 'off' && !(Date.parse(connection.lastAt || connection.createdAt) > this.now() - KEEP)) this.store.delete('outside-connection', connection.id);
    }
    this.calls.tidy();
    this.tasks?.tidy();
    for (const line of this.store.list('outside-log')) if (!(line.at > this.now() - KEEP)) this.store.delete('outside-log', line.id);
    await this.desk.net.copies.tidy().catch(() => {});
  }
}
