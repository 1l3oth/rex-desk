import { now } from './store.js';
import { findAnyTask } from './local-tasks.js';

export const CRITERION_STATUSES = ['NOT TESTED', 'PASS', 'FAIL', 'BLOCKED'];
const LIMIT = 20;
const clip = (value, size) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, size);
const key = value => clip(value, 300).toLowerCase();

// A criterion whose text changes is a new criterion: it starts again at NOT TESTED.
export function setCriteria(previous = [], texts = []) {
  const before = new Map(previous.map(item => [key(item.text), item])), seen = new Set();
  let next = previous.reduce((max, item) => Math.max(max, Number(/^c(\d+)$/.exec(item.id)?.[1] || 0)), 0);
  return [].concat(texts || []).map(value => clip(typeof value === 'string' ? value : value?.text, 300))
    .filter(text => text && !seen.has(key(text)) && seen.add(key(text))).slice(0, LIMIT)
    .map(text => before.get(key(text)) || { id: `c${++next}`, text, status: 'NOT TESTED', evidence: [], note: '', by: '', at: '' });
}

export function markCriterion(list = [], id, { status, evidence = [], note = '' } = {}, { taskId = '', artifact = () => null, by = '' } = {}) {
  const item = list.find(entry => entry.id === String(id || '').trim().toLowerCase());
  if (!item) throw new Error(list.length ? `No criterion "${id}". This task has ${list.map(entry => entry.id).join(', ')}.` : 'This task has no acceptance criteria yet. Set them first.');
  if (!CRITERION_STATUSES.includes(status)) throw new Error(`Status is one of ${CRITERION_STATUSES.join(', ')}.`);
  const proof = [...new Set([].concat(evidence || []).map(value => String(value || '').trim()).filter(Boolean))];
  const why = clip(note, 500);
  if (status === 'PASS') {
    if (!proof.length) throw new Error('PASS needs evidence: share the test output, screenshot or recording with desk_share_evidence or desk_verify, then give its evidenceId here.');
    for (const value of proof) {
      const found = artifact(value);
      if (!found) throw new Error(`No evidence "${value}". Use the evidenceId that desk_share_evidence or desk_verify returned.`);
      if (found.taskId && taskId && found.taskId !== taskId) throw new Error(`Evidence "${value}" belongs to another task.`);
      if (found.result === 'failed') throw new Error(`Evidence "${value}" shows a failure, so it cannot prove a PASS.`);
    }
  }
  if ((status === 'FAIL' || status === 'BLOCKED') && why.length < 5) throw new Error(`${status} needs a note: ${status === 'FAIL' ? 'what failed' : 'what blocks the test and what is needed'}.`);
  return list.map(entry => entry === item ? { ...entry, status, evidence: status === 'PASS' ? proof : status === 'NOT TESTED' ? [] : proof, note: why, by: clip(by, 60), at: now() } : entry);
}

export function criteriaSummary(list = []) {
  const count = status => list.filter(item => item.status === status).length;
  return { total: list.length, pass: count('PASS'), fail: count('FAIL'), blocked: count('BLOCKED'), notTested: count('NOT TESTED'), allPass: list.length > 0 && count('PASS') === list.length };
}

// Empty when the task has no criteria or every one is PASS.
export function criteriaGate(task) {
  const open = (task?.criteria || []).filter(item => item.status !== 'PASS');
  return open.length ? `Acceptance criteria not met: ${open.map(item => `${item.id} ${item.status}${item.note ? ` (${item.note})` : ''}`).join('; ')}.` : '';
}

export function criteriaAction(desk, runId, { taskId = '', set, mark } = {}) {
  const found = taskId ? findAnyTask(desk.store, taskId) : desk.store.get('task', desk.stepTask(runId) || desk.store.get('run', runId)?.taskId || '');
  if (!found) throw new Error(taskId ? `No task "${taskId}". Read desk_tasks.` : 'You have no task in hand here. Pass taskId.');
  let task = found, criteria = task.criteria || [];
  const before = criteriaSummary(criteria), by = desk.store.get('specialist', desk.runAgentId(runId))?.name || 'agent';
  if (set !== undefined) criteria = setCriteria(criteria, set);
  if (mark) criteria = markCriterion(criteria, mark.id, mark, { taskId: task.id, by, artifact: id => desk.store.get('artifact', id) });
  if (set !== undefined || mark) {
    task = { ...desk.store.get('task', task.id), criteria, updatedAt: now() };
    desk.store.put('task', task.id, task);
    if (mark) desk.store.event(runId || '', 'criterion', { taskId: task.id, id: mark.id, status: mark.status, by }, true);
  }
  const summary = criteriaSummary(criteria);
  const step = summary.allPass && !before.allPass ? desk.applyStepSignal(runId, 'criteria', { who: 'acceptance criteria', taskId: task.id }) : null;
  return { taskId: task.id, criteria, summary, ...(step?.moved ? { step } : {}), ...(summary.allPass ? {} : { note: 'Report every criterion with its status. Only PASS with evidence counts; NOT TESTED is never PASS.' }) };
}
