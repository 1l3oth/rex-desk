// A pretend account service that keeps the agreement on shared pages between the app and our server to the letter, and lets a test be the visitors.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { activityDesk } from './activity-desk.js';
import http from 'node:http';
import { randomBytes } from 'node:crypto';

const DAY = 24 * 3600000, WORDS = { share_off: 403, too_big: 413, too_many: 429, asks_password: 400, not_yours: 404, gone: 410 };
const no = code => Object.assign(new Error(code), { status: WORDS[code], code });

export async function shareServer(t) {
  const world = { on: true, down: false, shares: [], pages: new Map(), calls: [] }; let number = 0;
  const find = id => { const share = world.shares.find(one => one.id === id); if (!share) throw no('not_yours'); if (share.state !== 'open') throw no('gone'); return share; };
  const make = ({ title, html, people, days, source, ...more }) => {
    const many = people === null || (people >= 1 && people <= 50), right = many && [1, 7, 30].includes(days) && source.run && source.file;
    if (Object.keys(more).length || !title || typeof html !== 'string' || !right) throw Object.assign(new Error('bad'), { status: 400, code: 'bad_request' });
    if (Buffer.byteLength(html) > 5242880) throw no('too_big');
    if (/type\s*=\s*["']?password/i.test(html)) throw no('asks_password');
    if (world.shares.filter(one => one.state === 'open').length >= 20) throw no('too_many');
    const id = `s${++number}${randomBytes(4).toString('hex')}`, name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').split('-').slice(-2).join('-');
    const share = { id, url: `https://share.rexdesk.app/${name}-k7q2m9x4ab`, title, people, made: new Date().toISOString(), until: new Date(Date.now() + days * DAY).toISOString(), state: 'open', source, came: [], count: 0, knocks: [] };
    world.pages.set(id, html); world.shares.unshift(share); return { share };
  };
  const letIn = (id, knock) => {
    const share = find(id), who = share.knocks.find(one => one.id === knock); if (!who) throw no('gone');
    share.knocks = share.knocks.filter(one => one !== who); if (share.people !== null) share.people++;
    share.came.push({ device: who.device, country: who.country, at: new Date().toISOString() }); share.count++; return { share };
  };
  const end = id => { const share = find(id); share.state = 'stopped'; share.knocks = []; world.pages.delete(id); return { share }; };
  const answer = (method, pathname, input) => {
    const [, id, letsIn] = /^\/v1\/shares(?:\/([\w-]+)(\/let-in)?)?$/.exec(pathname) || [];
    if (method === 'GET' && !id) return { shares: world.shares, limits: { open: 20, bytes: 5242880, people: 50 } };
    if (method === 'POST' && !id) return make(input);
    if (method === 'POST' && letsIn) return letIn(id, input.knock);
    if (method === 'DELETE' && id && !letsIn) return end(id);
    throw Object.assign(new Error('Not found'), { status: 404, code: 'not_found' });
  };
  const server = http.createServer((request, response) => { void serve(request, response); });
  async function serve(request, response) {
    const { pathname } = new URL(request.url, 'http://x'), say = (status, body) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (world.down) return void request.destroy();
    let text = ''; for await (const part of request) text += part;
    if (!pathname.startsWith('/v1/shares')) return void say(200, { ok: true, flags: { share_pages: world.on }, plan: null, at: new Date().toISOString() });
    world.calls.push(`${request.method} ${pathname}`);
    try {
      if (request.headers.authorization !== 'Bearer token-1') throw Object.assign(new Error('Sign in'), { status: 401, code: 'unauthorized' });
      if (!world.on) throw no('share_off');
      say(200, answer(request.method, pathname, text ? JSON.parse(text) : {}));
    } catch (error) { say(error.status || 500, { error: { code: error.code || 'broken', message: error.message } }); }
  }
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  world.address = `http://127.0.0.1:${server.address().port}`; world.close = () => { server.closeAllConnections(); server.close(); }; t?.after(world.close);
  /** Somebody opens the link. in: they see the page. Otherwise they stand at the door and may knock. */
  world.comes = (share, device = 'phone', country = 'KH') => {
    const one = find(share.id), at = new Date().toISOString();
    if (one.people !== null && one.count >= one.people) return { in: false, page: '', knock: () => { one.knocks.push({ id: `k${++number}`, device, country, at }); } };
    one.came.push({ device, country, at }); one.count++; return { in: true, page: world.pages.get(one.id) };
  };
  return world;
}
/** What createApp needs to be signed in there. */
export const sharesHere = world => ({ accountApi: world.address, accountFetcher: fetch, flagsEveryMs: 40 });
const LATER = '2030-12-01T00:00:00.000Z', SAM = { id: 'u1', name: 'Sam', email: 'sam@example.com' };
export const signIn = app => app.store.cloud.account.save({ token: 'token-1', expiresAt: LATER, user: SAM }, { url: 'libsql://desk.example', expiresAt: LATER });

export const RUN = '0a1b2c3d-0000-4000-8000-000000000001', FILE = '1700000000000-trip.html';
const TRIP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Trip</title><style>
body{margin:0;padding:32px;background:#f4efe6;color:#23303b;font:17px/1.6 system-ui}h1{margin:0 0 8px;font-size:34px}li{margin:6px 0}</style></head>
<body><h1>Three days in Kampot</h1><p>What we do, and when.</p><ul><li>Friday: the river at sunset</li><li>Saturday: the pepper farm</li><li>Sunday: the old bridge</li></ul></body></html>`;
/** The App Agent made a page and says so in its chat. A window of this desk talks to the pretend server. */
export async function shareDesk({ on = true, sign = true } = {}) {
  const world = await shareServer(); world.on = on;
  const app = await activityDesk({ options: sharesHere(world) }), { store } = app, folder = path.join(store.media('artifacts'), RUN);
  mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, FILE), TRIP);
  store.put('run', RUN, { ...store.get('run', 'run-app'), id: RUN }); store.put('specialist', 'app', { ...store.get('specialist', 'app'), runId: RUN });
  store.event(RUN, 'human-message', { text: 'Make me a page for our trip to Kampot.' }, true);
  store.event(RUN, 'agent-text', { text: `**Three days in Kampot**\n\nHere is the page. Every day stands in it.\n\n[Open the page](/artifacts/${RUN}/${FILE})` }, true);
  if (sign) signIn(app);
  const shut = app.close.bind(app); app.close = async () => { await shut(); world.close(); };
  return { app, world };
}
