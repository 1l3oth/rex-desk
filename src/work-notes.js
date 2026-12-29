import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { titleForPrompt } from './outside.js';

export const NOTES_RULE = 'On work with several steps, keep short live notes: after each step or decision, rewrite them with desk_task_notes (goal, done, decisions and why, next step, files, and in steps the whole way in 2 to 7 everyday phrases with at = the step you are on). A fresh start reads only these notes and git.';

const STEP_MAX = 48;
// from: when the work on a step began for the first time, so what was done can stand at its step.
const sameSteps = (left, right) => left?.length === right?.length && left.every((step, index) => step.text === right[index].text);
// The steps of the work and how long each took: ms so far, and since for the one it is on.
export function planFrom(old, input = {}, at = new Date().toISOString()) {
  const texts = (input.steps || []).map(text => String(text).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 7).map(text => text.length > STEP_MAX ? `${text.slice(0, STEP_MAX - 1)}…` : text);
  if (!texts.length && !old) return undefined;
  // Notes without steps keep them while the work is the same.
  if (!texts.length && !input.at && (input.goal || '') !== (old.goal || '')) return undefined;
  return { ...walkTo(old, texts, input.at, at), goal: input.goal || old?.goal || '' };
}
// The same list with another step in work: how long each took goes along.
export function walkTo(old, texts, to, at) {
  const steps = texts.length ? texts.map(text => ({ text, ms: 0, ...old?.steps.find(step => step.text === text) })) : old.steps.map(step => ({ ...step }));
  const same = sameSteps(steps, old?.steps), on = Math.min(steps.length + 1, Math.max(1, Math.trunc(Number(to) || (same ? old.at : 1))));
  if (same && on === old.at) return { ...old };
  for (const [index, step] of steps.entries()) {
    if (step.since && index !== on - 1) { step.ms += Math.max(0, Date.parse(at) - Date.parse(step.since)); delete step.since; }
    else if (index === on - 1) { step.since ||= at; step.from ||= at; }
  }
  return { steps, at: on, changedAt: at };
}
// For showing: whole seconds per step.
export const planNow = (plan, now = Date.now()) => plan?.steps?.length ? { at: plan.at, changedAt: plan.changedAt, steps: plan.steps.map(({ text, ms = 0, since, from }) => ({ text, ...(from || since ? { from: from || since } : {}), ...(ms || since ? { seconds: Math.round((ms + (since ? Math.max(0, now - Date.parse(since)) : 0)) / 1000) } : {}) })) } : null;

export function writeWorkNotes(directory, { key, task = null, notes = {}, plan = null }) {
  const list = values => (values || []).map(value => String(value).replace(/\s+/g, ' ').trim()).filter(Boolean).map(value => `- ${value}`).join('\n') || '- (nothing yet)';
  const body = [task ? `Task: #${task.taskNumber || task.externalId} ${titleForPrompt(task, task.titleEn || task.title)}` : '',
    `## Goal\n${String(notes.goal || '').trim()}`, `## Next step\n${String(notes.next || '').trim()}`, plan ? `## Steps\n${plan.steps.map((step, index) => `${index + 1}. ${step.text}${index < plan.at - 1 ? ' (done)' : index === plan.at - 1 ? ' (now)' : ''}`).join('\n')}` : '', `## Done\n${list(notes.done)}`,
    `## Decisions and why\n${list(notes.decisions)}`, notes.files?.length ? `## Files\n${list(notes.files)}` : ''].filter(Boolean).join('\n\n').slice(0, 6000);
  const folder = path.join(directory, 'task-notes'); mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${String(key).replace(/[^a-z0-9._-]+/gi, '-')}.md`);
  writeFileSync(file, `${body}\n`);
  return file;
}

export function readWorkNotes(saved) {
  if (!saved?.file) return '';
  try { return readFileSync(saved.file, 'utf8').trim(); } catch { return ''; }
}
