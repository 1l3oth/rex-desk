import { randomUUID } from 'node:crypto';
import { say, saidLine, stepOf } from './doing-line.js';
import { hideSecrets } from './hide-secrets.js';
import { planNow, walkTo } from './work-notes.js';

// What an agent did in one chat, as short rows: one row per group of steps between two short lines of the agent. Nothing runs for a chat
// nobody looks at: a list is made from the last events when a page asks for it, and from then on only the new events are read.
export const ROWS = 200, STEPS = 20, EVENTS = 2000, CHATS = 12, TEAM_ROWS = 60;
const KINDS = ['human-message', 'app-message', 'agent-text', 'agent-tool', 'agent-tool-result', 'agent-result', 'error', 'agent-plan'];
const OPEN_TASK = new Set(['queued', 'working', 'needs-manager']);
// The task comes back to the giver in the same moment the turn ends; a slow disk gets some room.
const SAME_MOMENT = 60000;
const clip = (value, size) => { const text = hideSecrets(value).replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const nameOf = file => String(file || '').split(/[\\/]/).filter(Boolean).at(-1) || '';

// How many tests passed and failed, from the end of what a test program wrote. null: it does not say.
export function testCount(text) {
  const end = String(text || '').replace(/\u001b\[[0-9;]*m/g, '').slice(-4000), last = shape => Number([...end.matchAll(shape)].at(-1)?.[1] ?? NaN);
  const node = { pass: last(/^\s*(?:#|ℹ) pass (\d+)/gm), fail: last(/^\s*(?:#|ℹ) fail (\d+)/gm) };
  if (!Number.isNaN(node.pass)) return { pass: node.pass, fail: node.fail || 0 };
  const line = [...end.matchAll(/^.*\b\d+ (?:passed|failed)\b.*$/gm)].map(match => match[0]).filter(row => !/^\s*Test (?:Files|Suites)/i.test(row)).at(-1);
  if (!line) return null;
  return { pass: Number(/(\d+) passed/.exec(line)?.[1] || 0), fail: Number(/(\d+) failed/.exec(line)?.[1] || 0) };
}

function titleOf(row) {
  if (row.said) return { text: row.said };
  const { tests } = row, step = row.steps.at(-1);
  if (tests?.ended && tests.fail) return say`${tests.fail} of ${tests.fail + tests.pass} tests failed`;
  if (tests?.ended && tests.failed) return say`The tests failed`;
  if (tests?.ended) return tests.pass > 1 ? say`All ${tests.pass} tests passed` : say`The tests passed`;
  if (row.files.size === 1) return say`Changed ${clip([...row.files][0], 48)}`;
  if (row.files.size) return say`Changed ${row.files.size} files`;
  return step.line;
}

const fresh = floor => ({ id: randomUUID().slice(0, 8), last: floor, cut: floor > 0, rev: 0, moved: '', rows: [], open: null, said: '', answer: null, plan: null, team: new Map() });

export class Doings {
  constructor(desk) { this.desk = desk; this.lists = new Map(); this.plans = new Map(); }
  get store() { return this.desk.store; }
  // The AI's own list while it works, for the sentence of this turn.
  heardPlan(runId, plan) { this.plans.set(runId, plan); }
  forget(runId) { this.plans.delete(runId); }
  stepNow(runId) {
    const plan = planNow(this.store.get('run', runId)?.workNotes?.plan) || this.plans.get(runId);
    const step = plan?.steps[plan.at - 1];
    return step?.text || step || '';
  }

  touch(list, row) { row.rev = ++list.rev; }
  add(list, row) { list.rows.push(row); if (list.rows.length > ROWS) list.rows.shift(); this.touch(list, row); return row; }
  close(list, at) { if (list.open) { list.open.end = at; this.touch(list, list.open); } list.open = null; }
  take(list, event) {
    const { kind, sequence, createdAt: at } = event;
    if (kind === 'agent-plan') { list.plan = event.steps?.length ? walkTo(list.plan, event.steps, event.at, at) : null; list.rev++; return; }
    list.moved = at;
    if (kind === 'human-message' || kind === 'app-message') {
      this.close(list, at); list.said = ''; list.answer = null;
      this.add(list, { id: String(sequence), kind: 'you', at, text: clip(event.text, 160) });
    } else if (kind === 'agent-text') {
      if (event.compacting) return;
      this.close(list, at); list.said = saidLine(event.text); list.answer = String(event.text || '').trim() ? { id: String(sequence), kind: 'answer', at, text: clip(event.text, 160) } : null;
    } else if (kind === 'agent-tool') this.step(list, event);
    else if (kind === 'agent-tool-result') this.result(list, event);
    else if (kind === 'agent-result') {
      this.close(list, at); list.said = '';
      if (list.answer) this.add(list, list.answer);
      list.answer = null;
    } else if (kind === 'error') { this.close(list, at); this.add(list, { id: String(sequence), kind: 'trouble', at, text: clip(event.message, 160) }); }
  }
  step(list, event) {
    // What a helper does belongs to the helper.
    if (event.parent) return;
    if (event.failed) { const last = event.tool === 'result' && list.open?.steps.at(-1); if (last) { last.failed = true; this.touch(list, list.open); } return; }
    list.answer = null;
    // A task for another agent is a row of its own, made from the task itself.
    if (event.tool === 'desk_team_task') return;
    const { verb, words } = stepOf(event.tool, event.input, event.server), change = event.change;
    list.open ||= this.add(list, { id: String(event.sequence), kind: 'did', at: event.createdAt, said: list.said, steps: [], count: 0, files: new Set(), tests: null, failed: '', fixed: false });
    list.said = '';
    const row = list.open, names = change ? [change.file] : verb === 'Writing' ? [event.input?.file_path, ...(Array.isArray(event.input?.files) ? event.input.files : [])] : [];
    for (const name of names) if (name) row.files.add(nameOf(name));
    row.steps.push({ id: String(event.sequence), call: event.id || '', at: event.createdAt, verb, line: words, ...(event.input?.command || event.input?.cmd ? { shell: true } : {}), ...(change ? { file: clip(nameOf(change.file), 80), added: change.added || 0, removed: change.removed || 0 } : {}) });
    row.count++; if (row.steps.length > STEPS) row.steps.shift();
    if (verb === 'Testing') row.tests = { ended: false };
    this.touch(list, row);
  }
  result(list, event) {
    if (!event.id) return;
    let row, step;
    for (let index = list.rows.length - 1; index >= Math.max(0, list.rows.length - 20) && !step; index--) { row = list.rows[index]; step = row.steps?.find(item => item.call === event.id); }
    if (!step) return;
    const test = step.verb === 'Testing', count = test ? testCount(event.text) : null, failed = Boolean(event.failed) || Boolean(count?.fail);
    if (count) Object.assign(step, count);
    if (test) row.tests = { ended: true, failed, pass: count?.pass || 0, fail: count?.fail || 0 };
    step.out = String(event.sequence);
    // A program or a test that failed stays red until one of its kind works: a test only until the tests pass.
    if (failed) { step.failed = true; row.failed = test ? 'test' : 'command'; row.fixed = false; }
    else if (test || step.verb === 'Running a command') for (const old of list.rows) if (old.failed && !old.fixed && (test || old.failed === 'command')) { old.fixed = true; this.touch(list, old); }
    this.touch(list, row);
  }

  list(runId) {
    const { db } = this.store, floor = db.prepare('SELECT sequence FROM events INDEXED BY event_run WHERE run_id=? ORDER BY sequence DESC LIMIT 1 OFFSET ?').get(runId, EVENTS)?.sequence || 0;
    let list = this.lists.get(runId);
    // A message the person took back is gone from the chat, so it goes from here too.
    const yours = (list?.rows || []).filter(row => row.kind === 'you').slice(-20).map(row => Number(row.id));
    const kept = yours.length ? db.prepare(`SELECT COUNT(*) AS n FROM events WHERE sequence IN (${yours.map(() => '?').join(',')})`).get(...yours).n : 0;
    if (!list || floor > list.last || kept !== yours.length) list = fresh(floor);
    this.lists.delete(runId); this.lists.set(runId, list);
    while (this.lists.size > CHATS) this.lists.delete(this.lists.keys().next().value);
    const rows = db.prepare(`SELECT sequence, kind, value, created_at FROM events INDEXED BY event_run WHERE run_id=? AND sequence>? AND kind IN (${KINDS.map(() => '?').join(',')}) AND (visible=1 OR kind='agent-plan') ORDER BY sequence`).all(runId, list.last, ...KINDS);
    for (const row of rows) { this.take(list, { ...JSON.parse(row.value), kind: row.kind, sequence: row.sequence, createdAt: row.created_at }); list.last = row.sequence; }
    return list;
  }
  // Tasks this chat gave and got, and what came back: read from the tasks themselves, so a state is never old.
  teamRows(list, runId) {
    const from = list.cut || list.rows.length >= ROWS ? list.rows[0]?.at || '' : '', out = [];
    const { team } = this.desk, tasks = team.tasks(task => task.managerRunId === runId || task.runId === runId).slice(-TEAM_ROWS);
    for (const task of tasks) {
      const base = { task: task.id, title: { text: clip(task.title, 120) }, state: task.state, ...(task.marked ? { marked: task.marked } : {}) };
      if (task.managerRunId === runId) {
        const who = { id: task.workerId, name: task.workerName };
        out.push({ ...base, id: `${task.id}:sent`, kind: 'sent', at: task.createdAt, who });
        if (!OPEN_TASK.has(task.state) || task.state === 'needs-manager') out.push({ ...base, id: `${task.id}:back`, kind: 'back', at: task.endedAt || task.createdAt, who, text: clip(task.question || task.answer, 160) });
      } else {
        const who = { id: task.managerId, name: team.managerName(task) };
        out.push({ ...base, id: `${task.id}:got`, kind: 'got', at: task.startedAt || task.createdAt, who });
        const ended = Date.parse(task.endedAt || ''), answer = ended && list.rows.findLast(row => row.kind === 'answer' && row.at <= task.endedAt);
        if (answer && ended - Date.parse(answer.at) < SAME_MOMENT && answer.to?.id !== who.id) { answer.to = who; this.touch(list, answer); }
      }
    }
    return out.filter(row => row.at >= from).map(row => {
      const text = JSON.stringify(row), old = list.team.get(row.id);
      if (old?.text !== text) list.team.set(row.id, { text, rev: ++list.rev });
      return { ...row, rev: list.team.get(row.id).rev };
    });
  }
  view(list, row) {
    if (row.kind !== 'did') return row;
    const { said, steps, count, files, tests, failed, fixed, ...rest } = row;
    return { ...rest, title: titleOf(row), state: failed && !fixed ? 'failed' : row === list.open ? 'now' : failed ? 'fixed' : 'done', steps: steps.map(({ call, ...step }) => step), earlier: count - steps.length, files: files.size };
  }
  // The steps of the work, the first of these that there is: its own notes, the list its AI keeps, the playbook of its card.
  planOf(run, list) {
    const asked = list.rows.findLast(row => row.kind === 'you')?.at || '';
    const live = plan => plan && !(plan.at > plan.steps.length && asked > String(plan.changedAt || '')) ? plan : null;
    const own = live(planNow(run?.workNotes?.plan)); if (own) return { from: 'notes', ...own };
    const ai = live(planNow(list.plan)); if (ai) return { from: 'ai', ...ai };
    const id = run && this.desk.stepTask(run.id), task = id && this.store.get('task', id); if (!task) return null;
    const { steps } = this.desk.memory.playbook(task.projectSlug || '', task.playbook), step = this.desk.localTasks.taskStep(task, steps);
    if (!step.found) return null;
    const moves = task.stepHistory || [], spent = id => moves.reduce((sum, move, index) => move.to === id ? sum + (Date.parse(moves[index + 1]?.at || '') || Date.now()) - Date.parse(move.at) : sum, 0);
    return { from: 'card', at: step.index + 1, steps: steps.map(({ id, name }) => { const from = moves.find(move => move.to === id)?.at, seconds = Math.round(spent(id) / 1000); return { text: clip(name, 80), ...(from ? { from } : {}), ...(seconds > 0 ? { seconds } : {}) }; }) };
  }
  // events: the short copy of a chat that is on another computer, for when its talk is not kept here.
  // after and list are what the page got last time: it gets only the rows that changed since, or all when the list was made anew.
  read(runId, { after = 0, list: known = '', run = this.store.get('run', runId), events = [] } = {}) {
    let list = this.list(runId);
    if (!list.rows.length && events.length) { list = fresh(0); for (const event of events) if (KINDS.includes(event.kind)) this.take(list, event); }
    const whole = known !== list.id, team = this.teamRows(list, runId);
    const rows = [...list.rows.map(row => this.view(list, row)), ...team].filter(row => whole || row.rev > after).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return { list: list.id, rev: list.rev, whole, rows, plan: this.planOf(run, list), moved: list.moved, now: new Date().toISOString() };
  }
}
