import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { knockWords } from './share-words.js';
import { PAGE_BYTES, readyApart, refused } from './share-page.js';

// The links a person made to pages of their agents, as our server holds them. Only a person makes one: no agent has a tool for it.
const QUARTER = 15 * 60000, OFTEN = 8000;
const isOpen = share => share.state === 'open' && Date.parse(share.until) > Date.now();
const DAYS = [1, 7, 30], PEOPLE = 50;

/** api: a call to our server as the account that is signed in. may: is it switched on for that account. */
export class Shares {
  constructor(desk, { api, may, changed = () => {}, everyMs = QUARTER }) {
    Object.assign(this, { desk, api, may, changed, everyMs }); this.askedAt = 0; this.asking = null; this.turn = 0; this.timer = null; this.limits = { open: 20, bytes: PAGE_BYTES, people: PEOPLE };
  }
  get store() { return this.desk.store; }
  kept() { return this.store.get('meta', 'shares')?.list || []; }
  open() { return this.kept().filter(isOpen); }
  /** What every window knows: the open links. Nothing when it is not switched on. */
  view() { return this.may() ? this.open() : []; }
  start() {
    const look = () => { void this.look(this.everyMs).catch(() => { /* offline: the next round asks again */ }); };
    this.timer = setInterval(look, Math.min(60000, this.everyMs)); this.timer.unref?.(); return this;
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  /** Asks the server when the last answer is older than this. Without an open link there is nothing to ask. */
  async look(least = OFTEN, { always = false } = {}) {
    if (!this.may() || Date.now() - this.askedAt < least || !(always || this.open().length)) return;
    this.askedAt = Date.now(); const { turn } = this;
    this.asking ||= this.api('GET', '/v1/shares').finally(() => { this.asking = null; });
    const { shares = [], limits = {} } = await this.asking; this.limits = { ...this.limits, ...limits };
    // A link was made or ended while this answer was on its way: it does not know that yet.
    if (turn === this.turn) this.keep(shares);
  }
  keep(told) {
    const out = new Set(this.store.get('meta', 'shares-kept-out')?.ids);
    const list = told.map(share => share.knocks?.length ? { ...share, knocks: share.knocks.filter(one => !out.has(one.id)) } : share);
    const before = this.kept(), waited = new Set(before.flatMap(share => (share.knocks || []).map(one => one.id)));
    if (JSON.stringify(before) === JSON.stringify(list)) return;
    this.store.put('meta', 'shares', { list });
    for (const share of list.filter(isOpen)) {
      const at = (share.knocks || []).findLastIndex(one => !waited.has(one.id)); if (at < 0) continue;
      const { device, country } = share.knocks[at], visitor = { nth: share.count + 1 + at, device, country }, target = { type: 'share', id: share.id };
      this.desk.notifier?.notify({ kind: 'knock', title: knockWords(visitor).title, body: share.title, from: 'Rex Desk', target, visitor, source: `knock:${share.id}` });
    }
    const waits = new Set(list.filter(share => isOpen(share) && share.knocks?.length).map(share => share.id));
    for (const share of before) if (share.knocks?.length && !waits.has(share.id)) this.desk.notifier?.read({ key: `share:${share.id}` });
    this.changed();
  }
  put(share) {
    this.turn += 1; const kept = this.kept(), at = kept.findIndex(one => one.id === share.id);
    this.keep(kept.filter(one => one.id !== share.id).toSpliced(Math.max(0, at), 0, share)); return share;
  }

  async make({ run = '', file = '', title = '', people = null, days = 7 } = {}) {
    this.mustBeOn();
    if (!DAYS.includes(days) || !(people === null || (Number.isInteger(people) && people >= 1 && people <= this.limits.people))) throw refused('');
    const page = await this.bring(String(run), String(file)), secrets = this.desk.outside?.calls?.secrets?.() || [];
    const html = await readyApart(page, { folder: path.dirname(page), run, secrets, most: this.limits.bytes });
    const name = String(title).replace(/\s+/g, ' ').trim().slice(0, 120) || 'Page';
    const { share } = await this.api('POST', '/v1/shares', { title: name, html, people, days, source: { run, file } }, { timeoutMs: 120000 });
    return this.put(share);
  }
  async letIn(id, knock) { this.mustBeOn(); return this.put((await this.api('POST', `/v1/shares/${encodeURIComponent(id)}/let-in`, { knock: String(knock || '') })).share); }
  /** The server has no word for it: the knock goes away here, and stays away when the server names it again. */
  keepOut(id, knock) {
    this.mustBeOn(); const share = this.kept().find(one => one.id === id), ids = this.store.get('meta', 'shares-kept-out')?.ids || [];
    if (!share?.knocks?.some(one => one.id === knock)) throw refused('gone');
    this.store.put('meta', 'shares-kept-out', { ids: [...ids, knock].slice(-500) }); return this.put(share);
  }
  async end(id) { this.mustBeOn(); return this.put((await this.api('DELETE', `/v1/shares/${encodeURIComponent(id)}`)).share); }
  mustBeOn() { if (!this.may()) throw Object.assign(new Error('Sharing pages is not switched on for this account.'), { status: 403, code: 'share_off' }); }

  /** The page's file on this computer, brought from the cloud copy or the computer that made it when it is not here yet. */
  async bring(run, file) {
    const name = path.basename(file), kept = `data/artifacts/${run}/${name}`;
    if (!/^[a-f0-9-]+$/.test(run) || !/\.html?$/i.test(name) || name !== file || this.desk.storage.gone(kept)) throw refused('not_here');
    const at = path.join(this.store.media('artifacts'), run, name), { desk, store } = this;
    if (!existsSync(at)) { try { desk.peers.restoreEvidence(run, file); } catch { /* not carried with the chat */ } }
    if (!existsSync(at)) await store.cloud.files?.fetchOne?.(kept).catch(() => false);
    if (!existsSync(at)) await desk.peerFiles.keep(kept).catch(() => false);
    if (!existsSync(at)) throw refused('not_here');
    if (statSync(at).size > this.limits.bytes) throw refused('too_big');
    return at;
  }
}

const WAY = /^\/api\/shares(?:\/([\w-]{1,80})(\/let-in|\/keep-out)?)?$/;
/** typed: the window of this computer, or a phone it said yes to. Nobody else makes, opens or ends a link. */
export async function shareRoute(shares, request, response, { url, json, body, typed }) {
  const [known, id, door = ''] = WAY.exec(url.pathname) || [], way = `${request.method}${id ? ' one' : ''}${door.replace('/', ' ')}`;
  if (!known || !['GET', 'POST', 'POST one let-in', 'POST one keep-out', 'DELETE one'].includes(way)) return json(response, 404, { error: 'Not found.' });
  try {
    if (way === 'GET') { await shares.look(url.searchParams.has('every') ? 50000 : OFTEN, { always: url.searchParams.has('open') }); return json(response, 200, { shares: shares.view() }); }
    if (!typed) return json(response, 403, { error: 'Do this on your computer.', code: 'here_only' });
    if (way === 'DELETE one') return json(response, 200, { share: await shares.end(id) });
    const input = await body(request, 8192);
    if (door === '/keep-out') return json(response, 200, { share: shares.keepOut(id, input.knock) });
    return json(response, 200, { share: door ? await shares.letIn(id, input.knock) : await shares.make(input) });
  } catch (error) { return json(response, error.status || 502, { error: error.message, code: error.code || (error.reason ? 'offline' : '') }); }
}
