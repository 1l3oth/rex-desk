// A throwaway desk as big as a busy one: one long chat, its hidden work output, many other chats with their copies.
import { Store } from '../src/store.js';
const store = new Store(process.argv[2]), now = Date.now(), DAY = 86400000;
// The same desk every time.
let seed = 7; const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const filler = n => { let text = ''; while (text.length < n) text += random().toString(36).slice(2) + ' '; return text.slice(0, n); };
const add = store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid,pushed) VALUES(?,?,?,?,?,?,1)');
for (let a = 0; a < 3; a++) {
  store.put('run', `chat-${a}`, { id: `chat-${a}`, role: 'specialist', specialistId: `s${a}`, state: 'finished', createdAt: new Date(now - 40 * DAY).toISOString() });
  store.put('specialist', `s${a}`, { id: `s${a}`, name: `Agent ${a}`, runId: `chat-${a}`, node: store.nodeId, createdAt: new Date(now).toISOString() });
}
let n = 0;
for (let part = 0; part < 130; part++) store.transaction(() => {
  for (let i = 0; i < 1000; i++, n++) {
    const a = n % 10 < 8 ? 0 : 1 + n % 2, at = new Date(now - (1 - n / 130000) * 14 * DAY).toISOString(), shown = n % 6 === 0;
    const text = shown ? `Note ${n} ${n % 30 === 0 ? `https://example.com/${n % 900}` : ''} ${filler(1200)}` : filler(5000);
    add.run(`chat-${a}`, shown ? ['agent-text', 'agent-tool-result', 'message'][n % 3] : 'agent-operation', shown ? 1 : 0, JSON.stringify({ text }), at, `x.${n}`);
  }
});
store.transaction(() => { for (let r = 0; r < 250; r++) {
  store.put('run', `old-${r}`, { id: `old-${r}`, role: 'worker', state: 'finished', title: `Old ${r}`, createdAt: new Date(now - r * 3600000).toISOString() });
  store.put('chatcopy', `old-${r}`, { id: `old-${r}`, agentId: '', run: { id: `old-${r}` }, events: Array.from({ length: 160 }, () => ({ kind: 'agent-text', text: filler(700) })), asks: [], shared: [], links: [] });
} for (let i = 0; i < 1500; i++) store.put('interaction', `i${i}`, { id: `i${i}`, runId: `old-${i % 250}`, state: 'answered', kind: 'question', title: filler(300), createdAt: new Date(now - i * 60000).toISOString() }); });
for (let a = 0; a < 3; a++) store.put('team-task', `t${a}`, { id: `t${a}`, title: `Work ${a}`, workerId: `s${a}`, workerName: `Agent ${a}`, managerId: 'main', managerName: 'Rex Agent', state: 'working', runId: `chat-${a}`, startedAt: new Date(now).toISOString(), createdAt: new Date(now).toISOString() });
store.close(); console.log('made', n, 'rows');
