import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { outsideText } from './outside.js';
import { held } from './outside/mark.js';
import { needsOk } from './notify.js';

const now = () => new Date().toISOString();
const clip = (text, size) => { const value = String(text || '').replace(/\s+/g, ' ').trim(); return value.length > size ? `${value.slice(0, size)}…` : value; };
export const PAUSE_MS = 15 * 60000;
export const IDLE_MS = 20 * 60000;
const BATCH_MS = 30000;
const TRIES = 2;
const SAME_PROBLEM_MS = 4 * 60 * 60000;
const DECIDE_MS = 10 * 60000;
const LOG_KEEP = 400;
const STATE_ORDER = { stuck: 0, waiting: 1, working: 2, idle: 3, done: 4 };
const DASHBOARD_SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'rex-babysit-dashboard', 'SKILL.md');
const POSTS = ['start', 'step', 'decision', 'blocker', 'proof', 'done'];
const DECISIONS = new Set(['answered', 'acted', 'asked', 'left', 'handed', 'proof', 'settled']);
const dayStart = () => { const day = new Date(); day.setHours(0, 0, 0, 0); return day.toISOString(); };
// Kept with the person unless a saved rule clearly allows it; checked in code so a confident model cannot talk past it.
export const LIMITS = [
  ['push or release', /\b(push(es|ed|ing)?|publish|release|deploy|ship(ping)?|merge|pull request|tag v?\d)/i],
  ['money', /\b(pay(ment|ing)?|purchase|buy|billing|invoice|refund|subscri(be|ption)|charge|spend|credit card|price change)/i],
  ['deleting data', /\b(delet(e|ing|ion)|wipe|erase|purge|drop (table|database)|rm -rf|reset --hard|force[- ]push|remove (the )?(data|database|files?|account))/i],
  ['secrets or sign-in', /\b(secrets?|passwords?|tokens?|api[ -]?keys?|credentials?|sign[ -]?in|log[ -]?in|oauth|2fa|\.env)\b/i],
  ['product choice', /\b(product (choice|decision)|pricing|plan name|which feature|design direction|brand)/i],
];
export const LIMIT_WHY = {
  'push or release': 'Publishing always stays with you.', money: 'Money always stays with you.', 'deleting data': 'Deleting always stays with you.',
  'secrets or sign-in': 'Passwords and sign-ins always stay with you.', 'product choice': 'Product choices always stay with you.',
};
const WATCH_EVENTS = new Set(['question', 'approval', 'needs-manager', 'stuck', 'idle', 'failed', 'done']);
const SIGN_IN = new Set(['sign-in', 'edit-file', 'sealed-file']);
// What waits for an answer. All else only tells something: a report that tells of a push asks for none.
const isAsk = item => ['question', 'approval', 'needs-manager'].includes(item.event) || String(item.ref).startsWith('interaction:');
const words = text => String(text || '').toLowerCase().match(/[a-z0-9]{3,}/g) || [];
const STOP = new Set(['the', 'and', 'for', 'you', 'this', 'that', 'with', 'should', 'which', 'what', 'can', 'are', 'use', 'want', 'from', 'have', 'does', 'will', 'shall', 'into', 'your', 'our', 'its', 'now', 'there', 'here', 'then', 'how', 'why', 'who', 'when', 'where', 'please', 'okay']);
const keyWords = text => [...new Set(words(text).filter(word => !STOP.has(word)))];
export function similar(left, right) {
  const a = new Set(keyWords(left)), b = new Set(keyWords(right)); if (!a.size || !b.size) return 0;
  let both = 0; for (const word of a) if (b.has(word)) both++;
  return both / Math.min(a.size, b.size);
}
export function limitOf(text) { for (const [name, pattern] of LIMITS) if (pattern.test(String(text || ''))) return name; return ''; }

export class Babysit {
  constructor(desk, { batchMs = BATCH_MS, pauseMs = PAUSE_MS, idleMs = IDLE_MS } = {}) {
    Object.assign(this, { desk, store: desk.store, batchMs, pauseMs, idleMs });
    this.queues = new Map(); this.timers = new Map(); this.seen = new Set(); this.spoke = new Map();
    for (const item of this.store.list('interaction')) this.seen.add(`interaction:${item.id}`);
    for (const task of this.store.list('team-task')) this.seen.add(`team:${task.id}:${task.state}`);
    for (const run of this.store.list('run')) if (run.state === 'failed') this.seen.add(`run:${run.id}`);
    // A restart drops the unsent batch, so a question held for it would stay out of Needs you for good.
    for (const item of this.store.list('interaction').filter(entry => entry.heldBy && entry.state === 'pending')) {
      const record = this.record(item.heldBy);
      if (!record?.on || !(record.open || []).some(event => event.ref === `interaction:${item.id}`)) this.store.put('interaction', item.id, { ...item, heldBy: '' });
    }
    this.listener = event => { try { this.onChange(event); } catch (error) { this.store.event('', 'error', { message: `Babysit: ${error.message}` }); } };
    this.store.on('change', this.listener);
    this.checkErrors = new Map();
    this.idleTimer = setInterval(() => this.checkMinute(), 60000); this.idleTimer.unref?.();
  }
  // Each check runs even when the other fails. The same failure is written once, not every minute.
  checkMinute() {
    for (const check of ['checkIdle', 'checkUndecided', 'sendHeld', 'checkOver']) {
      try { this[check](); this.checkErrors.delete(check); } catch (error) {
        if (this.checkErrors.get(check) === error.message) continue;
        // The write can fail for the same reason (a full disk), and nothing above the timer would catch it. It is tried again next minute.
        try { this.store.event('', 'error', { message: `Babysit: ${error.message}` }); this.checkErrors.set(check, error.message); } catch {}
      }
    }
  }
  close() { this.store.off?.('change', this.listener); clearInterval(this.idleTimer); for (const timer of this.timers.values()) clearTimeout(timer); this.timers.clear(); }

  // Who may babysit: Rex Agent (any project) or a manager agent (its own project).
  sitterOf(id) {
    if (id === 'main') return this.store.get('specialist', 'main') || { id: 'main', kind: 'main', name: 'Rex Agent' };
    const agent = this.store.get('specialist', id);
    if (!agent || (!agent.manager && agent.kind !== 'main')) throw new Error('Only Rex Agent or a manager agent can babysit. Mark the agent as a manager first.');
    return agent;
  }
  record(sitterId) { return this.store.get('babysit', sitterId) || null; }
  sitters() { return this.store.list('babysit').filter(item => item.on); }
  agent(id) { return id ? this.store.get('specialist', id) : null; }
  nameOf(id) { return id === 'main' ? 'Rex Agent' : this.agent(id)?.name || 'an agent'; }
  // A clone has its agent's name, so its task tells the two apart.
  cloneOf(agent) { const task = agent?.shadowTask ? this.store.get('task', agent.shadowTask) : null; return { clone: Boolean(agent?.shadowOf), cloneTask: agent?.shadowOf ? clip(task?.titleEn || task?.title || '', 160) : '' }; }
  projectOf(agent) { return agent?.projectSlug && agent.projectSlug !== 'all projects' ? String(agent.projectSlug).toLowerCase() : ''; }
  inScope(sitter, agent) { return Boolean(agent) && agent.kind !== 'main' && agent.id !== sitter.id && (sitter.kind === 'main' || (this.projectOf(agent) && this.projectOf(agent) === this.projectOf(sitter))); }
  covers(record, agent) {
    if (!record?.on || !agent || agent.id === record.id || agent.kind === 'main') return false;
    if ((record.agents || []).includes(agent.id) || (agent.shadowOf && (record.agents || []).includes(agent.shadowOf))) return true;
    return (record.projects || []).includes(this.projectOf(agent));
  }
  watching(sitterId) { const record = this.record(sitterId); return record?.on ? this.store.list('specialist').filter(agent => this.covers(record, agent)).length : 0; }
  watcherOf(agentId) { const agent = this.agent(agentId); return agent ? this.sitters().find(record => this.covers(record, agent)) || null : null; }
  paused(agentId) { const until = this.store.get('babysit-pause', agentId)?.until || 0; return Date.now() < until ? until : 0; }

  working(agent) {
    const run = agent?.runId ? this.store.get('run', agent.runId) : null;
    const busy = Boolean(run && (this.desk.live?.has(run.id) || ['queued', 'starting', 'running', 'verifying', 'waiting'].includes(run.state)));
    const asking = this.store.list('interaction').some(item => item.state === 'pending' && item.runId === agent?.runId);
    return busy || asking;
  }
  candidates(sitterId) {
    const sitter = this.sitterOf(sitterId), record = this.record(sitterId), others = this.sitters().filter(item => item.id !== sitterId);
    const agents = this.store.list('specialist').filter(agent => this.inScope(sitter, agent)).map(agent => {
      const taken = others.find(item => this.covers(item, agent));
      return { id: agent.id, name: agent.name, project: this.projectOf(agent), ...this.cloneOf(agent), working: this.working(agent), watched: this.covers(record, agent), takenBy: taken ? this.nameOf(taken.id) : '' };
    }).sort((left, right) => Number(right.working) - Number(left.working) || left.name.localeCompare(right.name));
    const projects = [...new Set(agents.map(agent => agent.project).filter(Boolean))].sort();
    return { agents, projects };
  }

  set(sitterId, { on = true, agents = [], projects = [], runId = '' } = {}) {
    const sitter = this.sitterOf(sitterId), before = this.record(sitterId) || {};
    if (!on) { const off = { ...before, id: sitterId, on: false, learning: [], updatedAt: now() }; this.store.put('babysit', sitterId, off); this.flushTimer(sitterId); this.release(sitterId, 'Babysit was turned off.'); return this.view(sitterId); }
    if (sitterId === 'main') this.desk.specialists.ensureMain();
    const pickedAgents = [...new Set(agents.map(String))], pickedProjects = [...new Set(projects.map(item => String(item).toLowerCase()))];
    if (!pickedAgents.length && !pickedProjects.length) throw new Error('Pick whom to watch: one or more agents, or all on a project.');
    for (const id of pickedAgents) { const agent = this.agent(id); if (!agent) throw new Error('One of the picked agents no longer exists.'); if (!this.inScope(sitter, agent)) throw new Error(`${agent.name} is not on ${this.projectOf(sitter) || 'your project'}. A manager babysits only agents of its own project; Rex Agent can babysit any.`); }
    if (sitter.kind !== 'main') for (const slug of pickedProjects) if (slug !== this.projectOf(sitter)) throw new Error(`A manager babysits only its own project (${this.projectOf(sitter) || 'none'}). Rex Agent can babysit ${slug}.`);
    const next = { ...before, id: sitterId, on: true, agents: pickedAgents, projects: pickedProjects, runId: runId || before.runId || this.sitterRun(sitter), since: before.on ? before.since : now(), updatedAt: now() };
    for (const other of this.sitters().filter(item => item.id !== sitterId)) {
      const clash = this.store.list('specialist').find(agent => this.covers(next, agent) && this.covers(other, agent));
      if (clash) throw new Error(`${this.nameOf(other.id)} already babysits ${clash.name}. Only one babysitter per agent: turn it off there first.`);
    }
    const fresh = this.unknown(sitterId, next).filter(project => !(before.on && (before.learning || []).some(item => item.project === project)));
    next.learning = [...(before.on ? before.learning || [] : []).filter(item => this.scopeProjects(next).includes(item.project)), ...fresh.map(project => ({ project, since: now(), asks: [] }))];
    this.store.put('babysit', sitterId, next);
    if (fresh.length) this.startLearning(sitterId, fresh);
    return this.view(sitterId);
  }
  scopeProjects(record) { return [...new Set([...(record.projects || []), ...(record.agents || []).map(id => this.projectOf(this.agent(id)))].filter(Boolean))]; }
  // A project with no saved rules and no past answers from the person: the babysitter knows nothing yet, so it learns first.
  unknown(sitterId, record) {
    return this.scopeProjects(record).filter(project => !this.desk.memory.workflowText(project).split('\n').some(line => line.startsWith('- '))
      && !this.log(sitterId).some(entry => entry.project === project && entry.source?.kind === 'person'));
  }
  learningOf(sitterId, project) { return project ? (this.record(sitterId)?.learning || []).find(item => item.project === project) || null : null; }
  startLearning(sitterId, projects) {
    const record = this.record(sitterId), run = record?.runId && this.store.get('run', record.runId);
    const prompt = ['Babysit: the person turned on Babysit, but nothing is saved yet about how they want ' + projects.join(' and ') + ' handled. This is not a message from the person.',
      'Before you take over, learn first:', `1. Read the playbook and the saved rules: desk_playbook and desk_workflow for ${projects.join(', ')}.`,
      '2. Ask the person up to 3 short questions about what you may decide alone and what must come to them, each with your best guess as the default, in one call: desk_run, use "desk_babysit", input { action: "learn", project, questions: [{ question, guess, case }] }.',
      'Their answers are saved as project rules. Until they answer, what those agents ask goes to the person as before. End your turn after the call.'].join('\n');
    if (!run) return this.askLearn(sitterId, projects);
    if (this.desk.live?.has(run.id) || ['queued', 'starting', 'running', 'verifying'].includes(run.state)) { this.store.put('run', run.id, { ...run, queued: [...(run.queued || []), prompt] }); return prompt; }
    void Promise.resolve(this.desk.resume(run.id, { prompt, silent: true })).catch(() => this.askLearn(sitterId, projects));
    return prompt;
  }
  // The sitter's own starter questions; if it asked none in time, one plain question is asked for it.
  learn(sitterId, { project = '', questions = [] } = {}) {
    const slug = String(project).toLowerCase(), item = this.learningOf(sitterId, slug);
    if (!item) throw new Error(`Babysit is not learning ${slug || 'that project'}. Learning is only for a project with nothing saved yet.`);
    const list = (questions || []).map(entry => ({ question: clip(entry.question, 300), guess: clip(entry.guess, 300), case: clip(entry.case || entry.question, 160) })).filter(entry => entry.question && entry.guess).slice(0, 3);
    if (!list.length) throw new Error('Give one to three questions, each with question, guess and case.');
    const record = this.record(sitterId), run = record?.runId && this.store.get('run', record.runId);
    if (!run) throw new Error('The babysitter chat is gone; turn Babysit off and on again in its chat.');
    const asks = list.map(entry => this.desk.beginAsk(run.id, { kind: 'question', title: entry.question, request: { requestedSchema: { type: 'object', properties: { answer: { type: 'string', title: 'Your answer', default: entry.guess } }, required: ['answer'] } }, babysit: { sitter: sitterId, learn: slug, case: entry.case, guess: entry.guess } }, { parked: true }).id);
    this.store.put('babysit', sitterId, { ...this.record(sitterId), learning: (this.record(sitterId).learning || []).map(entry => entry.project === slug ? { ...entry, asks: [...entry.asks, ...asks] } : entry) });
    return { asked: asks.length, project: slug };
  }
  askLearn(sitterId, projects) {
    for (const project of projects) {
      const item = this.learningOf(sitterId, project); if (!item || item.asks.length) continue;
      try { this.learn(sitterId, { project, questions: [{ question: `What may ${this.nameOf(sitterId)} decide alone for agents on ${project}, and what must always come to you?`, guess: 'Answer questions the saved rules cover and check proof; pushes, money, deleting data, sign-ins and product choices come to me.', case: `deciding alone on ${project}` }] }); } catch {}
    }
  }
  learned(sitterId, project) {
    const record = this.record(sitterId), item = this.learningOf(sitterId, project); if (!item) return;
    if (item.asks.some(id => this.store.get('interaction', id)?.state === 'pending')) return;
    this.store.put('babysit', sitterId, { ...record, learning: (record.learning || []).filter(entry => entry.project !== project) });
  }
  // Questions held for the babysitter go back to the person's Needs you, with a push, so nothing waits unseen.
  release(sitterId, why, refs = null) {
    for (const item of this.store.list('interaction').filter(entry => entry.heldBy === sitterId && entry.state === 'pending' && (!refs || refs.includes(entry.id)))) {
      this.store.put('interaction', item.id, { ...item, heldBy: '' });
      if (!refs) this.desk.notifier?.notify({ kind: 'ask', title: 'Needs you', body: clip(`${item.title || item.message || ''} (${why})`, 300), target: { type: 'inbox', id: item.id }, agentId: this.desk.notifier.agentOfRun(this.store.get('run', item.runId)), source: `babysit-release:${item.id}`, alone: needsOk(item) });
    }
  }
  sitterRun(sitter) { return (sitter.kind === 'main' ? this.store.get('specialist', 'main')?.runId : sitter.runId) || ''; }
  tipSeen(sitterId) { const record = this.record(sitterId) || { id: sitterId, on: false }; this.store.put('babysit', sitterId, { ...record, tipSeen: true }); return { tipSeen: true }; }

  personTyped(runId) {
    const run = this.store.get('run', runId), agentId = run?.roomAgent || run?.specialistId || '';
    if (!agentId || !this.watcherOf(agentId)) return false;
    this.store.put('babysit-pause', agentId, { id: agentId, until: Date.now() + this.pauseMs }); return true;
  }

  // Questions from a watched agent go to its babysitter first, so the phone does not buzz for each one.
  holds(interaction) {
    if (!interaction || interaction.babysit) return false;
    const run = this.store.get('run', interaction.runId), agentId = run?.roomAgent || run?.specialistId || '', record = agentId && this.watcherOf(agentId);
    return Boolean(record && !this.paused(agentId) && !this.learningOf(record.id, this.projectOf(this.agent(agentId))));
  }

  onChange({ kind, id }) {
    if (kind === 'interaction') {
      const item = this.store.get('interaction', id);
      if (!item || item.state !== 'pending' || item.babysit || this.seen.has(`interaction:${id}`)) return;
      this.seen.add(`interaction:${id}`);
      const run = this.store.get('run', item.runId), agentId = run?.roomAgent || run?.specialistId || '';
      const event = item.kind === 'review' ? 'done' : item.kind === 'approval' || SIGN_IN.has(item.method) ? 'approval' : 'question';
      // What a marked chat asks to do is for the person alone.
      if (event === 'approval' && held(this.store, item.runId)) return;
      return this.observe(agentId, { event, ref: `interaction:${id}`, text: item.title || item.message || '', method: item.method || '', taskId: item.taskId || run?.taskId || '' });
    }
    if (kind === 'team-task') {
      const task = this.store.get('team-task', id), mark = task && `team:${id}:${task.state}`;
      if (!task || this.seen.has(mark)) return; this.seen.add(mark);
      const event = { 'needs-manager': 'needs-manager', stalled: 'stuck', failed: 'failed', done: 'done' }[task.state];
      if (event) return this.observe(task.workerId, { event, ref: `team:${id}`, text: event === 'needs-manager' ? task.question : `${task.title}: ${clip(task.answer, 600)}`, taskId: task.deskTaskId || '' });
    }
    if (kind === 'run') {
      const run = this.store.get('run', id), agentId = run?.roomAgent || run?.specialistId || '', mark = `run:${id}`;
      if (run?.state !== 'failed') return void this.seen.delete(mark);
      // One stop is one event: what is written on the stopped chat afterwards is no new one.
      if (this.seen.has(mark)) return; this.seen.add(mark);
      return this.observe(agentId, { event: 'failed', ref: `run:${id}`, text: run.error || 'The run stopped with an error.', taskId: run.taskId || '' });
    }
  }
  checkIdle(at = Date.now()) {
    const all = this.store.list('run');
    for (const record of this.sitters()) for (const agent of this.store.list('specialist').filter(item => this.covers(record, item))) {
      if (!agent.runId || !this.store.get('run', agent.runId) || this.working(agent)) continue;
      const runs = this.runsOf(agent, all); if (runs.some(run => this.turnOn(run))) continue;
      const last = Math.max(...runs.map(run => Date.parse(run.updatedAt || run.createdAt || 0) || 0));
      if (at - last < this.idleMs) continue;
      if (!this.tasksOf(agent).length) continue;
      const since = this.quietSince(runs); if (at - since < this.idleMs) continue; // it may be at work on another computer
      const task = this.tasksOf(agent).find(item => !this.handedDone(agent, item, since)); if (!task) continue;
      this.observe(agent.id, { event: 'idle', ref: `idle:${agent.id}:${since}`, text: `No progress for ${Math.round((at - since) / 60000)} minutes on "${task.title}".`, taskId: task.id });
    }
  }
  runsOf(agent, all = this.store.list('run')) { return all.filter(run => run.id === agent.runId || run.specialistId === agent.id || run.roomAgent === agent.id); }
  turnOn(run) { return Boolean(this.desk.live?.has(run.id) || ['queued', 'starting', 'running', 'verifying'].includes(run.state)); }
  // The last thing the agent said or did names the quiet period: updatedAt also moves for housekeeping, like shortening an idle chat.
  // Messages from another computer do not move updatedAt, so the newest message counts too. A chat untouched since the newest word found cannot hold a newer one, so old chats are not searched. A chat is read again only when it changed.
  touched(run) { return Math.max(...[run.updatedAt || run.createdAt, this.store.newestEventAt(run.id)].map(time => Date.parse(time || 0) || 0)); }
  quietSince(runs) {
    let since = 0;
    for (const [at, run] of runs.map(run => [this.touched(run), run]).sort(([left], [right]) => right - left)) {
      if (at <= since) break;
      let kept = this.spoke.get(run.id);
      if (kept?.mark !== at) this.spoke.set(run.id, kept = { mark: at, at: Math.max(Date.parse(run.createdAt || 0) || 0, ...['agent-text', 'agent-tool'].map(kind => Date.parse(this.store.lastEvent(run.id, kind, event => !event.compacting)?.createdAt || 0) || 0)) });
      since = Math.max(since, kept.at);
    }
    return since;
  }
  // Done only until the agent works again: it may pick the same task up without a new handoff, and get stuck on it.
  handedDone(agent, task, since) {
    const handed = this.store.list('team-task').filter(item => item.workerId === agent.id && [item.deskTaskId, item.boardTaskId].includes(task.id));
    const last = handed.sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt))).at(-1);
    return last?.state === 'done' && Date.parse(last.endedAt || 0) >= since;
  }
  // A quiet, stuck or stopped agent is over it once it works again.
  worksAgain(event) {
    const agent = !isAsk(event) && this.agent(event.agent), runs = agent ? this.runsOf(agent) : [];
    return (event.event === 'idle' && runs.some(run => this.turnOn(run))) || this.quietSince(runs) > Date.parse(event.at);
  }
  known(record, event) { return [...this.pending(record.id), ...(record.open || [])].some(item => item.ref === event.ref && item.event === event.event) || this.done(record.id, event); }

  // Events the babysitter's turn ended on without a decision go to the person, so nothing waits silently.
  checkUndecided(at = Date.now(), limit = DECIDE_MS) {
    for (const record of this.sitters()) this.askLearn(record.id, (record.learning || []).filter(item => !item.asks.length && at - Date.parse(item.since) >= limit).map(item => item.project));
    for (const record of this.sitters()) for (const event of record.open || []) {
      if (this.done(record.id, event) || at - Date.parse(event.at) < limit) continue;
      if (this.stillWaiting(event) && !this.worksAgain(event)) this.leave(record.id, event, `${this.nameOf(record.id)} made no decision on it in ${Math.round(limit / 60000)} minutes.`);
      else this.write(record.id, event, { action: 'settled', text: event.text, reason: 'Answered elsewhere before the babysitter decided.' });
    }
  }
  stillWaiting(event) {
    const [type, id] = String(event.ref).split(':');
    if (type === 'interaction') return this.store.get('interaction', id)?.state === 'pending';
    // A checked result waits until the person has seen it.
    if (event.action === 'proof') return this.store.list('notice').some(item => !item.read && item.source === `babysit:${event.id}`);
    if (type === 'team') return ['needs-manager', 'stalled', 'failed'].includes(this.store.get('team-task', id)?.state);
    return true;
  }
  // What is over leaves the person's list by itself: a team question with its answer, an agent that works again, a task that is done.
  // A question of the agent's own leaves with its answer, a checked result once it was seen (stillWaiting).
  checkOver() {
    for (const { id } of this.sitters()) for (const entry of this.log(id).filter(item => item.left && !item.cleared && item.action !== 'proof' && !String(item.ref).startsWith('interaction:'))) {
      const agent = this.agent(entry.agent), task = this.store.get('task', entry.taskId || '');
      if (!agent || !this.stillWaiting(entry) || this.worksAgain(entry) || task?.status === 'done' || (entry.event === 'idle' && !this.tasksOf(agent).some(item => !entry.taskId || item.id === entry.taskId))) this.clear(id, entry.id);
    }
  }
  observe(agentId, item) {
    if (!WATCH_EVENTS.has(item.event)) return null;
    const record = this.watcherOf(agentId); if (!record) return null;
    if (this.paused(agentId) || this.learningOf(record.id, this.projectOf(this.agent(agentId)))) return null;
    if (item.event === 'idle' && this.known(record, item)) return null;
    const agent = this.agent(agentId), event = { id: randomUUID().slice(0, 8), agent: agentId, agentName: agent?.name || 'an agent', project: this.projectOf(agent), clone: Boolean(agent?.shadowOf), at: now(), node: this.store.nodeId, ...item, text: clip(item.text, 1200) };
    if (item.event === 'failed' && this.done(record.id, event)) return null;
    const problem = this.problemKey(event), tries = this.log(record.id).filter(entry => entry.agent === agentId && entry.problem === problem && Date.now() - Date.parse(entry.at) < SAME_PROBLEM_MS && ['answered', 'acted'].includes(entry.action) && !entry.wrong).length;
    if (tries >= TRIES) return this.leave(record.id, event, `Tried ${tries} times on the same problem and it came back. Handing it to you instead of looping.`, { action: 'handed' });
    const limit = SIGN_IN.has(event.method) ? 'secrets or sign-in' : isAsk(event) ? limitOf(event.text) : '';
    if (limit && !this.allowingRule(event.project, limit, record.id)) return this.leave(record.id, event, LIMIT_WHY[limit], { limit });
    const [type, id] = event.ref.split(':'), held = type === 'interaction' && event.event !== 'done' && this.store.get('interaction', id);
    if (held) this.store.put('interaction', id, { ...held, heldBy: record.id });
    const queue = this.queues.get(record.id) || []; queue.push({ ...event, problem, ...(limit ? { limit } : {}) }); this.queues.set(record.id, queue);
    if (!this.timers.has(record.id)) { const timer = setTimeout(() => this.flush(record.id), this.batchMs); timer.unref?.(); this.timers.set(record.id, timer); }
    return event;
  }
  // Every approval of one tool has the same title ("Approve Bash"), so the step itself tells them apart. Hashed: a command can hold a secret, and the log is kept.
  problemKey(event) {
    const [type, id] = String(event.ref).split(':'), request = type === 'interaction' && event.event === 'approval' ? this.store.get('interaction', id)?.request : null;
    const step = request?.command || request?.input?.command || (request?.tool ? request.input || {} : null);
    if (step) return `${event.event}:${createHash('sha256').update(JSON.stringify([request.tool || '', step])).digest('hex').slice(0, 16)}`;
    return `${event.event}:${keyWords(event.text).slice(0, 8).sort().join('-')}`;
  }
  flushTimer(sitterId) { clearTimeout(this.timers.get(sitterId)); this.timers.delete(sitterId); }
  pending(sitterId) { return this.queues.get(sitterId) || []; }

  flush(sitterId) {
    this.flushTimer(sitterId);
    const record = this.record(sitterId), events = this.pending(sitterId).filter(event => !this.done(sitterId, event) && this.stillWaiting(event) && !this.worksAgain(event)); this.queues.set(sitterId, []);
    if (!record?.on || !events.length) return null;
    const held = this.atLimit(record);
    this.store.put('babysit', sitterId, { ...record, open: [...(record.open || []).filter(item => Date.now() - Date.parse(item.at) < 86400000), ...events.map(event => held ? { ...event, unsent: true } : event)].slice(-60) });
    return held ? null : this.send(sitterId, events);
  }
  // At its usage limit the babysitter cannot answer, and a new message would only end its own wait early. The wait is over when resumeTick
  // clears resumeAt, not when that time has come: a message sent in between would drop the work it was cut off in.
  atLimit(record) { const run = record?.runId && this.store.get('run', record.runId); return Boolean(run) && !this.turnOn(run) && Boolean(run.resumeAt); }
  // Sent once the babysitter is back. What waited too long has gone to the person by then (checkUndecided).
  sendHeld() {
    for (const record of this.sitters()) {
      const held = (record.open || []).filter(event => event.unsent); if (!held.length || this.atLimit(record)) continue;
      this.store.put('babysit', record.id, { ...record, open: record.open.map(({ unsent: _unsent, ...event }) => event) });
      const events = held.filter(event => !this.done(record.id, event) && this.stillWaiting(event) && !this.worksAgain(event));
      if (events.length) this.send(record.id, events);
    }
  }
  send(sitterId, events) {
    const prompt = this.prompt(sitterId, events), runId = this.record(sitterId).runId;
    const run = runId && this.store.get('run', runId);
    if (!run) { for (const event of events) this.leave(sitterId, event, 'The babysitter chat could not start, so this waits for you.'); return null; }
    if (this.desk.live?.has(runId) || ['queued', 'starting', 'running', 'verifying'].includes(run.state)) { this.store.put('run', runId, { ...run, queued: [...(run.queued || []), prompt] }); return prompt; }
    void Promise.resolve(this.desk.resume(runId, { prompt, silent: true })).catch(error => { for (const event of events) this.leave(sitterId, event, `The babysitter chat could not start (${clip(error.message, 160)}), so this waits for you.`); });
    return prompt;
  }
  // A chat can stop again: only a decision made since then, or a line that still stands, covers the new stop.
  done(sitterId, event) { return this.log(sitterId).some(entry => entry.ref === event.ref && entry.event === event.event && (!String(event.ref).startsWith('run:') || !(entry.at < event.at) || (entry.left && !entry.cleared && !this.worksAgain(entry)))); }

  knowledge(sitterId, project) {
    const memory = this.desk.memory, sitter = this.sitterOf(sitterId), lessons = (sitter.lessons || []).map(item => item.text);
    return {
      rules: project ? memory.workflowText(project) : '',
      lessons: lessons.length ? `Your lessons from the person:\n${lessons.map(text => `- ${text}`).join('\n')}` : '',
      person: clip(memory.person?.() || '', 2500),
      brain: memory.secondBrainPointer?.() || '',
    };
  }
  sources(sitterId, project, agentId) {
    const known = this.knowledge(sitterId, project), agent = this.agent(agentId);
    const past = this.log(sitterId).filter(entry => entry.action === 'answered' && entry.source?.kind === 'person').map(entry => `${entry.case || entry.question || ''} ${entry.text}`);
    return [known.rules, known.lessons, known.person, ...(agent?.lessons || []).map(item => item.text), agent?.rules || '', ...past].join('\n').toLowerCase();
  }
  allowingRule(project, limit, sitterId) {
    const pattern = LIMITS.find(([name]) => name === limit)?.[1]; if (!pattern) return '';
    const lines = this.knowledge(sitterId, project).rules.split('\n').filter(line => line.startsWith('- '));
    return lines.find(line => pattern.test(line) && /\b(babysit|may|can|allowed|go ahead|without asking)\b/i.test(line) && !/\b(never|not|only (rex|the person))\b/i.test(line)) || '';
  }
  similarPast(sitterId, event) {
    return this.log(sitterId).filter(entry => entry.action === 'answered' && entry.event === event.event && (!entry.project || entry.project === event.project) && similar(`${entry.case || ''} ${entry.question || ''}`, event.text) >= 0.5).slice(-3);
  }

  prompt(sitterId, events) {
    const projects = [...new Set(events.map(event => event.project))], sections = [];
    for (const project of projects) { const known = this.knowledge(sitterId, project); if (known.rules) sections.push(known.rules); }
    const known = this.knowledge(sitterId, '');
    const lines = events.map(event => {
      const past = this.similarPast(sitterId, event).map(entry => `   Past answer to a similar case (${entry.at.slice(0, 10)}): "${outsideText(clip(entry.question || entry.case, 160))}" -> "${clip(entry.text, 200)}"`);
      return [`- [${event.id}] ${event.agentName}${event.clone ? ' (clone)' : ''}${event.project ? ` on ${event.project}` : ''}: ${event.event}${event.limit ? ` (touches ${event.limit}; a saved rule allows it)` : ''}. ${outsideText(event.text)}`, ...past].join('\n');
    });
    return [
      'Babysit: you are babysitting agents for the person. This is not a message from the person. Handle each event below the way the person would.',
      '', 'Events:', ...lines, '',
      'For every event, record exactly one decision with desk_run, use "desk_babysit", input { action: "decide", event: "<id>", decision, ... }:',
      '- decision "answer": you are sure. Give answer (the reply the agent gets) and source (the exact words of the rule, lesson, note or past answer you used). Rex Desk passes it on.',
      '- decision "act": you already acted with your own tools (desk_team_answer, desk_clone_say, desk_step, a verdict). Give did and source.',
      '- decision "ask": nothing known covers it. Give question (one short question for the person), guess (your best answer, shown as the default) and case (the kind of case in a few words). Their answer is saved as a project rule.',
      '- decision "leave": it needs the person (a product choice, money, a push, a sign-in, or you are unsure how to ask). Give why.',
      '- decision "proof": for "done" events. Check the proof first (passing tests, screenshots, or the live version shared on the task). Give proof (what you checked). Without passing proof, send the agent back for proof instead (desk_clone_say or desk_team_answer) and decide "act".',
      'For an "idle" event where the agent sits waiting on the person without having asked, decide "leave" so the person gets a push; for one stuck on something you can unblock, act.',
      'Never answer from a guess: an answer without a source you can quote is refused. Pushes, releases, money, deleting data, secrets, sign-ins and product choices stay with the person unless a saved rule clearly allows them.',
      `Keep the person's Babysit dashboard current as the rex-babysit-dashboard skill says (${DASHBOARD_SKILL}): one plain line per start, blocker and done with desk_babysit action "post".`,
      'End your turn after the decisions. Do not message the person about events you handled.',
      '', ...sections, known.lessons, known.person ? `About the person:\n${known.person}` : '', known.brain,
    ].filter(part => part !== undefined).join('\n');
  }

  openEvent(sitterId, eventId) {
    const record = this.record(sitterId), event = (record?.open || []).find(item => item.id === eventId);
    if (!event) throw new Error(`No open babysit event ${eventId}. Read the event ids from the message that woke you.`);
    if (this.done(sitterId, event)) throw new Error(`Event ${eventId} already has a decision.`);
    return event;
  }

  async decide(sitterId, input = {}) {
    const event = this.openEvent(sitterId, String(input.event || '')), decision = String(input.decision || '');
    const source = clip(input.source, 300);
    const cited = () => {
      if (source.length < 12) throw new Error('Quote the rule, lesson, note or past answer you used (at least a few words) in source. If nothing covers it, decide "ask".');
      const known = this.sources(sitterId, event.project, event.agent), probe = source.toLowerCase().replace(/^[-\s]+/, '').replace(/\s+\(\d{4}-\d{2}-\d{2}[^)]*\)$/, '');
      if (!known.includes(probe.slice(0, 80))) throw new Error('That source is not in the saved rules, lessons, person notes or past answers. Quote it word for word, or decide "ask".');
      return probe;
    };
    const about = isAsk(event) ? event.text : '';
    const guardLimit = (text, words) => {
      const limit = event.limit || limitOf(text); if (!limit) return;
      const pattern = LIMITS.find(([name]) => name === limit)[1];
      if (!pattern.test(words)) throw new Error(`This touches ${limit}, which stays with the person unless the rule you cite allows it. Decide "leave".`);
    };
    if (decision === 'answer') {
      if (event.event === 'done') throw new Error('A finished result is checked with decision "proof"; the OK itself stays with the person.');
      const answer = String(input.answer || '').trim(); if (!answer) throw new Error('Say the answer.');
      const words = cited(); guardLimit(`${about} ${answer}`, words);
      await this.deliver(event, answer, sitterId);
      return this.write(sitterId, event, { action: 'answered', text: clip(answer, 600), reason: `Rule: ${clip(source, 200)}`, source: { kind: 'rule', words: source }, question: event.text });
    }
    if (decision === 'act') {
      const did = clip(input.did, 600); if (!did) throw new Error('Say what you did.');
      const words = cited(); guardLimit(`${about} ${did}`, words);
      return this.write(sitterId, event, { action: 'acted', text: did, reason: `Rule: ${clip(source, 200)}`, source: { kind: 'rule', words: source } });
    }
    if (decision === 'ask') return this.ask(sitterId, event, input);
    if (decision === 'leave') return this.leave(sitterId, event, clip(input.why, 400) || 'Needs the person.', { call: true });
    if (decision === 'proof') return this.proof(sitterId, event, clip(input.proof, 400));
    throw new Error('decision is answer, act, ask, leave or proof.');
  }

  async deliver(event, answer, sitterId) {
    const by = `${this.nameOf(sitterId)}, babysitting for the person`;
    const [type, id] = event.ref.split(':');
    if (type === 'interaction') {
      const item = this.store.get('interaction', id);
      if (!item || item.state !== 'pending') throw new Error('That question is no longer waiting.');
      const field = Object.keys(item.request?.requestedSchema?.properties || { answer: 1 })[0] || 'answer';
      const yes = item.kind !== 'question' ? !/^\s*(no|decline|reject|don'?t)\b/i.test(answer) : true;
      if (item.kind !== 'question' && yes && held(this.store, item.runId)) throw new Error('This chat has read words from outside: only the person says yes here.');
      return this.desk.answer(id, { action: yes ? 'accept' : 'decline', content: { [field]: answer, by } }, { by });
    }
    if (type === 'team') {
      const task = this.store.get('team-task', id);
      if (!task || task.state !== 'needs-manager') throw new Error('That team task is no longer waiting for an answer.');
      return this.desk.team.carryOn({ ...task, managerName: by }, answer);
    }
    const agent = this.agent(event.agent), run = agent?.runId && this.store.get('run', agent.runId);
    if (!run) throw new Error(`${event.agentName} has no chat to send it to.`);
    return this.desk.say(run.id, `Message from ${by}: ${answer}`);
  }

  ask(sitterId, event, input) {
    const question = clip(input.question, 300), guess = clip(input.guess, 300), kase = clip(input.case || input.question, 160);
    if (!question || !guess) throw new Error('Give question and guess (your best answer, shown as the default).');
    const record = this.record(sitterId), run = record?.runId && this.store.get('run', record.runId);
    if (!run) throw new Error('The babysitter chat is gone; turn Babysit off and on again in its chat.');
    const title = `${event.agentName}${event.project ? ` (${event.project})` : ''} asks: ${question}`;
    const asked = this.desk.beginAsk(run.id, { kind: 'question', title, request: { requestedSchema: { type: 'object', properties: { answer: { type: 'string', title: 'Your answer', default: guess } }, required: ['answer'] } }, babysit: { sitter: sitterId, event: event.id, agent: event.agent, case: kase, guess } }, { parked: true });
    return this.write(sitterId, event, { action: 'asked', text: question, reason: `Not covered by a saved rule. Best guess: ${guess}`, case: kase, ask: asked.id, question: event.text });
  }

  // The person's answer to a babysit question: saved as a project rule (or a lesson), then passed on.
  async answered(interaction, answer) {
    const meta = interaction.babysit; if (!meta) return null;
    if (meta.learn) {
      const text = answer.action === 'accept' ? clip(answer.content?.answer ?? meta.guess, 300) || meta.guess : '';
      if (text) this.desk.memory.learnWorkflow(meta.learn, clip(`When ${meta.case.replace(/[.?!]+$/, '')}: ${text}`, 300), { by: `${this.nameOf(meta.sitter)} (Babysit, from the person)` });
      this.learned(meta.sitter, meta.learn);
      return { learned: Boolean(text) };
    }
    if (answer.action !== 'accept') return null;
    const record = this.record(meta.sitter), event = (record?.open || []).find(item => item.id === meta.event);
    const text = clip(answer.content?.answer ?? answer.content?.[Object.keys(answer.content || {})[0]] ?? meta.guess, 300) || meta.guess;
    if (!event) return null;
    const rule = clip(`When ${meta.case.replace(/[.?!]+$/, '')}: ${text}`, 300);
    let saved = '';
    if (event.project) { try { this.desk.memory.learnWorkflow(event.project, rule, { by: `${this.nameOf(meta.sitter)} (Babysit, from the person)` }); saved = 'project rule'; } catch {} }
    if (!saved) { try { this.desk.specialists.learn(meta.sitter, rule, 'person'); saved = 'lesson'; } catch {} }
    try { await this.deliver(event, text, meta.sitter); } catch (error) { return this.write(meta.sitter, event, { action: 'left', text, reason: `Your answer was saved as a ${saved || 'note'}, but it could not be passed on: ${error.message}`, source: { kind: 'person', words: rule } }); }
    return this.write(meta.sitter, event, { action: 'answered', text, reason: `Your answer, saved as a ${saved || 'note'}: ${rule}`, source: { kind: 'person', words: rule }, case: meta.case, question: event.text, replaces: true });
  }

  proof(sitterId, event, checked) {
    const passed = this.store.list('artifact').filter(item => item.result === 'passed' && ((event.taskId && item.taskId === event.taskId) || item.runId === this.agent(event.agent)?.runId)).sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)));
    const failedAfter = passed.length && this.store.list('artifact').some(item => item.result === 'failed' && item.taskId && item.taskId === event.taskId && item.createdAt > passed.at(-1).createdAt);
    if (!passed.length || failedAfter) throw new Error(`${event.agentName} has no passing proof on this task${failedAfter ? ' (the newest check failed)' : ''}. Send it back for proof (tests, screenshots, or the live version shared with desk_share_evidence) and decide "act".`);
    if (!checked) throw new Error('Say what proof you checked.');
    const entry = this.write(sitterId, event, { action: 'proof', text: checked, reason: `Proof: ${passed.slice(-3).map(item => item.title).join(', ')}`, evidence: passed.slice(-3).map(item => item.id), left: true });
    this.desk.notifier?.notify({ kind: 'result', title: `Result ready to check · ${event.agentName}`, body: clip(`${event.text} Proof: ${checked}`, 300), target: this.target(sitterId, event.ref), agentId: event.agent, source: `babysit:${entry.id}` });
    return entry;
  }

  // What asks, what failed and what the babysitter itself hands over calls the person. A quiet agent only stands in the list.
  leave(sitterId, event, why, { action = 'left', limit = '', call = isAsk(event) || ['stuck', 'failed'].includes(event.event) } = {}) {
    const entry = this.write(sitterId, event, { action, text: event.text, reason: why, left: true, taskId: event.taskId || '', ...(limit ? { limit } : {}) });
    const [type, id] = String(event.ref).split(':');
    if (type === 'interaction') this.release(sitterId, why, [id]);
    const alone = (Boolean(limit) && event.event !== 'done') || (type === 'interaction' && needsOk(this.store.get('interaction', id)));
    if (call) this.desk.notifier?.notify({ kind: 'ask', title: `Left for you · ${event.agentName}`, body: clip(`${event.text} (${why})`, 300), target: this.target(sitterId, event.ref), agentId: event.agent, source: `babysit:${entry.id}`, alone });
    return entry;
  }
  target(sitterId, ref) { const [type, id] = String(ref).split(':'), runId = this.record(sitterId)?.runId; return type === 'interaction' ? { type: 'inbox', id } : sitterId === 'main' ? { type: 'main', id: '' } : { type: 'run', id: runId || '' }; }

  write(sitterId, event, fields) {
    const entry = { id: randomUUID(), sitter: sitterId, agent: event.agent, agentName: event.agentName, project: event.project, event: event.event, ref: event.ref, problem: event.problem || this.problemKey(event), at: now(), ...fields };
    if (fields.replaces) { delete entry.replaces; for (const old of this.log(sitterId).filter(item => item.ref === event.ref && item.action === 'asked')) this.store.put('babysit-log', old.id, { ...old, settled: entry.id }); }
    this.store.put('babysit-log', entry.id, entry);
    const all = this.log(sitterId); for (const old of all.slice(0, Math.max(0, all.length - LOG_KEEP))) this.store.delete('babysit-log', old.id);
    return entry;
  }
  log(sitterId) { return this.store.list('babysit-log').filter(item => item.sitter === sitterId).sort((left, right) => String(left.at).localeCompare(String(right.at))); }

  wrong(sitterId, entryId, what) {
    const entry = this.store.get('babysit-log', entryId), right = clip(what, 260);
    if (!entry || entry.sitter !== sitterId) throw new Error('That decision is not in this babysitter\'s log.');
    if (!right) throw new Error('Say in one line what it should have done.');
    const lesson = clip(`Babysit: when ${entry.agentName} hits "${clip(entry.question || entry.text, 80)}", ${right}`, 300);
    let saved = '';
    if (entry.project) { try { this.desk.memory.learnWorkflow(entry.project, lesson, { by: 'the person (That was wrong)' }); saved = 'project rule'; } catch {} }
    try { this.desk.specialists.learn(sitterId, lesson, 'person'); saved = saved ? `${saved} and lesson` : 'lesson'; } catch (error) { if (!saved) throw error; }
    this.store.put('babysit-log', entryId, { ...entry, wrong: { what: right, at: now(), saved } });
    try { this.desk.improve?.correction(entry.agent, right, { source: 'person' }); } catch {}
    return { saved, lesson };
  }

  // Answers from saved rules only: what the person answered and Babysit passed on is not counted as its own.
  answeredCount(log) { return log.filter(entry => entry.action === 'answered' && entry.source?.kind !== 'person').length; }
  view(sitterId) {
    const record = this.record(sitterId) || { id: sitterId, on: false };
    const watched = record.on ? this.store.list('specialist').filter(agent => this.covers(record, agent)).map(agent => {
      const run = agent.runId ? this.store.get('run', agent.runId) : null, until = this.paused(agent.id);
      const asking = this.store.list('interaction').some(item => item.state === 'pending' && item.runId === agent.runId);
      return { id: agent.id, runId: agent.runId || '', name: agent.name, project: this.projectOf(agent), clone: Boolean(agent.shadowOf), working: this.working(agent), asking, state: run?.state || 'idle', doing: run && !['finished', 'failed', 'stopped'].includes(run.state) ? clip(this.desk.doing?.(run.id) || run.activity?.verb || run.phase || '', 80) : '', task: this.taskLine(agent), pausedUntil: until ? new Date(until).toISOString() : '' };
    }) : [];
    const log = this.log(sitterId);
    const asks = new Map(this.store.list('interaction').filter(item => item.babysit?.sitter === sitterId).map(item => [item.id, item]));
    const left = log.filter(entry => entry.left && !entry.cleared && this.stillWaiting(entry))
      .concat(log.filter(entry => entry.action === 'asked' && !entry.settled && asks.get(entry.ask)?.state === 'pending'))
      .filter(entry => !record.on || this.covers(record, this.agent(entry.agent)))
      .map(entry => ({ id: entry.id, kind: entry.action === 'proof' ? 'result' : 'question', agent: entry.agentName, agentId: entry.agent, ...this.cloneOf(this.agent(entry.agent)), text: entry.text, reason: entry.reason, at: entry.at, open: this.openOf(entry), ref: entry.ref }));
    if (record.on) left.push(...this.askedDirectly(record, new Set(left.map(item => item.ref))));
    return { sitter: sitterId, on: Boolean(record.on), tipSeen: Boolean(record.tipSeen), agents: record.agents || [], projects: record.projects || [], since: record.since || '', watched, answered: this.answeredCount(log),
      learning: record.on ? (record.learning || []).map(item => ({ project: item.project, waiting: item.asks.filter(id => this.store.get('interaction', id)?.state === 'pending').length, asks: item.asks })) : [],
      left: left.sort((a, b) => b.at.localeCompare(a.at)).map(({ ref: _ref, ...item }) => item),
      log: log.filter(entry => entry.action !== 'update').slice(-60).reverse().map(entry => ({ id: entry.id, at: entry.at, agent: entry.agentName, event: entry.event, action: entry.action, text: entry.text, reason: entry.reason, wrong: entry.wrong || null })) };
  }
  // A question the person has to answer although no decision was written for it: asked before Babysit was on, while it was paused, or while it learned.
  askedDirectly(record, known) {
    return this.store.list('interaction').filter(item => item.state === 'pending' && !item.heldBy && !item.babysit && !known.has(`interaction:${item.id}`)).flatMap(item => {
      const run = this.store.get('run', item.runId), agent = this.agent(run?.roomAgent || run?.specialistId || '');
      return this.covers(record, agent) ? [{ id: `ask:${item.id}`, kind: item.kind === 'review' ? 'result' : 'question', agent: agent.name, agentId: agent.id, ...this.cloneOf(agent), text: clip(item.title || item.message || '', 300), reason: 'It asked you itself', at: item.createdAt || '', open: { type: 'inbox', id: item.id }, ref: `interaction:${item.id}` }] : [];
    });
  }
  tasksOf(agent) { return this.store.list('task').filter(item => item.source === 'local' && /^in[ _]?progress$/i.test(item.status || '') && (item.assignee === agent.id || item.chatWork?.agentId === agent.id || item.roomWork?.agentId === agent.id)); }
  taskOf(agent) { return this.tasksOf(agent)[0] || null; }
  taskLine(agent) {
    const task = this.taskOf(agent); if (!task) return '';
    let step = ''; try { step = this.desk.memory.playbook(task.projectSlug || '', task.playbook).steps.find(item => item.id === task.step)?.name || ''; } catch {}
    return clip(`#${task.taskNumber || ''} ${task.title || ''}${step ? ` · ${step}` : ''}`, 120);
  }
  // One plain line from the babysitter for the dashboard. Proof and done need passing proof shared on the task first.
  post(sitterId, { agent: who = '', kind = '', line = '' } = {}) {
    const record = this.record(sitterId); if (!record?.on) throw new Error('Babysit is off in your chat, so there is no dashboard to update.');
    const agent = this.agent(who) || this.store.list('specialist').find(item => this.covers(record, item) && item.name.toLowerCase() === String(who).toLowerCase());
    if (!agent || !this.covers(record, agent)) throw new Error('Post only about an agent or clone you babysit. Read their names with desk_babysit status.');
    if (!POSTS.includes(kind)) throw new Error(`kind is one of: ${POSTS.join(', ')}.`);
    const text = String(line || '').replace(/\s+/g, ' ').trim();
    if (text.length < 3 || text.length > 140) throw new Error('Write one short plain line (3 to 140 characters).');
    if (/[\u2013\u2014]/.test(text)) throw new Error('No dashes like that in the line: use a comma or a period.');
    if (['proof', 'done'].includes(kind) && !this.proofOf(agent).some(item => item.result === 'passed')) throw new Error(`${agent.name} has no passing proof on its task yet. Share it with desk_share_evidence first; the dashboard shows proof from there.`);
    const task = this.taskOf(agent);
    return this.write(sitterId, { agent: agent.id, agentName: agent.name, project: this.projectOf(agent), event: kind, ref: `post:${agent.id}:${Date.now()}`, text }, { action: 'update', kind, text, taskId: task?.id || '' });
  }
  proofOf(agent) {
    const task = this.taskOf(agent) || this.lastTask(agent);
    return this.store.list('artifact').filter(item => (task && item.taskId === task.id) || (agent.runId && item.runId === agent.runId)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
  lastTask(agent) {
    return this.store.list('task').filter(item => item.source === 'local' && (item.assignee === agent.id || item.chatWork?.agentId === agent.id || item.roomWork?.agentId === agent.id)).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;
  }

  // True while the babysitter still has the next move on a stuck agent; otherwise only the person can.
  onIt(record, agent, entries, left) {
    if (this.paused(agent.id) || this.learningOf(record.id, this.projectOf(agent)) || left.some(item => item.agentId === agent.id && item.kind !== 'result')) return false;
    if ([...(record.open || []), ...this.pending(record.id)].some(event => event.agent === agent.id && !this.done(record.id, event) && this.stillWaiting(event))) return true;
    const last = entries.filter(entry => entry.agent === agent.id).at(-1), run = agent.runId ? this.store.get('run', agent.runId) : null;
    return Boolean(last) && (last.kind === 'blocker' || (['answered', 'acted'].includes(last.action) && last.at >= (run?.updatedAt || '')));
  }

  // The live dashboard: every sitter that is on, read from the records that already exist (runs, tasks, steps, proof, the log).
  dashboard() {
    const sitters = this.sitters(), watchers = [], artifacts = new Map(this.store.list('artifact').map(item => [item.id, item])), today = dayStart(), agents = [], left = [], log = [], blockers = [], proof = [];
    for (const record of sitters) {
      const view = this.view(record.id), handed = this.log(record.id).filter(item => item.action === 'handed' && !item.cleared && item.at >= today && this.stillWaiting(item) && this.covers(record, this.agent(item.agent))), sitterName = this.nameOf(record.id), entries = this.log(record.id);
      watchers.push({ id: record.id, name: sitterName, runId: record.runId || '', since: record.since || '', answered: view.answered, learning: view.learning });
      left.push(...view.left.map(item => ({ ...item, sitter: record.id, sitterName })));
      log.push(...entries.filter(entry => DECISIONS.has(entry.action)).slice(-40).map(entry => ({ id: entry.id, sitter: record.id, sitterName, at: entry.at, agent: entry.agentName, agentId: entry.agent, ...this.cloneOf(this.agent(entry.agent)), event: entry.event, action: entry.action, question: entry.question || '', text: entry.text, reason: entry.reason, wrong: entry.wrong || null, proof: (entry.evidence || []).map(id => artifacts.get(id)).filter(Boolean).map(item => this.proofItem(item)), open: this.openOf(entry) })));
      for (const agent of this.store.list('specialist').filter(item => this.covers(record, item))) {
        const row = this.agentRow(record, agent, entries, today, view.left);
        agents.push({ ...row, sitter: record.id, sitterName });
        if (row.state === 'stuck' && !handed.some(entry => entry.agent === agent.id)) blockers.push({ id: `stuck:${agent.id}`, agent: agent.name, agentId: agent.id, task: row.task?.title || '', ...this.cloneOf(agent), text: row.last?.text || '', at: row.last?.at || '', round: row.step?.round || 1, yours: !this.onIt(record, agent, entries, view.left), open: { type: 'run', id: agent.runId || '' } });
        proof.push(...row.proof.map(item => ({ ...item, agent: agent.name, agentId: agent.id, ...this.cloneOf(agent) })));
      }
      for (const entry of handed) blockers.push({ id: entry.id, agent: entry.agentName, agentId: entry.agent, ...this.cloneOf(this.agent(entry.agent)), text: entry.text, at: entry.at, retries: TRIES, yours: true, open: this.openOf(entry) });
    }
    const seen = new Set(), old = this.store.list('babysit').sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).find(item => item.id === 'main' || this.agent(item.id));
    return {
      on: sitters.length > 0, last: { id: old?.id || 'main', name: this.nameOf(old?.id || 'main'), tipSeen: Boolean(old?.tipSeen) },
      sitters: watchers,
      summary: { working: agents.filter(item => item.state === 'working').length, waiting: agents.filter(item => item.state === 'waiting').length, done: agents.reduce((sum, item) => sum + item.doneToday, 0) },
      left: left.sort((a, b) => b.at.localeCompare(a.at)), agents: agents.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.name.localeCompare(b.name)),
      blockers: blockers.sort((a, b) => String(b.at).localeCompare(String(a.at))), log: log.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60),
      proof: proof.filter(item => !seen.has(item.id) && seen.add(item.id)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 16),
    };
  }
  agentRow(record, agent, entries, today, left) {
    const run = agent.runId ? this.store.get('run', agent.runId) : null, task = this.taskOf(agent) || this.lastTask(agent);
    let step = null;
    if (task) { try { const steps = this.desk.memory.playbook(task.projectSlug || '', task.playbook).steps, found = this.desk.localTasks.taskStep(task, steps); if (found.found) step = { name: found.name || steps[found.index]?.name || '', index: found.index, total: steps.length, names: steps.map(item => item.name), round: found.round || 1 }; } catch {} }
    const mine = entries.filter(entry => entry.agent === agent.id);
    const open = mine.filter(entry => entry.left && !entry.cleared && entry.action !== 'proof' && this.stillWaiting(entry)), pending = this.store.list('interaction').filter(item => item.state === 'pending' && item.runId === agent.runId);
    const waits = left.some(item => item.agentId === agent.id), asking = waits && pending.some(item => !item.heldBy);
    const lastPost = mine.filter(entry => entry.action === 'update').at(-1), blocked = (lastPost?.kind === 'blocker') || open.some(entry => ['stuck', 'failed', 'idle'].includes(entry.event)) || run?.state === 'failed';
    const done = task && (task.status === 'done' || (step && step.index === step.total - 1));
    const state = asking ? 'waiting' : blocked ? 'stuck' : waits ? 'waiting' : this.working(agent) ? 'working' : done ? 'done' : 'idle';
    const moves = (task?.stepHistory || []).filter(move => move.at).map(move => ({ text: `Moved to ${move.to}${move.by ? ` (${move.by})` : ''}`, at: move.at, kind: 'step' }));
    const proofs = this.proofOf(agent).slice(0, 4).map(item => this.proofItem(item)), answer = mine.filter(entry => ['answered', 'acted'].includes(entry.action)).at(-1);
    const lasts = [...mine.map(entry => ({ text: entry.action === 'update' ? entry.text : `${entry.action === 'answered' ? 'Answered' : entry.action === 'asked' ? 'Asked you' : entry.action === 'proof' ? 'Proof checked' : entry.action === 'acted' ? 'Manager acted' : 'Left for you'}: ${clip(entry.text, 90)}`, at: entry.at, kind: entry.action === 'update' ? entry.kind : 'decision' })),
      ...moves, ...proofs.map(item => ({ text: `Proof: ${item.title}`, at: item.at, kind: 'proof' }))].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const doing = run && this.working(agent) ? clip(this.desk.doing?.(run.id) || run.activity?.verb || '', 80) : '';
    const last = doing ? { text: doing, at: run.updatedAt || '', kind: 'live' } : lasts[0] || null;
    const tokens = run?.tokensTotal || {}, used = (tokens.input || 0) + (tokens.output || 0) + (tokens.cacheWrite || 0);
    const doneToday = this.store.list('task').filter(item => item.source === 'local' && item.status === 'done' && String(item.updatedAt || '') >= today && (item.assignee === agent.id || item.chatWork?.agentId === agent.id || item.roomWork?.agentId === agent.id)).length;
    let better = null; try { const view = this.desk.improve?.view(agent.id); if (view) better = { average: view.average, change: view.change, drafts: view.drafts.filter(item => item.status === 'waiting').length, last: view.changes[0] || null }; } catch {}
    return { id: agent.id, name: agent.name, project: this.projectOf(agent), ...this.cloneOf(agent), runId: agent.runId || '', state, withMe: !waits && pending.some(item => item.heldBy === record.id), better, pausedUntil: this.paused(agent.id) ? new Date(this.paused(agent.id)).toISOString() : '',
      task: task ? { id: task.id, number: task.taskNumber || '', title: task.title || '' } : null, step, last, answer: answer ? { text: answer.text, at: answer.at } : null, tokens: used, proof: proofs, retries: Math.max(0, (step?.round || 1) - 1), doneToday };
  }
  proofItem(item) { return { id: item.id, title: item.title || item.file, at: item.createdAt, result: item.result || 'info', type: item.type || '', url: `/artifacts/${item.runId}/${encodeURIComponent(item.file || '')}`, runId: item.runId }; }
  openOf(entry) {
    const ref = entry.action === 'asked' ? `interaction:${entry.ask}` : entry.ref, [type, id] = String(ref).split(':');
    if (type === 'interaction') return { type: 'inbox', id };
    const runId = this.agent(entry.agent)?.runId; return runId ? { type: 'run', id: runId } : { type: 'inbox', id: '' };
  }
  clear(sitterId, entryId) { const entry = this.store.get('babysit-log', entryId); if (!entry || entry.sitter !== sitterId) throw new Error('That item is not in this babysitter\'s list.'); this.store.put('babysit-log', entryId, { ...entry, cleared: now() }); this.desk.notifier?.read({ source: `babysit:${entryId}` }); return { cleared: true }; }
}
