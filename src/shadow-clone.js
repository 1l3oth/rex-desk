import { existsSync, lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { git, createWorktree, slug as slugOf } from './processes.js';
import { workFolder } from './work-folder.js';

// Shadow Clone (L199). An agent with many tasks makes one clone per task and they all work at the same time. A clone is a twin:
// the same picture, name, project, rules and memory; only its task differs. It follows the playbook of its task's kind (bug
// fix, or plan or feature), step by step, in a worktree of its own. When its task is done the clone and its chat are removed;
// what it learned stays, because a clone never had a memory of its own: every lesson and memory note of a clone is the
// original's (brainOf), so a lesson one clone learns is there for the original and every other clone on their next turn.
//
// Off for everyone until it ships: on only when the person turns it on in config (shadowClone: true) or REX_SHADOW_CLONE=1,
// and then only for an agent whose person read the short guide first (enable).

const now = () => new Date().toISOString();
const ACTIVE = ['starting', 'running', 'waiting', 'queued', 'verifying'];
export const SHADOW_MAX = 3;

// The root agent whose memory a clone uses. An agent that is not a clone is its own.
export function brainOf(store, agentId) {
  let id = String(agentId || ''), seen = 0;
  while (id && seen++ < 5) { const agent = store.get('specialist', id); if (!agent?.shadowOf) return id; id = agent.shadowOf; }
  return id;
}

// The kind of a task from its words, when the manager does not say: a bug, or a plan or new feature, or an everyday task.
export function taskKind(task = {}) {
  const words = `${task.title || ''} ${String(task.description || '').slice(0, 600)}`.toLowerCase();
  if (/\b(bug|fix|fails?|failing|broken|crash(es)?|error|wrong|regression|not working|doesn'?t work|can'?t|cannot|stuck)\b/.test(words)) return 'bug';
  if (/\b(plan|feature|add|new|build|design|support|allow|let users?|page|screen)\b/.test(words)) return 'feature';
  return 'task';
}

export class ShadowClones {
  constructor(desk) {
    this.desk = desk; this.store = desk.store; this.sweepTimer = null;
    // A task that is finished, or a clone's turn that ended, is a moment to tidy up. Only when there are clones at all.
    this.store.on?.('change', event => {
      if (!['task', 'run'].includes(event?.kind) || this.sweepTimer || !this.store.list('specialist').some(item => item.shadowOf)) return;
      this.sweepTimer = setTimeout(() => { this.sweepTimer = null; void this.sweep().catch(() => {}); }, 1500); this.sweepTimer.unref?.();
    });
  }
  available() { return process.env.REX_SHADOW_CLONE === '1' || this.store.config().shadowClone === true; }
  requireAvailable() { if (!this.available()) throw new Error('Shadow Clone is not turned on in Rex Desk yet.'); }
  clonesOf(agentId) { return this.store.list('specialist').filter(item => item.shadowOf === agentId); }
  isClone(agentId) { return Boolean(agentId && this.store.get('specialist', agentId)?.shadowOf); }

  // The person turns it on for one agent, only after reading the guide (the screen sends guideRead once they pressed
  // "I understand"). Only an agent whose project has the bug fix and feature playbooks (a code project) can have clones.
  enable(agentId, { on = true, guideRead = false, max } = {}) {
    this.requireAvailable();
    const agent = this.desk.specialists.get(agentId);
    if (agent.shadowOf) throw new Error('A clone cannot have clones of its own.');
    if (agent.kind === 'main') throw new Error('Rex Agent has no clones.');
    const shadow = { ...(agent.shadow || {}) };
    if (on) {
      if (!agent.projectSlug || this.desk.memory.playbookKind(agent.projectSlug) !== 'code') throw new Error('Shadow Clone needs a code project with the bug fix and feature playbooks.');
      if (!shadow.guideAt && !guideRead) throw new Error('Read the short Shadow Clone guide first, then turn it on.');
      if (guideRead && !shadow.guideAt) shadow.guideAt = now();
    }
    shadow.on = Boolean(on);
    if (max !== undefined) shadow.max = Math.max(1, Math.min(10, Math.round(Number(max) || SHADOW_MAX)));
    const updated = { ...agent, shadow, updatedAt: now() };
    this.store.put('specialist', agent.id, updated); return updated.shadow;
  }

  // One clone for one task. The task is given to the clone, set to the playbook of its kind at the first step (or kept at the
  // step it reached, so nothing starts again), and the clone starts on it in its own worktree.
  async clone(agentId, taskId, { kind = '', by = 'a manager' } = {}) {
    this.requireAvailable();
    const parent = this.desk.specialists.get(brainOf(this.store, agentId));
    if (!parent.shadow?.on) throw new Error(`Shadow Clone is off for ${parent.name}. The person turns it on in the agent's Setup tab, after the short guide.`);
    const task = this.desk.localTasks.get(taskId);
    if (task.status === 'done') throw new Error('That task is done.');
    if (task.projectSlug && task.projectSlug !== parent.projectSlug) throw new Error(`That task is for ${task.projectSlug}, not ${parent.projectSlug}.`);
    const waiting = this.desk.localTasks.openBlockers(task);
    if (waiting.length) throw new Error(`#${task.taskNumber} waits for ${waiting.map(item => `#${item.taskNumber}`).join(', ')}. It gets a clone when that is done.`);
    const working = this.clonesOf(parent.id);
    if (working.some(item => item.shadowTask === task.id)) throw new Error(`A clone is already on #${task.taskNumber}.`);
    const max = parent.shadow.max || SHADOW_MAX;
    if (working.length >= max) throw new Error(`${parent.name} already has ${working.length} clones working (most at once: ${max}).`);
    const picked = ['bug', 'feature', 'task'].includes(kind) ? kind : (task.playbook || taskKind(task));
    const steps = this.desk.memory.playbook(parent.projectSlug, picked).steps;
    const id = randomUUID();
    const folder = await this.worktree(parent, task, id);
    const clone = { id, name: parent.name, slug: `${parent.slug}-clone-${id.slice(0, 6)}`, shadowOf: parent.id, shadowTask: task.id, avatar: parent.avatar || '', cover: parent.cover || '',
      projectSlug: parent.projectSlug, projectPath: folder || parent.projectPath, shadowFolder: folder, repositoryId: parent.repositoryId || '', purpose: parent.purpose || '', rules: parent.rules || '',
      provider: parent.provider, model: parent.model || '', effort: parent.effort || '', profile: parent.profile || '', node: parent.node || '', noCloud: true, createdBy: String(by).slice(0, 40), createdAt: now(), lessons: [] };
    this.store.put('specialist', id, clone);
    // The task keeps its step when it had one on this playbook: a clone picks up where the last one stopped.
    const onPlaybook = (task.playbook || 'task') === picked && steps.some(step => step.id === task.step);
    this.store.put('task', task.id, { ...this.desk.localTasks.get(task.id), playbook: picked, updatedAt: now() });
    if (!onPlaybook) this.desk.localTasks.moveStep(task.id, steps[0]?.id || '', { by: `clone of ${parent.name}`, steps });
    this.give(task.id, id, by);
    await this.desk.specialistTurn(id, { prompt: this.prompt(clone, this.desk.localTasks.get(task.id), steps) });
    return { clone: id, agent: parent.name, task: task.taskNumber, kind: picked, step: this.desk.localTasks.get(task.id).step, folder };
  }

  // Every task in the agent's line that can start now gets a clone, up to the most at once. A task that waits on another one
  // gets none until that one is done (the sweep runs again when a task finishes).
  async cloneLine(agentId, { by = 'a manager' } = {}) {
    this.requireAvailable();
    const parent = this.desk.specialists.get(brainOf(this.store, agentId)), made = [], waiting = [];
    const taken = new Set(this.clonesOf(parent.id).map(item => item.shadowTask));
    for (const task of this.desk.localTasks.laneList(parent.id)) {
      if (task.status === 'done' || taken.has(task.id)) continue;
      if (this.desk.localTasks.openBlockers(task).length) { waiting.push(task.taskNumber); continue; }
      if (this.clonesOf(parent.id).length >= (parent.shadow?.max || SHADOW_MAX)) break;
      made.push(await this.clone(parent.id, task.id, { by }));
    }
    return { made, waiting };
  }

  // Any twin (the original or another clone) takes the task from the step it reached, or from a step given here.
  async handOver(taskId, toAgentId, { step = '', by = 'a manager' } = {}) {
    this.requireAvailable();
    const task = this.desk.localTasks.get(taskId), target = this.desk.specialists.get(toAgentId);
    const holder = this.store.list('specialist').find(item => item.shadowTask === task.id);
    if (holder && brainOf(this.store, holder.id) !== brainOf(this.store, target.id)) throw new Error('Only a twin of the same agent can take it over.');
    const steps = this.desk.memory.playbook(target.projectSlug, task.playbook || 'task').steps;
    if (step) { if (!steps.some(item => item.id === step)) throw new Error(`No step "${step}" in this playbook.`); this.desk.localTasks.moveStep(task.id, step, { by, steps }); }
    if (holder && holder.id !== target.id) this.store.put('specialist', holder.id, { ...holder, shadowTask: '', updatedAt: now() });
    if (target.shadowOf) this.store.put('specialist', target.id, { ...target, shadowTask: task.id, updatedAt: now() });
    this.give(task.id, target.id, by);
    await this.desk.specialistTurn(target.id, { prompt: this.prompt(target, this.desk.localTasks.get(task.id), steps, true) });
    return { task: task.taskNumber, to: target.id, step: this.desk.localTasks.get(task.id).step };
  }

  give(taskId, agentId, by) {
    const task = this.desk.localTasks.get(taskId), at = now();
    this.store.put('task', task.id, { ...task, chatWork: { agentId, at, givenBy: String(by).slice(0, 40), pickedAt: at }, takenBy: [...new Set([...(task.takenBy || []), agentId])], status: task.status === 'backlog' || task.status === 'todo' ? 'in_progress' : task.status, startedAt: task.startedAt || at, updatedAt: at });
  }

  // What the clone is told: its task, the steps of its playbook, the skill for each step, and that its lessons are shared.
  prompt(agent, task, steps, resumed = false) {
    const at = Math.max(0, steps.findIndex(step => step.id === task.step));
    const lines = steps.map((step, index) => `${index + 1}. ${step.name}: done when ${step.doneWhen || 'it is done'}${index === at ? '  (you are here)' : ''}`);
    return [
      `${resumed ? 'Carry on' : 'Work on'} task #${task.taskNumber} ${task.title}. You are a Shadow Clone of ${agent.name}: the same agent, with the same memory and rules, on this one task.`,
      `Follow the ${task.playbook === 'bug' ? 'bug fix' : task.playbook === 'feature' ? 'plan or feature' : 'everyday'} playbook, one step at a time, from step ${at + 1}:`,
      ...lines,
      'At the start of each step, look for a skill for that step\'s job with desk_find (for example "debug root cause" for Find cause, "minimal clean fix" for Fix, "code review" for Review) and use the best match. When none fits, say so in one line and do the step yourself.',
      'Move the task on with desk_step when a step is done. A review that asks for changes sends it back to the fix step.',
      'Save every lesson right away with desk_learn, for example from review feedback: it is shared at once with the original and every other clone.',
      'Work only in your own folder. Commit your work; when the task is done you and your chat are removed, and only what you learned stays.',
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
      const folder = clone.shadowFolder && existsSync(clone.shadowFolder) ? clone.shadowFolder : '';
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
    // A node_modules link would be followed by git worktree remove and empty the shared packages: the link goes first, alone.
    const modules = path.join(folder, 'node_modules');
    try { if (lstatSync(modules).isSymbolicLink()) rmdirSync(modules); } catch { /* none */ }
    try { if (lstatSync(modules).isSymbolicLink()) return; } catch { /* gone: good */ }
    try { await git(repository.path, ['worktree', 'remove', folder]); } catch { /* left for the worktree cleanup */ }
  }
  dropChat(clone) {
    const runs = this.store.list('run').filter(run => run.specialistId === clone.id);
    this.store.transaction(() => {
      for (const run of runs) { this.store.db.prepare('DELETE FROM events WHERE run_id=?').run(run.id); this.store.delete('run', run.id); }
    });
  }
}
