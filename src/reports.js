// Agents report to the person (L129). Two things, both read from what Rex Desk already keeps:
//
//   list()   every piece of work in progress for the Work view: team handoffs and the board tasks agents are on, each with its
//            state, playbook step and the last line the agent wrote. It is part of the snapshot, so the page gets it pushed.
//   notes    one short note when a piece of work is done, fails, or stops on a usage limit: a notification (desktop, phone,
//            Telegram, each with its own switch) and a line in the giving manager's chat. A burst becomes one note, and when a
//            manager's whole batch ends the person is told "All done". A question to the person already has its own note
//            (Needs you), which names the task (notify.js).
//
// A team handoff with no task of its own also gets a light board task here, kept in step with the handoff, so it shows on the
// Tasks page and its timeline.
import { STATUS_NAMES } from './local-tasks.js';

const now = () => new Date().toISOString();
const DAY = 24 * 3600000;
const OPEN = new Set(['queued', 'working', 'needs-manager']);
const BUSY = new Set(['starting', 'running', 'verifying']);
const FAILED = new Set(['failed', 'stalled']);
const BOARD_STATUS = { queued: 'todo', working: 'in_progress', 'needs-manager': 'in_progress', done: 'done', failed: 'blocked', stalled: 'blocked' };
const clip = (text, size) => { const value = String(text ?? '').replace(/\s+/g, ' ').trim(); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
const plain = line => String(line).replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/^\s*(#{1,6}|[-*>]|\d+\.)\s+/, '').trim();
// The first line of a result that says something: what a person reads first in a report.
export const resultLine = (text, size = 160) => clip(String(text || '').split('\n').map(plain).find(line => line && !/^[|:\- ]+$/.test(line)) || '', size);
const lastLine = (text, size = 160) => clip(String(text || '').split('\n').map(plain).filter(line => line && !/^[|:\- ]+$/.test(line)).at(-1) || '', size);
const WORD = { done: 'Done', failed: 'Failed', limit: 'Stopped on a usage limit' };
const clock = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export class Reports {
  // quietMs: how long a burst waits for the next note; maxMs: the longest the first note of a burst waits.
  constructor(desk, { quietMs = 4000, maxMs = 15000 } = {}) {
    Object.assign(this, { desk, quietMs, maxMs, queue: [], timer: null, firstAt: 0, started: false, limited: new Set(), board: new Map(), runs: new Map(), noted: new Map() });
  }
  get store() { return this.desk.store; }

  // What is already true when Rex Desk starts is never told again.
  start() {
    if (this.started) return this; this.started = true;
    for (const task of this.store.list('team-task')) if (!this.store.get('report-state', `team:${task.id}`) && !OPEN.has(task.state)) this.remember(`team:${task.id}`, this.outcome(task) || task.state, { quiet: true });
    for (const task of this.store.list('task')) if (task.local) this.board.set(task.id, task.status);
    for (const run of this.store.list('run')) { this.runs.set(run.id, run.state); if (run.resumeAt) this.limited.add(run.id); }
    this.listener = event => { try { this.onChange(event); } catch { /* a report never breaks the app */ } };
    this.store.on('change', this.listener);
    return this;
  }
  stop() { clearTimeout(this.timer); this.timer = null; this.queue = []; if (this.listener) this.store.off('change', this.listener); }

  onChange({ kind, id }) {
    if (kind === 'team-task') this.teamChanged(this.store.get('team-task', id));
    else if (kind === 'task') this.boardChanged(this.store.get('task', id));
    else if (kind === 'run') this.runChanged(this.store.get('run', id));
    else if (kind === 'interaction') { const item = this.store.get('interaction', id); if (item && item.state !== 'pending') this.poke(); }
  }
  remember(key, state, extra = {}) { this.store.put('report-state', key, { id: key, state, at: now(), ...extra }); }

  // ---------- what a piece of work is doing ----------
  askOf(runId, since = '') { return runId ? this.store.list('interaction').find(item => item.runId === runId && item.state === 'pending' && String(item.createdAt || '') >= String(since || '')) || null : null; }
  // '' while it is going; else how it ended. A turn that ended on a question to the person is waiting, not done.
  outcome(task) {
    if (task.state === 'done') return this.askOf(task.runId, task.startedAt) ? '' : 'done';
    return FAILED.has(task.state) ? 'failed' : task.state === 'canceled' ? 'canceled' : '';
  }
  limitOf(task, run) {
    const until = run?.resumeAt || (task?.remote && Date.parse(task.limitResumeAt || '') > Date.now() ? task.limitResumeAt : '');
    return until || '';
  }

  // ---------- the light board task of a handoff ----------
  mirror(task) {
    const entry = task.boardTaskId && this.store.get('task', task.boardTaskId); if (!entry) return;
    if (task.state === 'canceled') { this.desk.localTasks.remove(entry.id); return; }
    const status = this.outcome(task) === '' && task.state === 'done' ? 'blocked' : BOARD_STATUS[task.state];
    if (!status || entry.status === status) return;
    const said = ['done', 'blocked'].includes(status) && task.answer ? { comments: [...(entry.comments || []), { by: task.workerName, text: clip(task.answer, 4000), at: now() }].slice(-200) } : {};
    this.store.put('task', entry.id, { ...entry, status, statusName: STATUS_NAMES[status], ...said, updatedAt: now(), updatedBy: task.workerName, ...(status === 'done' ? { doneAt: now() } : {}) });
    if (status === 'in_progress') this.desk.enterTrack(entry.id, `given to ${task.workerName}`);
  }

  // ---------- state changes ----------
  teamChanged(task) {
    if (!task || task.foreign) return;
    this.mirror(task);
    const key = `team:${task.id}`, seen = this.store.get('report-state', key);
    this.joinBatch(task);
    const outcome = this.outcome(task);
    if (!outcome) { if (seen && OPEN.has(task.state)) this.store.delete('report-state', key); return; }
    if (seen?.state === outcome) return;
    this.remember(key, outcome);
    if (outcome !== 'canceled') this.add({ state: outcome, title: task.title, agentId: task.workerId, agent: task.workerName, managerId: task.managerId, taskId: task.boardTaskId || task.deskTaskId || '', teamId: task.id, runId: task.runId || '', line: resultLine(task.answer) || (outcome === 'done' ? 'It finished.' : 'It stopped without saying why.') });
    this.poke();
  }

  // The team task or board task a chat's turn is on, if any.
  workOf(runId) {
    const team = this.store.list('team-task').filter(item => !item.foreign && item.runId === runId && item.state === 'working').at(-1);
    if (team) return { title: team.title, agentId: team.workerId, agent: team.workerName, managerId: team.managerId, taskId: team.boardTaskId || team.deskTaskId || '', teamId: team.id, key: `team:${team.id}` };
    const taskId = this.desk.sessionTask(runId), task = taskId ? this.store.get('task', taskId) : null;
    if (!task || task.status === 'done') return null;
    const agentId = this.desk.runAgentId(runId) || task.assignee || '';
    return { title: task.title, agentId, agent: this.desk.team.nameOf(agentId), managerId: this.managerOf(task, agentId), taskId: task.id, key: `board:${task.id}` };
  }
  managerOf(task, agentId) { const giver = task.local ? this.desk.localTasks.giverOf(task).id : task.chatWork?.givenBy || ''; return giver && !['person', agentId].includes(giver) ? giver : ''; }

  runChanged(run) {
    if (!run) return;
    const before = this.runs.get(run.id); this.runs.set(run.id, run.state);
    if (run.resumeAt && !this.limited.has(run.id)) {
      this.limited.add(run.id);
      // Only the first wait is told: a retry that hits the limit again is the same stop (limitTries counts them).
      const work = (Number(run.limitTries) || 1) <= 1 ? this.workOf(run.id) : null;
      if (work) this.add({ ...work, state: 'limit', runId: run.id, line: `It carries on by itself at ${clock(run.resumeAt)}.`, until: run.resumeAt });
    } else if (!run.resumeAt) this.limited.delete(run.id);
    // A board task whose own turn failed. A team task tells this itself when it ends.
    if (run.state === 'failed' && before && before !== 'failed' && !run.resumeAt) {
      const work = this.workOf(run.id);
      if (work && !work.teamId) { this.remember(work.key, 'failed', { agentId: work.agentId, runId: run.id, line: resultLine(run.error) }); this.noted.set(run.id, Date.now()); this.add({ ...work, state: 'failed', runId: run.id, line: resultLine(run.error) || 'The run failed.' }); }
    }
  }

  // A board task an agent finished or marked blocked. What the person changes themselves is not told back to them, and a task
  // a team handoff works on is told by the handoff.
  boardChanged(task) {
    if (!task?.local) return;
    const before = this.board.get(task.id); this.board.set(task.id, task.status);
    if (!before || before === task.status || task.handoff) return;
    const key = `board:${task.id}`;
    if (!['done', 'blocked'].includes(task.status)) { this.store.delete('report-state', key); return; }
    const recent = Date.now() - 600000;
    if (this.store.list('team-task').some(item => !item.foreign && (item.deskTaskId === task.id || item.boardTaskId === task.id) && (OPEN.has(item.state) || Date.parse(item.endedAt || 0) > recent))) return;
    // An agent did it only if one of its chats is working this task right now.
    const runId = [...this.desk.live.keys()].find(id => this.desk.runAgentId(id) && (this.desk.runAgentId(id) === task.assignee || this.desk.sessionTask(id) === task.id));
    if (!runId) return;
    const agentId = this.desk.runAgentId(runId), state = task.status === 'done' ? 'done' : 'failed';
    const comment = task.comments?.at(-1), line = resultLine(comment?.text) || this.said(runId) || (state === 'done' ? 'It finished.' : 'It is blocked.');
    this.remember(key, state, { agentId, runId, line });
    this.noted.set(runId, Date.now());
    this.add({ state, title: task.title, agentId, agent: this.desk.team.nameOf(agentId), managerId: this.managerOf(task, agentId), taskId: task.id, runId, line });
  }

  // True when a chat's own "replied" or "stopped" notification would only repeat a report (or is a manager's team session,
  // whose replies are for other agents).
  covers(run) {
    if (run.teamOf && run.state !== 'failed') return true;
    // A report went out during this turn (a board task it finished, or its failure): that is the one note for it.
    const noted = this.noted.get(run.id);
    if (noted) { this.noted.delete(run.id); if (Date.now() - noted < 1800000 && noted >= (Date.parse(run.turnStartedAt || '') || 0)) return true; }
    return this.store.list('team-task').some(item => item.runId === run.id && (item.state === 'working' || Date.now() - Date.parse(item.endedAt || 0) < 5000));
  }
  // The task a question to the person is about, for its notification.
  taskTitle(runId) { return this.workOf(runId)?.title || ''; }

  // ---------- batches: what one manager handed out while any of it was open ----------
  batch(managerId) { return this.store.get('report-batch', managerId)?.ids || []; }
  joinBatch(task) {
    if (!task.managerId || !OPEN.has(task.state)) return;
    const ids = this.batch(task.managerId);
    if (!ids.includes(task.id)) this.store.put('report-batch', task.managerId, { id: task.managerId, ids: [...ids, task.id] });
  }
  running(ids) { return ids.map(id => this.store.get('team-task', id)).filter(item => item && !this.outcome(item)); }

  // ---------- sending ----------
  add(note) { this.queue.push(note); this.poke(); }
  poke() {
    if (this.desk.closed) return;
    this.firstAt ||= Date.now();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), Math.max(0, Math.min(this.quietMs, this.firstAt + this.maxMs - Date.now())));
    this.timer.unref?.();
  }
  flush() {
    clearTimeout(this.timer); this.timer = null; this.firstAt = 0;
    if (this.desk.closed) return;
    const notes = this.queue.splice(0);
    const left = note => note.managerId ? this.running(this.batch(note.managerId)).filter(item => item.id !== note.teamId).length : 0;
    for (const note of notes) this.chatLine(note.managerId, { state: note.state, title: note.title, agent: note.agent, line: note.line, taskId: note.taskId, until: note.until || '', running: left(note) });
    if (notes.length === 1) {
      const note = notes[0], still = left(note);
      this.send({ kind: note.state === 'done' ? 'work' : 'failed', title: `${WORD[note.state]} · ${note.agent}`, body: `${note.title}: ${note.line}${still ? ` (${still} still running)` : ''}`, target: note.taskId ? { type: 'task', id: note.taskId } : { type: 'tasks', id: '' }, agentId: note.agentId, source: `report:${note.teamId || note.taskId}:${note.state}` });
    } else if (notes.length) {
      const still = this.running([...new Set(notes.flatMap(note => note.managerId ? this.batch(note.managerId) : []))]).length;
      this.send({ kind: notes.every(note => note.state === 'done') ? 'work' : 'failed', title: `${notes.length} updates from your agents${still ? ` · ${still} still running` : ''}`, body: notes.map(note => `${WORD[note.state]}: ${note.title} (${note.agent})`).join(' · '), target: { type: 'tasks', id: '' }, agentId: notes[0].agentId, source: `report:group:${notes.map(note => `${note.teamId || note.taskId}:${note.state}`).join(',')}` });
    }
    this.endBatches();
  }
  // A manager's batch ends when nothing in it is going. A single task is already told by its own note.
  endBatches() {
    for (const record of this.store.list('report-batch')) {
      if (this.running(record.ids).length) continue;
      this.store.delete('report-batch', record.id);
      const tasks = record.ids.map(id => this.store.get('team-task', id)).filter(item => item && item.state !== 'canceled');
      if (tasks.length < 2) continue;
      const failed = tasks.filter(item => FAILED.has(item.state)), titles = tasks.map(item => item.title).join(', ');
      const title = failed.length ? `All finished: ${tasks.length - failed.length} done, ${failed.length} failed` : 'All done';
      this.chatLine(record.id, { state: 'batch', title, line: titles, failed: failed.length, done: tasks.length - failed.length, taskId: '' });
      this.send({ kind: failed.length ? 'failed' : 'work', title: `${title} · ${this.desk.team.nameOf(record.id)}'s team`, body: titles, target: { type: 'tasks', id: '' }, agentId: record.id, source: `report:batch:${record.ids.join(',')}` });
    }
  }
  send(note) { this.desk.notifier.report({ ...note, agentName: this.desk.team.nameOf(note.agentId) }); }
  // A quiet line in the manager's own chat with the person.
  chatLine(managerId, data) {
    if (!managerId) return;
    const runId = managerId === 'main' ? this.store.list('run').find(run => run.role === 'coordinator' && run.main && !run.roomAgent)?.id : this.store.get('specialist', managerId)?.runId;
    if (!runId || !this.store.get('run', runId)) return;
    const head = data.state === 'batch' ? `${data.title}: ${data.line}` : `${WORD[data.state]}: ${data.title} (${data.agent}). ${data.line}${data.running ? ` ${data.running} still running.` : ''}`;
    this.store.event(runId, 'task-report', { ...data, text: head }, true);
  }

  // ---------- the Work view ----------
  // The last line the agent wrote in a chat, since a time.
  said(runId, since = '') {
    if (!runId) return '';
    const event = this.store.events(runId, { visible: true, limit: 60 }).filter(item => (item.kind === 'agent-text' || (item.kind === 'message' && !item.team)) && item.text && String(item.createdAt || '') >= String(since || '')).at(-1);
    return lastLine(event?.text);
  }
  stepOf(taskId, books) {
    const task = taskId && this.store.get('task', taskId); if (!task?.local) return null;
    const slug = `${task.projectSlug || ''}\u0000${task.playbook || 'task'}`;
    if (!books.has(slug)) books.set(slug, this.desk.memory.playbook(task.projectSlug || '', task.playbook).steps || []);
    const step = this.desk.localTasks.taskStep(task, books.get(slug));
    return step.found ? { name: step.name, index: step.index, total: step.total, done: task.status === 'done' } : null;
  }
  list(at = Date.now()) {
    const books = new Map(), items = [], covered = new Set(), queued = new Map();
    const team = this.store.list('team-task').filter(task => !task.foreign).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    for (const task of team) {
      const place = task.state === 'queued' ? (queued.get(task.workerId) || 0) + 1 : 0; if (place) queued.set(task.workerId, place);
      const outcome = this.outcome(task);
      if (outcome === 'canceled' || (outcome && at - Date.parse(task.endedAt || task.createdAt) > DAY)) continue;
      const run = task.runId ? this.store.get('run', task.runId) : null, until = !outcome && task.state === 'working' ? this.limitOf(task, run) : '';
      const asking = !outcome && (task.state === 'done' || (task.state === 'working' && this.askOf(task.runId, task.startedAt)));
      const state = outcome || (asking ? 'waiting' : task.state === 'queued' ? 'queued' : task.state === 'needs-manager' ? 'manager' : until ? 'limit' : 'working');
      const taskId = task.boardTaskId || task.deskTaskId || '';
      for (const id of [task.boardTaskId, task.deskTaskId]) if (id) covered.add(id);
      items.push({ id: `team:${task.id}`, title: task.title, agentId: task.workerId, agentName: task.workerName, managerName: task.managerName || this.desk.team.nameOf(task.managerId), state, position: place, until,
        since: task.startedAt || task.createdAt, endedAt: outcome ? task.endedAt || '' : '', step: this.stepOf(taskId, books), taskId, runId: task.runId || '',
        line: state === 'done' || state === 'failed' ? resultLine(task.answer) : state === 'manager' ? resultLine(task.question) : this.said(task.runId, task.startedAt) });
    }
    // Board tasks an agent is on right now, with no team handoff behind them.
    const live = this.store.list('run').filter(run => BUSY.has(run.state) || run.resumeAt || this.askOf(run.id));
    for (const run of live) {
      const taskId = this.desk.sessionTask(run.id), task = taskId && !covered.has(taskId) ? this.store.get('task', taskId) : null;
      if (!task || task.status === 'done' || task.active === false) continue;
      covered.add(taskId);
      const agentId = this.desk.runAgentId(run.id) || task.assignee || '', state = run.resumeAt ? 'limit' : this.askOf(run.id) ? 'waiting' : 'working';
      items.push({ id: `board:${taskId}`, title: task.title, agentId, agentName: this.desk.team.nameOf(agentId), managerName: '', state, position: 0, until: run.resumeAt || '', since: run.turnStartedAt || task.startedAt || run.createdAt, endedAt: '',
        step: this.stepOf(taskId, books), taskId, runId: run.id, line: this.said(run.id, run.turnStartedAt) });
    }
    for (const record of this.store.list('report-state')) {
      if (!record.id.startsWith('board:') || at - Date.parse(record.at) > DAY) continue;
      const taskId = record.id.slice(6), task = !covered.has(taskId) && this.store.get('task', taskId);
      if (!task || !['done', 'failed'].includes(record.state)) continue;
      items.push({ id: record.id, title: task.title, agentId: record.agentId, agentName: this.desk.team.nameOf(record.agentId), managerName: '', state: record.state, position: 0, until: '', since: '', endedAt: record.at,
        step: this.stepOf(taskId, books), taskId, runId: record.runId || '', line: record.line || '' });
    }
    const order = ['waiting', 'failed', 'limit', 'working', 'manager', 'queued', 'done'];
    return items.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (a.endedAt || b.endedAt ? String(b.endedAt).localeCompare(String(a.endedAt)) : a.position - b.position || String(a.since).localeCompare(String(b.since)))).slice(0, 60);
  }
}
