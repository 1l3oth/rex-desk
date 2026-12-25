import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { titleForPrompt } from './outside.js';

export const NOTES_RULE = 'On work with several steps, keep short live notes: after each step or decision, rewrite them with desk_task_notes (goal, done, decisions and why, next step, files). A fresh start reads only these notes and git.';

export function writeWorkNotes(directory, { key, task = null, notes = {} }) {
  const list = values => (values || []).map(value => String(value).replace(/\s+/g, ' ').trim()).filter(Boolean).map(value => `- ${value}`).join('\n') || '- (nothing yet)';
  const body = [task ? `Task: #${task.taskNumber || task.externalId} ${titleForPrompt(task, task.titleEn || task.title)}` : '',
    `## Goal\n${String(notes.goal || '').trim()}`, `## Next step\n${String(notes.next || '').trim()}`, `## Done\n${list(notes.done)}`,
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
