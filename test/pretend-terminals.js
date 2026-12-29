// Stands for what a terminal needs outside the desk: the process that holds the shells, and the desktop program that writes the key file on Windows.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accountApp } from './fake-cloud.js';
import { temporary } from './helpers.js';

export const doorIn = folder => ({ folder, ...(process.platform === 'win32' ? { write: async (file, key) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, key); } } : {}) });

// hosts: each one made, with what it was told; says() is what it says when the test wants it to.
export function pretend() {
  const hosts = [];
  const make = ({ onSay, onGone }) => {
    let tell; const host = { told: [], pid: 4000 + hosts.length, gone: new Promise(done => { tell = done; }), killed: false, kill() { this.killed = true; tell(); }, say: what => { host.told.push(what); if (what.do === 'leave') tell(); }, says: onSay, ends(why = 'It stopped.') { tell(); onGone(why); } };
    hosts.push(host); return host;
  };
  return { hosts, make };
}

// A folder with programs that only have to be there: .exe on Windows, else a file that may run. Names with an ending keep it.
export function programsIn(folder, ...names) {
  mkdirSync(folder, { recursive: true });
  for (const name of names) { const file = path.join(folder, process.platform === 'win32' && !path.extname(name) ? `${name}.exe` : name); writeFileSync(file, ''); chmodSync(file, 0o755); }
  return folder;
}

export const until = async (what, why) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(done => setTimeout(done, 10))) { const found = what(); if (found) return found; } throw new Error(`Never came: ${why}`); };

// The installed app with an account signed in, two projects, and its own window.
export async function terminalDesk({ neverAfter = 60_000, settings = { HOME: '/home' } } = {}) {
  const { hosts, make } = pretend(), folder = temporary('terminals'), below = { list: [] };
  const app = await accountApp(folder, { requireAccount: false, door: doorIn(path.join(temporary('terminal-keys'), 'own')),
    terminals: { host: make, shells: () => [{ id: 'one', name: 'Shell One', file: '/shell/one', args: ['-x'] }, { id: 'two', name: 'Shell Two', file: '/shell/two', args: [] }], settings: async () => (typeof settings === 'function' ? settings() : settings), programs: async () => below.list, lookAfter: 5, lookAgain: 20, echoFor: 50, goneAfter: 200, neverAfter } });
  await app.door.ready;
  const host = `127.0.0.1:${app.server.address().port}`, places = ['notes', 'shop'].map(name => { const at = path.join(folder, name); mkdirSync(at, { recursive: true }); return { id: name, name: name === 'notes' ? 'Notes App' : 'Shop', path: at }; });
  const ask = (route, data, headers) => new Promise((resolve, reject) => {
    const request = http.request(`http://${host}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1', ...headers } }, response => { let text = ''; response.on('data', chunk => { text += chunk; }); response.on('end', () => resolve({ status: response.statusCode, cookies: (response.headers['set-cookie'] || []).map(item => item.split(';')[0]), ...(text ? { body: JSON.parse(text) } : {}) })); });
    request.on('error', reject); request.end(JSON.stringify(data));
  });
  const { cookies } = await ask('/api/auth/create', { email: 'owner@example.com', passphrase: 'correct horse battery' });
  app.store.saveConfig({ ...app.store.publicConfig(), repositories: [...places, { id: 'gone', name: 'Gone', path: path.join(folder, 'not-here') }] });
  const own = { host, cookie: cookies.join('; '), origin: `http://${host}`, 'x-rex-door': app.door.key.page };
  const door = (name, data = {}) => ask(`/api/door/${name}`, data, own);
  // The window that draws: everything it was sent, in order.
  const look = () => new Promise((resolve, reject) => {
    const page = { got: [], over: false }; let rest = '';
    page.request = http.request(`http://${host}/api/door/look`, { method: 'POST', headers: { 'x-rex-desk': '1', ...own } }, response => { response.setEncoding('utf8'); response.on('data', part => { const lines = (rest + part).split('\n'); rest = lines.pop(); page.got.push(...lines.map(line => JSON.parse(line))); }); response.on('close', () => { page.over = true; }); resolve(page); });
    page.request.on('error', error => { page.over = true; reject(error); }); page.request.end('{}');
  });
  const list = page => page.got.filter(item => item.terminals).at(-1)?.terminals;
  return { app, hosts, below, places, door, ask, own, look, list };
}
