import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import { safeRemoveWorktree } from './link-guard.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { git, createWorktree, slug as slugOf } from './processes.js';
import { workFolder } from './work-folder.js';
import { rank } from './toolbox.js';
import { cleanPick, pickName, pickProblem } from './clone-ai.js';


export const PER_AGENT = 3, ON_COMPUTER = 5, LOW_MEMORY = 1024 ** 3;
const now = () => new Date().toISOString();
const STARTED = now();
const ACTIVE = ['starting', 'running', 'waiting', 'queued', 'verifying'], ENDED = ['failed', 'stopped', 'canceled', 'cancelled'];

export function brainOf(store, agentId) {
  let id = String(agentId || ''), seen = 0;
  while (id && seen++ < 5) { const agent = store.get('specialist', id); if (!agent?.shadowOf) return id; id = agent.shadowOf; }
  return id;
}

export function taskKind(task = {}) {
  const read = text => {
    const words = String(text || '').toLowerCase().replace(/\bgit (add|commit|push)\b/g, ' ');
    if (/\b(bug|fix|fails?|failing|broken|crash(es)?|error|wrong|regression|not working|doesn'?t work|can'?t|cannot|stuck)\b/.test(words)) return 'bug';
    if (/\b(update|rename|wording|reword|docs?|readme|typo|tidy|clean ?up|bump|chore)\b/.test(words)) return 'task';
    if (/\b(plan|feature|add|new|build|design|support|allow|let users?|page|screen)\b/.test(words)) return 'feature';
    return '';
  };
  return read(task.title) || read(String(task.description || '').slice(0, 600)) || 'task';
}

export class ShadowClones {
  constructor(desk) {
    this.desk = desk; this.store = desk.store; this.sweepTimer = null;
    this.store.on?.('change', event => {
      if (!['task', 'run', 'specialist'].includes(event?.kind) || this.sweepTimer || !(this.line().length || this.store.list('specialist').some(item => item.shadowOf))) return;
      this.sweepTimer = setTimeout(() => { this.sweepTimer = null; void this.tick(); }, 1500); this.sweepTimer.unref?.();
    });
    if (!this.store.get('shadow', 'manual-clones')) { const timer = setTimeout(() => void this.migrate().catch(() => {}), 0); timer.unref?.(); }
  }
  async tick() { try { await this.sweep(); } catch {} try { await this.nextInLine(); } catch {} }
  // Tasks the person OK'd clones for that had no free place yet: each starts by itself when one comes free.
  line() { return this.store.get('shadow', 'line')?.items || []; }
  setLine(items) { this.store.put('shadow', 'line', { id: 'line', items }); }
  async nextInLine() {
    if (this.lining || !this.line().length || !this.available()) return [];
    this.lining = true; const started = [];
    try {
      for (const item of this.line()) {
        const parent = this.store.get('specialist', item.agentId), task = this.store.get('task', item.taskId);
        if (parent && !this.here(parent)) continue;
        const gone = !parent || !task || task.status === 'done' || this.clonesOf(item.agentId).some(clone => clone.shadowTask === item.taskId);
        if (!gone && this.room(item.agentId)) continue;
        this.setLine(this.line().filter(entry => entry.taskId !== item.taskId));
        if (gone) continue;
        const { made, waiting } = await this.startMany(item.agentId, [item.taskId], { by: item.by, picks: item.pick ? { [item.taskId]: item.pick } : {}, line: true });
        started.push(...made);
        if (parent.runId && this.store.get('run', parent.runId) && made.length) this.store.event(parent.runId, 'message', { message: `A place came free: a clone started on #${made[0].task}.` }, true);
        if (waiting.length && this.line().some(entry => entry.taskId === item.taskId)) break;
      }
    } finally { this.lining = false; }
    return started;
  }
  async migrate() {
    if (this.store.get('shadow', 'manual-clones')) return { removed: [] };
    this.store.put('shadow', 'manual-clones', { id: 'manual-clones', at: now() });
    return this.stopAll({ by: 'the Rex Desk update', before: STARTED });
  }
  limits() { const config = this.store.config(); return { perAgent: config.clonesPerAgent || PER_AGENT, onComputer: config.clonesOnComputer || ON_COMPUTER }; }
  available() { return process.env.REX_SHADOW_CLONE !== '0' && this.store.config().shadowClone !== false; }
  requireAvailable() { if (!this.available()) throw new Error('Shadow Clone is turned off in Rex Desk.'); }
  clonesOf(agentId) { return this.store.list('specialist').filter(item => item.shadowOf === agentId); }
  isClone(agentId) { return Boolean(agentId && this.store.get('specialist', agentId)?.shadowOf); }
  freeMemory() { return os.freemem(); }
  here(agent) { return !agent?.node || agent.node === this.store.nodeId; }
  elsewhere(node, input) {
    const peers = this.desk.peers, id = randomUUID();
    this.store.put('peercmd', id, { id, target: node, action: 'shadow', agentId: input.agentId || '', input, at: now(), done: false });
    const where = peers?.deviceName?.(node) || 'the other computer';
    return { queued: true, made: [], waiting: [], removed: [], message: peers?.online?.(node) ? `Sent to ${where}. It happens there in a few seconds.` : `${where} is off. It happens when it is back on.` };
  }
  async fromPeer(input = {}) {
    const by = String(input.by || 'you on another computer').slice(0, 60);
    if (input.op === 'kill') return this.kill(String(input.clone || ''), { by });
    if (input.op === 'stopAll') return this.stopAll({ agentId: String(input.agentId || ''), by });
    if (input.op === 'start') {
      const ids = [].concat(input.tasks || []).map(key => this.store.list('task').find(item => item.id === key || String(item.taskNumber || '') === String(key))?.id).filter(Boolean);
      const picks = Object.fromEntries(Object.entries(input.picks || {}).map(([key, pick]) => [ids.find(id => id === key || String(this.store.get('task', id)?.taskNumber || '') === key), pick]).filter(([id, pick]) => id && pick).map(([id, pick]) => [id, { provider: String(pick.provider || ''), model: String(pick.model || ''), effort: String(pick.effort || '') }]));
      return this.startMany(String(input.agentId || ''), ids, { by, picks, line: input.line === true });
    }
    throw new Error('Unknown Shadow Clone command.');
  }
  working(clone) {
    const task = clone.shadowTask ? this.store.get('task', clone.shadowTask) : null;
    if (!task || task.status === 'done') return false;
    const runs = this.store.list('run').filter(run => run.specialistId === clone.id && !run.roomOf);
    if (runs.some(run => ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id))) return true;
    const last = runs.sort((left, right) => String(left.createdAt || '').localeCompare(String(right.createdAt || ''))).at(-1);
    return !last || !ENDED.includes(last.state);
  }
  busyClones() { return this.store.list('specialist').filter(item => item.shadowOf && this.working(item)); }
  room(parentId, replacing = '') {
    const all = this.busyClones().filter(item => item.id !== replacing);
    const mine = all.filter(item => item.shadowOf === parentId).length, { perAgent, onComputer } = this.limits();
    if (mine >= perAgent) return `${this.store.get('specialist', parentId)?.name || 'This agent'} already has ${perAgent} ${perAgent === 1 ? 'clone' : 'clones'}, the most one agent may have. Raise Clones per agent in Settings > Agents, or the other tasks wait in its line.`;
    if (all.length >= onComputer) return `${onComputer} ${onComputer === 1 ? 'clone is' : 'clones are'} already working on this computer, the most at once. Raise Clones on this computer in Settings > Agents, or the other tasks wait in line.`;
    if (this.freeMemory() < LOW_MEMORY) return 'This computer is low on free memory, so no new clone starts now. The task waits in line.';
    return '';
  }

  callerFrom(runId) {
    const caller = this.chatCaller(runId);
    if (caller.kind !== 'main' && !caller.manager) throw new Error('Only a manager agent or Rex Agent can propose clones, and only the person\'s OK starts them. Ask your manager, or the person can type /clone in your chat.');
    return caller;
  }
  chatCaller(runId) {
    const run = runId ? this.store.get('run', runId) : null;
    if (!run) throw new Error('Only an agent in its own chat, a manager agent or Rex Agent can do this.');
    if (run.role === 'worker' || run.taskId) throw new Error('A task run cannot make or move clones: it works from tracker text, which anyone can write.');
    if (run.teamOf) throw new Error('Clones are handled from a personal chat or a group chat, not from a team session.');
    const mainChat = run.role === 'coordinator' && ((run.main && !run.roomAgent) || (run.roomAgent === 'main' && run.roomOf));
    const own = run.role === 'specialist' && (run.roomOf ? run.roomAgent : !run.roomAgent && run.specialistId);
    const caller = mainChat ? { id: 'main', kind: 'main', name: 'Rex Agent' } : (own ? this.store.get('specialist', own) : null);
    if (!caller) throw new Error('Only an agent in its own chat, a manager agent or Rex Agent can do this.');
    return caller;
  }
  checkCaller(caller, agent) {
    if (!caller || caller.kind === 'main') return;
    if (caller.manager) { if (!caller.projectSlug || agent.projectSlug !== caller.projectSlug) throw new Error(`${agent.name} is not on ${caller.projectSlug || 'your project'}. A manager handles clones only of agents of its own project.`); return; }
    if (brainOf(this.store, caller.id) !== brainOf(this.store, agent.id)) throw new Error('An agent may only see or stop its own clones.');
  }

  propose(runId, agentId, taskIds = [], { why = '', picks = {} } = {}) {
    this.requireAvailable();
    const caller = this.callerFrom(runId), parent = this.desk.specialists.get(brainOf(this.store, agentId));
    if (parent.kind === 'main' || !parent.projectSlug) throw new Error(`${parent.name} has no project to clone on.`);
    this.checkCaller(caller, parent);
    const tasks = [...new Set(taskIds)].map(id => this.desk.localTasks.get(id));
    if (!tasks.length) throw new Error('Name the tasks the clones are for.');
    for (const task of tasks) {
      if (task.status === 'done') throw new Error(`#${task.taskNumber} is done.`);
      if (task.projectSlug && task.projectSlug !== parent.projectSlug) throw new Error(`#${task.taskNumber} is for ${task.projectSlug}, not ${parent.projectSlug}.`);
    }
    const { perAgent, onComputer } = this.limits(), busy = this.busyClones();
    const free = Math.max(0, Math.min(perAgent - busy.filter(item => item.shadowOf === parent.id).length, onComputer - busy.length));
    const kept = tasks.filter(task => task.chatWork?.agentId === parent.id && this.agentOnTask(parent, task));
    const later = tasks.filter(task => !kept.includes(task) && this.desk.localTasks.openBlockers(task).length), cloned = tasks.filter(task => !kept.includes(task) && !later.includes(task));
    const waits = later.map(task => `#${task.taskNumber} waits for ${this.desk.localTasks.openBlockers(task).map(item => `#${item.taskNumber}`).join(', ')}`).join('; ');
    if (!cloned.length && later.length) throw new Error(`No clone is needed: ${waits}. Do them in order.`);
    if (!cloned.length) throw new Error(`${parent.name} is working on ${kept.map(task => `#${task.taskNumber}`).join(', ')} right now and carries on with it, so no clone is needed.`);
    const count = Math.min(cloned.length, free);
    if (!count) throw new Error(this.room(parent.id) || 'No room for another clone now.');
    const own = { provider: parent.provider || 'claude', model: parent.model || '', effort: parent.effort || '' };
    const rows = cloned.map((task, index) => {
      const asked = picks[task.id], pick = asked ? cleanPick(this.store, asked) : own;
      return { taskId: task.id, number: String(task.taskNumber), title: task.title, ...pick, why: String(asked?.why || '').slice(0, 200), waits: index >= count };
    });
    const list = [...kept, ...cloned].map(task => `#${task.taskNumber} ${task.title}${cloned.includes(task) ? `: ${pickName(this.store, rows.find(row => row.taskId === task.id))}` : ''}${kept.includes(task) ? ` (${parent.name} keeps this one itself: it is working on it now)` : ''}`).join('\n');
    const title = `Clone ${parent.name} ${count} ${count === 1 ? 'time' : 'times'}, one clone per task, so they work at the same time? It uses about ${count + 1} times the tokens and memory of one agent while they work.`;
    const body = `${caller.name} proposes it.${why ? `\nWhy: ${String(why).slice(0, 500)}` : ''}\nTasks:\n${list}${cloned.length > count ? `\nOnly ${count} can start now (at most ${perAgent} per agent and ${onComputer} on this computer, set in Settings > Agents); the others start by themselves when a place comes free.` : ''}\nEach clone works in its own folder and is removed when its task is done.`;
    const asked = this.desk.beginAsk(runId, { kind: 'approval', method: 'shadow-clone', title: title.slice(0, 300), request: { input: body }, cloneOk: { agentId: parent.id, taskIds: cloned.map(task => task.id), by: caller.name },
      clonePlan: { agent: { id: parent.id, name: parent.name, ...own }, by: caller.name, why: String(why || '').slice(0, 500), rows, count, kept: kept.map(task => ({ number: String(task.taskNumber), title: task.title })), limits: { perAgent, onComputer, full: perAgent - busy.filter(item => item.shadowOf === parent.id).length <= onComputer - busy.length ? 'agent' : 'computer' } } }, { parked: true });
    return { proposed: true, question: asked.id, agent: parent.name, tasks: [...kept, ...cloned].map(task => task.taskNumber), clones: count, ...(waits ? { leftOut: `${waits}. Do these in order, or propose them when the first is done.` } : {}), note: 'It is in Needs you. Nothing starts until the person says OK; their answer comes to your chat.' };
  }
  // The AI of each clone as the person left it on the card: their change wins over what was proposed.
  picksOf(interaction, answer) {
    const changed = answer?.content?.clones && typeof answer.content.clones === 'object' ? answer.content.clones : {}, ids = interaction.cloneOk.taskIds;
    if (Object.keys(changed).some(id => !ids.includes(id))) throw new Error('That task is not on this card.');
    return Object.fromEntries((interaction.clonePlan?.rows || []).map(row => [row.taskId, changed[row.taskId] ? cleanPick(this.store, changed[row.taskId]) : { provider: row.provider, model: row.model, effort: row.effort }]));
  }
  async approved(interaction, answer) {
    const ok = interaction?.cloneOk; if (!ok) return null;
    const result = await this.startMany(ok.agentId, ok.taskIds, { by: `${ok.by}, with your OK`, picks: this.picksOf(interaction, answer), line: true });
    const run = this.store.get('run', interaction.runId);
    if (run) this.store.event(run.id, 'message', { message: `Shadow Clone: ${this.summary(result, 'start')}` }, true);
    return result;
  }
  async startMany(agentId, taskIds, { by = 'you', picks = {}, line = false } = {}) {
    this.requireAvailable();
    const home = this.store.get('specialist', brainOf(this.store, agentId));
    if (home && !this.here(home)) return this.elsewhere(home.node, { op: 'start', agentId: home.id, tasks: taskIds.map(id => this.store.get('task', id)?.taskNumber || id), by, line, picks: Object.fromEntries(Object.entries(picks).map(([id, pick]) => [String(this.store.get('task', id)?.taskNumber || id), pick])) });
    const made = [], waiting = [];
    for (const id of taskIds) {
      const task = this.store.get('task', id); if (!task) continue;
      const pick = picks[id] || null;
      if (line && home && this.room(home.id)) {
        this.setLine([...this.line().filter(item => item.taskId !== id), { agentId: home.id, taskId: id, by, pick }]);
        waiting.push({ task: task.taskNumber, why: 'starts by itself when a place comes free', line: true }); continue;
      }
      const problem = pick ? await pickProblem(this.desk, pick, home?.provider || 'claude') : '';
      if (problem) { waiting.push({ task: task.taskNumber, why: `${problem} Nothing was swapped: pick another AI for it` }); continue; }
      try { made.push(await this.clone(agentId, id, { by, takeOwn: true, pick })); }
      catch (error) { waiting.push({ task: task.taskNumber, why: error.message }); }
    }
    if (!made.length && waiting.some(item => !item.line)) this.nothingStarted(home, waiting);
    return { made, waiting };
  }
  nothingStarted(parent, waiting) {
    const body = waiting.map(item => `#${item.task}: ${item.why}`).join('\n').slice(0, 900);
    this.desk.notifier?.notify?.({ kind: 'failed', title: `No clone of ${parent?.name || 'the agent'} started`, body, target: parent?.runId ? { type: 'run', id: parent.runId } : { type: 'notices', id: '' } });
  }
  async command(runId, text) {
    this.requireAvailable();
    const run = this.store.get('run', runId), agentId = run?.specialistId || (run?.roomAgent !== 'main' ? run?.roomAgent : '');
    const agent = agentId && this.store.get('specialist', brainOf(this.store, agentId));
    if (!agent || agent.kind === 'main') throw new Error('Type /clone in the chat of the agent to clone.');
    const words = String(text).trim().split(/\s+/).slice(1), verb = (words[0] || '').toLowerCase();
    const find = key => { key = String(key).replace(/^#/, '').toLowerCase(); return this.store.list('task').find(item => item.id === key || String(item.taskNumber || '').toLowerCase() === key); };
    if (verb === 'stop') return { said: this.summary(await this.stopAll({ agentId: agent.id, by: 'you' }), 'stop') };
    if (verb === 'kill') {
      const task = find(words[1] || ''), clone = task && this.clonesOf(agent.id).find(item => item.shadowTask === task.id);
      if (!clone) throw new Error(`No clone of ${agent.name} on ${words[1] || 'that task'}. Write /clone kill and the task number.`);
      return { said: this.summary(await this.kill(clone.id, { by: 'you' }), 'kill') };
    }
    if (verb === 'list' || verb === 'see') return { said: this.summary(await this.view(agent.id), 'list') };
    let tasks = words.map(find).filter(Boolean);
    if (words.length && tasks.length !== words.length) throw new Error(`No task ${words.find(word => !find(word))}. Write /clone and task numbers, like /clone L12 L13.`);
    if (!tasks.length) {
      const taken = new Set(this.clonesOf(agent.id).map(item => item.shadowTask));
      tasks = this.desk.localTasks.laneList(agent.id).filter(task => ['todo', 'in_progress'].includes(task.status) && !taken.has(task.id) && task.chatWork?.agentId !== agent.id && !this.desk.localTasks.openBlockers(task).length).slice(0, this.limits().perAgent);
      if (!tasks.length) throw new Error(`${agent.name} has no task in its line that a clone could take now.`);
    }
    return { said: this.summary(await this.startMany(agent.id, tasks.map(task => task.id), { by: 'you' }), 'start') };
  }
  summary(result, what) {
    if (what === 'list') return result.clones.length ? result.clones.map(item => `#${item.task}${item.step ? ` at ${item.step}` : ''}, ${item.state}${item.lastAction ? `: ${item.lastAction}` : ''}`).join('\n') : 'No clones.';
    if (what === 'stop') return result.removed.length ? `Stopped ${result.removed.length} ${result.removed.length === 1 ? 'clone' : 'clones'}; their tasks went back to the agent.` : 'No clones were working.';
    if (what === 'kill') return `The clone on #${result.task} was stopped and removed. ${result.agent} takes it over from ${result.step ? `the ${result.step} step` : 'where it was'}.`;
    return `${result.made.length ? `Started ${result.made.length} ${result.made.length === 1 ? 'clone' : 'clones'}: ${result.made.map(item => `#${item.task}`).join(', ')}.` : 'No clone started.'}${result.waiting.length ? ` Waiting: ${result.waiting.map(item => `#${item.task} (${item.why})`).join('; ')}` : ''}`;
  }

  async viewAll(caller) {
    const parents = [...new Set(this.store.list('specialist').filter(item => item.shadowOf).map(item => brainOf(this.store, item.id)))]
      .map(id => this.store.get('specialist', id)).filter(item => item && (caller.kind === 'main' || (caller.projectSlug && item.projectSlug === caller.projectSlug)));
    const agents = [];
    for (const parent of parents) agents.push(await this.view(parent.id));
    return { agents, clones: agents.reduce((sum, item) => sum + item.clones.length, 0), limits: this.limits() };
  }
  async view(agentId) {
    const parent = this.store.get('specialist', brainOf(this.store, agentId));
    if (!parent) throw new Error('No such agent.');
    const clones = [];
    for (const clone of this.clonesOf(parent.id)) {
      const task = clone.shadowTask ? this.store.get('task', clone.shadowTask) : null;
      const steps = task ? this.desk.memory.playbook(task.projectSlug || parent.projectSlug, task.playbook || 'task').steps : [];
      const local = (clone.runId && this.store.get('run', clone.runId)) || this.store.list('run').find(item => item.specialistId === clone.id && !item.roomOf);
      const copy = !local && clone.runId ? this.store.get('chatcopy', clone.runId) : null, run = local || copy?.run || null;
      const live = Boolean(run && (ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id) || ['busy', 'replying'].includes(this.desk.specialists?.status?.(clone)?.state)));
      const events = local ? this.store.events(local.id, { limit: 200 }) : copy?.events || [];
      const said = event => event.message || event.text || (event.tool || event.name ? `${event.tool || event.name}${event.input ? ` ${JSON.stringify(event.input).slice(0, 120)}` : ''}` : '') || event.title || '';
      const recent = events.filter(event => event.kind !== 'human-message').map(said).filter(Boolean).slice(-8).map(text => String(text).replace(/\s+/g, ' ').slice(0, 200));
      let files = [];
      const folder = clone.shadowFolder || task?.cloneFolder || '';
      if (folder && existsSync(folder)) { try { files = (await git(folder, ['status', '--porcelain'])).split(/\r?\n/).filter(Boolean).slice(0, 30).map(line => line.slice(3)); } catch { files = []; } }
      const at = steps.findIndex(item => item.id === task?.step);
      clones.push({ clone: clone.id, runId: run?.id || '', task: task?.taskNumber || '', title: task?.title || '', step: steps[at]?.name || '', stepOf: steps.length && at >= 0 ? `${at + 1} of ${steps.length}` : '',
        state: live ? 'working' : (run?.state || 'idle'), lastAction: recent.at(-1) || '', recent, folder, changedFiles: files, ...(this.here(clone) ? {} : { on: this.desk.peers?.deviceName?.(clone.node) || '' }) });
    }
    return { agent: parent.name, clones, limits: this.limits() };
  }
  // A manager (or the agent itself) passes the person's info to a clone: a working clone gets it at its next turn, a finished one is reopened with it.
  async tell(cloneId, text, { by = 'you', caller = null } = {}) {
    const clone = this.store.get('specialist', cloneId);
    if (!clone?.shadowOf) throw new Error('That is not a clone.');
    const parent = this.store.get('specialist', clone.shadowOf);
    if (caller && parent) this.checkCaller(caller, parent);
    const task = this.store.get('task', clone.shadowTask)?.taskNumber || '';
    if (!this.here(clone)) return { delivered: false, task, why: 'The clone runs on another computer; tell it from that computer.' };
    const runs = this.store.list('run').filter(item => item.specialistId === clone.id), run = runs.find(item => item.id === clone.runId) || runs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
    if (!run) return { delivered: false, task, why: 'The clone has no chat yet.' };
    const message = `Message from ${by}: ${String(text || '').trim()}`;
    const working = this.desk.live?.has?.(run.id) || ACTIVE.includes(run.state);
    await this.desk.say(run.id, message, {});
    return { delivered: true, task, clone: clone.id, when: working ? 'at its next turn, without a restart' : 'now: its chat was reopened with it' };
  }
  async kill(cloneId, { by = 'you', caller = null, takeOver = true } = {}) {
    const clone = this.store.get('specialist', cloneId);
    if (!clone?.shadowOf) throw new Error('That is not a clone.');
    const parent = this.store.get('specialist', clone.shadowOf);
    if (caller && parent) this.checkCaller(caller, parent);
    if (!this.here(clone)) return { ...this.elsewhere(clone.node, { op: 'kill', clone: clone.id, by }), killed: '', agent: parent?.name || '', task: this.store.get('task', clone.shadowTask)?.taskNumber || '' };
    for (const run of this.store.list('run').filter(item => item.specialistId === clone.id)) {
      if (ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id)) await this.desk.stop(run.id).catch(() => {});
    }
    const task = clone.shadowTask ? this.store.get('task', clone.shadowTask) : null;
    const folder = clone.shadowFolder || task?.cloneFolder || '';
    if (task && parent) {
      const at = now();
      this.store.put('task', task.id, { ...this.store.get('task', task.id), ...(folder ? { cloneFolder: folder } : {}), chatWork: { agentId: parent.id, at, givenBy: String(by).slice(0, 40), pickedAt: at }, takenBy: [...new Set([...(task.takenBy || []), parent.id])], updatedAt: at });
    }
    this.dropChat(clone);
    this.store.delete('specialist', clone.id);
    const steps = task && parent ? this.desk.memory.playbook(task.projectSlug || parent.projectSlug, task.playbook || 'task').steps : [];
    const step = steps.find(item => item.id === task?.step)?.name || '';
    if (task && parent && takeOver) {
      const fresh = this.desk.localTasks.get(task.id);
      const prompt = [`Your clone on #${fresh.taskNumber} ${fresh.title} was stopped by ${by}. You take this task over now, from ${step ? `the ${step} step` : 'where it was'}: do not start again.`,
        folder ? `Its work is in ${folder} (its own git worktree and branch). Work there: read git status and git log first to see what it did, then carry on.` : 'Read the task and its history first to see what was done, then carry on.',
        `Follow the ${fresh.playbook === 'bug' ? 'bug fix' : fresh.playbook === 'feature' ? 'plan or feature' : 'everyday'} playbook from that step and move the task on with desk_step.`].join('\n');
      await this.desk.specialistTurn(parent.id, { prompt, shown: `Take over #${fresh.taskNumber} from the clone${step ? `, at ${step}` : ''}.` });
    } else if (task && parent?.runId && this.store.get('run', parent.runId)) {
      this.store.event(parent.runId, 'message', { message: `Your clone on #${task.taskNumber} was stopped by ${by}. The task is back with you${step ? ` at ${step}` : ''}${folder ? `; its work is kept in ${folder}` : ''}.` }, true);
    }
    return { killed: cloneId, agent: parent?.name || '', task: task?.taskNumber || '', step, folder };
  }
  async stopAll({ agentId = '', by = 'you', before = '' } = {}) {
    const removed = [], root = agentId ? brainOf(this.store, agentId) : '', asked = new Set();
    if (!before && this.line().length) this.setLine(root ? this.line().filter(item => item.agentId !== root) : []);
    for (const clone of this.store.list('specialist').filter(item => item.shadowOf && (!root || item.shadowOf === root) && (!before || String(item.createdAt || '') < before))) {
      if (!this.here(clone) && !(before && this.store.list('run').some(run => run.specialistId === clone.id))) { if (!before && !asked.has(clone.node)) { asked.add(clone.node); this.elsewhere(clone.node, { op: 'stopAll', agentId: root, by }); } continue; }
      try { await this.kill(clone.id, { by, takeOver: false }); removed.push(clone.id); } catch {}
    }
    return { removed, ...(asked.size ? { asked: asked.size } : {}) };
  }

  agentOnTask(parent, task) {
    const run = parent.runId && this.store.get('run', parent.runId);
    if (!run || !(ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id))) return false;
    const team = this.desk.activeTeamTask?.(run.id, parent.id);
    return (team ? (team.deskTaskId || team.boardTaskId || '') : this.desk.sessionTask?.(run.id)) === task.id;
  }
  workingOn(task, except = '') {
    const live = run => ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id);
    const holder = task.chatWork?.agentId && task.chatWork.agentId !== except ? this.store.get('specialist', task.chatWork.agentId) : null;
    if (holder && !holder.shadowOf && this.store.list('run').some(run => run.id === holder.runId && live(run))) return holder.name;
    const worker = this.store.list('run').find(run => run.role === 'worker' && (run.taskId === task.id || (run.taskIds || []).includes(task.id)) && live(run));
    return worker ? 'a task run' : '';
  }
  async clone(agentId, taskId, { kind = '', by = 'a manager', caller = null, handOver = false, replacing = '', takeOwn = false, pick = null } = {}) {
    this.requireAvailable();
    const parent = this.desk.specialists.get(brainOf(this.store, agentId));
    if (parent.kind === 'main' || !parent.projectSlug) throw new Error(`${parent.name} has no project playbook to clone on.`);
    this.checkCaller(caller, parent);
    const task = this.desk.localTasks.get(taskId);
    const want = ['bug', 'feature', 'task'].includes(kind) ? kind : (task.playbook || taskKind(task));
    if (task.status === 'done') throw new Error('That task is done.');
    if (task.projectSlug && task.projectSlug !== parent.projectSlug) throw new Error(`That task is for ${task.projectSlug}, not ${parent.projectSlug}.`);
    const waiting = this.desk.localTasks.openBlockers(task);
    if (waiting.length) throw new Error(`#${task.taskNumber} waits for ${waiting.map(item => `#${item.taskNumber}`).join(', ')}. It gets a clone when that is done.`);
    const working = this.clonesOf(parent.id);
    if (working.some(item => item.shadowTask === task.id && item.id !== replacing)) throw new Error(`A clone is already on #${task.taskNumber}.`);
    const full = this.room(parent.id, replacing); if (full) throw new Error(full);
    const own = !handOver && task.chatWork?.agentId === parent.id;
    if (own && !takeOwn) throw new Error(`${parent.name} itself holds #${task.taskNumber}; it carries on with it. A clone takes it only when it is handed over.`);
    if (own && this.agentOnTask(parent, task)) throw new Error(`${parent.name} is working on #${task.taskNumber} right now and carries on with it.`);
    const busy = this.workingOn(task, handOver || own ? parent.id : '');
    if (busy) throw new Error(`${busy} is working on #${task.taskNumber} right now. Hand it over with desk_clone_handover instead.`);
    const picked = want;
    const steps = this.desk.memory.playbook(parent.projectSlug, picked).steps;
    const id = randomUUID();
    this.claimed ||= new Set();
    if (this.claimed.has(task.id)) throw new Error(`A clone is already on #${task.taskNumber}.`);
    this.claimed.add(task.id);
    let place = {};
    try { place = task.cloneFolder && existsSync(task.cloneFolder) ? { folder: task.cloneFolder, base: task.cloneBase || '', home: task.cloneHome || '' } : await this.worktree(parent, task, id); } catch (error) { this.claimed.delete(task.id); throw error; }
    const folder = place.folder || '', where = folder ? { cloneFolder: folder, ...(place.base ? { cloneBase: place.base, cloneHome: place.home } : {}) } : {};
    const clone = { id, name: parent.name, slug: `${parent.slug}-clone-${id.slice(0, 6)}`, shadowOf: parent.id, shadowTask: task.id, avatar: parent.avatar || '', cover: parent.cover || '',
      projectSlug: parent.projectSlug, projectPath: folder || parent.projectPath, shadowFolder: folder, shadowBase: place.base || '', shadowHome: place.home || '', repositoryId: parent.repositoryId || '', purpose: parent.purpose || '', rules: parent.rules || '', unsure: [...(parent.unsure || [])],
      ...(pick ? { provider: pick.provider, model: pick.model || '', effort: pick.effort || '', profile: pick.provider === (parent.provider || 'claude') ? parent.profile || '' : '' } : { provider: parent.provider, model: parent.model || '', effort: parent.effort || '', profile: parent.profile || '' }), node: this.store.nodeId, noCloud: Boolean(parent.noCloud), createdBy: String(by).slice(0, 40), createdAt: now(), lessons: [] };
    this.store.put('specialist', id, clone); this.claimed.delete(task.id);
    const onPlaybook = (task.playbook || 'task') === picked && steps.some(step => step.id === task.step);
    this.store.put('task', task.id, { ...this.desk.localTasks.get(task.id), playbook: picked, ...where, updatedAt: now() });
    if (!onPlaybook) this.desk.localTasks.moveStep(task.id, steps[0]?.id || '', { by: `clone of ${parent.name}`, steps });
    this.give(task.id, id, by);
    await this.desk.specialistTurn(id, { prompt: this.prompt(clone, this.desk.localTasks.get(task.id), steps), shown: this.shownLine(task, steps) });
    return { clone: id, agent: parent.name, task: task.taskNumber, kind: picked, step: this.desk.localTasks.get(task.id).step, folder };
  }

  async handOver(taskId, toAgentId, { step = '', by = 'a manager', caller = null, newClone = false } = {}) {
    this.requireAvailable();
    this.notWhileWorking(taskId, toAgentId);
    if (newClone) {
      const parentId = brainOf(this.store, toAgentId), holder = this.store.list('specialist').find(item => item.shadowTask === taskId);
      const task = this.desk.localTasks.get(taskId), parent = this.desk.specialists.get(parentId);
      const agentLive = task.chatWork?.agentId === parentId && this.store.list('run').some(run => run.specialistId === parentId && !run.roomOf && (ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id)));
      if (agentLive) throw new Error(`${parent.name} is still working on #${task.taskNumber}. Stop it first (Stop in its chat, or desk_stop_run), then hand the task over.`);
      const steps = this.desk.memory.playbook(task.projectSlug, task.playbook || 'task').steps, before = task.step || '';
      if (step && !steps.some(item => item.id === step)) throw new Error(`No step "${step}" in this playbook.`);
      if (step) this.desk.localTasks.moveStep(taskId, step, { by, steps });
      let made;
      try { made = await this.clone(parentId, taskId, { by, caller, handOver: true, replacing: holder?.id || '', pick: holder?.provider ? { provider: holder.provider, model: holder.model, effort: holder.effort } : null }); }
      catch (error) { if (step && (this.desk.localTasks.get(taskId).step || '') !== before) this.desk.localTasks.moveStep(taskId, before, { by, steps }); throw error; }
      const still = holder && this.store.get('specialist', holder.id);
      if (still && still.shadowTask === taskId) this.store.put('specialist', still.id, { ...still, shadowTask: '', shadowFolder: '', updatedAt: now() });
      return made;
    }
    if (!this.store.get('specialist', toAgentId)) throw new Error('That clone has finished and was removed. Hand the task to its agent or to a new clone.');
    const task = this.desk.localTasks.get(taskId), target = this.desk.specialists.get(toAgentId);
    this.checkCaller(caller, target);
    if (target.shadowOf && target.shadowTask && target.shadowTask !== task.id) throw new Error(`That clone is on another task. Hand it to a free clone or to the agent.`);
    const holder = this.store.list('specialist').find(item => item.shadowTask === task.id);
    if (holder && brainOf(this.store, holder.id) !== brainOf(this.store, target.id)) throw new Error('Only a clone of the same agent, or the agent itself, can take it over.');
    const steps = this.desk.memory.playbook(target.projectSlug, task.playbook || 'task').steps;
    if (step) { if (!steps.some(item => item.id === step)) throw new Error(`No step "${step}" in this playbook.`); this.desk.localTasks.moveStep(task.id, step, { by, steps }); }
    const folder = task.cloneFolder && existsSync(task.cloneFolder) ? task.cloneFolder : '';
    if (holder && holder.id !== target.id) this.store.put('specialist', holder.id, { ...holder, shadowTask: '', shadowFolder: '', updatedAt: now() });
    if (target.shadowOf) this.store.put('specialist', target.id, { ...target, shadowTask: task.id, ...(folder ? { shadowFolder: folder, projectPath: folder, shadowBase: task.cloneBase || '', shadowHome: task.cloneHome || '' } : {}), updatedAt: now() });
    if (target.shadowOf && folder) for (const run of this.store.list('run').filter(item => item.specialistId === target.id && !item.roomOf)) this.desk.patchRun(run.id, { cwd: folder, projectPath: folder });
    this.give(task.id, target.id, by);
    await this.desk.specialistTurn(target.id, { prompt: this.prompt(target, this.desk.localTasks.get(task.id), steps, true), shown: this.shownLine(task, steps, true) });
    return { task: task.taskNumber, to: target.id, step: this.desk.localTasks.get(task.id).step };
  }

  notWhileWorking(taskId, toAgentId) {
    const holder = this.store.list('specialist').find(item => item.shadowTask === taskId);
    if (!holder || holder.id === toAgentId) return;
    const live = this.store.list('run').some(run => run.specialistId === holder.id && (ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id)));
    if (live) throw new Error('The clone on this task is still working. Stop it first (Stop in its chat, or desk_stop_run), then hand the task over.');
  }
  give(taskId, agentId, by) {
    const task = this.desk.localTasks.get(taskId), at = now();
    this.store.put('task', task.id, { ...task, chatWork: { agentId, at, givenBy: String(by).slice(0, 40), pickedAt: at }, takenBy: [...new Set([...(task.takenBy || []), agentId])], status: task.status === 'backlog' || task.status === 'todo' ? 'in_progress' : task.status, startedAt: task.startedAt || at, updatedAt: at });
  }

  shownLine(task, steps, resumed = false) {
    const fresh = this.desk.localTasks.get(task.id) || task, step = steps.find(item => item.id === fresh.step)?.name;
    return `${resumed ? 'Carry on with' : 'Work on'} #${fresh.taskNumber} ${fresh.title}${step ? `, from the ${step} step` : ''}.`;
  }
  stepSkills(projectSlug, steps) {
    let skills = []; try { skills = this.desk.toolbox?.skills?.(this.desk.memory.list?.().find(item => item.slug === projectSlug)?.path || '') || []; } catch { skills = []; }
    if (!skills.length) return {};
    const HINT = [[/cause|debug|investigat/i, 'debugging root cause'], [/^fix|build|implement/i, 'implement fix test driven development'], [/review/i, 'code review feedback'],
      [/plan/i, 'writing plans brainstorming design'], [/report/i, 'report summary explain'], [/pull request|ship/i, 'pull request finishing branch'], [/check|verify|test/i, 'verification before completion']];
    const out = {};
    for (const step of steps) {
      if (step.owner === 'you') continue;
      const hint = HINT.find(([pattern]) => pattern.test(step.name))?.[1] || step.name;
      const best = rank(skills, hint, 1)[0];
      if (best) out[step.id] = best.name;
    }
    return out;
  }
  prompt(agent, task, steps, resumed = false) {
    const at = Math.max(0, steps.findIndex(step => step.id === task.step));
    const skills = this.stepSkills(agent.projectSlug, steps);
    const lines = steps.map((step, index) => `${index + 1}. ${step.name}: done when ${step.doneWhen || 'it is done'}${skills[step.id] ? ` (skill: ${skills[step.id]}, open it with desk_run "skill:${skills[step.id]}")` : ''}${index === at ? '  (you are here)' : ''}`);
    return [
      `${resumed ? 'Carry on' : 'Work on'} task #${task.taskNumber} ${task.title}. You are a Shadow Clone of ${agent.name}: the same agent, with the same memory and rules, on this one task.`,
      `Follow the ${task.playbook === 'bug' ? 'bug fix' : task.playbook === 'feature' ? 'plan or feature' : 'everyday'} playbook, one step at a time, from step ${at + 1}:`,
      ...lines,
      'At the start of each step, use the skill named for it above. For a step with none, look for a skill for that step\'s job with desk_find (for example "debug root cause" for Find cause, "minimal clean fix" for Fix, "code review" for Review) and use the best match. When none fits, say so in one line and do the step yourself.',
      'Move the task on with desk_step when a step is done. A review that asks for changes sends it back to the fix step.',
      'Before you hand your work to review, check it against every lesson you have, one by one, so the reviewer has nothing left to find. The lessons are there so the same comment never comes twice.',
      'When a review asks for changes, save what it teaches right away with desk_learn while you fix it: it is shared at once with the original and every other clone. What every agent of the project should know also goes in the project memory with desk_memory_note.',
      task.cloneFolder ? `Your folder for this task is ${task.cloneFolder}, a git worktree of its own${task.cloneBase ? `, on a short-lived branch made from ${task.cloneBase}` : ''}; work only there and commit your work there. What earlier clones did on this task is in it.` : 'Work only in your own folder and commit your work.',
      task.cloneBase ? `When the task is done, Rex Desk brings your commits back onto ${task.cloneBase} and removes the folder. Its node_modules is linked to the shared packages: never run npm ci or npm install in it.` : '',
      'When the task is done you and your chat are removed, and only what you learned stays.',
      task.description ? `The task:\n${String(task.description).slice(0, 4000)}` : '',
    ].filter(Boolean).join('\n');
  }

  async home(parent) {
    const repository = this.desk.specialists.repository?.(parent.repositoryId, parent.projectPath) || this.store.config().repositories.find(item => item.id === parent.repositoryId) || null;
    if (repository?.plain) return null;
    for (const folder of [parent.projectPath, repository?.path]) {
      if (!folder || !existsSync(folder)) continue;
      try { return { ...(repository || {}), path: path.resolve(await git(folder, ['rev-parse', '--show-toplevel'])) }; } catch {}
    }
    return null;
  }
  async worktree(parent, task, id) {
    const home = await this.home(parent);
    if (!home) return {};
    let base = '';
    try { base = await git(home.path, ['symbolic-ref', '--quiet', '--short', 'HEAD']); } catch {}
    if (!base) throw new Error(`${parent.name}'s folder ${home.path} is not on a branch, so a clone would have nowhere to bring its work back to. Check out a branch there first.`);
    const root = path.join(workFolder(home.path, this.store.directory, this.store.config().repositories), 'clones');
    mkdirSync(root, { recursive: true });
    const branch = `temp/rex/${task.taskNumber || 'task'}/clone-${id.slice(0, 6)}`;
    const made = await createWorktree({ ...home, baseBranch: base }, root, branch, { name: `${task.taskNumber || 'task'}-${slugOf(parent.name, 30)}-${id.slice(0, 6)}` });
    try { this.linkPackages(home.path, made.directory); } catch {}
    return { folder: made.directory, base, home: home.path };
  }
  linkPackages(home, folder) {
    const shared = path.join(home, 'node_modules'), link = path.join(folder, 'node_modules');
    if (existsSync(shared) && !existsSync(link)) symlinkSync(shared, link, 'junction');
  }
  async dirty(folder) {
    const lines = (await git(folder, ['status', '--porcelain'])).split(/\r?\n/).filter(Boolean);
    return lines.some(line => line.slice(3).replace(/["/]+$/g, '').replace(/^"/, '') !== 'node_modules');
  }
  async checkedOut(home, branch) {
    const blocks = (await git(home, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/);
    const block = blocks.find(text => text.split(/\r?\n/).includes(`branch refs/heads/${branch}`));
    return block ? block.split(/\r?\n/)[0].replace(/^worktree /, '') : '';
  }
  bringBack(folder, base, home) {
    const next = (this.bringing || Promise.resolve()).then(() => this.bringBackNow(folder, base, home));
    this.bringing = next.catch(() => {});
    return next;
  }
  async bringBackNow(folder, base, home) {
    const branch = await git(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
    try { if (await this.dirty(folder)) return { ok: false, why: 'unsaved', branch }; } catch { return { ok: false, why: 'unsaved', branch }; }
    if (!branch) return { ok: false, why: 'not on its branch', branch };
    for (let tries = 0; tries < 3; tries++) {
      const old = await git(home, ['rev-parse', `refs/heads/${base}`]);
      const count = Number(await git(folder, ['rev-list', '--count', `${old}..HEAD`]));
      if (!count) return { ok: true, branch, brought: 0 };
      try { await git(folder, ['rebase', '--quiet', old]); } catch {
        const files = (await git(folder, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split(/\r?\n/).filter(Boolean);
        await git(folder, ['rebase', '--abort']).catch(() => {});
        return { ok: false, why: 'conflict', branch, files };
      }
      const head = await git(folder, ['rev-parse', 'HEAD']), at = await this.checkedOut(home, base);
      try {
        if (at) await git(at, ['merge', '--ff-only', '--quiet', head]);
        else await git(home, ['update-ref', `refs/heads/${base}`, head, old]);
        return { ok: true, branch, brought: count };
      } catch (error) {
        if (await git(home, ['rev-parse', `refs/heads/${base}`]) !== old) continue;
        return { ok: false, why: 'blocked', branch, detail: String(error.stderr || error.message || '').split(/\r?\n/).find(line => line.trim()) || '' };
      }
    }
    return { ok: false, why: 'busy', branch };
  }

  sweep() {
    const next = (this.sweeping || Promise.resolve()).then(() => this.sweepNow());
    this.sweeping = next.catch(() => {});
    return next;
  }
  async sweepNow() {
    const removed = [], kept = [];
    const clones = this.store.list('specialist').filter(item => item.shadowOf && this.here(item))
      .sort((left, right) => String(left.createdAt || '').localeCompare(String(right.createdAt || '')));
    for (const clone of clones) {
      const task = clone.shadowTask ? this.store.get('task', clone.shadowTask) : null;
      if (task && task.status !== 'done') continue;
      if (this.store.list('run').some(run => run.specialistId === clone.id && ACTIVE.includes(run.state))) continue;
      const own = task?.status === 'done' ? (task.cloneFolder || clone.shadowFolder) : clone.shadowFolder;
      const stillUsed = own && this.store.list('task').some(item => item.status !== 'done' && item.cloneFolder === own);
      const folder = own && !stillUsed && existsSync(own) ? own : '';
      const base = task?.cloneBase || clone.shadowBase || '', home = task?.cloneHome || clone.shadowHome || '';
      const back = !folder ? { ok: true } : base && home && existsSync(home) ? await this.bringBack(folder, base, home).catch(error => ({ ok: false, why: 'blocked', detail: error.message }))
        : { ok: await this.workSaved(folder, clone), why: 'unsaved' };
      if (folder && back.ok) await this.dropWorktree(clone, folder, home, back.branch, base);
      if (folder && !back.ok) kept.push(folder);
      this.dropChat(clone);
      this.store.delete('specialist', clone.id);
      removed.push(clone.id);
      const parent = this.store.get('specialist', clone.shadowOf), name = task ? ` #${task.taskNumber}` : '';
      const why = back.why === 'conflict' ? `bringing its commits back onto ${base} hit a conflict${back.files?.length ? ` in ${back.files.join(', ')}` : ''}`
        : back.why === 'blocked' ? `bringing its commits back onto ${base} was stopped${back.detail ? ` (${back.detail})` : ''}` : back.why === 'busy' ? `${base} kept moving while its commits were brought back` : '';
      if (parent?.runId && this.store.get('run', parent.runId)) this.store.event(parent.runId, 'message', { message: folder && !back.ok
        ? (why ? `A clone finished${name} and was removed, but ${why}. Nothing was forced: its work stays on branch ${back.branch} in ${folder}. Bring it onto ${base} yourself, then remove the folder.`
          : `A clone finished${name} and was removed. Its folder ${folder} still has work that is not ${base ? 'committed' : 'pushed'}, so it was kept.`)
        : `A clone finished${name} and was removed.${back.brought ? ` Its ${back.brought} ${back.brought === 1 ? 'commit is' : 'commits are'} on ${base} now.` : ''} What it learned is kept.` }, true);
    }
    return { removed, kept };
  }
  async workSaved(folder, clone) {
    try {
      if (await this.dirty(folder)) return false;
      const repository = this.store.config().repositories.find(item => item.id === clone.repositoryId);
      const bases = ['--remotes', ...(repository?.baseBranch ? [repository.baseBranch] : [])];
      const unpushed = (await git(folder, ['log', '--oneline', 'HEAD', '--not', ...bases])).trim();
      return !unpushed;
    } catch { return false; }
  }
  async dropWorktree(clone, folder, home = '', branch = '', base = '') {
    const repository = home || this.store.config().repositories.find(item => item.id === clone.repositoryId)?.path;
    if (!repository) return;
    try { await safeRemoveWorktree(repository, folder); } catch { return; }
    if (branch && base) { try { await git(repository, ['merge-base', '--is-ancestor', branch, base]); await git(repository, ['branch', '-D', branch]); } catch {} }
  }
  dropChat(clone) {
    const runs = this.store.list('run').filter(run => run.specialistId === clone.id);
    if (!clone.noCloud) { try { this.store.cloud?.forget?.(clone.id); } catch {} }
    this.store.transaction(() => {
      for (const run of runs) { this.store.db.prepare('DELETE FROM events WHERE run_id=?').run(run.id); this.store.delete('run', run.id); if (this.store.get('chatcopy', run.id)) this.store.delete('chatcopy', run.id); }
    });
  }
}
