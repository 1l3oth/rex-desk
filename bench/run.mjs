import { statSync } from 'node:fs';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { createApp } from '../src/server.js';
const seconds = Number(process.argv[3]);
const app = await createApp({ dataDirectory: process.argv[2], port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
const get = where => new Promise((resolve, reject) => { http.get(app.address + where, answer => { answer.resume(); answer.on('end', resolve); }).on('error', reject); });
for (;;) { try { await get('/api/state'); if (app.desk) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
const { store, desk } = app; desk.peers.watchChats();
console.log('open after', Math.round(performance.now() / 1000), 's'); const long = []; let last = performance.now(), worst = 0;
setInterval(() => { const at = performance.now(), late = at - last - 20; last = at; if (late > 250) { long.push(Math.round(late)); let wal = 0; try { wal = Math.round(statSync(process.argv[2] + '/desk.sqlite-wal').size / 1048576); } catch {} console.log(new Date().toISOString(), 'pause', Math.round(late), 'log MB', wal); } worst = Math.max(worst, late); }, 20);
let n = 0; for (let a = 0; a < 3; a++) setInterval(() => { n += 1; store.event(`chat-${a}`, n % 5 ? 'agent-operation' : 'agent-text', { text: `Working ${n} ${n % 40 ? '' : `https://new.example/${n}`} ${'word '.repeat(200)}` }, n % 5 === 0); if (n % 10 === 0) store.put('run', `chat-${a}`, { ...store.get('run', `chat-${a}`), updatedAt: new Date().toISOString() }); }, 150 + a * 30);
const states = []; let asking = false;
setInterval(async () => { if (asking) return; asking = true; const at = performance.now(); try { await get('/api/state'); states.push(performance.now() - at); } catch {} asking = false; }, 1500);
await new Promise(r => setTimeout(r, seconds * 1000));
states.sort((a, b) => a - b); const old = store.db.prepare("SELECT count(*) AS n FROM events INDEXED BY event_hidden WHERE visible=0 AND created_at<?").get(new Date(Date.now() - 7 * 86400000).toISOString()).n;
console.log('RESULT', JSON.stringify({ worstMs: Math.round(worst), over1s: long.filter(ms => ms > 1000).length, over250ms: long.length, pausedSeconds: Math.round(long.reduce((a, b) => a + b, 0) / 100) / 10, longest: long.sort((a, b) => b - a).slice(0, 8), stateMedianMs: Math.round(states[states.length >> 1]), stateWorstMs: Math.round(states.at(-1)), states: states.length, wrote: n, links: store.get('chatcopy', 'chat-0')?.links?.length, oldHiddenLeft: old }));
process.exit(0);
