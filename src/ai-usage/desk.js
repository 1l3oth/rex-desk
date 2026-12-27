import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgentId } from '../market.js';
import { brainOf } from '../shadow-clone.js';
import { accountsHere } from './accounts.js';
import { logRoots, whoMap } from './job.js';
import { Notes } from './notes.js';
import { PriceBook } from './prices.js';
import { allTokens } from './read.js';
import { report, rowsOf } from './report.js';

const CHILD = fileURLToPath(new URL('./child.js', import.meta.url)), MINUTE = 60000;
const RANGES = { today: 0, 7: 6, 30: 29, 90: 89, all: null }, LISTS = ['agents', 'tasks', 'projects', 'models', 'accounts', 'chats'], TOP = 40;
const dayBack = (days, now) => { const date = new Date(now); date.setDate(date.getDate() - days); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const sumOf = records => records.reduce((sum, record) => sum + rowsOf(record).reduce((part, row) => part + allTokens(row), 0), 0);

// Of a day or an entry of a list only the tokens and dollars, in all and for each AI: this answer also goes to a phone.
const short = sum => ({ tokens: sum.tokens, dollars: Math.round(sum.dollars * 1e4) / 1e4, ...(sum.unpriced ? { unpriced: sum.unpriced } : {}) });
const brief = ({ by, day, id, agent, last, ...sum }) => ({ ...(day ? { day } : { id }), ...(agent === undefined ? {} : { agent, last }), ...short(sum), by: Object.fromEntries(Object.entries(by).map(([ai, part]) => [ai, short(part)])) });

function countingProcess() {
  const child = spawn(process.execPath, [CHILD], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' } });
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* it counts at the usual priority */ }
  return child;
}

// Every token of every AI: keeps the counting process going, saves its sums as one small record for each day and agent, and works out
// the report when somebody looks.
export class AiUsage {
  constructor(desk, { every = 10 * MINUTE, first = 2 * MINUTE, start = countingProcess, roots, accounts = accountsHere, fetcher = fetch, now = Date.now } = {}) {
    const directory = desk.store.directory;
    Object.assign(this, { desk, store: desk.store, every, first, startChild: start, roots, accounts, now, state: { running: false, at: '', left: 0, problems: 0 } });
    this.notes = new Notes(directory); this.file = path.join(directory, 'ai-usage.sqlite'); this.book = new PriceBook(path.join(directory, 'ai-prices.json'), { fetcher, now });
    this.keyed = new Set(); this.listener = ({ kind }) => { if (kind === 'aiday') this.kept = null; }; this.store.on('change', this.listener);
  }
  start() { this.timer = setTimeout(() => { void this.count(); this.timer = setInterval(() => void this.count(), this.every); this.timer.unref?.(); }, this.first); this.timer.unref?.(); }
  close() { this.closed = true; clearTimeout(this.timer); this.store.off('change', this.listener); this.child?.kill(); }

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
  count() { return this.running ||= this.pass().catch(() => {}).finally(() => { this.running = null; this.state.running = false; }); }
  async pass() {
    if (this.book.due()) await this.book.refresh();
    if (this.closed) return;
    this.state.running = true;
    await new Promise(resolve => {
      const child = this.child = this.startChild();
      child.on('error', resolve); child.on('exit', resolve);
      child.on('message', message => {
        if (message.days) { let taken = []; try { taken = this.closed ? [] : this.save(message.days, message.last); } catch { /* a full disk: handed over again next time */ } this.state.left = message.left || 0; if (child.connected) child.send({ taken }); }
        if (message.done) this.state = { running: false, at: new Date(this.now()).toISOString(), left: 0, problems: message.done.problems };
      });
      child.send({ file: this.file, roots: this.roots || logRoots(this.store), notes: this.notes.file, prices: this.book.file, who: whoMap(this.store) });
    });
    this.child = null;
  }
  // Whole days of this computer, saved over what was there. After a count from the very beginning (a lost counter file) a day is only
  // replaced as a whole, at the end, and only by one that is no smaller: the AIs delete their old logs, and what is gone cannot be counted again.
  save(days, last = false) {
    const node = this.store.nodeId || '', mine = this.store.list('aiday').filter(item => (item.node || '') === node), puts = [], taken = [];
    for (const day of new Set(days.map(item => item.day))) {
      const fresh = days.filter(item => item.day === day), old = mine.filter(item => item.day === day && item.by !== fresh[0].by);
      if (old.length && !last) continue;
      taken.push(...fresh.map(item => ({ day, agent: item.agent, mark: item.mark })));
      if (old.length && sumOf(old) > sumOf(fresh)) continue;
      for (const item of old) if (!fresh.some(next => next.agent === item.agentId)) this.store.delete('aiday', item.id);
      puts.push(...fresh.map(({ agent, by, rows }) => ({ kind: 'aiday', id: `${node}|${day}|${agent}`, value: { id: `${node}|${day}|${agent}`, day, agentId: agent, by, rows } })));
    }
    if (puts.length) this.store.putMany(puts);
    return taken;
  }

  // Everything the page shows, for each range at once: changing the range or the AI asks nothing again. Kept until a sum or a price changes.
  async report() {
    const today = dayBack(0, this.now());
    if (!this.kept || this.kept.today !== today || this.kept.prices !== this.book.at || this.kept.records !== this.store.list('aiday').length) {
      const records = this.store.list('aiday').map(item => ({ day: item.day, agent: item.agentId, rows: item.rows })), ranges = {}, listed = { agents: new Set(), tasks: new Set(), chats: new Set() };
      for (const [range, back] of Object.entries(RANGES)) {
        const seen = report(records, { book: this.book, from: back === null ? '' : dayBack(back, this.now()), top: TOP });
        for (const list of Object.keys(listed)) for (const { id } of seen[list]) listed[list].add(id);
        for (const chat of seen.chats) listed.agents.add(chat.agent);
        ranges[range] = { from: seen.from, active: seen.active, total: seen.total, counts: seen.counts, days: seen.days.map(brief), ...Object.fromEntries(LISTS.map(list => [list, seen[list].map(brief)])) };
      }
      this.kept = { today, prices: this.book.at, records: records.length, ranges, listed };
    }
    return { ranges: this.kept.ranges, names: this.names(this.kept.listed), accounts: await this.accounts(), prices: this.book.at ? new Date(this.book.at).toISOString() : '', state: this.state };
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
