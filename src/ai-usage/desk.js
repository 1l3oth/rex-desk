import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgentId } from '../market.js';
import { brainOf } from '../shadow-clone.js';
import { accountsHere } from './accounts.js';
import { logRoots, whoMap } from './job.js';
import { goneOf } from '../hosts.js';
import { Notes } from './notes.js';
import { PriceBook } from './prices.js';
import { allTokens } from './read.js';
import { reports, rowsOf } from './report.js';
import { fileJob } from '../before-stop.js';

const CHILD = fileURLToPath(new URL('./child.js', import.meta.url)), MINUTE = 60000;
const RANGES = { today: 0, 7: 6, 30: 29, 90: 89, all: null }, LISTS = ['agents', 'tasks', 'projects', 'models', 'accounts', 'chats'], TOP = 40;
const dayBack = (days, now) => { const date = new Date(now); date.setDate(date.getDate() - days); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const sumOf = records => records.reduce((sum, record) => sum + rowsOf(record).reduce((part, row) => part + allTokens(row), 0), 0);

// Of a day or an entry of a list only the tokens and dollars, in all and for each AI: this answer also goes to a phone.
const short = sum => ({ tokens: sum.tokens, dollars: Math.round(sum.dollars * 1e4) / 1e4, ...(sum.unpriced ? { unpriced: sum.unpriced } : {}) });
const brief = ({ by, day, id, agent, last, ...sum }) => ({ ...(day ? { day } : { id }), ...(agent === undefined ? {} : { agent, last }), ...short(sum), by: Object.fromEntries(Object.entries(by).map(([ai, part]) => [ai, short(part)])) });

function countingProcess(script) {
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' } });
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* it counts at the usual priority */ }
  return child;
}

// Every token of every AI. The logs are read only while somebody looks at the numbers, and never when the person turned counting off.
// Saves the sums as one small record for each day and agent, and works out the report from them.
export class AiUsage {
  constructor(desk, { gap = 10 * MINUTE, leaves = MINUTE, script = CHILD, start = () => countingProcess(script), roots, accounts = accountsHere, fetcher = fetch, now = Date.now } = {}) {
    const directory = desk.store.directory;
    Object.assign(this, { desk, script, store: desk.store, gap, leaves, startChild: start, roots, accounts, now, lookedAt: 0, endedAt: 0, state: { running: false, at: '', left: 0, problems: 0 } });
    this.notes = new Notes(directory); this.file = path.join(directory, 'ai-usage.sqlite'); this.book = new PriceBook(path.join(directory, 'ai-prices.json'), { fetcher, now });
    this.keyed = new Set(); this.changes = 0; this.listener = ({ kind }) => { if (kind === 'aiday') this.changes += 1; }; this.store.on('change', this.listener);
  }
  close() { this.closed = true; this.store.off('change', this.listener); this.child?.kill(); }

  get on() { return !this.store.get('accounts', 'counting')?.off; }
  /** The person's switch. Off ends a count that runs; what was counted stays. */
  switchOn(on) { this.store.put('accounts', 'counting', { id: 'counting', off: !on }); if (!on) this.stop(); }
  stop() { this.stopped = true; this.child?.kill(); }
  /** Somebody has the numbers in sight: they are counted now, unless the last count ended less than gap ago. */
  look(gap = this.gap) {
    // A test must not read the chats of whoever runs it.
    if (!this.on || (process.env.NODE_TEST_CONTEXT && !this.roots)) return;
    this.lookedAt = this.now();
    if (this.lookedAt - this.endedAt >= gap) void this.count();
  }

  of(runId, key = false) {
    let run = this.store.get('run', runId), seen = 0; if (!run) return null;
    const ai = this.desk.usesLocalModel(run) ? 'local' : run.provider || 'claude';
    while (run.parentRunId && seen++ < 5) { const parent = this.store.get('run', run.parentRunId); if (!parent) break; run = parent; }
    const task = this.desk.stepTask(run.id) || run.taskId || '';
    return { chat: run.id, agent: brainOf(this.store, run.netAgent || runAgentId(run)), task, project: (task && this.store.get('task', task)?.projectSlug) || '', ai, ...(key ? { pay: 'key' } : {}) };
  }
  turn(runId, session, key = this.keyed.has(runId)) { if (key) this.keyed.add(runId); else this.keyed.delete(runId); try { const of = this.of(runId, key); if (of) this.notes.turn(session, of); } catch { /* the report then goes by the folder of the chat */ } }
  used(runId, model, tokens) { try { const of = this.of(runId); if (of) this.notes.used({ ...of, model: model || '' }, tokens); } catch { /* one answer less in the report */ } }

  // One pass over what is new in the logs. A second call while it runs gets the same one.
  count() {
    if (this.running || !this.on) return this.running || Promise.resolve();
    this.stopped = false; this.state.running = true; this.lookedAt = this.now();
    // One that was stopped goes on at the next look.
    return this.running = fileJob('token count', () => this.pass()).catch(() => {}).finally(() => { this.running = null; this.state.running = false; this.endedAt = this.stopped ? 0 : this.now(); });
  }
  async pass() {
    if (this.book.due()) await this.book.refresh();
    if (this.closed || this.stopped) return;
    // Without its program nothing is counted; what was counted stays, and everything else goes on.
    const gone = goneOf([this.script]); if (gone.length) { this.desk.tellMissing?.(gone); return; }
    if (!await this.counted() || this.closed) return;
    // Its own database is damaged, and would be at every count from now on. Everything in it can be counted again.
    for (const end of ['', '-wal', '-shm']) rmSync(`${this.file}${end}`, { force: true, maxRetries: 3, retryDelay: 200 });
    console.error(`${new Date().toISOString()} AI usage: the counter's own file was damaged. It is made anew and the logs are counted again; what was counted before stays.`);
    await this.counted();
  }
  // Runs the counting process once, and says whether it found its database damaged.
  async counted() {
    let damaged = false;
    // The page was closed, or the widget is out of sight.
    const watch = setInterval(() => { if (this.now() - this.lookedAt > this.leaves) this.stop(); }, this.leaves / 4);
    await new Promise(resolve => {
      const child = this.child = this.startChild();
      child.on('error', resolve); child.on('exit', resolve);
      child.on('message', message => {
        if (message.days) { let taken = []; try { taken = this.closed ? [] : this.save(message.days, message.last); } catch { /* a full disk: handed over again next time */ } this.state.left = message.left || 0; if (child.connected) child.send({ taken }); }
        if (message.damaged) damaged = true;
        if (message.done) this.state = { running: false, at: new Date(this.now()).toISOString(), left: 0, problems: message.done.problems };
      });
      child.send({ file: this.file, roots: this.roots || logRoots(this.store), notes: this.notes.file, prices: this.book.file, who: whoMap(this.store) });
    });
    clearInterval(watch); this.child = null; return damaged;
  }
  // Whole days of this computer, saved over what was there. After a count from the very beginning (a lost counter file) a day is only
  // replaced as a whole, at the end, by one that is no smaller and, once the day is over, has all its agents: the AIs delete their old logs,
  // and what is gone cannot be counted again.
  save(days, last = false) {
    const node = this.store.nodeId || '', today = dayBack(0, this.now()), puts = [], taken = [];
    for (const day of new Set(days.map(item => item.day))) {
      const fresh = days.filter(item => item.day === day), old = this.saved(`${node}|${day}|`).filter(item => item.by !== fresh[0].by);
      if (old.length && !last) continue;
      taken.push(...fresh.map(item => ({ day, agent: item.agent, mark: item.mark })));
      if (old.length && (sumOf(old) > sumOf(fresh) || day < today && old.some(item => !fresh.some(next => next.agent === item.agentId)))) continue;
      for (const item of old) if (!fresh.some(next => next.agent === item.agentId)) this.store.delete('aiday', item.id);
      puts.push(...fresh.map(({ agent, by, rows }) => ({ kind: 'aiday', id: `${node}|${day}|${agent}`, value: { id: `${node}|${day}|${agent}`, day, agentId: agent, by, rows } })));
    }
    if (puts.length) this.store.putMany(puts);
    return taken;
  }

  // The day records whose id starts like this. One day at a time and never list(): all of them together are megabytes to read in one go.
  saved(start) { return this.store.rowsOf('aiday', 'SELECT value FROM records WHERE kind=? AND id >= ? AND id < ?', 'aiday', start, `${start}\uffff`).map(row => JSON.parse(row.value)); }
  *records(ids) { for (const id of ids) { const item = this.store.get('aiday', id); if (item) yield { day: item.day, agent: item.agentId, rows: item.rows }; } }

  // Everything the page shows, for each range at once: changing the range or the AI asks nothing again. Kept until a sum or a price changes.
  async report() {
    const { ranges, listed } = await this.sums();
    const { on } = this, prices = this.book.at ? new Date(this.book.at).toISOString() : '';
    return { ranges, names: this.names(listed), accounts: on ? await this.accounts() : {}, prices, state: { ...this.state, on } };
  }
  // Only the sums of every range, without names and accounts.
  async sums() {
    const ids = this.store.rowsOf('aiday', 'SELECT id FROM records WHERE kind=?', 'aiday').map(row => row.id);
    const now = { today: dayBack(0, this.now()), prices: this.book.at, changes: this.changes, records: ids.length };
    if (!this.kept || Object.keys(now).some(key => this.kept[key] !== now[key])) this.kept = await (this.making ||= this.work(ids, now).finally(() => { this.making = null; }));
    return this.kept;
  }
  async work(ids, now) {
    const from = Object.fromEntries(Object.entries(RANGES).map(([range, back]) => [range, back === null ? '' : dayBack(back, this.now())]));
    const done = await reports(this.records(ids), { book: this.book, from, top: TOP }), ranges = {}, listed = { agents: new Set(), tasks: new Set(), chats: new Set() };
    for (const [range, seen] of Object.entries(done)) {
      for (const list of Object.keys(listed)) for (const { id } of seen[list]) listed[list].add(id);
      for (const chat of seen.chats) listed.agents.add(chat.agent);
      ranges[range] = { from: seen.from, active: seen.active, total: seen.total, counts: seen.counts, days: seen.days.map(brief), ...Object.fromEntries(LISTS.map(list => [list, seen[list].map(brief)])) };
    }
    return { ...now, ranges, listed };
  }
  // The names of what the report lists, as they are now: the sums hold ids only.
  names(listed) {
    const agents = {}, tasks = {}, chats = {}, gone = new Map(this.store.list('team-task').filter(item => item.workerName).map(item => [item.workerId, item.workerName]));
    for (const id of listed.agents) if (id) agents[id] = this.store.get('specialist', id)?.name || gone.get(id) || '';
    for (const id of listed.tasks) { const task = id && this.store.get('task', id); if (task) tasks[id] = { number: task.taskNumber || '', title: task.title || '' }; }
    for (const id of listed.chats) { const run = !id.startsWith('|') && this.store.get('run', id); if (run) chats[id] = run.title || ''; }
    return { agents, tasks, chats };
  }
}
