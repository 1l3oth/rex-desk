import { timingSafeEqual } from 'node:crypto';

// The one entrance to a terminal. Two locks that do not lean on each other: the key only the desktop app hands to its window, and a
// request that comes from this computer. Then the signed-in person, and our own page. Everything else gets one and the same answer.
const NO = { error: 'This works only in the Rex Desk window on your computer.', code: 'door' };
const HANDS = { error: 'An agent is using the mouse and keyboard. Try again in a moment.', code: 'agent_hands' };
const HANDS_MS = 2000, MOST = 512 * 1024;
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Marks of the relay and of other computers count by being there, whatever they say.
const PASSED_ON = /^(?:forwarded|via|x-real-ip|x-forwarded-.+|tailscale-.+|x-rex-relay.*|x-rex-peer.*)$/;

const same = (left, right) => { const a = Buffer.from(String(left || '')), b = Buffer.from(String(right || '')); return a.length === b.length && a.length > 0 && timingSafeEqual(a, b); };
const answer = (response, status, value) => { if (response.headersSent || response.destroyed) return; response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(JSON.stringify(value)); };
async function read(request, most) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > most) return null; chunks.push(chunk); }
  return Buffer.concat(chunks);
}

export class TerminalDoor {
  // sessionOf: the open desk of somebody signed in, or null. cookieOf: the sign-in a request carries.
  constructor({ sessionOf, cookieOf, hands = () => false }) {
    Object.assign(this, { sessionOf, cookieOf, hands, port: 0, key: null, routes: new Map(), streams: new Set(), left: new WeakSet(), ends: [], apps: new Set(), watches: [], closed: false });
  }
  opened(port, key) { if (this.closed) key.close(); else Object.assign(this, { port, key }); }
  on(name, run, { changes = true } = {}) { this.routes.set(name, { run, changes }); }
  onShut(listener) { this.ends.push(listener); }
  // Told true when the desktop app is there, false when it is gone.
  onApp(listener) { this.watches.push(listener); }
  get held() { return this.apps.size > 0; }

  here({ socket, headers }) {
    return LOCAL.has(socket.localAddress) && LOCAL.has(socket.remoteAddress)
      && [`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes(headers.host)
      && !Object.keys(headers).some(name => PASSED_ON.test(name));
  }
  session() { const session = this.sessionOf(); return session && !this.left.has(session) ? session : null; }
  let(request) {
    const { headers, method } = request, session = this.session();
    return session && same(headers['x-rex-door'], this.key?.page) && this.here(request) && same(this.cookieOf(request), session.cookie)
      && method === 'POST' && headers['x-rex-desk'] === '1' && headers.origin === `http://${headers.host}` ? session : null;
  }

  async handle(request, response, name) {
    if (name === 'prove') return this.prove(request, response);
    if (name === 'app') return this.app(request, response);
    const route = this.routes.get(name), session = this.let(request);
    if (!route || !session) return answer(response, 403, NO);
    const bytes = await read(request, MOST).catch(() => null);
    // Asked again: the body can take long, and meanwhile somebody may have signed out.
    if (!bytes || this.let(request) !== session) return answer(response, 403, NO);
    if (route.changes && this.hands(HANDS_MS)) return answer(response, 409, HANDS);
    try {
      const given = JSON.parse(bytes.toString('utf8') || '{}'), input = given && typeof given === 'object' ? given : {};
      const result = await route.run(input, { session, stream: () => this.stream(response, session) });
      if (!this.streams.has(response)) answer(response, 200, result ?? {});
    } catch (error) {
      // Nobody writes into its stream any more.
      if (this.streams.delete(response)) response.end();
      answer(response, error.status || 400, { error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
  }
  // The app asks before it opens our page, so it has no key and nobody is signed in yet.
  async prove(request, response) {
    const { headers, method } = request;
    if (method !== 'POST' || !this.here(request) || headers['x-rex-desk'] !== '1' || headers.origin !== undefined) return answer(response, 403, NO);
    const nonce = await read(request, 32).catch(() => null), proof = nonce?.length === 32 ? this.key?.prove(nonce) : null;
    return proof ? answer(response, 200, proof) : answer(response, 403, NO);
  }
  // A line the app holds as long as it runs: when it quits or crashes, the system closes it, and that is how we know.
  app(request, response) {
    const { headers, method } = request, key = this.key?.app;
    request.resume();
    if (method !== 'POST' || !this.here(request) || headers['x-rex-desk'] !== '1' || headers.origin !== undefined || !same(headers['x-rex-door'], key)) return answer(response, 403, NO);
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.write('\n');
    this.apps.add(response); this.watched();
    response.once('close', () => { this.apps.delete(response); this.watched(); });
  }
  watched() { for (const listener of this.watches) listener(this.held); }
  // A route may have waited for something meanwhile, and who asked has signed out or gone.
  stream(response, session) {
    if (this.closed || this.session() !== session || response.destroyed) throw Object.assign(new Error(NO.error), { code: NO.code, status: 403 });
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    this.streams.add(response); response.once('close', () => this.streams.delete(response));
    return { write: data => this.streams.has(response) && response.write(data), end: () => { this.streams.delete(response); response.end(); }, on: (name, listener) => response.on(name, listener) };
  }

  // Somebody signs out, another desk comes in, or the server ends. Nothing here waits.
  shut(session) {
    if (session) this.left.add(session);
    for (const response of this.streams) response.end();
    this.streams.clear();
    for (const listener of this.ends) try { listener(session); } catch (error) { console.error(`Terminal: ${error.message}`); }
  }
  close() { this.closed = true; this.shut(this.sessionOf()); this.key?.close(); }
}
