import { randomUUID } from 'node:crypto';

// Rex Desk's own task list, for work that lives in no tracker: a personal project, an idea, a step an agent splits off.
// Modelled on Orbit's tasks: a status workflow, tags, a checklist, subtasks and blockers, an assigned agent, and comments.
// A local task is an ordinary task record (source "local"), so it can be assigned, dispatched and ranked like a synced one.
export const LOCAL_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done'];
export const STATUS_NAMES = { backlog: 'Backlog', todo: 'To do', in_progress: 'In progress', in_review: 'In review', blocked: 'Blocked', done: 'Done' };
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
// A run moving through its phases moves its local task along the same way a tracker status would.
const PHASE_STATUS = { working: 'in_progress', review: 'in_review', done: 'done' };
// How long adding a task waits for the cloud to hand out its number before counting on this computer.
const CLAIM_MS = 5000;

const now = () => new Date().toISOString();
const text = (value, limit) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, limit);
const list = (value, limit = 20, size = 60) => [...new Set([].concat(value || []).flatMap(item => String(item).split(',')).map(item => item.trim().slice(0, size)).filter(Boolean))].slice(0, limit);
const day = value => { const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || '')); return match ? match[1] : ''; };

// A task by its id ("local:...", a tracker id) or by its number: L37, #L37, l37 or just 37 for a Rex Desk task.
export function findTask(store, ref) {
  const key = String(ref ?? '').trim().replace(/^#/, ''); if (!key) return null;
  const direct = store.get('task', key); if (direct) return direct;
  const number = /^L?\d+$/i.test(key) ? `L${key.replace(/^L/i, '')}` : '';
  return (number && store.list('task').find(task => task.local && task.taskNumber === number)) || null;
}

// Any task, Rex Desk or tracker, by what an agent is likely to have in hand: its id, a Rex Desk number (L37), a tracker's
// number or id, the task's link (full address, or its short code like "2OLx" from https://flow.team/l/2OLx), or the start of a
// long tracker id (8 characters or more, like an Orbit "70daf32d"). A link code or id start that fits several tasks finds none.
export function findAnyTask(store, ref) {
  const key = String(ref ?? '').trim().replace(/^#/, ''); if (!key) return null;
  const local = findTask(store, key); if (local) return local;
  const tasks = store.list('task');
  const exact = tasks.find(task => String(task.taskNumber || '') === key || String(task.externalId || '') === key);
  if (exact) return exact;
  const only = list => (list.length === 1 ? list[0] : null);
  const tail = url => String(url || '').replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
  if (/^https?:\/\//i.test(key)) return only(tasks.filter(task => task.url && String(task.url).replace(/\/+$/, '') === key.replace(/\/+$/, '')));
  const linked = only(tasks.filter(task => task.url && tail(task.url) === key));
  if (linked) return linked;
  if (key.length >= 8 && /^[\w-]+$/.test(key)) return only(tasks.filter(task => String(task.externalId || '').toLowerCase().startsWith(key.toLowerCase())));
  return null;
}

export class LocalTasks {
  // stepsOf(task): the task's playbook steps (memory.playbook), so a task marked done lands on its last step.
  constructor(store, { stepsOf = () => [] } = {}) { this.store = store; this.stepsOf = stepsOf; }
  all() { return this.store.list('task').filter(task => task.local); }
  get(id) {
    const task = findTask(this.store, id);
    if (!task?.local) throw new Error(`No Rex Desk task "${id}". Tasks from Flow or Morningmate are changed in their tracker.`);
    return task;
  }
  nextNumber() { return Math.max(0, ...this.all().map(task => Number(String(task.taskNumber).replace(/^L/, '')) || 0)) + 1; }
  project(slug) { const value = text(slug, 80).toLowerCase(); return value; }
  agentId(value) {
    if (!value) return '';
    const key = String(value).replace(/^@/, '').toLowerCase(), agent = this.store.list('specialist').find(item => [item.id, item.name, item.slug].some(field => String(field || '').toLowerCase() === key));
    if (!agent) throw new Error(`No agent "${value}". Use an agent's name or handle.`);
    return agent.id;
  }
  checkLinks(task, { parentTaskId, blockedBy }) {
    if (parentTaskId) {
      if (parentTaskId === task.id) throw new Error('A task cannot be its own parent.');
      // Walk up the parent chain; reaching this task means a loop (A under B under A).
      let cursor = parentTaskId, guard = 0;
      while (cursor && guard++ < 1000) { if (cursor === task.id) throw new Error('That parent would make a loop: this task is already above it.'); cursor = this.store.get('task', cursor)?.parentTaskId || ''; }
    }
    // Walk the blocked-by graph; reaching this task means a loop (A waits on B and B waits on A).
    const seen = new Set(), stack = [...(blockedBy || [])];
    while (stack.length) {
      const current = stack.pop();
      if (current === task.id) throw new Error('That blocker would make a loop: those tasks already wait on this one.');
      if (seen.has(current)) continue; seen.add(current);
      stack.push(...(this.store.get('task', current)?.blockedBy || []));
    }
  }
  // The playbook step a task is on, resolved against the project's current steps: a step removed from the playbook reads as
  // none, a renamed one keeps its place (steps carry a stable id). `steps` is the project's playbook steps
  // (memory.playbook(slug).steps). This never guesses; it only resolves what a signal already set.
  taskStep(task, steps = []) {
    const id = String(task?.step || ''), index = steps.findIndex(step => step.id === id);
    if (!id || index < 0) return { id: '', name: '', index: -1, total: steps.length, round: 0, found: false };
    return { id, name: steps[index].name, index, total: steps.length, round: Number(task?.stepRound) || 1, found: true };
  }
  // Move a task to a playbook step: the one path everything later (signals, desk_step) uses. `to` is a step id; '' or an id
  // that is not in `steps` becomes none, never a guess. Re-entering a step (a rejected review back to Build) bumps its round
  // and shows the same step again, never a new row. Each move is kept in stepHistory: from, to, round, when, and who or which
  // signal moved it. desk_progress is left alone and never moves a step.
  moveStep(id, to, { by = 'agent run', steps = null } = {}) {
    const task = this.get(id);
    let target = String(to || '');
    if (target && Array.isArray(steps) && !steps.some(step => step.id === target)) target = '';
    const from = String(task.step || '');
    if (target === from) return task; // already there: nothing moves, and the round is not bumped
    const history = Array.isArray(task.stepHistory) ? task.stepHistory : [];
    const round = target ? history.filter(move => move.to === target).length + 1 : 0;
    const move = { from, to: target, round, at: now(), by: text(by, 60) };
    const updated = { ...task, step: target, stepRound: round, stepHistory: [...history, move].slice(-200), updatedAt: now() };
    this.store.put('task', task.id, updated);
    return updated;
  }
  // --- Task graph: the order of all tasks (part 1, no screen) ---
  // Each agent has one ordered line (lane): Now, Next, Later. Managers and Rex Agent set the order; a free worker always takes
  // the first takeable task in its own line and never picks for itself. Every move is kept on the task in laneHistory, so the
  // order is never a mystery. A task has one owner field, its assignee: that is its line. A move to another line changes the
  // assignee; a new assignee set any other way clears the old place (laneRank), so an old order never overrides a new owner.
  laneOf(task) { return String(task?.assignee || ''); }
  // Deterministic order within a lane: an explicit laneRank first (ascending), then urgent..low, then the oldest task first.
  // A task never sits before an open task it waits on in the same line: by default it drops in just after that blocker, so the
  // default order is always one a manager could have set, and an urgent blocked task never freezes unrelated moves.
  orderLane(tasks) {
    const rank = task => Number.isFinite(task?.laneRank) ? task.laneRank : Number.POSITIVE_INFINITY;
    const pr = task => PRIORITIES.indexOf(task?.priority || 'normal');
    const number = task => Number(String(task?.taskNumber || '').replace(/^L/, '')) || 0;
    const sorted = [...tasks].sort((left, right) => rank(left) - rank(right) || pr(right) - pr(left)
      || String(left.createdAt).localeCompare(String(right.createdAt)) || number(left) - number(right) || left.id.localeCompare(right.id));
    const here = new Set(sorted.map(task => task.id)), placed = new Set(), ordered = [];
    while (sorted.length) {
      const ready = sorted.findIndex(task => (task.blockedBy || []).every(id => !here.has(id) || placed.has(id)));
      const [next] = sorted.splice(ready < 0 ? 0 : ready, 1); // < 0 only for a loop, which checkLinks refuses
      ordered.push(next); placed.add(next.id);
    }
    return ordered;
  }
  // Tasks in one agent's line, in order. Done tasks drop out, and Backlog tasks have no place yet (they wait in the drawer).
  laneList(agentId) {
    const id = String(agentId || ''); if (!id) return [];
    return this.orderLane(this.all().filter(task => !['done', 'backlog'].includes(task.status) && this.laneOf(task) === id));
  }
  // A task can start only when it is To do or In progress and nothing it waits on is still open. Backlog (no place yet), Blocked
  // and In review (waiting on someone else) are not takeable, and the line goes on past them.
  takeable(task) {
    // The board entry of a team handoff is started by the handoff itself (team.js), never picked up from the line.
    if (!task || task.handoff || !['todo', 'in_progress'].includes(task.status)) return false;
    // A task a Shadow Clone holds is being worked on: its agent skips it and takes the next free one (L446).
    if (this.cloneHolder(task)) return false;
    return !this.openBlockers(task).length;
  }
  cloneHolder(task) { return task?.id ? this.store.list('specialist').find(agent => agent.shadowOf && agent.shadowTask === task.id) || null : null; }
  // The one task a free worker in this lane should take: the first takeable task in order (blocked ones are skipped, not started).
  firstInLane(agentId) { return this.laneList(agentId).find(task => this.takeable(task)) || null; }
  openBlockers(task) { return (task.blockedBy || []).map(id => this.store.get('task', id)).filter(blocker => blocker && blocker.status !== 'done'); }
  // Who may hand a task on so that it counts: its owner, its giver (who first put it in a line or properly handed it out), Rex
  // Agent, an agent marked as a manager, or the person. For a task in nobody's line anyone may. A mark with no giver recorded is
  // from before givers were kept and counts as the person's.
  validGiver(task, giver) {
    if (giver === undefined) return true;
    const owner = this.laneOf(task);
    return !owner || giver === owner || giver === this.giverOf(task).id || giver === 'main' || giver === 'person' || Boolean(giver && this.store.get('specialist', giver)?.manager);
  }
  // A real handoff of this task to this agent, from a valid giver other than the agent itself: an open team task for it (one still
  // waiting for its turn does not count yet), an assignment to the agent's chat it did not pick itself, or a room lead passed to it.
  handedTo(agentId, task) {
    if (!agentId) return false;
    // A Shadow Clone made for this task holds it: a clone is only ever given its one task.
    if (this.cloneOn(agentId, task)) return true;
    const work = task.chatWork, room = task.roomWork;
    if (work?.agentId === agentId && !work.pickedAt && work.givenBy !== agentId && this.validGiver(task, work.givenBy)) return true;
    if (room?.agentId === agentId && room.givenBy !== undefined && room.givenBy !== agentId && this.validGiver(task, room.givenBy)) return true;
    return this.store.list('team-task').some(item => item.deskTaskId === task.id && item.workerId === agentId && item.managerId !== agentId && !(item.waitTurn && item.state === 'queued')
      && ['queued', 'working', 'needs-manager'].includes(item.state) && this.validGiver(task, item.managerId));
  }
  cloneOn(agentId, task) { const agent = agentId && this.store.get('specialist', agentId); return Boolean(agent?.shadowOf && task?.id && agent.shadowTask === task.id); }
  // The agent that first put this task in a line or properly handed it out. It may send it on (reviewer, QA, back) and close it
  // once the work started; it never gets that right by giving a task to itself.
  gaveHandoff(agentId, task) { return Boolean(agentId) && this.giverOf(task).id === agentId && this.laneOf(task) !== agentId; }
  // Who gave this task, and how: kind 'line' put it in a line (it may send it on even while queued), 'handoff' only handed it to
  // its owner (it may send it on or close it once the work started). A task from before givers were kept falls back to the oldest
  // agent that handed it to its owner (a team task, or a chat assignment), counted as a handoff. A handoff to anyone else is no
  // giver: that is how an agent would unlock a task in another agent's line for a friend.
  giverOf(task) {
    if (!task) return { id: '', kind: '', at: '' };
    if (task.giver) return { id: task.giver, kind: task.giverKind || 'line', at: task.giverAt || '' };
    const owner = this.laneOf(task);
    const team = this.store.list('team-task').filter(item => item.deskTaskId === task.id && owner && item.workerId === owner && item.managerId && item.managerId !== owner && !item.foreign)
      .sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)))[0];
    if (team) return { id: team.managerId, kind: 'handoff', at: String(team.createdAt || '') };
    const given = task.chatWork?.givenBy;
    if (owner && given && task.chatWork.agentId === owner && !['person', owner].includes(given)) return { id: given, kind: 'handoff', at: String(task.chatWork.givenAt || task.chatWork.at || '') };
    return { id: '', kind: '', at: '' };
  }
  // Has anyone really started this task (a take, an In progress by whoever holds it, or a handed-over start)? Kept on the task
  // across owner changes, so a giver can tell work that never began from work that went to review.
  // A task already In review counts too: the tools let it get there only through a start, and a task from before starts were
  // kept has no other mark.
  everStarted(task) { return Boolean(task?.startedAt) || Boolean((task?.takenBy || []).length) || task?.status === 'in_review'; }
  // Has this agent really started the task: it took it (desk_take_task, in its chat or a room; kept in takenBy, so a reviewer
  // picking it up does not wipe the owner's start) or is working on it as a handed job, and still holds it (owner, or a valid handoff).
  startedBy(agentId, task) {
    if (!agentId) return false;
    // A job a manager handed it that it is working on now (a running team task) is its start too: the bot never called
    // desk_take_task, and without this its own job's card could not go to In review or Done.
    const working = this.store.list('team-task').some(item => item.deskTaskId === task.id && item.workerId === agentId && item.state === 'working') || this.cloneOn(agentId, task);
    const took = working || (task.takenBy || []).includes(agentId) || (task.chatWork?.agentId === agentId && Boolean(task.chatWork.pickedAt));
    return took && (this.laneOf(task) === agentId || this.handedTo(agentId, task));
  }
  // Is it this agent's turn on this task: it is the first ready task in the agent's own line, or one the agent already started
  // (a review sent it back). A handoff that is not its turn waits (a waiting team task) and starts when it is.
  turnOf(agentId, task) {
    if (!agentId || !task || task.status === 'done') return false;
    if (this.laneOf(task) !== agentId) return false;
    return this.firstInLane(agentId)?.id === task.id || this.startedBy(agentId, task);
  }
  // A new owner: the old owner's work marks go, so a task moved away is no longer "handed to" or "started by" the old owner.
  dropWorkMarks(task, owner) {
    const next = { ...task };
    if (next.chatWork && next.chatWork.agentId !== owner) delete next.chatWork;
    if (Array.isArray(next.takenBy)) {
      if (next.takenBy.length && !next.startedAt) next.startedAt = now();
      next.takenBy = next.takenBy.filter(id => id === owner);
    }
    return next;
  }
  // May this agent take this task now? Only the first takeable task in its own line. A task in another agent's line is never
  // taken from it, unless it was really handed over. With nothing takeable in its own line, an agent may take an unowned task.
  canTake(agentId, taskId) {
    const task = this.get(taskId), number = `#${task.taskNumber}`;
    const owner = this.laneOf(task), handed = this.handedTo(agentId, task);
    // Back to your own work: the owner picks up again a task it already started (a review sent it back), and an agent handed
    // a task for review takes it while it is In review.
    const resume = (owner === agentId && this.startedBy(agentId, task)) || (handed && task.status === 'in_review');
    if (task.status === 'done') return { ok: false, reason: `${number} is already done.` };
    const clone = this.cloneHolder(task);
    if (clone && clone.id !== agentId) return { ok: false, reason: `A clone is working on ${number}. Leave it to the clone and take the next free task in your line.` };
    if (task.status === 'backlog') return { ok: false, reason: `${number} is in the Backlog and has no place in a line yet. Ask Rex Agent or a manager to schedule it.` };
    if (task.status === 'blocked' && !resume) return { ok: false, reason: `${number} is marked Blocked, so it cannot start yet.` };
    if (task.status === 'in_review' && !resume) return { ok: false, reason: `${number} is In review, waiting on its reviewer.` };
    const blocked = this.openBlockers(task);
    if (blocked.length) return { ok: false, reason: `${number} waits on ${blocked.map(item => `#${item.taskNumber}`).join(', ')}, so it cannot start yet.` };
    if (owner && owner !== agentId && !handed) {
      const name = this.store.get('specialist', owner)?.name || (owner === 'main' ? 'Rex Agent' : owner);
      return { ok: false, reason: `${number} is in ${name}'s line, not yours. Ask Rex Agent or a manager to move it to you.` };
    }
    const first = this.firstInLane(agentId);
    if (first && first.id !== task.id && !handed && !resume) return { ok: false, reason: `The first task in your line is #${first.taskNumber} "${first.title}". Take that one, or ask Rex Agent or a manager to move ${number} up the line (Do next).` };
    return { ok: true, task };
  }
  // Write the lane order: only tasks whose place really changed are written; the moved task gets its owner and one history line.
  resequence(lane, ordered, { moved, by, action, from, note, patch: extra = {} } = {}) {
    const at = now();
    ordered.forEach((task, index) => {
      const fresh = this.store.get('task', task.id); if (!fresh) return;
      const isMoved = task.id === moved;
      if (!isMoved && fresh.laneRank === index) return;
      let patch = { ...fresh, laneRank: index, updatedAt: at };
      if (isMoved) {
        if ((fresh.assignee || '') !== lane) patch = this.dropWorkMarks(patch, lane);
        Object.assign(patch, extra, { assignee: lane });
        delete patch.lane;
        const entry = { at, by: text(by || 'a manager', 60), action: text(action || 'moved', 60), from: from || '', to: lane, position: index + 1, note: text(note || '', 300) };
        patch.laneHistory = [...(Array.isArray(fresh.laneHistory) ? fresh.laneHistory : []), entry].slice(-200);
      }
      this.store.put('task', task.id, patch);
    });
  }
  // Put a task into an agent's line at a 1-based position (1 = front, past the end = last). Only the moved task is checked: it
  // may not go before an open task it waits on, nor after an open task that waits on it. A finished task keeps its place; a
  // Backlog task placed in a line is scheduled (To do).
  // Where a task would go, checked before anything is written. At the end of a line (addToEnd) a task another task there waits
  // on goes just before that waiting task instead, so giving someone the work their own task waits on always works.
  planPlace(id, agentId, position, { beforeWaiting = false } = {}) {
    const task = this.get(id);
    if (task.status === 'done') throw new Error(`#${task.taskNumber} is done; a finished task is not moved.`);
    const lane = String(agentId || this.laneOf(task) || '');
    if (!lane) throw new Error('Name the agent whose line this task goes in.');
    const others = this.laneList(lane).filter(item => item.id !== task.id);
    let index = Number.isFinite(position) ? Math.max(0, Math.min(others.length, Math.round(position) - 1)) : others.length;
    if (beforeWaiting) { const waits = others.findIndex(item => (item.blockedBy || []).includes(task.id)); if (waits >= 0 && waits < index) index = waits; }
    const ordered = [...others.slice(0, index), task, ...others.slice(index)];
    for (const blocker of this.openBlockers(task)) {
      if (ordered.findIndex(item => item.id === blocker.id) > index) throw new Error(`#${task.taskNumber} waits on #${blocker.taskNumber}, so it cannot go before it in the line.`);
    }
    const waiting = ordered.slice(0, index).find(item => (item.blockedBy || []).includes(task.id));
    if (waiting) throw new Error(`#${waiting.taskNumber} waits on #${task.taskNumber}, so #${task.taskNumber} cannot go after it in the line.`);
    return { task, lane, ordered, index };
  }
  // Put a task into an agent's line at a 1-based position (1 = front, past the end = last). Only the moved task is checked: it
  // may not go before an open task it waits on, nor after an open task that waits on it. A finished task keeps its place; a
  // Backlog task placed in a line is scheduled (To do).
  placeInLane(id, agentId, position, { by = 'a manager', action = 'placed', note = '', beforeWaiting = false, patch = {} } = {}) {
    const { task, lane, ordered } = this.planPlace(id, agentId, position, { beforeWaiting });
    const from = this.laneOf(task);
    const scheduled = task.status === 'backlog' ? { status: 'todo', statusName: STATUS_NAMES.todo } : {};
    this.resequence(lane, ordered, { moved: task.id, by, action: from && from !== lane ? `moved from ${from}'s line` : action, from, note, patch: { ...scheduled, ...patch } });
    return this.get(id);
  }
  // Front of its own line, just after the last task the agent is really on now (in progress), so a "do next" never cuts live work
  // even when the running task is not at the front.
  nextPosition(lane, except = '') { const ordered = this.laneList(lane).filter(item => item.id !== except); return ordered.findLastIndex(item => item.status === 'in_progress') + 2; }
  putNext(id, { by = 'a manager', note = '' } = {}) {
    const task = this.get(id), lane = this.laneOf(task);
    if (!lane) throw new Error(`#${task.taskNumber} is in no agent's line yet. Move it to an agent first.`);
    return this.placeInLane(id, lane, this.nextPosition(lane, task.id), { by, action: 'to next', note });
  }
  // Add a task at the end of an agent's line: what an agent that is not a manager may do (new work for itself or another agent,
  // an unowned task, or its own task given on). It never puts anything ahead of work already waiting.
  addToEnd(id, agentId, { by = 'an agent', note = '', patch = {} } = {}) {
    return this.placeInLane(id, agentId, Number.POSITIVE_INFINITY, { by, action: 'added at the end', note, beforeWaiting: true, patch });
  }
  moveToAgent(id, agentId, { position = null, by = 'a manager', note = '' } = {}) {
    if (!agentId) throw new Error('Name the agent to move it to.');
    return this.placeInLane(id, agentId, Number.isFinite(position) ? position : undefined, { by, action: 'moved to this agent', note });
  }
  fields(input, previous = {}) {
    const status = input.status !== undefined ? String(input.status) : previous.status || 'todo';
    if (!LOCAL_STATUSES.includes(status)) throw new Error(`Status must be one of: ${LOCAL_STATUSES.join(', ')}.`);
    const priority = input.priority !== undefined ? String(input.priority || 'normal') : previous.priority || 'normal';
    if (!PRIORITIES.includes(priority)) throw new Error(`Priority must be one of: ${PRIORITIES.join(', ')}.`);
    const pick = (key, make) => input[key] !== undefined ? make(input[key]) : previous[key];
    return {
      title: pick('title', value => text(value, 200)), description: pick('description', value => text(value, 20000)), status, statusName: STATUS_NAMES[status], priority,
      projectSlug: (input.project !== undefined ? this.project(input.project) : previous.projectSlug) ?? '', dueDate: pick('dueDate', day) ?? '', tags: pick('tags', value => list(value)) ?? [],
      checklist: pick('checklist', value => [].concat(value || []).map(item => typeof item === 'string' ? { text: text(item, 300), done: false } : { text: text(item.text, 300), done: Boolean(item.done) }).filter(item => item.text).slice(0, 50)) ?? [],
      parentTaskId: pick('parentTaskId', value => value ? this.get(value).id : '') ?? '', blockedBy: pick('blockedBy', value => [].concat(value || []).filter(Boolean).map(id => this.get(id).id)) ?? [],
      assignee: pick('assignee', value => this.agentId(value)) ?? '',
      // Which of the project's playbooks the task follows (L199): bug (bug fix), feature (plan or new feature), or task (everyday).
      playbook: pick('playbook', value => ['bug', 'feature', 'task'].includes(String(value)) ? String(value) : '') ?? '',
    };
  }
  // The number comes from the account's cloud database when it is on, so two computers adding a task at the same moment get
  // different numbers. Without the cloud (or when it is slow) this computer counts on; a number that turns out to be taken
  // twice is settled once the computers see each other's tasks (settle).
  async number(id) {
    const floor = this.nextNumber(), cloud = this.store.cloud;
    if (!cloud?.ready || !cloud.claimNumber) return floor;
    let timer;
    try {
      const claimed = await Promise.race([cloud.claimNumber('task', id, floor), new Promise(resolve => { timer = setTimeout(resolve, CLAIM_MS, null); })]);
      return Number.isInteger(claimed) ? Math.max(claimed, this.nextNumber()) : this.nextNumber();
    } catch { return this.nextNumber(); } finally { clearTimeout(timer); }
  }
  async create(input = {}, { by = 'you' } = {}) {
    const fields = this.fields(input);
    if (!fields.title) throw new Error('Give the task a title.');
    const id = `local:${randomUUID()}`, number = await this.number(id);
    const task = { id, local: true, source: 'local', sourceId: 'local', sourceName: 'Rex Desk', externalId: String(number), taskNumber: `L${number}`, ...fields,
      projectName: fields.projectSlug, comments: [], active: true, detailLoaded: true, createdBy: text(by, 60), createdAt: now(), updatedAt: now() };
    this.checkLinks(task, fields);
    this.store.put('task', id, task); return task;
  }
  update(id, input = {}, { by = 'you', force = false } = {}) {
    const task = this.get(id), fields = this.fields(input, task);
    if (!fields.title) throw new Error('A task needs a title.');
    this.checkLinks(task, fields);
    // Like Orbit, a task is not done while a blocker or a subtask is still open, unless the caller insists.
    if (fields.status === 'done' && task.status !== 'done' && !force) {
      const open = [...fields.blockedBy.map(blocker => this.store.get('task', blocker)), ...this.all().filter(item => item.parentTaskId === task.id)].filter(item => item && item.status !== 'done');
      if (open.length) throw new Error(`Still open: ${open.map(item => `#${item.taskNumber} ${item.title}`).join(', ')}. Finish those first, or pass force.`);
    }
    const moving = fields.assignee !== (task.assignee || '');
    const updated = { ...(moving ? this.dropWorkMarks(task, fields.assignee) : task), ...fields, projectName: fields.projectSlug, updatedAt: now(), updatedBy: text(by, 60), ...(fields.status === 'done' && task.status !== 'done' ? { doneAt: now() } : {}) };
    // A new owner set here (not through a line move) starts at its default place in the new line, never the old line's rank.
    if (moving) { delete updated.laneRank; delete updated.lane; }
    if (input.comment) updated.comments = [...(task.comments || []), { by: text(by, 60), text: text(input.comment, 4000), at: now() }].slice(-200);
    this.store.put('task', task.id, updated);
    // A task marked done (by the person, an agent, a clone or a run's done phase) has finished its track, so its card and
    // the island show the last step instead of whatever step it was on when the work ended.
    if (fields.status === 'done' && task.status !== 'done') {
      const steps = this.stepsOf(updated) || [], last = steps.at(-1);
      if (last) return this.moveStep(task.id, last.id, { by: `done: ${text(by, 50)}`, steps });
    }
    return updated;
  }
  comment(id, body, { by = 'you' } = {}) {
    const task = this.get(id), note = text(body, 4000);
    if (!note) throw new Error('Write the comment first.');
    const updated = { ...task, comments: [...(task.comments || []), { by: text(by, 60), text: note, at: now() }].slice(-200), updatedAt: now() };
    this.store.put('task', task.id, updated); return updated;
  }
  remove(id) {
    const task = this.get(id);
    for (const child of this.all().filter(item => item.parentTaskId === task.id)) this.store.put('task', child.id, { ...child, parentTaskId: '' });
    for (const other of this.all().filter(item => item.blockedBy?.includes(task.id))) this.store.put('task', other.id, { ...other, blockedBy: other.blockedBy.filter(blocker => blocker !== task.id) });
    this.store.delete('task', task.id); return { removed: true };
  }
  // Two tasks with one number (made at once while a computer was offline, or before tasks were shared): the one that holds the
  // number in the cloud keeps it, else the older one. The later one gets a new number, changed only by the computer that made
  // it so the two computers never both renumber it, with a comment saying what it was called before.
  async settle() {
    if (this.settling) return this.settling;
    this.settling = (async () => {
      const groups = new Map();
      for (const task of this.all()) groups.set(task.taskNumber, [...(groups.get(task.taskNumber) || []), task]);
      const twice = [...groups.values()].filter(group => group.length > 1);
      const cloud = this.store.cloud;
      // This computer's numbers go to the cloud once each (per start), so the cloud also knows numbers given out without it.
      const claimed = this.claimed ||= new Set(), mine = this.all().filter(task => task.node === this.store.nodeId && !claimed.has(`${task.id} ${task.taskNumber}`));
      if (cloud?.ready && cloud.claimTaken && mine.length) await cloud.claimTaken('task', mine.map(task => ({ number: Number(String(task.taskNumber).replace(/^L/, '')) || 0, id: task.id })).filter(item => item.number))
        .then(() => { for (const task of mine) claimed.add(`${task.id} ${task.taskNumber}`); }, () => {});
      if (!twice.length) return [];
      const owners = await cloud?.numberOwners?.('task').catch(() => null), moved = [];
      for (const group of twice) {
        const number = Number(String(group[0].taskNumber).replace(/^L/, '')), owner = owners?.get(number);
        const keep = group.find(task => task.id === owner) || [...group].sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)) || left.id.localeCompare(right.id))[0];
        for (const task of group) {
          if (task.id === keep.id || task.node !== this.store.nodeId) continue;
          const fresh = this.store.get('task', task.id); if (!fresh || fresh.taskNumber !== task.taskNumber) continue;
          const next = await this.number(task.id);
          const note = { by: 'Rex Desk', text: `Renumbered from ${task.taskNumber} to L${next}: another computer gave ${task.taskNumber} to "${keep.title}" first.`, at: now() };
          moved.push(this.store.put('task', task.id, { ...fresh, taskNumber: `L${next}`, externalId: String(next), renumberedFrom: task.taskNumber, comments: [...(fresh.comments || []), note].slice(-200), updatedAt: now() }));
        }
      }
      return moved;
    })().finally(() => { this.settling = null; });
    return this.settling;
  }
  // The run's phase moves the task: working is In progress, review is In review, done is Done.
  phase(task, phase) {
    const status = PHASE_STATUS[phase]; if (!status) return { skipped: true, reason: `No status for ${phase}.` };
    return { status, task: this.update(task.id, { status }, { by: 'agent run', force: true }) };
  }
}
