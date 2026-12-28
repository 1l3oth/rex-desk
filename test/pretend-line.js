// A pretend server for an outside AI, written from CONTRACT sections 3 and 5: the account calls and the other end of the line.
// With it, a desk that is only what these parts need: the store, the relay and the real modules.
import assert from 'node:assert/strict';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { Store } from '../src/store.js';
import { PhoneRelay } from '../src/phone-relay.js';
import { RELAY_OP } from '../src/phone-relay-frame.js';
import { Outside } from '../src/outside/connections.js';
import { act } from '../src/outside/page.js';
import { headOf, lock, open } from '../src/outside/box.js';
import { AI } from '../src/outside/line.js';
import { fakeSocket, temporary } from './helpers.js';
import { pretendQuestion } from './pretend-question.js';

export const BACK = { claude: 'claude.ai', chatgpt: 'chatgpt.com', 'claude-code': 'localhost', codex: '127.0.0.1', other: 'https://cursor.example/cb' };
export const until = async (check, what = 'it', ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 5))) { const found = check(); if (found) return found; } throw new Error(`never: ${what}`); };
const json = value => Buffer.from(JSON.stringify(value));

// The programs of src/outside/programs.js (section 4 of the order), only remembered: no test touches the real ones.
export function pretendPrograms({ has = ['claude-code', 'codex'] } = {}) {
  const programs = { said: [], states: {}, here: has, closed: false };
  Object.assign(programs, {
    has: app => programs.here.includes(app),
    lines: (app, address) => [`${app} add rex-desk ${address}`, `${app} login rex-desk`],
    start: (app, address) => { programs.said.push(['start', app, address]); programs.states[app] = 'busy'; },
    state: app => programs.states[app] || '',
    stop: app => { programs.said.push(['stop', app]); programs.states[app] = ''; },
    // As the real one: taking an entry out also stops a sign-in that still waits for it.
    remove: (app, address) => { programs.said.push(['remove', app, address]); programs.states[app] = ''; },
    close: () => { programs.closed = true; },
  });
  return programs;
}

// Speaks as the server does (its src/ai-auth.ts and src/ai-door.ts): a door at an address of its own, the secret sent with it, the
// Allow that turns it live, and the line that says so.
export function pretendServer({ account = 'user-1', paid = true } = {}) {
  const server = { account, on: true, flag: true, names: true, refuse: {}, said: [], dials: [], connections: new Map(), sent: new Map(), sockets: [], lines: 0, proofs: 0, failProofs: 0, silent: 0, hold: null, root: 'https://mcp.rexdesk.dev' };
  const answer = (value, status = 200) => new Response(JSON.stringify(value), { status });
  const tell = async () => { if (server.lines && server.socket?.readyState === 1) { server.state(); await new Promise(setImmediate); } };
  // As the real server does it: the line hears of a change before the call that made it is answered.
  const changed = async value => { await tell(); return answer(value); };
  const doors = () => [...server.connections.values()].filter(each => each.state === 'door');
  server.fetch = async (url, { headers = {}, body } = {}) => {
    const route = new URL(url).pathname, input = body ? JSON.parse(body) : {};
    server.said.push({ route, ...input, home: headers['x-rd-node'] });
    if (server.hold?.route === route) await server.hold.until;
    const no = server.refuse[route]; if (no) return answer(no.body, no.status);
    // An answer that is lost on the way: the server did its part, the desk hears nothing.
    if (server.lose === route) { server.lose = ''; await server.fetch(url, { headers, body }); server.said.pop(); throw new Error('the line broke'); }
    if (route === '/v1/ai/door') {
      if (!/^[0-9a-f]{64}$/.test(input.secret || '')) return answer({ error: { code: 'update_first' } }, 400);
      if (!paid) { const other = [...server.connections.values()].find(each => ['live', 'paused'].includes(each.state) && each.cn !== input.cn); if (other) return answer({ error: 'one_on_free', cn: other.cn, app: other.app, computer: 'Home PC' }, 409); }
      for (const each of doors()) if (each.cn !== input.cn) Object.assign(each, { state: 'off', why: 'door_over' });
      const until = Date.now() + 30 * 60_000;
      server.connections.set(input.cn, { cn: input.cn, app: input.app, home: input.home.id, key: input.home.key, state: 'door', why: '', back: '', task: false, agents: input.agents, secret: Buffer.from(input.secret, 'hex'), until, lastAt: null });
      await tell();
      return answer({ until: new Date(until).toISOString(), address: `${server.root}/${input.cn}` });
    }
    if (route === '/v1/ai/connections') return answer([...server.connections.values()].map(({ cn, app, back, state, why, task, lastAt, home }) => ({ cn, app, back, state, why, task, lastAt, home: { id: home, name: 'Home PC' } })));
    if (route === '/v1/ai/connection') { const found = server.connections.get(input.cn); if (found) Object.assign(found, { state: input.state, why: input.why || 'person' }); return changed({ state: input.state }); }
    if (route === '/v1/ai/all') { server.on = input.on; return changed({ on: input.on }); }
    return answer({});
  };
  server.state = (list = [...server.connections.values()].map(({ cn, state, why, app, back, task, lastAt }) => ({ cn, state, why, app, back, task, at: Date.parse(lastAt) || 0 })), on = server.on) => server.socket.play(AI.STATE, 0, json({ on, list }));
  // The press on Allow in the browser, over the address of this connection: the door turns live. The line is told, or not.
  server.allow = (cn, { app = server.connections.get(cn).app, back = BACK[app], task = false, at = Date.now(), tell: told = true } = {}) => {
    const found = server.connections.get(cn);
    if (found?.state !== 'door') return false;
    Object.assign(found, { state: 'live', app, back, task, lastAt: new Date(at).toISOString() });
    if (told && server.lines) server.state();
    return true;
  };
  const from = ({ op, payload }) => {
    if (op === RELAY_OP.HELLO) {
      server.nonce = randomBytes(32).toString('base64url');
      return void setImmediate(() => server.socket.play(RELAY_OP.WELCOME, 0, json({ url: 'https://x.test', account, ai: { nonce: server.nonce, now: Date.now(), on: server.flag, ...(paid ? {} : { only: true }) } })));
    }
    if (op === AI.LINE) {
      server.proofs++;
      if (server.silent > 0) return void server.silent--;
      const { home, sig } = JSON.parse(payload), good = [...server.connections.values()].filter(each => verify(null, Buffer.from(`rexdesk ai line 1|${server.nonce}|${account}|${home}`), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: each.key }, format: 'jwk' }), Buffer.from(sig, 'base64url')));
      if (server.failProofs > 0 || !good.length) { if (server.failProofs > 0) server.failProofs--; return void setImmediate(() => server.socket.play(AI.STATE, 0, json({ error: true }))); }
      server.lines++;
      return void (server.names && setImmediate(() => server.state()));
    }
    if (op === AI.GOT) { const call = server.sent.get(JSON.parse(payload).id); if (call?.got) call.got(); return; }
    if (op === AI.NO) { const { id, why } = JSON.parse(payload); server.sent.get(id)?.({ no: why }); return; }
    if (op === AI.ANSWER) { const id = headOf(payload)?.id; server.sent.get(id)?.({ box: Buffer.from(payload) }); }
  };
  server.dial = url => {
    const socket = fakeSocket();
    server.dials.push(url); server.socket = socket; server.sockets.push(socket);
    socket.onSend = frame => from(frame);
    socket.close = () => { socket.readyState = 3; };
    setImmediate(() => {
      if (!paid && !url.includes('ai=1')) { socket.readyState = 3; return socket.emit('close', { code: 4002 }); }
      socket.emit('open');
    });
    return socket;
  };
  server.cut = () => { const socket = server.socket; socket.readyState = 3; socket.emit('close', { code: 1006 }); };
  server.box = async (cn, tool, input = {}, { id = `cl_${randomBytes(16).toString('hex')}`, at = Date.now(), secret = server.connections.get(cn).secret, head = {} } = {}) => {
    const full = { v: 1, id, cn, account, home: server.connections.get(cn).home, at, ...head };
    return { head: full, secret, bytes: Buffer.from(await lock(secret, 'down', full, { tool, in: input })) };
  };
  // What comes back for these bytes: {no} from the computer, or the answer opened as the server would.
  server.deliver = async ({ head, secret, bytes }, ms = 5000) => {
    let timer, gots = 0;
    const back = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer to ${head.id}`)), ms);
      const done = value => resolve(value); done.got = () => { gots++; };
      server.sent.set(head.id, done);
    });
    server.socket.play(AI.CALL, 0, bytes);
    const said = await back.finally(() => clearTimeout(timer));
    if (said.no) return said;
    const opened = await open(secret, 'up', said.box, { id: head.id, cn: head.cn });
    assert.ok(opened, 'the answer opens with the secret of this call');
    return { ...opened.body, gots, box: said.box };
  };
  server.call = async (cn, tool, input, more) => server.deliver(await server.box(cn, tool, input, more));
  return server;
}

export function outsideDesk(t, { paid = true, question = pretendQuestion(), now, store = new Store(temporary('outside')), programs = pretendPrograms() } = {}) {
  for (const [id, name] of [['app', 'App Agent'], ['rel', 'Release Agent']]) store.put('specialist', id, { id, name, kind: 'specialist', provider: 'claude', projectSlug: 'site' });
  const server = pretendServer({ paid }), notices = [], turns = [], copies = [];
  const desk = { store, port: 0, notifier: { notify: notice => notices.push(notice), focused: () => true }, peers: { self: { name: 'Home PC' }, isRemote: () => false } };
  desk.net = { token: () => 'desk-token', base: 'https://api.test', fetcher: server.fetch, folder: () => temporary('public'),
    copies: { make: async project => { copies.push(['make', project]); return temporary('copy'); }, take: () => '', drop: async project => { copies.push(['drop', project]); }, tidy: async () => {} },
    lockedTurn: async options => { turns.push(options); return desk.turn(options); } };
  desk.turn = async () => ({ end: 'done', text: 'All good.', used: { usd: 0.05 } });
  const outside = desk.outside = new Outside(desk, { question, tidy: false, programs, ...(now ? { now } : {}) });
  const relay = desk.phoneRelay = new PhoneRelay(desk, { socket: server.dial, spread: () => 0.5 });
  t.after(() => { desk.closed = true; outside.stop(); relay.stop(); });
  const page = (what, input, by = { window: true }) => act(outside, what, input, by);
  const online = () => until(() => outside.line.ai && server.lines, 'the line');
  // The press on Connect: the door is open and the line proven. Returns the connection's number.
  const press = async (app = 'claude') => {
    const answer = await page('connect', { app });
    assert.equal(answer.ok, true, JSON.stringify(answer));
    await online();
    return answer.address.split('/').at(-1);
  };
  // Through both presses to a live connection, then what the person widens on the AI's own page, with its yes.
  const connect = async ({ app = 'claude', agents = ['app'], rights = { ask: true, task: true } } = {}) => {
    const cn = await press(app);
    assert.equal(server.allow(cn), true);
    await until(() => outside.get(cn).state === 'live', 'live');
    const wider = await page('more', { id: cn, agents, rights: { project: null, ...rights } });
    if (wider.ask) assert.deepEqual(await question.yes('connection.more'), { ok: true });
    return cn;
  };
  return { desk, store, server, outside, relay, question, programs, notices, turns, copies, page, press, connect, online };
}
