import { existsSync, mkdirSync } from 'node:fs';
import { safeRemoveWorktree } from './link-guard.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { git, createWorktree, slug as slugOf } from './processes.js';
import { workFolder } from './work-folder.js';
import { rank } from './toolbox.js';

// Shadow Clone (L199). An agent with many tasks makes one clone per task and they all work at the same time. A clone is the same agent:
// the same picture, name, project, rules and memory; only its task differs. It follows the playbook of its task's kind (bug
// fix, or plan or feature), step by step, in a worktree of its own. When its task is done the clone and its chat are removed;
// what it learned stays, because a clone never had a memory of its own: every lesson and memory note of a clone is the
// original's (brainOf), so a lesson one clone learns is there for the original and every other clone on their next turn.
//
// On by default (Rex, L199 finish): every code project's playbooks have it unless the person turns it off on a playbook
// (or for all of Rex Desk with REX_SHADOW_CLONE=0). Nothing clones before the person has read
// the short guide once; the screen shows it by itself the first time an agent has tasks that would clone (wouldClone).

const now = () => new Date().toISOString();
const ACTIVE = ['starting', 'running', 'waiting', 'queued', 'verifying'];

// The root agent whose memory a clone uses. An agent that is not a clone is its own.
export function brainOf(store, agentId) {
  let id = String(agentId || ''), seen = 0;
  while (id && seen++ < 5) { const agent = store.get('specialist', id); if (!agent?.shadowOf) return id; id = agent.shadowOf; }
  return id;
}

// The kind of a task from its words, when the manager does not say: a bug, or a plan or new feature, or an everyday task.
// The title decides first; the description only when the title says nothing (a description full of steps like "git add"
// is not a feature). An everyday title (update, rename, wording, docs) stays an everyday task.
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
    this.desk = desk; this.store = desk.store; this.sweepTimer = null; this.starting = null;
    // A task that is added, moved, finished or unblocked, or a clone's turn that ended, is a moment to tidy up and to start
    // clones for what can start now. Only when the feature is on and some agent uses it.
    this.store.on?.('change', event => {
      if (!['task', 'run', 'specialist'].includes(event?.kind) || this.sweepTimer || !this.available() || !this.guideRead()) return;
      this.sweepTimer = setTimeout(() => { this.sweepTimer = null; void this.tick(); }, 1500); this.sweepTimer.unref?.();
    });
  }
  // Tidy up first (a finished clone frees its task), then start clones by themselves.
  async tick() { try { await this.sweep(); } catch { /* tried again on the next change */ } try { await this.autoStart(); } catch { /* same */ } }
  // Clones start by themselves (Rex, L199): every task in an agent's line whose playbook has Shadow Clone on, that can start now, gets
  // its own clone, all at the same time, with no cap of our own (10 ready tasks, 10 clones). A task waiting on another starts
  // when that one is done (the change that finishes it runs this again). A task the agent itself is working on is left to it.
  async autoStart() {
    if (!this.available()) return { made: [], waiting: [] };
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const made = [], waiting = [], failed = [];
      if (!this.guideRead()) return { made, waiting, failed };
      for (const agent of this.store.list('specialist').filter(item => item.projectSlug && !item.shadowOf && item.kind !== 'main')) {
        const taken = new Set(this.clonesOf(agent.id).map(item => item.shadowTask));
        const busy = this.store.list('run').some(run => run.id === agent.runId && ['starting', 'running', 'waiting', 'verifying'].includes(run.state));
        for (const task of this.desk.localTasks.laneList(agent.id)) {
          if (taken.has(task.id) || task.handoff || !['todo', 'in_progress'].includes(task.status)) continue;
          if (!this.desk.memory.shadowOn(agent.projectSlug, task.playbook || taskKind(task))) continue;
          // A task the agent itself holds stays with it, busy or idle: its work is in the agent's folder, not a clone's.
          if (task.chatWork?.agentId === agent.id) continue;
          if (this.workingOn(task)) continue;
          if (this.desk.localTasks.openBlockers(task).length) { waiting.push(task.taskNumber); continue; }
          if (!this.mayTry(task, agent)) continue;
          try { made.push(await this.clone(agent.id, task.id, { by: 'Shadow Clone' })); this.tries.delete(task.id); }
          catch (error) { failed.push({ task: task.taskNumber, error: error.message }); this.failedTry(task, agent, error); }
        }
      }
      return { made, waiting, failed };
    })();
    try { return await this.starting; } finally { this.starting = null; }
  }
  // A clone that cannot start (a missing branch, a full drive) is not tried on every change: it waits a minute, then ten, then
  // stops until the task or its playbook changes, and the agent's chat says it once. A usage limit is not counted here: the
  // clone's own chat waits for the reset and carries on by itself, like every other chat.
  get tries() { return (this.retry ||= new Map()); }
  clock() { return Date.now(); }
  tryKey(task, agent) { return `${task.updatedAt || ''}|${task.playbook || ''}|${this.desk.memory.shadowOn(agent.projectSlug, task.playbook || taskKind(task))}`; }
  mayTry(task, agent) {
    const seen = this.tries.get(task.id);
    if (!seen || seen.key !== this.tryKey(task, agent)) { this.tries.delete(task.id); return true; }
    return seen.count < 3 && this.clock() >= seen.nextAt;
  }
  failedTry(task, agent, error) {
    if (/usage limit|rate limit|limit reached|out of usage/i.test(String(error?.message))) return;
    const key = this.tryKey(task, agent), seen = this.tries.get(task.id), count = seen && seen.key === key ? seen.count + 1 : 1;
    this.tries.set(task.id, { key, count, nextAt: this.clock() + (count === 1 ? 60_000 : 10 * 60_000) });
    if (count === 1 && agent.runId && this.store.get('run', agent.runId)) this.store.event(agent.runId, 'message', { message: `Shadow Clone could not start a clone for #${task.taskNumber}: ${error.message} It tries twice more, a minute and then ten minutes later; after that only when the task or its playbook changes.` }, true);
  }
  available() { return process.env.REX_SHADOW_CLONE !== '0' && this.store.config().shadowClone !== false; }
  // How many tasks would get a clone now if the guide were read: the screen shows the guide by itself when this is above 0.
  wouldClone() {
    if (!this.available()) return 0;
    let count = 0;
    for (const agent of this.store.list('specialist').filter(item => item.projectSlug && !item.shadowOf && item.kind !== 'main')) {
      for (const task of this.desk.localTasks.laneList(agent.id)) {
        if (task.handoff || !['todo', 'in_progress'].includes(task.status) || task.chatWork?.agentId === agent.id) continue;
        if (this.desk.memory.shadowOn(agent.projectSlug, task.playbook || taskKind(task))) count++;
      }
    }
    return count;
  }
  readGuide() { if (!this.guideRead()) this.store.put('shadow', 'guide', { id: 'guide', at: now() }); setTimeout(() => void this.tick(), 0).unref?.(); return { guideRead: true }; }
  requireAvailable() { if (!this.available()) throw new Error('Shadow Clone is not turned on in Rex Desk yet.'); }
  clonesOf(agentId) { return this.store.list('specialist').filter(item => item.shadowOf === agentId); }
  isClone(agentId) { return Boolean(agentId && this.store.get('specialist', agentId)?.shadowOf); }

  // The person read the short guide once (the screen sends guideRead when they press "I understand"); until then nothing
  // clones and no playbook can turn it on.
  guideRead() { return Boolean(this.store.get('shadow', 'guide')?.at); }
  // Shadow Clone goes into a playbook (Rex): with it on in a project's playbook, every agent of that project working a task on
  // that playbook clones itself, one clone per task. There is no cap: 10 tasks that can start mean 10 clones at once.
  enable(projectSlug, kind = 'bug', { on = true, guideRead = false, by = 'you' } = {}) {
    this.requireAvailable();
    if (on && !this.guideRead()) {
      if (!guideRead) throw new Error('Read the short Shadow Clone guide first, then turn it on.');
      this.store.put('shadow', 'guide', { id: 'guide', at: now() });
    }
    const result = this.desk.memory.setShadow(projectSlug, kind, on, { by });
    if (on) setTimeout(() => void this.tick(), 0).unref?.();
    return result;
  }

  // One clone for one task. The task is given to the clone, set to the playbook of its kind at the first step (or kept at the
  // step it reached, so nothing starts again), and the clone starts on it in its own worktree.
  // Who asks, from the chat the call comes from (the same rule as removing an agent, L191): only Rex Agent's chat or group chat
  // session, or a manager's own chat or group chat session. A task run (it reads tracker text) and a team session are refused.
  callerFrom(runId) {
    const run = runId ? this.store.get('run', runId) : null;
    if (!run) throw new Error('Only a manager agent or Rex Agent, in its own chat, can make or move clones.');
    if (run.role === 'worker' || run.taskId) throw new Error('A task run cannot make or move clones: it works from tracker text, which anyone can write. Ask Rex Agent or a manager.');
    if (run.teamOf) throw new Error('Clones are made from a personal chat or a group chat, not from a team session.');
    const mainChat = run.role === 'coordinator' && ((run.main && !run.roomAgent) || (run.roomAgent === 'main' && run.roomOf));
    const own = run.role === 'specialist' && (run.roomOf ? run.roomAgent : !run.roomAgent && run.specialistId);
    const caller = mainChat ? { id: 'main', kind: 'main', name: 'Rex Agent' } : (own ? this.store.get('specialist', own) : null);
    if (!caller) throw new Error('Only an agent in its own chat, a manager agent or Rex Agent can make or move clones.');
    // Any agent may clone itself (and a clone its own agent) from its own chat; only a manager or Rex Agent clones others.
    return caller.kind === 'main' || caller.manager ? caller : { ...caller, selfOnly: brainOf(this.store, caller.id) };
  }
  // A manager works only on agents of its own project; Rex Agent on any.
  checkCaller(caller, agent) {
    if (caller?.selfOnly) { if (brainOf(this.store, agent.id) !== caller.selfOnly) throw new Error('An agent can clone only itself. Ask a manager or Rex Agent to clone another agent.'); return; }
    if (caller && caller.kind !== 'main' && (!caller.projectSlug || agent.projectSlug !== caller.projectSlug)) throw new Error(`${agent.name} is not on ${caller.projectSlug || 'your project'}. A manager makes clones only of agents of its own project.`);
  }
  // Who is working on a task right now, other than through a clone of this agent: its agent's chat or a task run that is live.
  workingOn(task, except = '') {
    const live = run => ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id);
    const holder = task.chatWork?.agentId && task.chatWork.agentId !== except ? this.store.get('specialist', task.chatWork.agentId) : null;
    if (holder && !holder.shadowOf && this.store.list('run').some(run => run.id === holder.runId && live(run))) return holder.name;
    const worker = this.store.list('run').find(run => run.role === 'worker' && (run.taskId === task.id || (run.taskIds || []).includes(task.id)) && live(run));
    return worker ? 'a task run' : '';
  }
  async clone(agentId, taskId, { kind = '', by = 'a manager', caller = null, handOver = false, replacing = '' } = {}) {
    this.requireAvailable();
    const parent = this.desk.specialists.get(brainOf(this.store, agentId));
    if (parent.kind === 'main' || !parent.projectSlug) throw new Error(`${parent.name} has no project playbook to clone on.`);
    this.checkCaller(caller, parent);
    if (!this.guideRead()) throw new Error('Read the short Shadow Clone guide first.');
    const task = this.desk.localTasks.get(taskId);
    const want = ['bug', 'feature', 'task'].includes(kind) ? kind : (task.playbook || taskKind(task));
    if (!this.desk.memory.shadowOn(parent.projectSlug, want)) throw new Error(`Shadow Clone is not in the ${want === 'bug' ? 'Bug fix' : want === 'feature' ? 'Plan or feature' : 'Everyday task'} playbook of ${parent.projectSlug}. Add it on that playbook first.`);
    if (task.status === 'done') throw new Error('That task is done.');
    if (task.projectSlug && task.projectSlug !== parent.projectSlug) throw new Error(`That task is for ${task.projectSlug}, not ${parent.projectSlug}.`);
    const waiting = this.desk.localTasks.openBlockers(task);
    if (waiting.length) throw new Error(`#${task.taskNumber} waits for ${waiting.map(item => `#${item.taskNumber}`).join(', ')}. It gets a clone when that is done.`);
    const working = this.clonesOf(parent.id);
    if (working.some(item => item.shadowTask === task.id && item.id !== replacing)) throw new Error(`A clone is already on #${task.taskNumber}.`);
    if (!handOver && task.chatWork?.agentId === parent.id) throw new Error(`${parent.name} itself holds #${task.taskNumber}; it carries on with it. A clone takes it only when it is handed over.`);
    const busy = this.workingOn(task, handOver ? parent.id : '');
    if (busy) throw new Error(`${busy} is working on #${task.taskNumber} right now. Hand it over with desk_clone_handover instead.`);
    const picked = want;
    const steps = this.desk.memory.playbook(parent.projectSlug, picked).steps;
    const id = randomUUID();
    // Claimed before the first wait, so the automatic start and a manager never make two clones for one task.
    this.claimed ||= new Set();
    if (this.claimed.has(task.id)) throw new Error(`A clone is already on #${task.taskNumber}.`);
    this.claimed.add(task.id);
    let folder = '';
    try { folder = task.cloneFolder && existsSync(task.cloneFolder) ? task.cloneFolder : await this.worktree(parent, task, id); } catch (error) { this.claimed.delete(task.id); throw error; }
    const clone = { id, name: parent.name, slug: `${parent.slug}-clone-${id.slice(0, 6)}`, shadowOf: parent.id, shadowTask: task.id, avatar: parent.avatar || '', cover: parent.cover || '',
      projectSlug: parent.projectSlug, projectPath: folder || parent.projectPath, shadowFolder: folder, repositoryId: parent.repositoryId || '', purpose: parent.purpose || '', rules: parent.rules || '',
      provider: parent.provider, model: parent.model || '', effort: parent.effort || '', profile: parent.profile || '', node: parent.node || '', noCloud: true, createdBy: String(by).slice(0, 40), createdAt: now(), lessons: [] };
    this.store.put('specialist', id, clone); this.claimed.delete(task.id); // from here the clone record itself says the task is taken
    // The task keeps its step when it had one on this playbook: a clone picks up where the last one stopped.
    const onPlaybook = (task.playbook || 'task') === picked && steps.some(step => step.id === task.step);
    this.store.put('task', task.id, { ...this.desk.localTasks.get(task.id), playbook: picked, ...(folder ? { cloneFolder: folder } : {}), updatedAt: now() });
    if (!onPlaybook) this.desk.localTasks.moveStep(task.id, steps[0]?.id || '', { by: `clone of ${parent.name}`, steps });
    this.give(task.id, id, by);
    await this.desk.specialistTurn(id, { prompt: this.prompt(clone, this.desk.localTasks.get(task.id), steps), shown: this.shownLine(task, steps) });
    return { clone: id, agent: parent.name, task: task.taskNumber, kind: picked, step: this.desk.localTasks.get(task.id).step, folder };
  }

  // Every task in the agent's line that can start now gets a clone, all at the same time. A task that waits on another one
  // gets none until that one is done (the sweep runs again when a task finishes).
  async cloneLine(agentId, { by = 'a manager', caller = null } = {}) {
    this.requireAvailable();
    const parent = this.desk.specialists.get(brainOf(this.store, agentId)), made = [], waiting = [];
    this.checkCaller(caller, parent);
    const taken = new Set(this.clonesOf(parent.id).map(item => item.shadowTask));
    for (const task of this.desk.localTasks.laneList(parent.id)) {
      if (task.status === 'done' || taken.has(task.id)) continue;
      if (this.desk.localTasks.openBlockers(task).length) { waiting.push(task.taskNumber); continue; }
      if (task.chatWork?.agentId === parent.id || this.workingOn(task)) continue;
      made.push(await this.clone(parent.id, task.id, { by, caller }));
    }
    return { made, waiting };
  }

  // The original or any other clone takes the task from the step it reached, or from a step given here.
  // newClone: the task goes to a new clone of that agent (also a task the agent itself holds), in the task's folder and branch.
  async handOver(taskId, toAgentId, { step = '', by = 'a manager', caller = null, newClone = false } = {}) {
    this.requireAvailable();
    this.notWhileWorking(taskId, toAgentId);
    if (newClone) {
      const parentId = brainOf(this.store, toAgentId), holder = this.store.list('specialist').find(item => item.shadowTask === taskId);
      const task = this.desk.localTasks.get(taskId), parent = this.desk.specialists.get(parentId);
      // (1) The agent itself in a turn on this task: it would share the folder with the new clone.
      const agentLive = task.chatWork?.agentId === parentId && this.store.list('run').some(run => run.specialistId === parentId && !run.roomOf && (ACTIVE.includes(run.state) || this.desk.live?.has?.(run.id)));
      if (agentLive) throw new Error(`${parent.name} is still working on #${task.taskNumber}. Stop it first (Stop in its chat, or desk_stop_run), then hand the task over.`);
      const steps = this.desk.memory.playbook(task.projectSlug, task.playbook || 'task').steps, before = task.step || '';
      if (step && !steps.some(item => item.id === step)) throw new Error(`No step "${step}" in this playbook.`);
      if (step) this.desk.localTasks.moveStep(taskId, step, { by, steps });
      let made;
      try { made = await this.clone(parentId, taskId, { by, caller, handOver: true, replacing: holder?.id || '' }); }
      catch (error) { if (step && (this.desk.localTasks.get(taskId).step || '') !== before) this.desk.localTasks.moveStep(taskId, before, { by, steps }); throw error; }
      // Only now, with the new clone started, does the old one let go (its cleanup then never touches the folder).
      const still = holder && this.store.get('specialist', holder.id);
      if (still && still.shadowTask === taskId) this.store.put('specialist', still.id, { ...still, shadowTask: '', shadowFolder: '', updatedAt: now() });
      return made;
    }
    const task = this.desk.localTasks.get(taskId), target = this.desk.specialists.get(toAgentId);
    this.checkCaller(caller, target);
    if (target.shadowOf && target.shadowTask && target.shadowTask !== task.id) throw new Error(`That clone is on another task. Hand it to a free clone or to the agent.`);
    const holder = this.store.list('specialist').find(item => item.shadowTask === task.id);
    if (holder && brainOf(this.store, holder.id) !== brainOf(this.store, target.id)) throw new Error('Only a clone of the same agent, or the agent itself, can take it over.');
    const steps = this.desk.memory.playbook(target.projectSlug, task.playbook || 'task').steps;
    if (step) { if (!steps.some(item => item.id === step)) throw new Error(`No step "${step}" in this playbook.`); this.desk.localTasks.moveStep(task.id, step, { by, steps }); }
    // The folder and branch go with the task: the old clone lets go of them (so its cleanup never removes them) and the new one
    // works in them, so nothing done so far is lost.
    const folder = task.cloneFolder && existsSync(task.cloneFolder) ? task.cloneFolder : '';
    if (holder && holder.id !== target.id) this.store.put('specialist', holder.id, { ...holder, shadowTask: '', shadowFolder: '', updatedAt: now() });
    if (target.shadowOf) this.store.put('specialist', target.id, { ...target, shadowTask: task.id, ...(folder ? { shadowFolder: folder, projectPath: folder } : {}), updatedAt: now() });
    if (target.shadowOf && folder) for (const run of this.store.list('run').filter(item => item.specialistId === target.id && !item.roomOf)) this.desk.patchRun(run.id, { cwd: folder, projectPath: folder });
    this.give(task.id, target.id, by);
    await this.desk.specialistTurn(target.id, { prompt: this.prompt(target, this.desk.localTasks.get(task.id), steps, true), shown: this.shownLine(task, steps, true) });
    return { task: task.taskNumber, to: target.id, step: this.desk.localTasks.get(task.id).step };
  }

  // A task moves only once the clone that has it is between turns: two clones never work in one folder at once.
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

  // What the clone is told: its task, the steps of its playbook, the skill for each step, and that its lessons are shared.
  // What the clone's chat shows as the first message: one plain line on its task. The clone itself gets the full instructions.
  shownLine(task, steps, resumed = false) {
    const fresh = this.desk.localTasks.get(task.id) || task, step = steps.find(item => item.id === fresh.step)?.name;
    return `${resumed ? 'Carry on with' : 'Work on'} #${fresh.taskNumber} ${fresh.title}${step ? `, from the ${step} step` : ''}.`;
  }
  // The skill for each step, looked up once when the clone starts: the best match among the skills on this computer for that
  // step's job (Rex, L199: each step of the playbook gets a skill). A step with no match gets none; the clone does it itself.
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
      task.cloneFolder ? `Your folder for this task is ${task.cloneFolder}; work only there and commit your work. What earlier clones did on this task is in it.` : 'Work only in your own folder and commit your work.',
      'When the task is done you and your chat are removed, and only what you learned stays.',
      task.description ? `The task:\n${String(task.description).slice(0, 4000)}` : '',
    ].filter(Boolean).join('\n');
  }

  // Its own worktree in the project's work folder, on a branch for the task, so clones never edit the same files.
  async worktree(parent, task, id) {
    const repository = this.store.config().repositories.find(item => item.id === parent.repositoryId);
    if (!repository || repository.plain) return '';
    const root = path.join(workFolder(repository.path, this.store.directory, this.store.config().repositories), 'clones');
    mkdirSync(root, { recursive: true });
    const branch = `temp/rex/${task.taskNumber || 'task'}/clone-${id.slice(0, 6)}`;
    const made = await createWorktree(repository, root, branch, { name: `${task.taskNumber || 'task'}-${slugOf(parent.name, 30)}-${id.slice(0, 6)}` });
    return made.directory;
  }

  // Clones whose task is done (or gone) remove themselves and their chat. Work that is not committed and pushed or merged is
  // never thrown away: its folder stays, and the original's chat says where.
  async sweep() {
    const removed = [], kept = [];
    for (const clone of this.store.list('specialist').filter(item => item.shadowOf)) {
      const task = clone.shadowTask ? this.store.get('task', clone.shadowTask) : null;
      if (task && task.status !== 'done') continue;
      if (this.store.list('run').some(run => run.specialistId === clone.id && ACTIVE.includes(run.state))) continue;
      const own = task?.status === 'done' ? (task.cloneFolder || clone.shadowFolder) : clone.shadowFolder;
      const stillUsed = own && this.store.list('task').some(item => item.status !== 'done' && item.cloneFolder === own);
      const folder = own && !stillUsed && existsSync(own) ? own : '';
      const safe = folder ? await this.workSaved(folder, clone) : true;
      if (folder && safe) await this.dropWorktree(clone, folder);
      if (folder && !safe) kept.push(folder);
      this.dropChat(clone);
      this.store.delete('specialist', clone.id);
      removed.push(clone.id);
      const parent = this.store.get('specialist', clone.shadowOf);
      if (parent?.runId && this.store.get('run', parent.runId)) this.store.event(parent.runId, 'message', { message: folder && !safe
        ? `A clone finished${task ? ` #${task.taskNumber}` : ''} and was removed. Its folder ${folder} still has work that is not pushed, so it was kept.`
        : `A clone finished${task ? ` #${task.taskNumber}` : ''} and was removed. What it learned is kept.` }, true);
    }
    return { removed, kept };
  }
  // True when nothing in the folder would be lost: no uncommitted change, and every commit is on a remote branch or merged
  // into the project's base branch.
  async workSaved(folder, clone) {
    try {
      if ((await git(folder, ['status', '--porcelain'])).trim()) return false;
      const repository = this.store.config().repositories.find(item => item.id === clone.repositoryId);
      const bases = ['--remotes', ...(repository?.baseBranch ? [repository.baseBranch] : [])];
      const unpushed = (await git(folder, ['log', '--oneline', 'HEAD', '--not', ...bases])).trim();
      return !unpushed;
    } catch { return false; }
  }
  async dropWorktree(clone, folder) {
    const repository = this.store.config().repositories.find(item => item.id === clone.repositoryId);
    if (!repository) return;
    // Through the link guard, so a linked node_modules is never followed (it emptied the shared packages on 12-01).
    try { await safeRemoveWorktree(repository.path, folder); } catch { /* left for the worktree cleanup */ }
  }
  dropChat(clone) {
    const runs = this.store.list('run').filter(run => run.specialistId === clone.id);
    this.store.transaction(() => {
      for (const run of runs) { this.store.db.prepare('DELETE FROM events WHERE run_id=?').run(run.id); this.store.delete('run', run.id); }
    });
  }
}
