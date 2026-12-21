import { watchStalls } from '../src/stall-watch.js';
import { statSync } from 'node:fs';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { createApp } from '../src/server.js';
import { DatabaseSync, StatementSync } from 'node:sqlite';
const visible = []; const slow = (what, run) => { const at = performance.now(); try { return run(); } finally { const ms = performance.now() - at; if (ms > 400 && /AND visible=1 ORDER BY sequence DESC/.test(what)) visible.push(Math.round(ms)); if (ms > 400) console.log(new Date().toISOString(), 'slow call', Math.round(ms), String(what).replace(/\s+/g, ' ').slice(0, 220), new Error().stack.split('\n').slice(3, 9).map(line => line.trim().replace(/.*\/(src|bench)\//, '$1/')).join(' < ')); } };
for (const name of ['all', 'get', 'run']) { const own = StatementSync.prototype[name]; StatementSync.prototype[name] = function (...args) { return slow(this.sourceSQL, () => own.apply(this, args)); }; }
{ const own = DatabaseSync.prototype.exec; DatabaseSync.prototype.exec = function (sql) { return slow(sql, () => own.call(this, sql)); }; }
const seconds = Number(process.argv[3]);
watchStalls({ logFile: process.argv[2] + '/pauses.log' });
const born = performance.now(), all = []; let lastLook = born; setInterval(() => { const at = performance.now(); if (at - lastLook > 300) all.push(Math.round(at - lastLook)); if (at - lastLook > 1000) console.log(new Date().toISOString(), 'early pause', Math.round(at - lastLook)); lastLook = at; }, 50);
const app = await createApp({ dataDirectory: process.argv[2], port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
const get = where => new Promise((resolve, reject) => { http.get(app.address + where, answer => { answer.resume(); answer.on('end', resolve); }).on('error', reject); });
for (;;) { try { await get('/api/state'); if (app.desk) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
const { store, desk } = app; desk.peers.watchChats();
console.log('open after', Math.round(performance.now() / 1000), 's'); const long = []; let last = performance.now(), worst = 0;
setInterval(() => { const at = performance.now(), late = at - last - 20; last = at; if (late > 250) { long.push(Math.round(late)); let wal = 0; try { wal = Math.round(statSync(process.argv[2] + '/desk.sqlite-wal').size / 1048576); } catch {} console.log(new Date().toISOString(), 'pause', Math.round(late), 'log MB', wal); } worst = Math.max(worst, late); }, 20);
let n = 0; for (let a = 0; a < 3; a++) setInterval(() => { n += 1; store.event(`chat-${a}`, n % 5 ? 'agent-operation' : 'agent-text', { text: `Working ${n} ${n % 40 ? '' : `https://new.example/${n}`} ${'word '.repeat(200)}` }, n % 5 === 0); if (n % 10 === 0) store.put('run', `chat-${a}`, { ...store.get('run', `chat-${a}`), updatedAt: new Date().toISOString() }); }, 150 + a * 30);
const states = []; let asking = false;
setInterval(async () => { if (asking) return; asking = true; const at = performance.now(); try { await get('/api/state'); states.push(performance.now() - at); } catch {} asking = false; }, 1500);
const opened = Math.round((performance.now() - born) / 1000); await new Promise(r => setTimeout(r, Math.max(3000, seconds * 1000 - (performance.now() - born))));
states.sort((a, b) => a - b); const old = store.db.prepare("SELECT count(*) AS n FROM events INDEXED BY event_hidden WHERE visible=0 AND created_at<?").get(new Date(Date.now() - 7 * 86400000).toISOString()).n;
console.log('RESULT', JSON.stringify({ openedAfter: opened, ranFor: Math.round((performance.now() - born) / 1000), frozenSeconds: Math.round(all.reduce((a, b) => a + b, 0) / 100) / 10, frozenWorst: [...all].sort((a, b) => b - a).slice(0, 4), visibleReads: [...visible].sort((a, b) => b - a).slice(0, 3), worstMs: Math.round(worst), over1s: long.filter(ms => ms > 1000).length, over250ms: long.length, pausedSeconds: Math.round(long.reduce((a, b) => a + b, 0) / 100) / 10, longest: long.sort((a, b) => b - a).slice(0, 8), stateMedianMs: Math.round(states[states.length >> 1]), stateWorstMs: Math.round(states.at(-1)), states: states.length, wrote: n, links: store.get('chatcopy', 'chat-0')?.links?.length, oldHiddenLeft: old }));
process.exit(0);
