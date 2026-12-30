import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { brainOf } from './shadow-clone.js';
import { allBoards, putOnBoard } from './side-board.js';
import { WIDGET_RULES } from './widget-page.js';

// Running web pages of this computer on the right side of a chat, live (docs/MAP.md, "Widgets"). An agent names the address, the
// person allows it once in the block. Pages and answers stay on this computer: the address means nothing on another one.
export const PAGE = { title: 40, address: 500, each: 10, sizes: ['s', 'm', 'l'] };
const KIND = 'livepage', ANSWER = 'livepageyes', WORD = /^p-[0-9a-f]{8}$/, LOCAL = new Set(['127.0.0.1', 'localhost']), SOON = 2000, USUAL_PORT = 4317;
// The block looks every 3 seconds. A page that shows goes only after so many looks in a row without an answer: a busy computer misses one.
const MISSES = 3, PATIENCE = 6000;

const fail = (message, more = {}) => Object.assign(new Error(message), more);
const line = (value, size) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, size);
const answerKey = ({ agentId, address }) => createHash('sha256').update(`${agentId} ${address}`).digest('hex').slice(0, 32);

/** The address as it is kept and shown: http, this computer, a port. */
export function pageAddress(given) {
  const text = String(given ?? '').trim();
  if (!text) throw new Error('Give the address of the page, like "http://127.0.0.1:5173/".');
  let url;
  try { url = new URL(text); } catch (cause) { throw new Error('That is not a whole address. Give it like "http://127.0.0.1:5173/".', { cause }); }
  if (url.protocol !== 'http:' || !LOCAL.has(url.hostname) || !url.port || url.username || url.password) {
    throw new Error('Only a page that runs on this computer can stand there: http://127.0.0.1 or http://localhost, with its port.');
  }
  url.hostname = '127.0.0.1'; url.hash = '';
  if (url.href.length > PAGE.address) throw new Error(`The address is too long: ${PAGE.address} signs at most.`);
  return url.href;
}

/** Every port this program listens on: the desk, and the small doors it opens for a while. */
function ownPorts() {
  // oxlint-disable-next-line no-underscore-dangle -- Node has no other list of what this program has open
  const open = process._getActiveHandles?.() || [];
  return new Set([USUAL_PORT, ...open.filter(one => one instanceof net.Server).map(one => one.address()?.port)]);
}

function answers(host, port) {
  return new Promise(done => {
    const socket = net.connect({ host, port }), end = up => { socket.destroy(); done(up); };
    socket.setTimeout(SOON, () => end(false)); socket.once('connect', () => end(true)); socket.once('error', () => end(false));
  });
}
/** The head of an answer, and its first signs. No redirect is followed and nothing of the person goes along. */
function look(host, port, path) {
  return new Promise(done => {
    const request = http.get({ host, port, path, agent: false, headers: { Host: `127.0.0.1:${port}` } }, response => {
      let text = '';
      response.setEncoding('utf8');
      const end = () => { done({ headers: response.headers, text }); request.destroy(); };
      response.on('data', part => { text += part; if (text.length > 400) end(); }); response.once('end', end); response.once('error', end);
      setTimeout(end, 500).unref();
    });
    request.setTimeout(SOON, () => request.destroy()); request.once('error', () => done(null));
  });
}
const saysNoFrames = headers => Boolean(headers['x-frame-options']) || /frame-ancestors(?!\s+(\*|[^;]*127\.0\.0\.1))/i.test(String(headers['content-security-policy'] || ''));
const isDesk = answer => /^\s*\{"stage":/.test(answer?.text || '');

const NEXT = {
  yes: 'It stands on the right side of your chat and runs there.',
  no: 'It stands on the right side of your chat, but the person said no to this address before. They can still allow it there; do not press them.',
  '': 'It stands on the right side of your chat. The person is asked there once whether it may show; you cannot answer that. Tell them in one line.',
};

export class LivePages {
  constructor(desk) { Object.assign(this, { desk, looked: new Map(), now: () => performance.now() }); }
  get store() { return this.desk.store; }
  get(id) {
    const page = WORD.test(id || '') ? this.store.get(KIND, id) : null;
    if (!page) throw fail('That page is gone.', { status: 404 });
    return page;
  }
  answer(page) { return this.store.get(ANSWER, answerKey(page))?.answer || ''; }
  view() { return this.store.list(KIND).map(({ id, agentId, title, address }) => ({ id, agentId, title, address, answer: this.answer({ agentId, address }) })); }
  mine(owner) { return this.store.list(KIND).filter(page => page.agentId === owner); }
  onBoard(id) { return allBoards(this.store).some(board => board.some(block => block.data?.page === id)); }

  // What an agent may do: put a page there, or give the one that is there another address.
  show(agentId, input) {
    const owner = brainOf(this.store, agentId), address = pageAddress(input.address);
    if (ownPorts().has(Number(new URL(address).port))) throw new Error('That is Rex Desk itself. Only pages of other programs can stand there.');
    const had = input.id ? this.get(input.id) : this.mine(owner).find(page => page.address === address);
    if (had && had.agentId !== owner) throw new Error('That page belongs to another agent.');
    if (!had) this.makeRoom(owner);
    const title = line(input.title, PAGE.title) || had?.title || new URL(address).host, id = had?.id || `p-${randomUUID().slice(0, 8)}`, page = { id, agentId: owner, title, address };
    // A clone shows the board of its agent until it has its own.
    const board = this.store.get('specialist', agentId)?.board ? agentId : owner;
    this.store.transaction(() => {
      this.store.put(KIND, id, page);
      if (!this.onBoard(id)) putOnBoard(this.store, board, { id, type: 'page', size: input.size || 'm', look: 'solid', data: { page: id, title } });
    });
    this.looked.delete(id);
    return { id, title, address, next: NEXT[this.answer(page)] };
  }
  makeRoom(owner) {
    for (const page of this.mine(owner)) {
      if (this.mine(owner).length < PAGE.each) return;
      if (!this.onBoard(page.id)) this.store.delete(KIND, page.id);
    }
    if (this.mine(owner).length >= PAGE.each) throw new Error(`You have ${PAGE.each} pages there already. Give one of them the new address with its id.`);
  }
  async read(agentId) {
    const pages = this.mine(brainOf(this.store, agentId));
    return Promise.all(pages.map(async page => ({ id: page.id, title: page.title, address: page.address, onBoard: this.onBoard(page.id), state: await this.state(page.id) })));
  }
  /** After its agent was removed. */
  dropAgent(agentId) { for (const kind of [KIND, ANSWER]) for (const one of this.store.list(kind)) if (one.agentId === agentId) this.store.delete(kind, one.id); }

  /** The person's answer, for the address the question named: the agent may have changed it meanwhile. */
  allow(id, { yes, address }) {
    const page = this.get(id), key = answerKey(page);
    if (address !== page.address) throw fail('The address changed meanwhile. Look at it again.', { status: 409, code: 'changed' });
    if (yes === true || yes === false) this.store.put(ANSWER, key, { id: key, agentId: page.agentId, address, answer: yes ? 'yes' : 'no', at: new Date().toISOString() });
    else this.store.delete(ANSWER, key);
    // The page of the block reads the answer with the page.
    this.store.put(KIND, id, page);
    return { answer: this.answer(page) };
  }
  /** ask, no, off (nothing answers there), desk (it is Rex Desk), refuses (the page lets nobody show it) or on. Nothing is touched before the yes. */
  async state(id) {
    const page = this.get(id), answer = this.answer(page), port = Number(new URL(page.address).port);
    if (answer !== 'yes') return answer || 'ask';
    if (ownPorts().has(port)) return 'desk';
    const up = await Promise.all(['127.0.0.1', '::1'].map(async host => (await answers(host, port) ? host : ''))), hosts = up.filter(Boolean);
    if (!hosts.length) return this.missed(id);
    const known = this.looked.get(id);
    // After a miss it is looked at anew: another program can have the port now.
    if (known?.hosts === hosts.join() && !known.misses) return known.state;
    const state = await this.lookAt(page, port, hosts);
    this.looked.set(id, { hosts: hosts.join(), state }); return state;
  }
  missed(id) {
    const known = this.looked.get(id), misses = (known?.misses || 0) + 1, since = known?.since ?? this.now();
    if (!known || (misses >= MISSES && this.now() - since >= PATIENCE)) { this.looked.delete(id); return 'off'; }
    this.looked.set(id, { ...known, misses, since }); return known.state;
  }
  async lookAt(page, port, hosts) {
    const doors = await Promise.all(hosts.map(host => look(host, port, '/api/boot')));
    if (doors.some(isDesk)) return 'desk';
    const { pathname, search } = new URL(page.address), shown = await look(hosts[0], port, pathname + search);
    return shown && saysNoFrames(shown.headers) ? 'refuses' : 'on';
  }
}

const inQuotes = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const BOX = 'allow-scripts allow-same-origin allow-forms';
/**
 * The page in a frame of its own inside an empty page of ours. Only that empty page lets its address in, so the rules of the desk
 * itself stay as they are. deskHost: how the desk is open. Cookies do not look at the port, so the page always gets the other name
 * of this computer: to the browser the two are strangers.
 */
export function framePage(address, deskHost) {
  const url = new URL(address); url.hostname = deskHost.startsWith('127.') ? 'localhost' : '127.0.0.1';
  const rules = ["default-src 'none'", `frame-src ${url.origin}`, "style-src 'unsafe-inline'", "frame-ancestors 'self'", "form-action 'none'", "base-uri 'none'", `sandbox ${BOX}`];
  // Full screen is for the page's own button; everything else stays off as for a widget.
  const may = WIDGET_RULES['Permissions-Policy'].replace('fullscreen=()', `fullscreen=(self "${url.origin}")`);
  const headers = { ...WIDGET_RULES, 'Permissions-Policy': may, 'Content-Security-Policy': rules.join('; ') };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page</title>
<style>html{color-scheme:light dark}html,body{height:100%;margin:0;overflow:hidden;background:none}iframe{display:block;width:100%;height:100%;border:0}</style></head>
<body><iframe sandbox="${BOX}" allow="autoplay; fullscreen" referrerpolicy="no-referrer" title="Page" src="${inQuotes(url.href)}"></iframe></body></html>`;
  return { headers, html };
}

const WAY = /^\/api\/pages\/(p-[0-9a-f]{8})\/(state|frame|allow)$/;
/** What the block asks for. here: the window of this computer. */
export async function livePageRoute(desk, request, response, { url, json, body, here }) {
  const [, id, what] = WAY.exec(url.pathname) || [], pages = desk.livePages;
  if (!what || request.method !== (what === 'allow' ? 'POST' : 'GET')) return json(response, 404, { error: 'Not found.' });
  try {
    if (!here) return what === 'state' ? json(response, 200, { state: 'away' }) : json(response, 403, { error: 'Do this on your computer.', code: 'here_only' });
    if (what === 'state') { const { address } = pages.get(id); return json(response, 200, { state: await pages.state(id), address }); }
    if (what === 'allow') {
      // While an agent moves the mouse, a press can be its own.
      if (desk.question?.agentAtWork()) return json(response, 403, { error: 'An agent uses the mouse right now.', code: 'agent_hands' });
      return json(response, 200, pages.allow(id, await body(request, 4096)));
    }
    if (await pages.state(id) !== 'on') return json(response, 403, { error: 'This page does not show now.' });
    const { headers, html } = framePage(pages.get(id).address, request.headers.host || '');
    response.writeHead(200, headers); return response.end(html);
  } catch (error) { return json(response, error.status || 400, { error: error.message, code: error.code }); }
}
