import { t } from './i18n';
import type { Agent, Snapshot, Task } from './task-types';

export const STATUSES = ['in_progress', 'in_review', 'todo', 'blocked', 'backlog', 'done'] as const;
export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export const statusWord = (status = '') => ({ in_progress: t('In progress'), in_review: t('In review'), todo: t('To do'), blocked: t('Blocked'), backlog: t('Not planned yet'), done: t('Done') } as Record<string, string>)[status] || status;
export const priorityWord = (priority = '') => ({ urgent: t('Urgent'), high: t('High'), normal: t('Normal'), low: t('Low') } as Record<string, string>)[priority] || priority;
export const tone = (status = '') => ({ in_progress: 'busy', in_review: 'warn', blocked: 'bad', done: 'ok' } as Record<string, string>)[status] || '';

export const taskNumber = (task: Task) => String(task.taskNumber || task.externalId || '');
export const taskName = (task: Task) => task.titleEn || task.title;
const numeric = (task: Task) => Number(String(task.taskNumber || '').replace(/^L/, '')) || 0;

const ENDED = new Set(['finished', 'failed', 'stopped', 'interrupted', 'published', 'ready_for_review', 'needs_evidence']);
export function agentOnTask(snap: Snapshot, task: Task) {
  const run = (snap.runs || []).find(item => item.taskId === task.id && item.specialistId && !ENDED.has(item.state));
  return run ? { run, agent: (snap.specialists || []).find(agent => agent.id === run.specialistId) } : null;
}

// Who holds the task: its clone, the agent working on it right now, or the one it is given to.
export function holderOf(snap: Snapshot, task: Task): { agent: Agent | null; runId: string } {
  const clone = (snap.specialists || []).find(item => item.shadowOf && item.shadowTask === task.id);
  if (clone) return { agent: clone, runId: (clone as { runId?: string }).runId || '' };
  const on = agentOnTask(snap, task);
  if (on?.agent) return { agent: on.agent, runId: on.run.id };
  return { agent: (task.assignee && agentsById(snap).get(task.assignee)) || null, runId: '' };
}

const BUSY = new Set(['busy', 'replying', 'waiting']);
// The tasks being worked on right now, one per agent. An agent with several started tasks works on the one its status names, else the first in its line.
export function workingNow(snap: Snapshot, tasks: Task[]) {
  const out = new Map<string, { task: Task; agent: Agent; runId: string; rank: number }>();
  for (const task of tasks) {
    if (task.status === 'done') continue;
    const { agent, runId } = holderOf(snap, task), on = Boolean(agentOnTask(snap, task)?.agent);
    if (!agent || (!on && !(BUSY.has(String(agent.status?.state || '')) && (agent.shadowTask === task.id || task.status === 'in_progress')))) continue;
    const place = snap.lanes?.[agent.id]?.indexOf(task.id) ?? -1, named = (agent.status as { taskId?: string } | undefined)?.taskId === task.id;
    const rank = named || on || agent.shadowTask === task.id ? -1 : place < 0 ? 1e6 : place, held = out.get(agent.id);
    if (!held || rank < held.rank) out.set(agent.id, { task, agent, runId, rank });
  }
  const order = (task: Task) => PRIORITIES.indexOf((task.priority || 'normal') as never);
  return [...out.values()].sort((a, b) => order(a.task) - order(b.task) || String(a.task.dueDate || '9').localeCompare(String(b.task.dueDate || '9')));
}

export function agentsById(snap: Snapshot) {
  const main: Agent = snap.mainAgent || { id: 'main', name: 'Rex Agent', kind: 'main' };
  return new Map<string, Agent>([['main', main], ...(snap.specialists || []).map(agent => [agent.id, agent] as [string, Agent])]);
}

export type ListFilters = { text: string; source: string; state: 'open' | 'in_progress' | 'in_review' | 'done' | 'all'; agent: string; priority: string; project: string };
export const NO_FILTERS: ListFilters = { text: '', source: 'all', state: 'open', agent: '', priority: '', project: '' };
export const isFiltering = (filters: ListFilters) => Boolean(filters.text || filters.agent || filters.priority || filters.project || filters.source !== 'all' || filters.state !== 'open');
export const projectOf = (task: Task) => (task.local ? task.projectSlug : task.projectName) || '';

// The List view: who is working on what, then the other tasks in groups. Tracker tasks group by their source.
export function listView(snap: Snapshot, filters: ListFilters) {
  const everything = (snap.tasks || []).filter(task => !task.demo && (task.active || task.local));
  const inSource = (task: Task) => filters.source === 'all' || (filters.source === 'local' ? task.local : task.sourceId === filters.source);
  const inState = (task: Task) => filters.state === 'all' || (filters.state === 'open' ? task.status !== 'done' : task.status === filters.state);
  const inPicks = (task: Task) => {
    const agent = holderOf(snap, task).agent?.id || '';
    return (!filters.agent || (filters.agent === 'none' ? !agent : agent === filters.agent || task.assignee === filters.agent)) && (!filters.priority || (task.priority || 'normal') === filters.priority) && (!filters.project || projectOf(task) === filters.project);
  };
  const needle = filters.text.toLowerCase().replace(/#/g, '').trim();
  const shown = everything.filter(inSource).filter(inState).filter(inPicks)
    .filter(task => !needle || `${taskNumber(task)} ${taskName(task)} ${task.title} ${task.statusName || task.status || ''} ${projectOf(task)} ${(task.tags || []).join(' ')}`.toLowerCase().includes(needle));
  const working = workingNow(snap, shown), busy = new Set(working.map(item => item.task.id));
  const byPriority = (a: Task, b: Task) => PRIORITIES.indexOf((a.priority || 'normal') as never) - PRIORITIES.indexOf((b.priority || 'normal') as never);
  const rest = shown.filter(task => !busy.has(task.id)), local = rest.filter(task => task.local).sort(byPriority);
  const group = (key: string, label: string, statuses: string[]) => ({ key, label, tasks: local.filter(task => statuses.includes(task.status || '')) });
  const groups: { key: string; label: string; tasks: Task[] }[] = [
    group('started', t('Started'), ['in_progress', 'in_review']), group('todo', t('To do'), ['todo', 'blocked']), group('later', t('Not planned yet'), ['backlog']),
    { key: 'other', label: t('Other'), tasks: local.filter(task => !STATUSES.includes(task.status as never)) },
    ...(snap.config?.sources || []).map(source => ({ key: source.id, label: source.name, tasks: rest.filter(task => !task.local && task.sourceId === source.id) })),
    group('done', t('Done'), ['done']),
  ].filter(item => item.tasks.length);
  return { working, groups, shown, projects: [...new Set(everything.map(projectOf).filter(Boolean))].sort() };
}

// The small words after a name in the list: urgent, what it waits for, or where it stands.
export function waitNote(snap: Snapshot, task: Task) {
  if (task.status === 'done') return '';
  const waits = (task.blockedBy || []).map(id => (snap.tasks || []).find(item => item.id === id)).filter((item): item is Task => Boolean(item) && item!.status !== 'done');
  return !waits.length ? '' : waits.length === 1 ? t`after ${taskName(waits[0])}` : t`after ${waits.length} tasks`;
}
export function rowNote(snap: Snapshot, task: Task) {
  if (!task.local) return task.statusName || task.status || '';
  if (task.status === 'done') return '';
  const waits = waitNote(snap, task);
  if (waits) return waits;
  if (task.waitingOn) return task.waitingOn.kind === 'ci' ? t('Waiting on CI') : t('Waiting on a background job');
  return task.status === 'in_review' || task.status === 'blocked' ? statusWord(task.status) : task.status === 'in_progress' ? t('Paused') : '';
}

export const piecesOf = (all: Task[], task: Task) => all.filter(item => item.parentTaskId === task.id).sort((a, b) => numeric(a) - numeric(b));
export const doneCount = (list: Task[]) => list.filter(item => item.status === 'done').length;

const laneSort = (agents: Map<string, Agent>) => (a: string, b: string) => (a === 'main' ? -1 : b === 'main' ? 1 : String(agents.get(a)?.name || '').localeCompare(String(agents.get(b)?.name || '')));

// The Lanes view: one line per agent with work, in its saved order, plus the tasks no line holds.
export function lanesView(snap: Snapshot, local: Task[], { backlog }: { backlog: boolean }) {
  const lanes = snap.lanes || {}, agents = agentsById(snap), byId = new Map(local.map(task => [task.id, task]));
  const rows = Object.keys(lanes).filter(id => (lanes[id] || []).some(taskId => byId.has(taskId))).sort(laneSort(agents)).map(id => {
    const tasks = lanes[id].map(taskId => byId.get(taskId)).filter((task): task is Task => Boolean(task));
    const first = tasks.find(task => task.status === 'todo' || task.status === 'in_progress'), state = String(agents.get(id)?.status?.state || '');
    const nextAt = Math.max(1, tasks.findLastIndex(task => task.status === 'in_progress') + 1);
    return { id, agent: agents.get(id), tasks, nextAt, line: !first ? statusWord(tasks[0]?.status) : first.status === 'todo' ? t('Not started yet') : state === 'waiting' ? t('Waiting for you') : BUSY.has(state) ? t('Working') : t('Paused') };
  });
  const outside = local.filter(task => task.status !== 'done' && (task.status === 'backlog' || !task.assignee));
  return { rows, loose: backlog ? outside : [], hidden: backlog ? 0 : outside.length };
}

export type TreeRow = { task: Task; depth: number; number: number; pieces: number; done: number; open: boolean };

// The Tree view as flat rows: roots in lane order, then age; pieces under their parent unless folded.
export function treeRows(snap: Snapshot, local: Task[], { status, done, backlog, folded }: { status: string; done: boolean; backlog: boolean; folded: Set<string> }) {
  const agents = agentsById(snap), lanes = snap.lanes || {}, ids = new Set(local.map(task => task.id));
  const place = new Map<string, number>(); let at = 0;
  for (const id of Object.keys(lanes).sort(laneSort(agents))) for (const taskId of lanes[id]) place.set(taskId, at++);
  const roots = local.filter(task => !task.parentTaskId || !ids.has(task.parentTaskId))
    .filter(task => (task.status !== 'done' || done) && (task.status !== 'backlog' || backlog) && (!status || task.status === status))
    .sort((a, b) => (place.get(a.id) ?? 1e9) - (place.get(b.id) ?? 1e9) || String(a.createdAt).localeCompare(String(b.createdAt)));
  return walkRows(local, roots, folded);
}

export function walkRows(local: Task[], roots: Task[], folded: Set<string>) {
  const out: TreeRow[] = [];
  const walk = (task: Task, depth: number, number: number) => {
    const pieces = piecesOf(local, task), open = pieces.length > 0 && !folded.has(task.id);
    out.push({ task, depth, number, pieces: pieces.length, done: doneCount(pieces), open });
    if (open && depth < 12) pieces.forEach((piece, index) => walk(piece, depth + 1, index + 1));
  };
  roots.forEach((task, index) => walk(task, 0, index + 1));
  return out;
}

// A task's place in its agent's line: Now, Next, or "3 of 5".
export function linePlace(snap: Snapshot, task: Task) {
  const lane = (task.assignee && snap.lanes?.[task.assignee]) || [], index = lane.indexOf(task.id);
  if (!task.assignee || index < 0) return null;
  return { agent: agentsById(snap).get(task.assignee), index, where: index === 0 ? t('Now') : index === 1 ? t('Next') : t`${index + 1} of ${lane.length}` };
}

const DAY = 86400000;
// "today", "tomorrow", a weekday within a week, else the date.
export function dueWord(day: string, format: (day: Date, options: Intl.DateTimeFormatOptions) => string, now = new Date()) {
  const at = new Date(`${day}T00:00`), days = Math.round((at.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY);
  if (days === 0) return t('due today');
  if (days === 1) return t('due tomorrow');
  const date = format(at, { month: 'short', day: 'numeric' });
  if (days < 0) return t`late, was due ${date}`;
  return t`due ${days < 7 ? format(at, { weekday: 'long' }) : date}`;
}

export type StepDots = { total: number; index: number; done: boolean; label: string };
export function stepDots(snap: Snapshot, task: Task): StepDots | null {
  const info = snap.taskSteps?.[task.id]; if (!info) return null;
  const [total, index, done] = info;
  return { total, index, done: Boolean(done), label: done ? t('Done') : index >= 0 ? t`Step ${index + 1} of ${total}` : t('Not on a step yet.') };
}

const localDay = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
export const isLate = (task: Task, now = new Date()) => Boolean(task.dueDate && task.dueDate < localDay(now) && task.status !== 'done');

// Tasks that may be added to "Waits for": not itself, not already linked either way, not finished.
export function canWaitFor(local: Task[], task: Task) {
  const family = new Set([task.id, ...(task.blockedBy || []), ...local.filter(item => item.blockedBy?.includes(task.id)).map(item => item.id)]);
  return local.filter(item => !family.has(item.id) && item.status !== 'done');
}

