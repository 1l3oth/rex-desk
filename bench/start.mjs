// A cold start: how long until the window gets its chats, and the pauses in the two minutes after.
import { performance } from 'node:perf_hooks';
import http from 'node:http';
import { watchStalls } from '../src/stall-watch.js';
const seconds = Number(process.argv[3]), lines = [];
const own = console.error; console.error = (...args) => { const text = args.join(' '); if (/Opened the desk|Read the notes ahead/.test(text)) lines.push(`${((performance.now() - born) / 1000).toFixed(1)}s ${text.replace(/^\S+ /, '')}`); own(...args); };
watchStalls({ logFile: process.argv[2] + '/pauses.log', threshold: 300 });
const born = performance.now(), gaps = [], stalls = [], slow = []; let last = born;
const profiled = (await import('./profile.mjs')).profileBetween(born, 11.5, 16);
setInterval(() => { const at = performance.now(); if (at - last > 1000) gaps.push(Math.round(at - last)); if (at - last > 200) stalls.push(`${((at - born) / 1000).toFixed(1)}s:${Math.round(at - last)}`); last = at; }, 100);
const { createApp } = await import('../src/server.js');
const app = await createApp({ dataDirectory: process.argv[2], port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
const get = where => new Promise((resolve, reject) => { http.get(app.address + where, answer => { let body = ''; answer.on('data', part => { body += part; }); answer.on('end', () => resolve(body)); }).on('error', reject); });
let chatsAt = 0;
for (;;) { try { const body = await get('/api/state'); if (app.desk && body.includes('chat-0')) { chatsAt = performance.now(); break; } } catch {} await new Promise(r => setTimeout(r, 200)); }
const after = gaps.length; const states = [];
const end = performance.now() + seconds * 1000;
while (performance.now() < end) { const at = performance.now(); try { await get('/api/state'); const ms = Math.round(performance.now() - at); states.push(ms); if (ms > 150) slow.push(`${((at - born) / 1000).toFixed(1)}s:${ms}`); } catch {} await new Promise(r => setTimeout(r, 1500)); }
await profiled;
const later = gaps.slice(after);
console.log('RESULT', JSON.stringify({ chatsAfter: Math.round((chatsAt - born) / 100) / 10, pausesAfterOpen: later.length, worstAfterOpen: Math.max(0, ...later), stateWorst: Math.max(0, ...states), slowStates: slow, mainStalls: stalls, log: lines }));
try { const { readFileSync } = await import('node:fs'); for (const line of readFileSync(process.argv[2] + '/pauses.log', 'utf8').split('\n')) if (/stuck|Slow step|<|held/.test(line)) console.log('PAUSE', `${((Date.parse(line.slice(0, 24)) - (Date.now() - (performance.now() - born))) / 1000).toFixed(1)}s`, line.slice(25, 900)); } catch (error) { console.log('PAUSE none', error.message); }
process.exit(0);
