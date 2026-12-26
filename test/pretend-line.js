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

export function pretendServer({ account = 'user-1', paid = true } = {}) {
  const server = { account, on: true, flag: true, names: true, refuse: {}, said: [], dials: [], connections: new Map(), sent: new Map(), sockets: [], lines: 0 };
  const answer = (value, status = 200) => new Response(JSON.stringify(value), { status });
  // As the real server does it: the line hears of a change before the call that made it is answered.
  const changed = async value => { if (server.lines && server.socket?.readyState === 1) { server.state(); await new Promise(setImmediate); } return answer(value); };
  server.fetch = async (url, { headers = {}, body } = {}) => {
    const route = new URL(url).pathname, input = body ? JSON.parse(body) : {};
    server.said.push({ route, ...input, home: headers['x-rd-node'] });
    const no = server.refuse[route]; if (no) return answer(no.body, no.status);
    if (route === '/v1/ai/door') { server.connections.set(input.cn, { cn: input.cn, app: input.app, home: input.home.id, key: input.home.key, state: 'door', why: '', agents: input.agents }); return answer({ until: new Date(Date.now() + 600_000).toISOString(), address: 'https://mcp.rexdesk.dev' }); }
    if (route === '/v1/ai/door/longer') return answer({ until: new Date(Date.now() + 1_200_000).toISOString() });
    if (route === '/v1/ai/connection') { const found = server.connections.get(input.cn); if (found) Object.assign(found, { state: input.state, why: input.why || 'person' }); return changed({ state: input.state }); }
    if (route === '/v1/ai/all') { server.on = input.on; return changed({ on: input.on }); }
    return answer({});
  };
  server.state = (list = [...server.connections.values()].map(({ cn, state, why }) => ({ cn, state, why })), on = server.on) => server.socket.play(AI.STATE, 0, json({ on, list }));
  const from = ({ op, payload }) => {
    if (op === RELAY_OP.HELLO) {
      server.nonce = randomBytes(32).toString('base64url');
      return void setImmediate(() => server.socket.play(RELAY_OP.WELCOME, 0, json({ url: 'https://x.test', account, ai: { nonce: server.nonce, now: Date.now(), on: server.flag, ...(paid ? {} : { only: true }) } })));
    }
    if (op === AI.LINE) {
      const { home, sig } = JSON.parse(payload), good = [...server.connections.values()].filter(each => verify(null, Buffer.from(`rexdesk ai line 1|${server.nonce}|${account}|${home}`), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: each.key }, format: 'jwk' }), Buffer.from(sig, 'base64url')));
      server.lines += good.length ? 1 : 0;
      return void (good.length && server.names && setImmediate(() => server.state()));
    }
    if (op === AI.SECRET_IS) { const { ask, secret } = JSON.parse(payload); server.sent.get(ask)?.(secret); return; }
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
  // Somebody signed in at the open door: the server asks the computer for the secret.
  server.signIn = (cn, { app = server.connections.get(cn).app, back = BACK[app], ask = `ask-${cn}`, ms = 200 } = {}) => new Promise(resolve => {
    const timer = setTimeout(() => resolve(''), ms);
    server.sent.set(ask, secret => { clearTimeout(timer); const found = server.connections.get(cn); if (found) found.secret = Buffer.from(secret, 'hex'); resolve(secret); });
    server.socket.play(AI.SECRET, 0, json({ ask, cn, app, back }));
  });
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

export function outsideDesk(t, { paid = true, question = pretendQuestion(), now, store = new Store(temporary('outside')) } = {}) {
  for (const [id, name] of [['app', 'App Agent'], ['rel', 'Release Agent']]) store.put('specialist', id, { id, name, kind: 'specialist', provider: 'claude', projectSlug: 'site' });
  const server = pretendServer({ paid }), notices = [], turns = [], copies = [];
  const desk = { store, port: 0, notifier: { notify: notice => notices.push(notice), focused: () => true }, peers: { self: { name: 'Home PC' }, isRemote: () => false } };
  desk.net = { token: () => 'desk-token', base: 'https://api.test', fetcher: server.fetch, folder: () => temporary('public'),
    copies: { make: async project => { copies.push(['make', project]); return temporary('copy'); }, take: () => '', drop: async project => { copies.push(['drop', project]); }, tidy: async () => {} },
    lockedTurn: async options => { turns.push(options); return desk.turn(options); } };
  desk.turn = async () => ({ end: 'done', text: 'All good.', used: { usd: 0.05 } });
  const outside = desk.outside = new Outside(desk, { question, waitMs: 400, tidy: false, ...(now ? { now } : {}) });
  const relay = desk.phoneRelay = new PhoneRelay(desk, { socket: server.dial, spread: () => 0.5 });
  t.after(() => { desk.closed = true; outside.stop(); relay.stop(); });
  const page = (what, input, by = { window: true }) => act(outside, what, input, by);
  // Through every step a person takes, to a live connection.
  const connect = async ({ app = 'claude', agents = ['app'], rights = { ask: true, task: true } } = {}) => {
    const { ask } = await page('open', { app, agents, rights }), cn = ask.from.cn;
    assert.deepEqual(await question.yes('door.open'), { ok: true });
    assert.match(await server.signIn(cn), /^[0-9a-f]{64}$/);
    await question.yes('connection.let-in');
    assert.equal((await server.call(cn, 'finish_connecting', { code: outside.showCode(cn) })).state, 'connected');
    return cn;
  };
  return { desk, store, server, outside, relay, question, notices, turns, copies, page, connect };
}
