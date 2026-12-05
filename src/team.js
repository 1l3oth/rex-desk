// The team: one agent (Rex Agent, or an agent that manages a project) gives tasks to the other agents and stays free to
// talk with the person. Each task has a clear state, the same ones A2A uses:
//
//   queued    the worker is busy; the task starts when it is free
//   working   the worker is on it
//   needs-manager   the worker asked a question; the manager answers it (or asks the person)
//   done / failed / canceled
//   stalled   the worker's turn ended without a result, or without moving its task forward; the manager is told
//
// The manager never waits: the result is handed to its team session when the worker's turn ends. That is a second session of
// the manager, apart from its personal chat, so reports never fill the person's chat and never interrupt it. The person sees
// each report and question under its task in the Team tab.
import crypto from 'node:crypto';

const now = () => new Date().toISOString();
const open = new Set(['queued', 'working', 'needs-manager']);
export const MAX_OPEN_TASKS = 30;  // per manager: more than this and the manager is flooding its team
export const NUDGE_AFTER = 15 * 60000;   // an open task with no live turn this long gets a nudge, then is flagged to its manager
const short = id => String(id).slice(0, 8);
const clip = (text, size) => { const value = String(text || '').trim(); return value.length > size ? `${value.slice(0, size)}…` : value; };

export class Team {
  constructor(desk) { this.desk = desk; }
  get store() { return this.desk.store; }
  agentOf(runId) { const run = this.store.get('run', runId); return run ? run.roomAgent || run.specialistId || (run.role === 'coordinator' && run.main ? 'main' : '') : ''; }
  nameOf(agentId) { return agentId === 'main' ? 'Rex Agent' : this.store.get('specialist', agentId)?.name || 'an agent'; }
  find(wanted) {
    const key = String(wanted || '').trim().toLowerCase().replace(/^@/, '');
    return this.store.list('specialist').find(agent => agent.id !== 'main' && agent.kind !== 'main' && [agent.id, agent.name, agent.handle].some(value => String(value || '').toLowerCase() === key)) || null;
  }
  tasks(filter = () => true) { return this.store.list('team-task').filter(filter).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }
  get(managerId, taskId) {
    const key = String(taskId || '').toLowerCase();
    const task = this.tasks(item => item.managerId === managerId && !item.foreign).find(item => item.id === key || short(item.id) === key);
    if (!task) throw new Error('No such task of yours. See them with desk_team.');
    return task;
  }
  view(task) { return { id: short(task.id), agent: task.workerName, title: task.title, state: task.state, ...(task.question ? { question: task.question } : {}), ...(task.answer ? { result: clip(task.answer, 6000) } : {}), since: task.createdAt }; }

  // Who the manager can give work to, and what each is doing for it.
  overview(runId) {
    const managerId = this.agentOf(runId); if (!managerId) throw new Error('Only an agent in a chat has a team.');
    const mine = this.tasks(item => item.managerId === managerId && !item.foreign);
    return {
      agents: this.store.list('specialist').filter(agent => agent.id !== 'main' && agent.kind !== 'main' && agent.id !== managerId).map(agent => {
        const run = agent.runId ? this.store.get('run', agent.runId) : null;
        return { name: agent.name, for: clip(agent.purpose || agent.projectName || '', 160), busy: Boolean(run && this.desk.live.has(run.id)), openTasks: this.tasks(item => item.workerId === agent.id && open.has(item.state)).length };
      }),
      tasks: [...mine.filter(item => open.has(item.state)), ...mine.filter(item => !open.has(item.state)).slice(-5)].map(item => this.view(item)),
    };
  }

  async delegate(runId, { agent, task, title = '', deskTaskId = '', waitTurn = false }) {
    const managerId = this.agentOf(runId); if (!managerId) throw new Error('Only an agent in a chat can give a task.');
    const text = String(task || '').trim().slice(0, 8000); if (text.length < 3) throw new Error('Say what the task is.');
    const worker = this.find(agent); if (!worker) throw new Error(`No agent "${agent}" here. See your team with desk_team.`);
    this.precheck(managerId, worker, { waitTurn });
    const record = { id: crypto.randomUUID(), managerId, managerRunId: runId, workerId: worker.id, workerName: worker.name, title: clip(String(title || text).replace(/\s+/g, ' '), 80), text, ...(deskTaskId ? { deskTaskId } : {}), ...(waitTurn ? { waitTurn: true } : {}), state: 'queued', createdAt: now() };
    // A handoff with no task behind it gets a light one on the board, so the person sees it on the Tasks page and its timeline.
    if (!deskTaskId) record.boardTaskId = await this.boardEntry(managerId, worker, record);
    // An agent that lives on the person's other computer: the task travels there, waits if that computer is off, and the result travels back.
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

  // reports.js keeps this task's status in step with the handoff. No agent takes it by itself (local-tasks.js takeable).
  async boardEntry(managerId, worker, record) {
    try {
      const made = await this.desk.localTasks.create({ title: record.title, description: record.text, projectSlug: worker.projectSlug || '', status: 'todo', assignee: worker.id, tags: ['handoff'] }, { by: this.nameOf(managerId) });
      this.store.put('task', made.id, { ...this.store.get('task', made.id), handoff: record.id });
      return made.id;
    } catch { return ''; } // the handoff itself never fails over its board entry
  }

  // The refusals of a team task, checked before anything is saved (desk_team_task runs it before the task order is applied).
  precheck(managerId, worker, { waitTurn = false } = {}) {
    if (worker.id === managerId) throw new Error('That is you. Do it yourself, or give it to another agent.');
    // A worker in the middle of a task from this agent does not hand work back up: that is how two agents end up waiting on each
    // other. A handoff still waiting for its turn is not started work, so it does not count.
    if (this.tasks(item => item.workerId === managerId && item.managerId === worker.id && open.has(item.state) && !(item.waitTurn && item.state === 'queued')).length) throw new Error(`${worker.name} gave you a task that is still open. Finish it, or ask with a line starting "NEED:".`);
    if (this.tasks(item => item.managerId === managerId && !item.foreign && open.has(item.state)).length >= MAX_OPEN_TASKS) throw new Error(`You already have ${MAX_OPEN_TASKS} tasks open. Wait for results, or cancel one.`);
    if (waitTurn && this.desk.peers.isRemote(worker)) throw new Error(this.remoteWait(worker));
  }
  remoteWait(worker) { return `${worker.name} works on ${this.desk.peers.deviceName(worker.node)}, and this task is not its turn yet. A waiting handoff cannot travel to another computer; ask Rex Agent or a manager to move it up ${worker.name}'s line, or give it when it reaches the front.`; }

  // A task handed over another way (desk_assign_task, desk_create_task with assignTo) by an agent: it is tracked like a team task,
  // so the worker's last reply goes back to the giver, and a turn that ends without moving the task on comes back as stalled.
  // Returns null when there is no agent to report back to (the person gave it).
  async handOver(giverRunId, { workerId, title, prompt, deskTaskId = '', waitTurn = false }) {
    const managerId = this.agentOf(giverRunId), worker = this.store.get('specialist', workerId);
    if (!managerId || !worker || managerId === workerId || this.desk.peers.isRemote(worker)) return null;
    const desk = deskTaskId ? this.store.get('task', deskTaskId) : null;
    const record = { id: crypto.randomUUID(), managerId, managerRunId: giverRunId, workerId, workerName: worker.name, title: clip(String(title || '').replace(/\s+/g, ' '), 80), text: clip(prompt, 8000), prompt: String(prompt || ''), deskTaskId, deskStatus: desk?.status || '', via: 'assign', ...(waitTurn ? { waitTurn: true, deferred: true } : {}), state: 'queued', createdAt: now() };
    this.store.put('team-task', record.id, record);
    await this.startNext(workerId);
    return this.store.get('team-task', record.id);
  }

  // A room handoff that waits for the worker's turn on the task (task order): kept like a team task, and when the task reaches
  // the front of the worker's line it is passed or shared in the room, and the giver is told.
  waitFor(giverRunId, { workerId, deskTaskId, room }) {
    const managerId = this.agentOf(giverRunId), worker = this.store.get('specialist', workerId), task = this.store.get('task', deskTaskId);
    if (!managerId || !worker || !task) return null;
    const record = { id: crypto.randomUUID(), managerId, managerRunId: giverRunId, workerId, workerName: worker.name, title: clip(`#${task.taskNumber} ${task.title}`, 80), text: `Work on #${task.taskNumber} in the room.`, deskTaskId, via: 'room', room, waitTurn: true, state: 'queued', createdAt: now() };
    this.store.put('team-task', record.id, record);
    void this.startNext(workerId).catch(() => {});
    return record;
  }
  // A waiting handoff (task order) starts only on the worker's turn on its task. One whose task was closed, or moved to another
  // agent's line, before its turn came is ended and the giver told.
  turnReady(item) {
    if (!item.waitTurn || !item.deskTaskId) return true;
    const task = this.store.get('task', item.deskTaskId);
    if (!task) { this.finish(item.id, 'canceled', 'The task was removed before its turn came.'); return false; }
    if (task.status === 'done') { this.finish(item.id, 'canceled', `#${task.taskNumber} was closed before its turn came.`); return false; }
    if ((task.assignee || '') !== item.workerId) { this.finish(item.id, 'canceled', `#${task.taskNumber} moved to another agent's line before its turn came.`); return false; }
    return this.desk.localTasks.turnOf(item.workerId, task);
  }

  // ---------- between the person's computers ----------
  // A command for the other computer. It syncs with the shared data, so it arrives even when that computer was off.
  send(node, action, agentId, input) { const id = crypto.randomUUID(); this.store.put('peercmd', id, { id, target: node, action, agentId, input, at: now(), done: false }); }
  // What arrives here from the other computer (called by peers.runCommand).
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

  // One task at a time for each worker: the oldest waiting one starts when the worker is free.
  async startNext(workerId) {
    if (this.tasks(item => item.workerId === workerId && item.state === 'working').length) return;
    const worker = this.store.get('specialist', workerId), run = worker?.runId ? this.store.get('run', worker.runId) : null;
    if (run && this.desk.live.has(run.id)) return;
    const next = this.tasks(item => item.workerId === workerId && item.state === 'queued').find(item => this.store.get('team-task', item.id)?.state === 'queued' && this.turnReady(item)); if (!next) return;
    const manager = this.managerName(next);
    // A waiting room handoff whose turn came: the worker joins (or leads) the task in the room, where it reports.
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

This task came from ${manager}. Your last reply of this turn goes back to ${manager} as the result, so end with what you did and what you found, and move the task on (desk_update_task) when you finish or block. If you cannot go on without an answer, end your reply with a line that starts with "NEED:" and your question.` : `Task ${short(next.id)} from ${manager}, who is managing this work for the person: ${next.title}\n\n${next.text}\n\nDo it now. Your last reply of this turn goes back to ${manager} as the result, so end with what you did and what you found. If you cannot go on without an answer, end your reply with a line that starts with "NEED:" and your question; ${manager} answers it.`;
    this.store.put('team-task', next.id, { ...next, state: 'working', startedAt: now() });
    // The worker's session becomes current on the linked Rex Desk task only now, as the work starts, not while it was queued.
    // It counts as started (takenBy, startedAt) and records who gave it, so the task order knows a real, in-turn start.
    if (next.deskTaskId) {
      const linked = this.store.get('task', next.deskTaskId);
      if (linked && linked.status !== 'done') this.store.put('task', linked.id, { ...linked, team: [...new Set([...(linked.team || []), workerId])], chatWork: { agentId: workerId, at: now(), givenBy: next.managerId, pickedAt: now() },
        ...(linked.local ? { takenBy: [...new Set([...(linked.takenBy || []), workerId])], startedAt: linked.startedAt || now() } : {}) });
      // A waiting chat handoff enters the task's track only now, as it starts.
      if (next.deferred && linked) { this.desk.enterTrack?.(linked.id, `given to ${next.workerName}`); this.desk.applyStepSignal?.(next.managerRunId || '', 'handoff', { who: next.workerName, toOwnerId: workerId, taskId: linked.id }); }
    }
    try {
      const started = await this.desk.specialistTurn(workerId, { prompt, quiet: true });
      const runIdNow = started?.id || this.store.get('specialist', workerId)?.runId || '';
      this.store.put('team-task', next.id, { ...this.store.get('team-task', next.id), runId: runIdNow });
      if (runIdNow) this.store.event(runIdNow, 'message', { text: `**Task from ${manager}: ${next.title}**\n\n${clip(next.text, 2000)}`, team: short(next.id) }, true);
    } catch (error) { this.finish(next.id, 'failed', `It could not start: ${error.message}`); }
  }

  // A worker's turn ended: its task is done, or it asked its manager something.
  turnEnded(runId, failure = '') {
    const task = this.tasks(item => item.runId === runId && item.state === 'working')[0];
    if (!task) { const agentId = this.agentOf(runId); if (agentId) void this.startNext(agentId).catch(() => {}); return; }
    const said = this.store.events(runId, { visible: true, limit: 80 }).filter(event => event.kind === 'agent-text' && event.text && String(event.createdAt || '') >= task.startedAt).map(event => String(event.text).trim());
    if (failure) return this.finish(task.id, 'failed', `It did not work: ${failure}`);
    // It waits on CI or a background job (L432): the task stays open, and the turn it is woken for gives the result.
    if (this.desk.waits?.waiting(runId)) return;
    const last = said.at(-1) || '';
    if (!last) return this.finish(task.id, 'stalled', 'It ended without an answer.');
    const question = last.match(/^\s*NEED:\s*([\s\S]+)$/m)?.[1]?.trim();
    if (question) return this.finish(task.id, 'needs-manager', last, clip(question, 2000));
    if (this.untouched(task)) return this.finish(task.id, 'stalled', `It ended without moving the task on. Its last reply:
${last}`);
    this.finish(task.id, 'done', last);
  }
  // A handed-over Rex Desk task that is still where it was when the turn began: same status, no change since.
  untouched(task) {
    if (!task.deskTaskId) return false;
    const desk = this.store.get('task', task.deskTaskId); if (!desk) return false;
    return desk.status === task.deskStatus && ['backlog', 'todo'].includes(desk.status) && String(desk.updatedAt || '') < String(task.startedAt || task.createdAt);
  }

  // The watch over open tasks, every few minutes: a waiting task whose worker is free starts; a task marked working with no live
  // turn (its end was missed, or the desk restarted) gets one nudge to its worker, and is flagged to its manager as stalled if
  // nothing moves after that.
  async check(at = Date.now()) {
    if (this.desk.closed) return;
    const age = stamp => at - Date.parse(stamp || 0);
    for (const task of this.tasks(item => !item.foreign && !item.remote && open.has(item.state))) {
      const fresh = this.store.get('team-task', task.id); if (!fresh || !open.has(fresh.state)) continue;
      // A waiting handoff is looked at every check (its task may have reached the front, also after a restart).
      if (fresh.state === 'queued') { if (fresh.waitTurn || age(fresh.createdAt) > NUDGE_AFTER) await this.startNext(fresh.workerId).catch(() => {}); continue; }
      if (fresh.state !== 'working' || (fresh.runId && this.desk.live.has(fresh.runId))) continue;
      // Its worker waits on a usage limit and carries on by itself at the reset (resumeAt): not stalled, no nudge.
      if (fresh.runId && this.store.get('run', fresh.runId)?.resumeAt) continue;
      // Its worker waits on CI or a background job and is woken by itself when it ends (L432).
      if (fresh.runId && this.desk.waits?.waiting(fresh.runId)) continue;
      if (!fresh.nudgedAt) {
        if (age(fresh.startedAt || fresh.createdAt) < NUDGE_AFTER) continue;
        this.store.put('team-task', fresh.id, { ...fresh, nudgedAt: new Date(at).toISOString(), startedAt: new Date(at).toISOString() });
        const prompt = `You still have task ${short(fresh.id)} from ${this.managerName(fresh)} open: ${fresh.title}. Carry on with it now. Your last reply of this turn goes back as the result; if you are stuck, end with a line that starts with "NEED:" and your question.`;
        try { const run = await this.desk.specialistTurn(fresh.workerId, { prompt, quiet: true }); if (run?.id) this.store.put('team-task', fresh.id, { ...this.store.get('team-task', fresh.id), runId: run.id }); }
        catch (error) { this.finish(fresh.id, 'stalled', `It was nudged but could not carry on: ${error.message}`); }
      } else if (age(fresh.nudgedAt) > NUDGE_AFTER) this.finish(fresh.id, 'stalled', `No progress for ${Math.round(age(fresh.createdAt) / 60000)} minutes, even after a nudge.`);
    }
  }

  finish(taskId, state, answer = '', question = '') {
    const task = this.store.get('team-task', taskId); if (!task) return;
    const next = { ...task, state, answer: clip(answer, 12000), question, endedAt: now() };
    this.store.put('team-task', taskId, next);
    if (task.foreign) this.send(task.managerNode, 'team-result', task.workerId, { id: task.id, state, answer: next.answer, question });
    else this.tell(next);
    if (state !== 'needs-manager') void this.startNext(task.workerId).catch(() => {});
  }

  // The result is handed to the manager's team session: now if it is idle, else with its next step. Nothing goes in the person's chat.
  tell(task) {
    const desk = this.desk;
    if (!task.managerId || (task.managerId !== 'main' && !this.store.get('specialist', task.managerId))) return;
    const head = task.state === 'done' ? 'done' : task.state === 'needs-manager' ? 'needs an answer' : task.state === 'canceled' ? 'canceled' : task.state === 'stalled' ? 'stalled' : 'failed';
    const prompt = task.state === 'stalled'
      ? `Task ${short(task.id)} that you gave ${task.workerName} (${task.title}) ended: stalled. It has no result.
${clip(task.answer, 6000)}

Check on it: give it again with desk_team_task, do it another way, or tell the person it is stuck. Do not tell the person it is in progress.`
      : task.state === 'needs-manager'
      ? `${task.workerName} cannot go on with task ${short(task.id)} (${task.title}) and asks:\n${task.question}\n\nAnswer with desk_team_answer if you know. If only the person can decide, ask them, then pass the answer on.`
      : `Task ${short(task.id)} that you gave ${task.workerName} (${task.title}) ended: ${head}.\n${clip(task.answer, 6000)}\n\nCarry on: use the result, give the next task if there is one, and tell the person the outcome in a line or two when it matters to them.`;
    const saved = this.store.get('team-session', task.managerId)?.runId, session = saved ? this.store.get('run', saved) : null;
    if (!session) { if (!desk.closed) desk.teamSession(task.managerId, prompt); return; }
    if (desk.live.has(session.id) || desk.closed) { this.store.put('run', session.id, { ...session, queued: [...(session.queued || []), prompt] }); return; }
    void desk.resume(session.id, { prompt, silent: true }).catch(error => this.store.event(session.id, 'error', { message: error.message }, true));
  }

  async answer(runId, { id, text }) {
    const task = this.get(this.agentOf(runId), id), reply = String(text || '').trim().slice(0, 6000);
    if (task.state !== 'needs-manager') throw new Error(`That task is ${task.state}; it is not waiting for an answer.`);
    if (!reply) throw new Error('Say the answer.');
    if (task.remote) { this.store.put('team-task', task.id, { ...task, state: 'working', question: '' }); this.send(task.remote, 'team-answer', task.workerId, { id: task.id, text: reply }); }
    else await this.carryOn(task, reply);
    return { id: short(task.id), state: 'working' };
  }
  // The worker's side of an answer: it carries on with the task.
  async carryOn(task, reply) {
    this.store.put('team-task', task.id, { ...task, state: 'working', question: '', startedAt: now() });
    const prompt = `${this.managerName(task)} answers your question on task ${short(task.id)} (${task.title}):\n${String(reply || '').slice(0, 6000)}\n\nCarry on with the task. Your last reply of this turn goes back as the result.`;
    try { await this.desk.specialistTurn(task.workerId, { prompt, quiet: true }); } catch (error) { this.finish(task.id, 'failed', `It could not carry on: ${error.message}`); throw error; }
  }

  async cancel(runId, { id }) {
    const task = this.get(this.agentOf(runId), id);
    if (!open.has(task.state)) throw new Error(`That task already ended (${task.state}).`);
    if (task.remote) { this.store.put('team-task', task.id, { ...task, state: 'canceled', endedAt: now() }); this.send(task.remote, 'team-cancel', task.workerId, { id: task.id }); }
    else await this.stopLocal(task);
    return { id: short(task.id), state: 'canceled' };
  }
  // The worker's side of a cancel: the task stops and the next waiting one starts.
  async stopLocal(task) {
    if (!open.has(task.state)) return;
    const wasWorking = task.state === 'working';
    this.store.put('team-task', task.id, { ...task, state: 'canceled', endedAt: now() });
    if (wasWorking && task.runId && this.desk.live.has(task.runId)) await this.desk.stop(task.runId).catch(() => {});
    void this.startNext(task.workerId).catch(() => {});
  }
}
