// This computer's own list of the AIs from outside: who may call, what each may do, the limits and Off.
// Everything here is sealed: it never goes into the cloud copy or to another computer.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { callAccountApi } from '../rexdesk-account.js';
import { headOf, open } from './box.js';
import { Calls } from './calls.js';
import { OutsideLine } from './line.js';
import { talkHome } from './talk.js';

export const NAMES = { claude: 'Claude', codex: 'Codex', 'claude-code': 'Claude Code', chatgpt: 'ChatGPT', other: 'Another AI' };
export const LIMITS = { usd: 10, questions: 60, tasks: 5 };
const HOUR = 3600_000, DAY = 24 * HOUR, KEEP = 30 * DAY, CLOCK = 120_000, NOES = 3, PER_HOUR = 20, BUSY = 10, DOOR_MS = HOUR / 2;
const RANK = { paused: 1, off: 2 };
const WHY = { three_no: 'you said No three times in a row', unused: 'it was not used for 30 days', used_key: 'its key was used twice', door_over: 'the door closed before it was done', not_me: 'you said it was not you', signed_out: 'you signed out everywhere', revoked: 'the other app signed out', person: 'you asked for it on another device', said_no: 'you pressed No' };

const fail = why => ({ why });
// These two are programs on this computer: the desk sets them up itself (src/outside/programs.js).
export const PROGRAMS = ['claude-code', 'codex'];
const known = app => Object.hasOwn(NAMES, app);
const newAddress = () => `cn_${randomBytes(12).toString('hex')}`;
// The server says where to reach a connection. Only the address of this very connection at our own host is taken: it goes
// into a web address and a command line. Another host counts only when our own server is one on this computer.
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;
const addressFits = (address, cn, base) => address === `https://mcp.rexdesk.dev/${cn}`
  || (LOCAL.test(base || '') && typeof address === 'string' && address.endsWith(`/${cn}`) && LOCAL.test(address));
// The page that is opened after a press, from our own list, never from anybody else.
export const openFor = (app, address) => (app === 'chatgpt' ? 'https://chatgpt.com/plugins'
  : app === 'claude' ? `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Rex%20Desk&connectorUrl=${encodeURIComponent(address)}` : '');
const HERE = ['localhost', '127.0.0.1', '[::1]'];
const backFits = (app, back) => {
  if (app === 'claude') return back === 'claude.ai';
  if (app === 'chatgpt') return back === 'chatgpt.com';
  if (app === 'claude-code' || app === 'codex') return HERE.includes(back);
  try { const url = new URL(back); return url.protocol === 'https:' || (url.protocol === 'http:' && HERE.includes(url.hostname)); } catch { return false; }
};

export class Outside {
  // question is the one place that takes a yes: askPerson, isPressed, signUp. Without it nothing can be widened.
  // programs: what sets up Claude Code and Codex here (src/outside/programs.js). Without it neither is offered.
  constructor(desk, { question = desk.question, now = Date.now, tidy = !process.env.NODE_TEST_CONTEXT, programs = null } = {}) {
    // widening: what we are just opening again, a connection or '' for all.
    // narrowed: how often each connection, or '' for all, was paused or switched off since the start.
    // doors: the presses of Connect are carried out one after the other.
    Object.assign(this, { desk, question, now, programs, used: new WeakSet(), widening: new Set(), narrowed: new Map(), doors: Promise.resolve(), looking: null, lookedAt: -Infinity });
    this.line = new OutsideLine(this); this.calls = new Calls(this);
    for (const [action, handler] of Object.entries(this.presses())) question?.signUp(action, handler);
    // A program's entry is ours only when its address is one of our own connections, open or closed.
    if (programs) programs.own = cn => Boolean(this.get(cn));
    this.leaveOldWay();
    if (tidy) { this.tidier = setInterval(() => void this.tidy(), HOUR); this.tidier.unref?.(); this.watcher = setInterval(() => this.poll(30_000), 30_000); this.watcher.unref?.(); }
  }
  // Closed at the start: what was made before each had an address of its own, what an app that ended in the middle of a press left
  // half open, and a door for a program, whose sign-in ended with the app.
  leaveOldWay() {
    this.question?.forget?.(['door.open', 'door.longer', 'connection.let-in']);
    for (const connection of this.list()) {
      const { id, state, address, confirmed, app } = connection;
      if (state === 'off') continue;
      if (!address?.endsWith(`/${id}`) || !['live', 'paused', 'door'].includes(state) || (state === 'door' && !confirmed)) this.off(id, 'door_over');
      else if (state === 'door' && PROGRAMS.includes(app)) this.off(id, 'door_over', { note: 'restarted' });
    }
  }
  // Signing out, or another account coming in: an open door is closed while the key still works. It waits 3 seconds at most.
  async leave(ms = 3000) {
    this.leaving = true;
    const told = this.list().filter(connection => connection.state === 'door').map(connection => {
      this.off(connection.id, 'person', { tellServer: false });
      return this.say(this.get(connection.id));
    });
    let timer;
    // A press that is being carried out says its own door off too.
    await Promise.race([Promise.all([this.doors, ...told]), new Promise(resolve => { timer = setTimeout(resolve, ms); })]);
    clearTimeout(timer);
    this.leaving = false;
  }
  // While a door is open the Allow page may be on this screen: no agent touches the mouse or looks (src/mcp.js).
  connecting() { return this.list().some(connection => connection.state === 'door' && connection.until > this.now()); }
  stop() { this.stopped = true; clearInterval(this.tidier); clearInterval(this.watcher); this.calls.close(); this.line.close(); this.programs?.close(); }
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
    const why = state === 'paused' && connection.why === 'three_no' ? connection.why : undefined;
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
      // The press on Connect is itself the yes (Question.straight): no question is asked.
      'door.open': pressed => this.openDoor(pressed),
      'connection.more': yes(pressed => this.change(pressed)),
      'connection.go-on': yes(pressed => this.goOn(pressed)),
      'all.on': yes(pressed => this.allOn(pressed)),
      'limits.raise': yes(pressed => this.raise(pressed)),
      'answer.send': pressed => this.calls.send(pressed),
    };
  }

  // ---------- what widens: each takes its yes ----------

  // Who stands on the Allow page: what this AI had, else Rex Agent, else the first agent that can answer. Nobody can: nothing.
  doorAgents(was) {
    const ready = this.agents().filter(agent => agent.ready), kept = (was?.agents || []).filter(id => this.agentName(id));
    return !ready.length ? [] : kept.length ? kept : [(ready.find(agent => agent.id === 'main') || ready[0]).id];
  }
  agents() {
    const { store, peers } = this.desk, { answers } = this.settings();
    return [{ id: 'main', ...store.get('specialist', 'main') }, ...store.list('specialist').filter(agent => agent.id !== 'main' && agent.kind !== 'main' && !peers?.isRemote(agent))].map(agent => {
      const ai = answers[agent.id] || agent.provider || store.config().provider || 'claude';
      const why = ai === 'codex' ? (existsSync(path.join(talkHome(store.directory), 'auth.json')) ? '' : 'codex-sign-in') : ['claude', 'openrouter'].includes(ai) ? '' : ai;
      return { id: agent.id, name: this.agentName(agent.id), ready: !why, ...(why ? { why } : {}), tasks: Boolean(this.tasks?.ready(agent.id)), answers: answers[agent.id] || '' };
    });
  }

  async openDoor(pressed) {
    const { app } = this.take1(pressed, 'door.open'), opened = this.doors.then(() => this.newDoor(pressed.cn, app));
    this.doors = opened.catch(() => {});
    return opened;
  }
  // id: the same AI once more, from its own page. Else the app. An address that has let somebody in is used again only for
  // that AI's own "Connect again": after Off the address is always a new one.
  async newDoor(id, app) {
    if (this.stopped || this.leaving) return fail('failed');
    if (this.settings().off) return fail('off');
    const account = this.account || this.settings().account || '', ours = item => !item.account || !account || item.account === account;
    const was = id ? this.get(id) : app === 'other' ? null
      : this.list().filter(item => item.app === app && ours(item) && !item.joinedAt && (item.state === 'off' || (item.state === 'door' && item.until > this.now()))).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (id && (!was || !ours(was))) return fail('failed');
    const kind = was?.app || app;
    if (!known(kind)) return fail('failed');
    const agents = this.doorAgents(was);
    if (!agents.length) return fail('no_agent');
    if (!this.desk.net.token()) return fail('failed');
    const works = was && (was.state === 'live' || was.state === 'paused'), same = was && (!id || works);
    // Without internet an AI that works only seems broken: its sign-in is not ended for a press that cannot arrive.
    if (id && works && (!(await this.look()) || this.get(id)?.secret !== was.secret)) return fail('failed');
    const done = await this.tryDoor(same ? was.id : newAddress(), kind, agents, account);
    // That address is taken by somebody else: a new one, once.
    return done.why === 'not_now' ? this.tryDoor(newAddress(), kind, agents, account).then(again => (again.why === 'not_now' ? fail('failed') : again)) : done;
  }
  // The new state stands here before the server is asked, because its news of the door can come before its answer. Nothing of
  // it counts until the answer is here, and without a good answer the record is exactly what it was.
  tryDoor(cn, app, agents, account) {
    const old = this.get(cn), secret = randomBytes(32).toString('hex'), key = this.homeKey(), now = this.now();
    const door = { id: cn, app, name: NAMES[app], back: '', account, state: 'door', why: '', agents, rights: { ask: true, task: false, project: null }, secret: this.store.encrypt(secret),
      until: now + DOOR_MS, since: 0, confirmed: false, address: '', joinedAt: old?.joinedAt || 0, again: Boolean(old), createdAt: new Date(now).toISOString(), lastAt: '', noes: 0, recent: old?.recent || [], week: old?.week || {}, sealed: true };
    const ours = () => !this.stopped && this.get(cn)?.secret === door.secret;
    return this.opening(cn, async () => {
      this.store.put('outside-connection', cn, door);
      let made;
      try {
        made = await this.server('/v1/ai/door', { cn, app, home: { id: this.home, name: this.desk.peers?.self?.name || 'This computer', key: key.publicKey }, agents: agents.map(id => this.agentName(id)), rights: { ask: true, task: false }, secret });
        if (!addressFits(made.address, cn, this.desk.net.base) || !Number.isFinite(Date.parse(made.until))) throw new Error('The server did not answer with an address.');
      } catch (error) {
        // The server said no: nothing happened there, and the record is what it was.
        if (error.status >= 400 && error.status < 500) {
          if (ours()) { if (old) this.store.put('outside-connection', cn, old); else this.store.delete('outside-connection', cn); this.changed(); }
          return this.refused(error);
        }
        await this.unsure(cn, app, old, ours);
        return fail('failed');
      }
      // Cancel, Off or All off while the server was asked: the server hears it once more, its door may be younger than that.
      if (!ours() || this.settings().off) {
        if (ours()) this.off(cn); else if (this.get(cn)) await this.say(this.get(cn));
        return fail(this.settings().off ? 'off' : 'failed');
      }
      // One door at a time: the server has closed the other one.
      // One whose time is over is left to the next look: it may have been allowed in time.
      for (const other of this.list()) if (other.id !== cn && other.state === 'door' && other.until > this.now()) this.off(other.id, 'door_over');
      this.save(door, { until: this.now() + DOOR_MS, since: Date.parse(made.until) - DOOR_MS, address: made.address, confirmed: true });
      if (PROGRAMS.includes(app)) this.program(programs => programs.start(app, made.address));
      // Nobody waits for the line.
      this.line.start();
      return { ok: true, address: made.address, open: openFor(app, made.address) };
    });
  }
  // No clear word from the server: the door may be open there. An AI that was live comes back only when the server still
  // calls it that. Anything else is off here, and the server is told until it has heard.
  async unsure(cn, app, old, ours) {
    const list = await this.look();
    if (!ours()) { if (!this.stopped && this.get(cn)) await this.say(this.get(cn)); return; }
    const was = old?.state === 'live' || old?.state === 'paused';
    if (was && ['live', 'paused'].includes(list?.find(each => each?.cn === cn)?.state)) { this.store.put('outside-connection', cn, old); return this.changed(); }
    this.off(cn, 'door_over', { tellServer: false });
    if (was && PROGRAMS.includes(app) && old.address) this.program(programs => programs.remove(app, old.address));
    await this.say(this.get(cn));
  }
  // Setting up a program is a side job: it never stops what is being done here. Its own state says when it failed.
  program(run) { if (this.programs) void new Promise(resolve => resolve(run(this.programs))).catch(error => this.calls.failed(error)); }
  refused(error, pressed) {
    const body = error.body || {};
    // Not used up: after the second step the same press is sent again.
    if (error.code === 'confirm_needed') { this.used.delete(pressed); return { why: 'confirm_needed', by: error.by }; }
    if (error.code === 'not_now') return fail('not_now');
    if (body.error === 'one_on_free') return { why: body.error, cn: body.cn, app: body.app, computer: body.computer };
    return fail('failed');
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
  // note: what the row on the page says for a while, instead of nothing.
  off(cn, why = 'person', { tellServer = true, note = why === 'said_no' ? why : '' } = {}) {
    this.narrow(String(cn || ''));
    const connection = this.get(cn);
    if (!connection || connection.state === 'off') return false;
    const gone = this.save(connection, { state: 'off', why, secret: '', news: 0, note, noteAt: note ? this.now() : 0 });
    this.calls.stop(cn); this.question?.close?.(cn);
    if (connection.rights.project) this.dropProject(connection.rights.project);
    // Only an entry of this very address is taken out, and only a sign-in that waits for it is stopped: never a newer one.
    if (PROGRAMS.includes(connection.app) && connection.address?.endsWith(`/${connection.id}`)) this.program(programs => programs.remove(connection.app, connection.address));
    if (tellServer) void this.say(gone);
    return true;
  }
  async allOff({ tellServer = true } = {}) {
    this.narrow('');
    if (this.settings().off) return;
    this.set({ off: true }); this.calls.stop(); this.question?.close?.(); this.changed();
    // Nothing stays half open.
    for (const connection of this.list()) if (connection.state === 'door' && connection.confirmed) this.off(connection.id, 'person', { tellServer });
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

  // ---------- a door turns live, or runs out ----------

  // The one place where a door turns into a live connection, whichever way the news came: the line, a look or a call. Only for
  // a door this computer opened itself, that the server confirmed, and only for an Allow within the door's own 30 minutes by
  // the server's time: also one we hear of later.
  joined(told) {
    const connection = this.get(told?.cn);
    if (connection?.state !== 'door' || !connection.confirmed || told.state !== 'live' || this.settings().off) return false;
    const at = [told.at, told.lastAt].map(value => (typeof value === 'number' ? value : Date.parse(value))).find(Number.isFinite);
    if (!(at >= connection.since && at <= connection.since + DOOR_MS)) return false;
    const back = typeof told.back === 'string' ? told.back.slice(0, 500) : '';
    // An app that is not one of ours, or one whose keys went somewhere else, is shown with its address.
    const app = known(told.app) && backFits(told.app, back) ? told.app : 'other';
    // What the person ticked on the Allow page is taken now and never later. A project is never part of it.
    const saved = this.save(connection, { state: 'live', why: '', app, name: NAMES[app], back, rights: { ask: true, task: told.task === true, project: null }, account: this.account || connection.account, joinedAt: this.now(), until: 0, confirmed: false, noes: 0, news: this.now() });
    // Another app than the program the press set up came in: the entry in that program leads nowhere and goes.
    if (PROGRAMS.includes(connection.app) && app !== connection.app) this.program(programs => programs.remove(connection.app, connection.address));
    this.tell(`${saved.name} is connected`, `It can ask ${saved.agents.map(id => this.agentName(id)).filter(Boolean).join(', ')}.`);
    return true;
  }
  // A door the server has and this computer does not: its answer got lost. It is told to close it.
  stray(told) {
    if (told?.state !== 'door' || typeof told.cn !== 'string' || this.widening.has(told.cn)) return;
    const mine = this.get(told.cn);
    if (!mine) void this.server('/v1/ai/connection', { cn: told.cn, state: 'off' }, { home: true }).catch(() => {});
    else if (mine.state === 'off') void this.say(mine);
  }
  // Asks the server how the doors stand, never twice at the same time.
  look() {
    if (this.looking) return this.next ||= this.looking.then(() => { this.next = null; return this.look(); });
    this.lookedAt = this.now();
    return this.looking = this.read().finally(() => { this.looking = null; });
  }
  // The list, or null when the server did not answer.
  async read() {
    const asked = this.now();
    let list;
    try { list = await this.server('/v1/ai/connections'); } catch { return null; }
    if (this.stopped || !Array.isArray(list)) return null;
    for (const told of list) {
      const mine = told && this.get(told.cn);
      // Another computer of the account has doors of its own.
      if (mine?.state !== 'door') { if (told?.home?.id === this.home) this.stray(told); continue; }
      if (this.widening.has(mine.id)) continue;
      if (told.state === 'off') this.off(mine.id, WHY[told.why] ? told.why : 'person', { tellServer: false });
      else this.joined(told);
    }
    // A door whose time is over closes only now, after the server was asked about it.
    for (const each of this.list()) if (each.state === 'door' && each.confirmed && each.until <= asked && !this.widening.has(each.id)) this.off(each.id, 'door_over', { note: 'late' });
    return list;
  }
  // every: how old the last look may be, 3 s while the page asks and 30 s without it.
  poll(every) {
    if (this.stopped || this.looking || this.now() - this.lookedAt < every) return;
    if (this.list().some(connection => connection.state === 'door' && connection.confirmed)) void this.look();
  }
  // The account of this computer is known from the line. What was made before the line was up gets it now.
  welcomed() {
    if (!this.account) return;
    if (this.settings().account !== this.account) this.set({ account: this.account });
    for (const connection of this.list()) if (connection.state !== 'off' && !connection.account) this.save(connection, { account: this.account });
  }

  // ---------- what the server says ----------

  // Only the narrower state counts. Where the server is wider than this computer, it is told again.
  stated({ on, list } = {}) {
    if (on === false && !this.settings().off) void this.allOff({ tellServer: false }).then(() => this.tell('Outside AIs are off', 'All connections were switched off on another device.'));
    else if (on === true && this.settings().off && !this.widening.has('')) void this.server('/v1/ai/all', { on: false }).catch(() => {});
    // One the server no longer lists has nothing left to be told.
    if (Array.isArray(list)) for (const mine of this.list()) if (mine.untold && !list.some(each => each?.cn === mine.id)) this.untold(mine.id, false);
    for (const told of Array.isArray(list) ? list : []) {
      const mine = this.get(told?.cn); if (!mine) { this.stray(told); continue; }
      if (mine.state === 'door') {
        // Its news of this very door comes before its answer: nothing is said or done until the answer is here.
        if (this.widening.has(mine.id)) continue;
        if (told.state === 'off') this.off(mine.id, WHY[told.why] ? told.why : 'person', { tellServer: false });
        else { this.joined(told); this.untold(mine.id, false); }
        continue;
      }
      const theirs = RANK[told.state] || 0, ours = RANK[mine.state] || 0;
      if (theirs < ours) { if (!this.widening.has(mine.id)) void this.say(mine); continue; }
      if (theirs === ours) { this.untold(mine.id, false); continue; }
      const why = WHY[told.why] ? told.why : 'person';
      const closed = told.state === 'off' ? this.off(mine.id, why, { tellServer: false }) : this.pause(mine.id, why, { tellServer: false });
      if (closed && why !== 'said_no') this.tell(`${mine.name} is ${told.state === 'off' ? 'off' : 'paused'}`, `It was ${told.state === 'off' ? 'closed' : 'paused'} because ${WHY[why]}.`);
    }
  }

  // ---------- a call ----------

  // The checks before anything is believed: ours, alive, fresh, and locked with our own secret. The first No ends it.
  async take(bytes) {
    const head = headOf(bytes);
    if (!head) return { no: '' };
    if (head.v !== 1) return { head, no: 'version' };
    let connection = this.get(head.cn);
    // The first call can be here before the news of the Allow: the server is asked, and only a live connection goes on.
    if (connection?.state === 'door' && head.home === this.home) { await this.look(); connection = this.get(head.cn); }
    if (!connection || connection.state === 'off' || connection.state === 'door' || head.home !== this.home || head.account !== connection.account || head.account !== this.account) return { head, no: 'unknown' };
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
      if (connection.untold) void this.say(connection);
      else if (connection.state === 'off' && !(Date.parse(connection.lastAt || connection.createdAt) > this.now() - KEEP)) this.store.delete('outside-connection', connection.id);
    }
    this.calls.tidy();
    this.tasks?.tidy();
    for (const line of this.store.list('outside-log')) if (!(line.at > this.now() - KEEP)) this.store.delete('outside-log', line.id);
    await this.desk.net.copies.tidy().catch(() => {});
  }
}
