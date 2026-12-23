// What the tests that open a real desk share: its throwaway folder, the screen sizes, and a stand-in between the page and the desk.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { thisComputer } from '../src/store.js';

export const quietRunner = () => ({ async start() {}, async interrupt() {}, close() {} });

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
export const DEVICES = [
  { name: 'desktop', device: { viewport: { width: 1280, height: 800 } } },
  { name: 'phone', device: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE } },
];

// For the skip option of a test that needs the built page.
export const needsPage = !existsSync(path.join(import.meta.dirname, '..', 'public', 'app', 'index.html')) && 'npm run build:ui first';

// A folder for one test, with the desk's memory inside it; close the desk before remove().
export function testFolder(label) {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), `rex-${label}-`)), memory = process.env.REX_DESK_MEMORY;
  process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const remove = () => {
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  };
  return { dir, remove };
}

// A project folder named shop. git: true makes it a real repository with one commit; else it only looks like one.
export function shopProject(dir, { git = false, ...info } = {}) {
  const repo = path.join(dir, 'projects', 'shop'); mkdirSync(git ? repo : path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', ...info }));
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  if (git) { run('init', '-q', '-b', 'main'); run('add', '.'); run('commit', '-q', '-m', 'start'); }
  return repo;
}

// The main chat and a side chat with one question and one reply.
export function twoChats(store) {
  store.saveConfig({ ...store.config(), tourDismissed: true });
  const chat = (id, more) => store.put('run', id, { id, computer: thisComputer(), provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [], ...more });
  chat('main-chat', { role: 'coordinator', main: true, title: 'Rex Agent' }); chat('side-chat', { title: 'Side work chat' });
  store.event('side-chat', 'human-message', { text: 'Hello side chat' }, true);
  store.event('side-chat', 'agent-text', { text: 'Side chat reply is here.' }, true);
}

// Whether a request is one of the page's own reads: the desk's state or a chat's messages.
export const isRead = request => request.method === 'GET' && (/^\/api\/state\b/.test(request.url) || /^\/api\/runs\/[^/]+\/messages\b/.test(request.url));

// Stands between the page and the desk on port: handle(request, response, pass) answers by itself, or passes the request on.
export function standBetween(port, handle) {
  const pass = (request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.on('error', () => response.destroy()); request.pipe(upstream); response.on('close', () => upstream.destroy());
  };
  const server = http.createServer((request, response) => handle(request, response, pass));
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ address: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}
