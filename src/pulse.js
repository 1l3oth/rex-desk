import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AI_PROVIDERS } from './codex.js';
import { ACCOUNT_API, callAccountApi } from './rexdesk-account.js';

const SYSTEMS = { win32: 'windows', darwin: 'macos', linux: 'linux' };
const COUNTED = { 'turn-start': 'turns', 'human-message': 'messages', error: 'errors', 'account-limit': 'limits' };
const today = () => new Date().toISOString().slice(0, 10);

// What this computer did today (UTC). Kept in a file beside the database, not in it: records go to the cloud copy.
export class DayCounts {
  constructor(store) {
    this.store = store; this.file = path.join(store.directory, 'pulse.json');
    this.last = store.db.prepare('SELECT COALESCE(MAX(sequence), 0) AS last FROM events');
    // kind is asked first: a long text before the other columns is then only read for the few rows that count.
    this.rows = store.db.prepare(`SELECT kind, COUNT(*) AS n FROM events WHERE sequence > ? AND sequence <= ? AND kind IN (${Object.keys(COUNTED).map(() => '?').join(',')}) AND created_at >= ? AND substr(uid, 1, ?) = ? GROUP BY kind`);
    const { last } = this.last.get(); let saved;
    try { saved = JSON.parse(readFileSync(this.file, 'utf8')); } catch { /* first start, or a broken file */ }
    // Further than the desk itself: the file belongs to a desk that was here before.
    this.saved = saved?.upTo <= last ? saved : { date: today(), upTo: last };
  }
  read() {
    const date = today(), upTo = this.last.get().last, mine = `${this.store.nodeId}.`;
    const next = { date, upTo };
    for (const name of Object.values(COUNTED)) next[name] = (this.saved.date === date && Number(this.saved[name])) || 0;
    // Events that came from another computer keep that computer's mark and are counted there.
    for (const row of this.rows.all(this.saved.upTo, upTo, ...Object.keys(COUNTED), date, mine.length, mine)) next[COUNTED[row.kind]] += row.n;
    this.saved = next;
    try { writeFileSync(`${this.file}.tmp`, JSON.stringify(next), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file); } catch { /* a full disk: counted again after a restart */ }
    const tasks = this.store.list('task').filter(task => task.node === this.store.nodeId), on = at => String(at || '').startsWith(date);
    return { date, turns: next.turns, messages: next.messages, tasksMade: tasks.filter(task => on(task.createdAt)).length, tasksDone: tasks.filter(task => task.status === 'done' && on(task.doneAt)).length, errors: next.errors, limits: next.limits };
  }
}

const cloudState = cloud => (!cloud?.enabled ? 'off' : ['offline', 'error', 'full'].includes(cloud.state) ? 'error' : 'ok');
const relayState = relay => (!relay?.wanted() ? 'off' : ['online', 'connecting'].includes(relay.state) ? 'ok' : 'error');

// Numbers and words from fixed lists only: nothing a person typed or named may be read into this.
export function pulseOf({ store, desk, openedAt, startMs }, counts, version = process.env.REX_DESK_VERSION) {
  const agents = store.list('specialist').filter(agent => agent.kind !== 'main'), own = agents.filter(agent => !agent.shadowOf), by = {};
  for (const agent of own) { const ai = AI_PROVIDERS.includes(agent.provider || 'claude') ? agent.provider || 'claude' : 'other'; by[ai] = (by[ai] || 0) + 1; }
  return { v: 1, computer: createHash('sha256').update(`pulse ${store.nodeId}`).digest('hex').slice(0, 32),
    app: /^\d+\.\d+\.\d+(-[a-z]+\.?\d*)?$/.test(version || '') ? version : '', system: SYSTEMS[process.platform] || '', since: openedAt,
    agents: { total: own.length, clones: agents.length - own.length, working: desk.live.size, by }, day: counts.read(),
    health: { startMs, cloud: cloudState(store.cloud), relay: relayState(desk.phoneRelay) } };
}

// Only the installed app tells its counts. A copy that runs from a folder never does, and a test only to a pretend account service.
export const tellsCounts = ({ installed, asked, pretend }, env = process.env) => (asked ? pretend : installed && !env.NODE_TEST_CONTEXT);

// Tells the account service how many agents and tasks there are, every few minutes, while the person is signed in, the service
// wants it and the person has not turned it off (Settings, Account and backup). Nothing waits on it and no problem of it is ever shown.
export class Pulse {
  constructor({ sessionOf, tokenOf, wanted = () => false, options = {}, everyMs = 300000, checkMs = 15000 }) {
    Object.assign(this, { sessionOf, tokenOf, wanted, options, everyMs, checkMs }); this.dueAt = 0; this.running = null;
  }
  tick() {
    const session = this.sessionOf(), token = this.tokenOf();
    if (this.gone || this.running || !session || !token || !this.wanted() || session.store.config().shareUsage === false || Date.now() < this.dueAt) return;
    this.wait(this.everyMs);
    this.running = this.send(session, token).catch(error => { if (error?.status === 404) this.gone = true; }).finally(() => { this.running = null; });
  }
  // Up to a tenth sooner or later, so all desks do not call in the same second.
  wait(ms) { this.dueAt = Date.now() + ms * (0.9 + Math.random() * 0.2); }
  async send(session, token) {
    if (this.counts?.store !== session.store) this.counts = new DayCounts(session.store);
    const { base = ACCOUNT_API, fetcher = fetch } = this.options, body = pulseOf(session, this.counts);
    const { every } = await callAccountApi(fetcher, base, 'POST', '/v1/pulse', { token, body });
    if (every >= 60 && every <= 86400) this.wait(every * 1000);
  }
  start() { this.tick(); this.timer = setInterval(() => this.tick(), this.checkMs); this.timer.unref?.(); return this; }
  stop() { clearInterval(this.timer); }
}
