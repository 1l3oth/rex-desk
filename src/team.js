import crypto from 'node:crypto';
import { latestLocalMain } from './store.js';
import { readWorkNotes } from './work-notes.js';
import { outsideText } from './outside.js';
import { AWAY, markOf, strange } from './outside/mark.js';
import { agentNamed } from './shadow-clone.js';

const now = () => new Date().toISOString();
const open = new Set(['queued', 'working', 'needs-manager']);
export const MAX_OPEN_TASKS = 30;
export const NUDGE_AFTER = 15 * 60000;
const short = id => String(id).slice(0, 8);
const clip = (text, size) => { const value = String(text || '').trim(); return value.length > size ? `${value.slice(0, size)}…` : value; };

export class Team {
  constructor(desk) {
    this.desk = desk;
    // A queued task starts when its agent is free and, for a card, when it is first in the agent's line. Any task change can
    // move a line (the app, a tool, a manager reordering, a step), so every one re-checks the agents with queued work, once
    // after the write that caused it.
    desk.store?.on?.('change', ({ kind }) => { if (kind === 'task' && !this.due) this.due = setImmediate(() => { this.due = null; this.recheck(); }); });
  }
  recheck() {
    if (this.desk.closed) return;
    let workers = [];
    try { workers = [...new Set(this.store.list('team-task').filter(item => item.state === 'queued' && item.workerId).map(item => item.workerId))]; } catch { return; }
    for (const workerId of workers) void this.startNext(workerId).catch(() => {});
  }
  get store() { return this.desk.store; }
  agentOf(runId) { const run = this.store.get('run', runId); return run ? run.roomAgent || run.specialistId || (run.role === 'coordinator' && run.main ? 'main' : '') : ''; }
  nameOf(agentId) { return agentId === 'main' ? 'Rex Agent' : this.store.get('specialist', agentId)?.name || 'an agent'; }
  find(wanted) {
    return agentNamed(this.store.list('specialist').filter(agent => agent.id !== 'main' && agent.kind !== 'main'), wanted, ['name', 'slug', 'handle']) || null;
  }
  tasks(filter = () => true) { return this.store.list('team-task').filter(filter).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }
  get(managerId, taskId) {
    const key = String(taskId || '').toLowerCase();
    const task = this.tasks(item => item.managerId === managerId && !item.foreign).find(item => item.id === key || short(item.id) === key);
    if (!task) throw new Error('No such task of yours. See them with desk_team.');
    return task;
  }
  // An ended task's whole report already reached the manager's chat when it ended: the list keeps only its start.
  view(task) { return { id: short(task.id), agent: task.workerName, title: task.title, state: task.state, ...(task.question ? { question: task.question } : {}), ...(task.answer ? { result: clip(task.answer, open.has(task.state) ? 6000 : 600) } : {}), since: task.createdAt }; }

  overview(runId) {
    const managerId = this.agentOf(runId); if (!managerId) throw new Error('Only an agent in a chat has a team.');
    const mine = this.tasks(item => item.managerId === managerId && !item.foreign);
    return {
      agents: this.store.list('specialist').filter(agent => agent.id !== 'main' && agent.kind !== 'main' && agent.id !== managerId).map(agent => {
        const run = agent.runId ? this.store.get('run', agent.runId) : null;
        const openTasks = this.tasks(item => item.workerId === agent.id && open.has(item.state)).length;
        return { name: agent.name, for: clip(agent.purpose || agent.projectName || '', 100), busy: this.busy(run), ...this.whereNow(agent, run), ...(run && this.desk.doing?.(run.id) ? { doing: this.desk.doing(run.id) } : {}), ...(openTasks ? { openTasks } : {}) };
      }),
      tasks: [...mine.filter(item => open.has(item.state)), ...mine.filter(item => !open.has(item.state)).slice(-5)].map(item => this.view(item)),
    };
  }

  // Where an agent really is, so a manager need not ask (L488): its state as the chat list shows it (Needs you included),
  // the step of the task in its hands, and the next step from its live notes on that task.
  whereNow(agent, run) {
    const out = {}, status = (() => { try { return this.desk.specialists.status(agent); } catch { return null; } })();
    if (status?.label) out.state = status.label;
    const taskId = run ? this.desk.stepTask?.(run.id) : '', task = taskId && this.store.get('task', taskId);
    if (task) {
      const steps = this.desk.memory.playbook(task.projectSlug || '', task.playbook).steps, step = this.desk.localTasks.taskStep(task, steps);
      out.step = step.found ? `#${task.taskNumber} ${step.name}` : `#${task.taskNumber}`;
    }
    const notes = run?.workNotes && (!task || run.workNotes.taskId === task.id) ? readWorkNotes(run.workNotes) : '';
    const next = notes.match(/## Next step\n([\s\S]*?)(?:\n## |$)/)?.[1].trim();
    if (next) out.next = clip(next.replace(/\s+/g, ' '), 300);
    return out;
  }

  async delegate(runId, { agent, task, title = '', deskTaskId = '', waitTurn = false }) {
    const managerId = this.agentOf(runId); if (!managerId) throw new Error('Only an agent in a chat can give a task.');
    const text = String(task || '').trim().slice(0, 8000); if (text.length < 3) throw new Error('Say what the task is.');
    const worker = this.find(agent); if (!worker) throw new Error(`No agent "${agent}" here. See your team with desk_team.`);
    this.precheck(managerId, worker, { waitTurn });
    const twin = this.twin(managerId, worker.id, { deskTaskId, text, title });
    if (twin) {
      this.alsoTell(twin, managerId, runId); const { state } = await this.maybeNow(twin, waitTurn, '');
      return { id: short(twin.id), agent: worker.name, state, duplicate: true, note: `${worker.name} already has this task open as ${short(twin.id)} (${state}); nothing new was given. End your reply; the result reaches you when it is done.` };
    }
    const record = { id: crypto.randomUUID(), managerId, managerRunId: runId, workerId: worker.id, workerName: worker.name, title: clip(String(title || text).replace(/\s+/g, ' '), 80), text, ...(deskTaskId ? { deskTaskId } : {}), ...(waitTurn ? { waitTurn: true } : {}), state: 'queued', createdAt: now() };
    const marked = markOf(this.store, runId) || (deskTaskId && strange(this.store, this.store.get('task', deskTaskId)?.marked)) || '';
    if (marked && this.desk.peers.isRemote(worker)) throw new Error(AWAY);
    if (marked) record.marked = marked;
    if (!deskTaskId) record.boardTaskId = await this.boardEntry(managerId, worker, record);
    if (this.desk.peers.isRemote(worker)) {
      const device = this.desk.peers.deviceName(worker.node), on = this.desk.peers.online(worker.node);
      this.store.put('team-task', record.id, { ...record, state: 'working', remote: worker.node, startedAt: now() });
      this.send(worker.node, 'team-start', worker.id, { id: record.id, managerId, managerName: this.nameOf(managerId), managerNode: this.desk.peers.self.id, workerId: worker.id, workerName: worker.name, title: record.title, text, createdAt: record.createdAt });
      return { id: short(record.id), agent: worker.name, state: 'working', note: on ? `${worker.name} works on ${device}; the task was sent there. End your reply; the result reaches you when it is done.` : `${worker.name} works on ${device}, which is off right now. The task waits and starts when that computer is back. Tell the person so, and end your reply.` };
    }
    this.store.put('team-task', record.id, record);
    await this.startNext(worker.id);
    const state = this.store.get('team-task', record.id).state;
    if (state === 'queued' && record.waitTurn) return { id: short(record.id), agent: worker.name, state, note: `${worker.name} starts it by itself when the task reaches the front of its line. End your reply; the result reaches you when it is done.` };
    return { id: short(record.id), agent: worker.name, state, note: state === 'working' ? `${worker.name} is on it. End your reply; the result reaches you when it is done.` : `${worker.name} is busy; this starts when it is free. End your reply; the result reaches you when it is done.` };
  }

  async boardEntry(managerId, worker, record) {
    try {
      const made = await this.desk.localTasks.create({ title: record.title, description: record.text, projectSlug: worker.projectSlug || '', status: 'todo', assignee: worker.id, tags: ['handoff'] }, { by: this.nameOf(managerId) });
      this.store.put('task', made.id, { ...this.store.get('task', made.id), handoff: record.id, ...(record.marked ? { marked: record.marked } : {}) });
      return made.id;
    } catch { return ''; }
  }

  precheck(managerId, worker, { waitTurn = false } = {}) {
    if (worker.id === managerId) throw new Error('That is you. Do it yourself, or give it to another agent.');
    if (this.tasks(item => item.workerId === managerId && item.managerId === worker.id && open.has(item.state) && !(item.waitTurn && item.state === 'queued')).length) throw new Error(`${worker.name} gave you a task that is still open. Finish it, or ask with a line starting "NEED:".`);
    if (this.tasks(item => item.managerId === managerId && !item.foreign && open.has(item.state)).length >= MAX_OPEN_TASKS) throw new Error(`You already have ${MAX_OPEN_TASKS} tasks open. Wait for results, or cancel one.`);
    if (waitTurn && this.desk.peers.isRemote(worker)) throw new Error(this.remoteWait(worker));
  }
  twin(managerId, workerId, { deskTaskId = '', text = '', title = '' } = {}) {
    const words = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return this.tasks(item => item.workerId === workerId && !item.foreign && open.has(item.state) && item.via !== 'room').find(item => deskTaskId
      ? item.deskTaskId === deskTaskId
      : item.managerId === managerId && !item.deskTaskId && (words(item.text) === words(clip(text, 8000)) || (title && words(item.title) === words(clip(String(title).replace(/\s+/g, ' '), 80))))) || null;
  }
  alsoTell(task, managerId, runId) {
    if (!managerId || task.managerId === managerId || (task.alsoTo || []).some(item => item.managerId === managerId)) return;
    this.store.put('team-task', task.id, { ...task, alsoTo: [...(task.alsoTo || []), { managerId, managerRunId: runId || '' }] });
  }
  // Given again, and this time it need not wait for its turn in the line: it does not go on waiting because it once had to.
  async maybeNow(task, waitTurn, via) {
    const kept = this.store.get('team-task', task.id) || task;
    if (kept.state !== 'queued' || !kept.waitTurn || waitTurn || (kept.via || '') !== via) return kept;
    this.store.put('team-task', kept.id, { ...kept, waitTurn: undefined });
    await this.startNext(kept.workerId);
    return this.store.get('team-task', kept.id);
  }
  remoteWait(worker) { return `${worker.name} works on ${this.desk.peers.deviceName(worker.node)}, and this task is not its turn yet. A waiting handoff cannot travel to another computer; ask Rex Agent or a manager to move it up ${worker.name}'s line, or give it when it reaches the front.`; }

  async handOver(giverRunId, { workerId, title, prompt, deskTaskId = '', waitTurn = false }) {
    const managerId = this.agentOf(giverRunId), worker = this.store.get('specialist', workerId);
    if (!managerId || !worker || managerId === workerId || this.desk.peers.isRemote(worker)) return null;
    const twin = deskTaskId ? this.twin(managerId, workerId, { deskTaskId }) : null; if (twin) { this.alsoTell(twin, managerId, giverRunId); return this.maybeNow(twin, waitTurn, 'assign'); }
    const desk = deskTaskId ? this.store.get('task', deskTaskId) : null;
    const record = { id: crypto.randomUUID(), managerId, managerRunId: giverRunId, workerId, workerName: worker.name, title: clip(String(title || '').replace(/\s+/g, ' '), 80), text: clip(prompt, 8000), prompt: String(prompt || ''), deskTaskId, deskStatus: desk?.status || '', via: 'assign', ...(waitTurn ? { waitTurn: true, deferred: true } : {}), state: 'queued', createdAt: now() };
    const marked = markOf(this.store, giverRunId) || strange(this.store, desk?.marked);
    if (marked) record.marked = marked;
    this.store.put('team-task', record.id, record);
    await this.startNext(workerId);
    return this.store.get('team-task', record.id);
  }

  waitFor(giverRunId, { workerId, deskTaskId, room }) {
    const managerId = this.agentOf(giverRunId), worker = this.store.get('specialist', workerId), task = this.store.get('task', deskTaskId);
    if (!managerId || !worker || !task) return null;
    const record = { id: crypto.randomUUID(), managerId, managerRunId: giverRunId, workerId, workerName: worker.name, title: clip(`#${task.taskNumber} ${task.title}`, 80), text: `Work on #${task.taskNumber} in the room.`, deskTaskId, via: 'room', room, waitTurn: true, state: 'queued', createdAt: now() };
    this.store.put('team-task', record.id, record);
    void this.startNext(workerId).catch(() => {});
    return record;
  }
  turnReady(item) {
    if (!item.waitTurn || !item.deskTaskId) return true;
    const task = this.store.get('task', item.deskTaskId);
    if (!task) { this.finish(item.id, 'canceled', 'The task was removed before its turn came.'); return false; }
    if (task.status === 'done') { this.finish(item.id, 'canceled', `#${task.taskNumber} was closed before its turn came.`); return false; }
    if ((task.assignee || '') !== item.workerId) { this.finish(item.id, 'canceled', `#${task.taskNumber} moved to another agent's line before its turn came.`); return false; }
    return this.desk.localTasks.turnOf(item.workerId, task);
  }

  send(node, action, agentId, input) { const id = crypto.randomUUID(); this.store.put('peercmd', id, { id, target: node, action, agentId, input, at: now(), done: false }); }
  async remote(action, input = {}) {
    const task = this.store.get('team-task', String(input.id || ''));
    if (action === 'team-start') {
      if (task) return { id: task.id };
      this.store.put('team-task', input.id, { id: input.id, managerId: input.managerId, managerName: input.managerName, managerNode: input.managerNode, workerId: input.workerId, workerName: input.workerName, title: clip(input.title, 80), text: String(input.text || '').slice(0, 8000), state: 'queued', foreign: true, createdAt: input.createdAt || now() });
      await this.startNext(input.workerId); return { id: input.id };
    }
    if (!task) throw new Error('That task is not on this computer.');
    if (action === 'team-result') { if (!open.has(task.state)) return {}; const next = { ...task, state: input.state, answer: clip(input.answer, 12000), question: clip(input.question, 2000), endedAt: now() }; this.store.put('team-task', task.id, next); this.tell(next); return {}; }
    if (action === 'team-answer') { await this.carryOn(task, input.text); return {}; }
    if (action === 'team-cancel') { await this.stopLocal(task); return {}; }
    throw new Error(`Unknown team command ${action}.`);
  }
  managerName(task) { return task.managerName || this.nameOf(task.managerId); }

  async startNext(workerId) {
    if (this.tasks(item => item.workerId === workerId && item.state === 'working').length) return;
    const worker = this.store.get('specialist', workerId), run = worker?.runId ? this.store.get('run', worker.runId) : null;
    if (this.busy(run)) return;
    if (run?.queued?.length) return;
    const next = this.tasks(item => item.workerId === workerId && item.state === 'queued').find(item => this.store.get('team-task', item.id)?.state === 'queued' && (item.carryOn || this.turnReady(item))); if (!next) return;
    const manager = this.managerName(next);
    if (next.carryOn) {
      this.store.put('team-task', next.id, { ...next, state: 'working', carryOn: undefined, ownTurn: true, startedAt: now() });
      try { const runId = await this.workerTurn(workerId, next.id, next.carryOn); if (runId) this.store.put('team-task', next.id, { ...this.store.get('team-task', next.id), runId }); }
      catch (error) { this.finish(next.id, 'failed', `It could not carry on: ${error.message}`); }
      return;
    }
    if (next.via === 'room') {
      this.store.put('team-task', next.id, { ...next, state: 'working', startedAt: now() });
      try {
        const { roomId, pass, from, instructions, by } = next.room || {};
        await this.desk.shareTask({ taskId: next.deskTaskId, add: pass ? [] : [workerId], pass: pass ? workerId : '', from: from || '', roomId, instructions: instructions || '', by: by || manager });
        this.finish(next.id, 'done', `#${this.store.get('task', next.deskTaskId)?.taskNumber || ''} reached the front of ${next.workerName}'s line, and ${next.workerName} started it in the room.`);
      } catch (error) { this.finish(next.id, 'failed', `It could not start: ${error.message}`); }
      return;
    }
    const prompt = next.prompt ? `${next.prompt}

This task came from ${manager}. Your last reply of this turn goes back to ${manager} as the result, so end with what you did and what you found, and move the task on (desk_update_task) when you finish or block. If you cannot go on without an answer, end your reply with a line that starts with "NEED:" and your question.` : `Task ${short(next.id)} from ${manager}, who is managing this work for the person: ${outsideText(next.title)}\n\n${next.text}\n\nDo it now. Your last reply of this turn goes back to ${manager} as the result, so end with what you did and what you found. If you cannot go on without an answer, end your reply with a line that starts with "NEED:" and your question; ${manager} answers it.`;
    this.store.put('team-task', next.id, { ...next, state: 'working', ownTurn: true, startedAt: now() });
    if (next.deskTaskId) {
      const linked = this.store.get('task', next.deskTaskId);
      if (linked && linked.status !== 'done') this.store.put('task', linked.id, { ...linked, team: [...new Set([...(linked.team || []), workerId])], chatWork: { agentId: workerId, at: now(), givenBy: next.managerId, pickedAt: now() },
        ...(linked.local ? { takenBy: [...new Set([...(linked.takenBy || []), workerId])], startedAt: linked.startedAt || now() } : {}) });
      if (next.deferred && linked) { this.desk.enterTrack?.(linked.id, `given to ${next.workerName}`); this.desk.applyStepSignal?.(next.managerRunId || '', 'handoff', { who: next.workerName, toOwnerId: workerId, taskId: linked.id }); }
    }
    try {
      const runIdNow = await this.workerTurn(workerId, next.id, prompt);
      this.store.put('team-task', next.id, { ...this.store.get('team-task', next.id), runId: runIdNow });
      if (runIdNow) this.store.event(runIdNow, 'message', { text: `**Task from ${manager}: ${outsideText(next.title)}**\n\n${clip(next.text, 2000)}`, team: short(next.id) }, true);
    } catch (error) { this.finish(next.id, 'failed', `It could not start: ${error.message}`); }
  }
  busy(run) { return Boolean(run && (this.desk.atLimit?.(run) || this.desk.live.has(run.id) || this.desk.starting?.has(run.id) || ['queued', 'starting', 'running', 'verifying'].includes(run.state))); }
  async workerTurn(workerId, taskId, prompt) {
    const before = this.store.get('specialist', workerId)?.runId, run = before ? this.store.get('run', before) : null;
    if (run) this.store.put('run', run.id, { ...run, teamTurn: taskId });
    // The run id is saved before the turn starts, so the watch sees the turn as live from its first moment.
    const marked = run && this.store.get('team-task', taskId); if (marked && !marked.runId) this.store.put('team-task', taskId, { ...marked, runId: run.id });
    const started = await this.desk.specialistTurn(workerId, { prompt, quiet: true, marked: this.store.get('team-task', taskId)?.marked || '' });
    const runId = started?.id || this.store.get('specialist', workerId)?.runId || '';
    const made = runId && runId !== run?.id ? this.store.get('run', runId) : null; if (made) this.store.put('run', runId, { ...made, teamTurn: taskId });
    return runId;
  }
  wakeTurn(runId, prompt) {
    const task = this.tasks(item => item.runId === runId && item.state === 'working' && item.ownTurn)[0], run = this.store.get('run', runId);
    if (!task || !run || this.desk.closed) return false;
    if (this.busy(run)) { this.store.put('run', runId, { ...run, teamWake: [...(run.teamWake || []), prompt] }); return true; }
    this.store.put('run', runId, { ...run, teamTurn: task.id, teamWake: undefined });
    void this.desk.resume(runId, { prompt, silent: true }).catch(error => {
      const current = this.store.get('run', runId); if (current) this.store.put('run', runId, { ...current, teamTurn: undefined, teamWake: [prompt, ...(current.teamWake || [])] });
      this.store.event(runId, 'error', { message: `Could not wake the chat: ${error.message}` }, true);
    });
    return true;
  }

  // A wake-up for an open task that came while its chat was busy with something else.
  wakeKept(runId) {
    const run = this.store.get('run', runId), [first, ...rest] = run?.teamWake || [];
    if (!first || !this.tasks(item => item.runId === runId && item.state === 'working' && item.ownTurn).length) return false;
    this.store.put('run', runId, { ...run, teamWake: rest.length ? rest : undefined });
    return this.wakeTurn(runId, first);
  }

  turnEnded(runId, failure = '') {
    const run = this.store.get('run', runId), mark = run?.teamTurn || '';
    if (mark || run?.reportTurn) this.store.put('run', runId, { ...run, teamTurn: undefined, reportTurn: undefined });
    const task = this.tasks(item => item.runId === runId && item.state === 'working')[0];
    if (!task || (task.ownTurn && mark !== task.id)) {
      if (this.wakeKept(runId)) return;
      const agentId = this.agentOf(runId); if (agentId) void this.startNext(agentId).catch(() => {}); return;
    }
    const said = this.store.events(runId, { visible: true, limit: 80 }).filter(event => event.kind === 'agent-text' && event.text && String(event.createdAt || '') >= task.startedAt).map(event => String(event.text).trim());
    if (failure) return this.finish(task.id, 'failed', `It did not work: ${failure}`);
    if (this.ownWait(task)) return;
    const last = said.at(-1) || '';
    if (!last) return this.finish(task.id, 'stalled', 'It ended without an answer.');
    const question = last.match(/^\s*NEED:\s*([\s\S]+)$/m)?.[1]?.trim();
    if (question) return this.finish(task.id, 'needs-manager', last, clip(question, 2000));
    this.finish(task.id, 'done', this.untouched(task) ? `${last}\n\n(The task #${this.store.get('task', task.deskTaskId)?.taskNumber || ''} was not moved on; move it yourself if the work is finished.)` : last);
  }
  // Only a wait set during this task keeps it open: an older wait in the same chat belongs to other work.
  // A turn on this task is still running: in the run saved on it, in a run marked as its turn (the id may not be saved yet), or in its agent's chat.
  turnLive(task) {
    const worker = this.store.get('specialist', task.workerId);
    const runs = [task.runId, worker?.runId].filter(Boolean).map(id => this.store.get('run', id));
    for (const run of this.store.list('run')) if (run.teamTurn === task.id) runs.push(run);
    return runs.some(run => this.busy(run));
  }
  ownWait(task) { return Boolean(task.runId) && (this.desk.waits?.open(task.runId) || []).some(item => String(item.createdAt) >= String(task.startedAt || task.createdAt)); }
  untouched(task) {
    if (!task.deskTaskId) return false;
    const desk = this.store.get('task', task.deskTaskId); if (!desk) return false;
    return desk.status === task.deskStatus && ['backlog', 'todo'].includes(desk.status) && String(desk.updatedAt || '') < String(task.startedAt || task.createdAt);
  }

  async check(at = Date.now()) {
    if (this.desk.closed) return;
    for (const managerId of new Set(this.store.list('team-report').map(item => item.managerId))) this.deliver(managerId);
    const age = stamp => at - Date.parse(stamp || 0);
    for (const task of this.tasks(item => !item.foreign && !item.remote && open.has(item.state))) {
      const fresh = this.store.get('team-task', task.id); if (!fresh || !open.has(fresh.state)) continue;
      if (fresh.state === 'queued') { if (fresh.waitTurn || age(fresh.createdAt) > NUDGE_AFTER) await this.startNext(fresh.workerId).catch(() => {}); continue; }
      if (fresh.state !== 'working' || this.turnLive(fresh)) continue;
      if (fresh.runId && this.store.get('run', fresh.runId)?.resumeAt) continue;
      if (this.ownWait(fresh)) continue;
      if (!fresh.nudgedAt) {
        if (age(fresh.startedAt || fresh.createdAt) < NUDGE_AFTER) continue;
        this.store.put('team-task', fresh.id, { ...fresh, ownTurn: true, nudgedAt: new Date(at).toISOString(), startedAt: new Date(at).toISOString() });
        const prompt = `You still have task ${short(fresh.id)} from ${this.managerName(fresh)} open: ${outsideText(fresh.title)}\n\nThe whole task, as it was given:\n${fresh.prompt || fresh.text}\n\nCarry on with it now. Your last reply of this turn goes back as the result; if you are stuck, end with a line that starts with "NEED:" and your question.`;
        try { const runId = await this.workerTurn(fresh.workerId, fresh.id, prompt); if (runId) this.store.put('team-task', fresh.id, { ...this.store.get('team-task', fresh.id), runId }); }
        catch (error) { this.finish(fresh.id, 'stalled', `It was nudged but could not carry on: ${error.message}`); }
      } else if (age(fresh.nudgedAt) > NUDGE_AFTER) this.finish(fresh.id, 'stalled', `No progress for ${Math.round(age(fresh.createdAt) / 60000)} minutes, even after a nudge.`);
    }
  }

  finish(taskId, state, answer = '', question = '') {
    const task = this.store.get('team-task', taskId); if (!task) return;
    const next = { ...task, state, answer: clip(answer, 12000), question, endedAt: now() };
    this.store.put('team-task', taskId, next);
    if (task.foreign) { const kept = markOf(this.store, task.runId) || strange(this.store, task.marked);
      this.send(task.managerNode, 'team-result', task.workerId, { id: task.id, state, answer: kept ? AWAY : next.answer, question: kept && question ? AWAY : question }); }
    else this.tell(next);
    if (state !== 'needs-manager') void this.startNext(task.workerId).catch(() => {});
  }

  tell(task) {
    const givers = [{ managerId: task.managerId, managerRunId: task.managerRunId }, ...(task.state === 'needs-manager' ? [] : task.alsoTo || [])];
    for (const giver of givers) this.tellOne({ ...task, ...giver });
  }
  tellOne(task) {
    if (!task.managerId || (task.managerId !== 'main' && !this.store.get('specialist', task.managerId))) return;
    const head = task.state === 'done' ? 'done' : task.state === 'needs-manager' ? 'needs an answer' : task.state === 'canceled' ? 'canceled' : task.state === 'stalled' ? 'stalled' : 'failed';
    const prompt = task.state === 'stalled'
      ? `Task ${short(task.id)} that you gave ${task.workerName} (${outsideText(task.title)}) ended: stalled. It has no result.
${clip(task.answer, 6000)}

Check on it: give it again with desk_team_task, do it another way, or tell the person it is stuck. Do not tell the person it is in progress.`
      : task.state === 'needs-manager'
      ? `${task.workerName} cannot go on with task ${short(task.id)} (${outsideText(task.title)}) and asks:\n${task.question}\n\nAnswer with desk_team_answer if you know. If only the person can decide, ask them, then pass the answer on.`
      : `Task ${short(task.id)} that you gave ${task.workerName} (${outsideText(task.title)}) ended: ${head}.\n${clip(task.answer, 6000)}\n\nCarry on: use the result, and give the next task if there is one.`;
    const giver = task.managerRunId ? this.store.get('run', task.managerRunId) : null, roomId = giver?.roomOf && !giver.teamOf ? giver.roomOf : '';
    const marked = markOf(this.store, task.runId) || strange(this.store, task.marked);
    const report = { id: crypto.randomUUID(), managerId: task.managerId, roomId, taskId: task.id, at: now(), ...(marked ? { marked } : {}),
      prompt: `${prompt}\n\nThis is a report, not a message from the person. The person asked for this earlier and is not waiting in front of the screen: tell them now, in this chat, in a few short lines, what it was about and the outcome${task.state === 'needs-manager' ? ' or the question, if only they can answer it' : ''}. They should not have to ask "result?".` };
    this.store.put('team-report', report.id, report);
    this.deliver(task.managerId);
  }
  reportChat(report) {
    if (report.roomId) { const runId = this.store.get('specialist', report.managerId)?.roomRuns?.[report.roomId]; return runId ? this.store.get('run', runId) : null; }
    if (report.managerId === 'main') return latestLocalMain(this.store.list('run')) || null;
    const runId = this.store.get('specialist', report.managerId)?.runId; return runId ? this.store.get('run', runId) : null;
  }
  deliver(managerId) {
    if (this.desk.closed) return;
    const seen = new Set();
    for (const report of this.store.list('team-report').filter(item => item.managerId === managerId).sort((a, b) => a.at.localeCompare(b.at))) {
      const where = report.roomId || 'chat'; if (seen.has(where)) continue; seen.add(where);
      if (report.roomId && !this.desk.rooms?.room?.(report.roomId)) { this.store.delete('team-report', report.id); this.deliver(managerId); return; }
      const chat = this.reportChat(report); if (this.busy(chat) || chat?.queued?.length) continue;
      this.store.delete('team-report', report.id);
      if (chat && !report.roomId) this.store.put('run', chat.id, { ...chat, reportTurn: true });
      void this.desk.specialistTurn(managerId, { prompt: report.prompt, quiet: true, marked: report.marked || '', ...(report.roomId ? { roomId: report.roomId } : {}) }).catch(error => {
        if (!this.store.get('team-report', report.id)) this.store.put('team-report', report.id, report);
        if (chat) this.store.event(chat.id, 'error', { message: `A team report could not start: ${error.message}` }, true);
      });
    }
  }
  chatFree(runId) {
    const run = this.store.get('run', runId); if (!run || run.teamOf) return;
    const agentId = run.roomAgent || run.specialistId || (run.role === 'coordinator' && run.main ? 'main' : '');
    if (agentId && this.store.list('team-report').some(item => item.managerId === agentId)) this.deliver(agentId);
  }

  async answer(runId, { id, text }) {
    const task = this.get(this.agentOf(runId), id), reply = String(text || '').trim().slice(0, 6000);
    if (task.state !== 'needs-manager') throw new Error(`That task is ${task.state}; it is not waiting for an answer.`);
    if (!reply) throw new Error('Say the answer.');
    const marked = markOf(this.store, runId);
    if (marked && task.remote) throw new Error(AWAY);
    if (marked) this.store.put('team-task', task.id, { ...task, marked });
    if (task.remote) { this.store.put('team-task', task.id, { ...task, state: 'working', question: '' }); this.send(task.remote, 'team-answer', task.workerId, { id: task.id, text: reply }); }
    else await this.carryOn(marked ? { ...task, marked } : task, reply);
    return { id: short(task.id), state: this.store.get('team-task', task.id)?.state === 'queued' ? 'queued' : 'working' };
  }
  async carryOn(task, reply) {
    const prompt = `${this.managerName(task)} answers your question on task ${short(task.id)} (${outsideText(task.title)}):\n${String(reply || '').slice(0, 6000)}\n\nCarry on with the task. Your last reply of this turn goes back as the result.`;
    this.store.put('team-task', task.id, { ...task, state: 'queued', question: '', carryOn: prompt });
    await this.startNext(task.workerId);
    const after = this.store.get('team-task', task.id);
    if (after?.state === 'failed') throw new Error(after.answer || 'It could not carry on.');
  }

  async cancel(runId, { id }) {
    const task = this.get(this.agentOf(runId), id);
    if (!open.has(task.state)) throw new Error(`That task already ended (${task.state}).`);
    if (task.remote) { this.store.put('team-task', task.id, { ...task, state: 'canceled', endedAt: now() }); this.send(task.remote, 'team-cancel', task.workerId, { id: task.id }); }
    else await this.stopLocal(task);
    return { id: short(task.id), state: 'canceled' };
  }
  async stopLocal(task) {
    if (!open.has(task.state)) return;
    const wasWorking = task.state === 'working';
    this.store.put('team-task', task.id, { ...task, state: 'canceled', endedAt: now() });
    if (wasWorking && task.runId && this.desk.live.has(task.runId)) await this.desk.stop(task.runId, { keep: true }).catch(() => {});
    void this.startNext(task.workerId).catch(() => {});
  }
}
