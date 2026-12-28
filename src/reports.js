import { STATUS_NAMES } from './local-tasks.js';

const now = () => new Date().toISOString();
const DAY = 24 * 3600000;
const OPEN = new Set(['queued', 'working', 'needs-manager']);
const BUSY = new Set(['starting', 'running', 'verifying']);
const FAILED = new Set(['failed', 'stalled']);
const BOARD_STATUS = { queued: 'todo', working: 'in_progress', 'needs-manager': 'in_progress', done: 'done', failed: 'blocked', stalled: 'blocked' };
const clip = (text, size) => { const value = String(text ?? '').replace(/\s+/g, ' ').trim(); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
const plain = line => String(line).replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/^\s*(#{1,6}|[-*>]|\d+\.)\s+/, '').trim();
export const resultLine = (text, size = 160) => clip(String(text || '').split('\n').map(plain).find(line => line && !/^[|:\- ]+$/.test(line)) || '', size);
const lastLine = (text, size = 160) => clip(String(text || '').split('\n').map(plain).filter(line => line && !/^[|:\- ]+$/.test(line)).at(-1) || '', size);
// What the list of work shows comes from these; a change in anything else leaves it as it is.
const SHOWN = new Set(['team-task', 'task', 'run', 'interaction', 'report-state', 'specialist', 'config']), KEEP_MS = 15000;
const WORD = { done: 'Done', failed: 'Failed', limit: 'Stopped on a usage limit' };
const clock = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export class Reports {
  constructor(desk, { quietMs = 4000, maxMs = 15000 } = {}) {
    Object.assign(this, { desk, quietMs, maxMs, queue: [], timer: null, firstAt: 0, started: false, limited: new Set(), board: new Map(), runs: new Map(), noted: new Map(), kept: null });
  }
  get store() { return this.desk.store; }

  start() {
    if (this.started) return this; this.started = true;
    for (const task of this.store.list('team-task')) if (!this.store.get('report-state', `team:${task.id}`) && !OPEN.has(task.state)) this.remember(`team:${task.id}`, this.outcome(task) || task.state, { quiet: true });
    for (const task of this.store.list('task')) if (task.local) this.board.set(task.id, task.status);
    for (const run of this.store.list('run')) { this.runs.set(run.id, run.state); if (run.resumeAt) this.limited.add(run.id); }
    if (!this.store.get('report-state', 'flood-read')) {
      for (const notice of this.store.list('notice')) if (!notice.read && ['work', 'failed'].includes(notice.kind) && /^(Done|Failed) · |^\d+ updates from your agents/.test(notice.title || '')) this.store.put('notice', notice.id, { ...notice, read: true });
      this.remember('flood-read', 'done');
    }
    this.listener = event => { try { this.onChange(event); } catch {} };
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

  // Everyone waiting on the person, by chat: looked up once for a whole list instead of through every question for every chat.
  asksByRun() { const asks = new Map(); for (const item of this.store.list('interaction')) if (item.state === 'pending' && item.runId) asks.set(item.runId, [...(asks.get(item.runId) || []), item]); return asks; }
  askOf(runId, since = '', asks = null) {
    if (asks) return (asks.get(runId) || []).find(item => String(item.createdAt || '') >= String(since || '')) || null; return runId ? this.store.list('interaction').find(item => item.runId === runId && item.state === 'pending' && String(item.createdAt || '') >= String(since || '')) || null : null; }
  outcome(task, asks = null) {
    if (task.state === 'done') return this.askOf(task.runId, task.startedAt, asks) ? '' : 'done';
    return FAILED.has(task.state) ? 'failed' : task.state === 'canceled' ? 'canceled' : '';
  }
  limitOf(task, run) {
    const until = run?.resumeAt || (task?.remote && Date.parse(task.limitResumeAt || '') > Date.now() ? task.limitResumeAt : '');
    return until || '';
  }

  mirror(task) {
    const entry = task.boardTaskId && this.store.get('task', task.boardTaskId); if (!entry) return;
    if (task.state === 'canceled') { this.desk.localTasks.remove(entry.id); return; }
    const status = this.outcome(task) === '' && task.state === 'done' ? 'blocked' : BOARD_STATUS[task.state];
    if (!status || entry.status === status) return;
    const said = ['done', 'blocked'].includes(status) && task.answer ? { comments: [...(entry.comments || []), { by: task.workerName, text: clip(task.answer, 4000), at: now() }].slice(-200) } : {};
    this.store.put('task', entry.id, { ...entry, status, statusName: STATUS_NAMES[status], ...said, updatedAt: now(), updatedBy: task.workerName, ...(status === 'done' ? { doneAt: now() } : {}) });
    if (status === 'in_progress') this.desk.enterTrack(entry.id, `given to ${task.workerName}`);
  }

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
      const work = (Number(run.limitTries) || 1) <= 1 ? this.workOf(run.id) : null;
      if (work) this.add({ ...work, state: 'limit', runId: run.id, line: run.signInWait ? 'Its Claude sign-in has ended. It carries on by itself after a new sign-in.' : `It carries on by itself at ${clock(run.resumeAt)}.`, until: run.signInWait ? '' : run.resumeAt });
    } else if (!run.resumeAt) this.limited.delete(run.id);
    if (run.state === 'failed' && before && before !== 'failed' && !run.resumeAt) {
      const work = this.workOf(run.id);
      if (work && !work.teamId) { this.remember(work.key, 'failed', { agentId: work.agentId, runId: run.id, line: resultLine(run.error) }); this.noted.set(run.id, Date.now()); this.add({ ...work, state: 'failed', runId: run.id, line: resultLine(run.error) || 'The run failed.' }); }
    }
  }

  boardChanged(task) {
    if (!task?.local) return;
    const before = this.board.get(task.id); this.board.set(task.id, task.status);
    if (!before || before === task.status || task.handoff) return;
    const key = `board:${task.id}`;
    if (!['done', 'blocked'].includes(task.status)) { this.store.delete('report-state', key); return; }
    const recent = Date.now() - 600000;
    if (this.store.list('team-task').some(item => !item.foreign && (item.deskTaskId === task.id || item.boardTaskId === task.id) && (OPEN.has(item.state) || Date.parse(item.endedAt || 0) > recent))) return;
    const runId = [...this.desk.live.keys()].find(id => this.desk.runAgentId(id) && (this.desk.runAgentId(id) === task.assignee || this.desk.sessionTask(id) === task.id));
    if (!runId) return;
    const agentId = this.desk.runAgentId(runId), state = task.status === 'done' ? 'done' : 'failed', managerId = this.managerOf(task, agentId);
    if (managerId && task.updatedBy && [managerId, this.desk.team.nameOf(managerId)].includes(task.updatedBy)) return;
    const comment = task.comments?.at(-1), line = resultLine(comment?.text) || this.said(runId) || (state === 'done' ? 'It finished.' : 'It is blocked.');
    this.remember(key, state, { agentId, runId, line });
    this.noted.set(runId, Date.now());
    this.add({ state, title: task.title, agentId, agent: this.desk.team.nameOf(agentId), managerId, taskId: task.id, runId, line, board: true });
  }

  covers(run) {
    if (run.teamOf && run.state !== 'failed') return true;
    const noted = this.noted.get(run.id);
    if (noted) { this.noted.delete(run.id); if (Date.now() - noted < 1800000 && noted >= (Date.parse(run.turnStartedAt || '') || 0)) return true; }
    return this.store.list('team-task').some(item => item.runId === run.id && (item.state === 'working' || Date.now() - Date.parse(item.endedAt || 0) < 5000));
  }
  taskTitle(runId) { return this.workOf(runId)?.title || ''; }

  batch(managerId) { return this.store.get('report-batch', managerId)?.ids || []; }
  joinBatch(task) {
    if (!task.managerId || !OPEN.has(task.state)) return;
    const ids = this.batch(task.managerId);
    if (!ids.includes(task.id)) this.store.put('report-batch', task.managerId, { id: task.managerId, ids: [...ids, task.id] });
  }
  running(ids) { return ids.map(id => this.store.get('team-task', id)).filter(item => item && !this.outcome(item)); }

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
    const byManager = Map.groupBy(notes.filter(note => note.managerId), note => note.managerId);
    for (const [managerId, mine] of byManager) {
      if (mine.length === 1) { const note = mine[0]; this.chatLine(managerId, { state: note.state, title: note.title, agent: note.agent, line: note.line, taskId: note.taskId, until: note.until || '', running: left(note) }); continue; }
      const failed = mine.filter(note => note.state !== 'done').length, running = this.running(this.batch(managerId)).filter(item => !mine.some(note => note.teamId === item.id)).length;
      if (!running && mine.every(note => note.teamId)) continue;
      this.chatLine(managerId, { state: 'summary', title: failed ? `${mine.length - failed} done, ${failed} not done` : `${mine.length} done`, line: mine.map(note => `${note.title} (${note.agent})`).join(', '), done: mine.length - failed, failed, running, taskId: '' });
    }
    const quiet = notes.every(note => note.board);
    if (notes.length === 1) {
      const note = notes[0], still = left(note);
      this.send({ kind: note.state === 'done' ? 'work' : 'failed', title: `${WORD[note.state]} · ${note.agent}`, body: `${note.title}: ${note.line}${still ? ` (${still} still running)` : ''}`, target: note.taskId ? { type: 'task', id: note.taskId } : { type: 'tasks', id: '' }, agentId: note.agentId, agent: note.agent, source: `report:${note.teamId || note.taskId}:${note.state}`, quiet });
    } else if (notes.length) {
      const still = this.running([...new Set(notes.flatMap(note => note.managerId ? this.batch(note.managerId) : []))]).length;
      this.send({ kind: notes.every(note => note.state === 'done') ? 'work' : 'failed', title: `${notes.length} updates from your agents${still ? ` · ${still} still running` : ''}`, body: notes.map(note => `${WORD[note.state]}: ${note.title} (${note.agent})`).join(' · '), target: { type: 'tasks', id: '' }, agentId: notes[0].agentId, about: notes.map(note => note.agentId), source: `report:group:${notes.map(note => `${note.teamId || note.taskId}:${note.state}`).join(',')}`, quiet });
    }
    this.endBatches();
  }
  endBatches() {
    for (const record of this.store.list('report-batch')) {
      if (this.running(record.ids).length) continue;
      this.store.delete('report-batch', record.id);
      const tasks = record.ids.map(id => this.store.get('team-task', id)).filter(item => item && item.state !== 'canceled');
      if (tasks.length < 2) continue;
      const failed = tasks.filter(item => FAILED.has(item.state)), titles = tasks.map(item => item.title).join(', ');
      const title = failed.length ? `All finished: ${tasks.length - failed.length} done, ${failed.length} failed` : 'All done';
      this.chatLine(record.id, { state: 'batch', title, line: titles, failed: failed.length, done: tasks.length - failed.length, taskId: '' });
      this.send({ kind: failed.length ? 'failed' : 'work', title: `${title} · ${this.desk.team.nameOf(record.id)}'s team`, body: titles, target: { type: 'tasks', id: '' }, agentId: record.id, about: tasks.map(item => item.workerId), source: `report:batch:${record.ids.join(',')}` });
    }
  }
  // An agent this desk no longer has (deleted, or on a computer not synced yet) keeps the name the report was made with, never "an agent".
  send({ agent = '', ...note }) { const known = note.agentId === 'main' ? 'Rex Agent' : this.store.get('specialist', note.agentId)?.name; this.desk.notifier.report({ ...note, agentName: known || agent || this.desk.team.nameOf(note.agentId) }); }
  chatLine(managerId, data) {
    if (!managerId) return;
    const runId = managerId === 'main' ? this.store.list('run').find(run => run.role === 'coordinator' && run.main && !run.roomAgent)?.id : this.store.get('specialist', managerId)?.runId;
    if (!runId || !this.store.get('run', runId)) return;
    const head = ['batch', 'summary'].includes(data.state) ? `${data.title}: ${data.line}${data.running ? ` ${data.running} still running.` : ''}` : `${WORD[data.state]}: ${data.title} (${data.agent}). ${data.line}${data.running ? ` ${data.running} still running.` : ''}`;
    this.store.event(runId, 'task-report', { ...data, text: head }, true);
  }

  said(runId, since = '') {
    if (!runId) return '';
    // The kept last messages; a long chat not read yet has no line until the worker has it.
    const recent = this.store.chats.tail(runId, failed => { if (failed) return; this.kept = null; this.store.emit('change', { kind: 'work' }); });
    const event = (recent || []).slice(-60).filter(item => (item.kind === 'agent-text' || (item.kind === 'message' && !item.team)) && item.text && String(item.createdAt || '') >= String(since || '')).at(-1);
    return lastLine(event?.text);
  }
  stepOf(taskId, books) {
    const task = taskId && this.store.peek('task', taskId); if (!task?.local) return null;
    const slug = `${task.projectSlug || ''}\u0000${task.playbook || 'task'}`;
    if (!books.has(slug)) books.set(slug, this.desk.memory.playbook(task.projectSlug || '', task.playbook).steps || []);
    const step = this.desk.localTasks.taskStep(task, books.get(slug));
    return step.found ? { name: step.name, index: step.index, total: step.total, done: task.status === 'done' } : null;
  }
  // The page asks for this list with every update. It is worked out again only after something it shows changed, or after 15 seconds.
  list(at) {
    this.watch(); const now = at ?? Date.now();
    if (at === undefined && this.kept && now - this.kept.at < KEEP_MS && now >= this.kept.at) return this.kept.items;
    const items = this.build(now); if (at === undefined) this.kept = { at: now, items, runs: new Set(items.map(item => item.runId)) };
    return items;
  }
  watch() {
    if (this.watching) return; this.watching = true;
    this.store.on('change', ({ kind, runId }) => { if (this.kept && (SHOWN.has(kind) || (kind === 'event' && this.kept.runs.has(runId)))) this.kept = null; });
  }
  build(at) {
    const asks = this.asksByRun(), books = new Map(), items = [], covered = new Set(), queued = new Map();
    const team = this.store.list('team-task').filter(task => !task.foreign).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    for (const task of team) {
      const place = task.state === 'queued' ? (queued.get(task.workerId) || 0) + 1 : 0; if (place) queued.set(task.workerId, place);
      const outcome = this.outcome(task, asks);
      if (outcome === 'canceled' || (outcome && at - Date.parse(task.endedAt || task.createdAt) > DAY)) continue;
      // Every change in a chat works this list out again: from the kept lists, never from the disk for each job of the day.
      const run = task.runId ? this.store.peek('run', task.runId) : null, until = !outcome && task.state === 'working' ? this.limitOf(task, run) : '';
      const asking = !outcome && (task.state === 'done' || (task.state === 'working' && this.askOf(task.runId, task.startedAt, asks)));
      const state = outcome || (asking ? 'waiting' : task.state === 'queued' ? 'queued' : task.state === 'needs-manager' ? 'manager' : until ? 'limit' : 'working');
      const taskId = task.boardTaskId || task.deskTaskId || '';
      for (const id of [task.boardTaskId, task.deskTaskId]) if (id) covered.add(id);
      items.push({ id: `team:${task.id}`, title: task.title, agentId: task.workerId, agentName: task.workerName, managerName: task.managerName || this.desk.team.nameOf(task.managerId), state, position: place, until: run?.signInWait ? '' : until,
        since: task.startedAt || task.createdAt, endedAt: outcome ? task.endedAt || '' : '', step: this.stepOf(taskId, books), taskId, runId: task.runId || '',
        line: state === 'done' || state === 'failed' ? resultLine(task.answer) : state === 'manager' ? resultLine(task.question) : this.said(task.runId, task.startedAt) });
    }
    const live = this.store.list('run').filter(run => BUSY.has(run.state) || run.resumeAt || this.askOf(run.id, '', asks));
    for (const run of live) {
      const taskId = this.desk.sessionTask(run.id), task = taskId && !covered.has(taskId) ? this.store.get('task', taskId) : null;
      if (!task || task.status === 'done' || task.active === false) continue;
      covered.add(taskId);
      const agentId = this.desk.runAgentId(run.id) || task.assignee || '', state = run.resumeAt ? 'limit' : this.askOf(run.id, '', asks) ? 'waiting' : 'working';
      items.push({ id: `board:${taskId}`, title: task.title, agentId, agentName: this.desk.team.nameOf(agentId), managerName: '', state, position: 0, until: run.signInWait ? '' : run.resumeAt || '', since: run.turnStartedAt || task.startedAt || run.createdAt, endedAt: '',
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
