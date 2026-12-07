// Daily triage of an Orbit goal: a cheap typed model (Jev) reads and sorts the open tasks, so the manager acts on a short ranked list.
import { createHash } from 'node:crypto';
import { askTypesafe, defaultTypesafeModel, severityQuestion, severityLabels } from './typesafe.js';
import { FEEDBACK_GOAL, likeness, defaultConnect } from './orbit-report.js';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Jev is asked about at most this many tasks per run; the rest come in the next run, and the result says how many wait.
export const MAX_ASKED = 25;
export const BUG_FIELDS = { version: 'the app version or which app (desktop or phone) and system', steps: 'steps to reproduce', expected: 'the expected result', actual: 'the actual result or error text', screenshot: 'a screenshot, recording or log' };
export const NO_KEY = 'Bug sorting uses an OpenRouter key, and none is set. Ask the person to add one in Settings, AI, OpenRouter. Never ask for the key in chat and never handle it yourself.';

const textOf = result => (result?.content || []).filter(item => item.type === 'text').map(item => item.text).join('\n');
const clip = (value, size) => { const text = String(value ?? '').trim(); return text.length > size ? `${text.slice(0, size)}…` : text; };
// recent_activity and get_backlinks answer in lines like "- [task] <title>  (2026-12-07)  id: <uuid>".
export function listedObjects(text, type) {
  const rows = [];
  for (const match of String(text || '').matchAll(new RegExp(`^\\s*-\\s*\\[${type}\\]\\s*(.+?)\\s+id:\\s*(${UUID})`, 'gim'))) rows.push({ id: match[2], title: match[1].replace(/\s+\((?:\d{4}-\d{2}-\d{2}|[a-z_]+, [a-z]+)\)\s*$/, '').trim() });
  return rows;
}
// read_object answers in markdown: "# Title", the body, then "- Status: todo", "- End: 2026-12-09", "- Author: Name".
export function readTask(text) {
  const lines = String(text || '').split('\n'), meta = {};
  for (const line of lines) { const found = line.match(/^- (Status|Start|End|Author|Tags):\s*(.*)$/); if (found) meta[found[1].toLowerCase()] = found[2].trim(); }
  const heading = lines.findIndex(line => /^# /.test(line)), title = heading >= 0 ? lines[heading].slice(2).trim() : '';
  // The title repeats as the first line of the body; the meta lines and the goal link close it.
  const body = lines.slice(heading + 1).filter(line => !/^\(type: /.test(line) && !/^- (Status|Start|End|Author|Tags):/.test(line) && !/^(Goal|Task): \[\[/.test(line)).join('\n').replace(new RegExp(`^\\s*# ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`), '').trim();
  return { title, body, status: meta.status || '', end: meta.end || '', start: meta.start || '', author: meta.author || '' };
}
const weekStart = day => { const at = new Date(`${day}T00:00:00Z`); at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7)); return at.toISOString().slice(0, 10); };
const addDays = (day, count) => { const at = new Date(`${day}T00:00:00Z`); at.setUTCDate(at.getUTCDate() + count); return at.toISOString().slice(0, 10); };
const hashOf = task => createHash('sha256').update(`${task.title}\n${task.status}\n${task.body}`).digest('hex').slice(0, 16);
const yesNo = (instructions, yes, no) => ({ type: 'choice', instructions, criteria: { yes, no } });

export class OrbitTriage {
  // account(): the person's Orbit sign-in (never shown to agents); apiKey(): the OpenRouter key; connect and fetcher are fakes in tests.
  constructor({ store, account, apiKey, connect, fetcher = fetch, model = defaultTypesafeModel }) { Object.assign(this, { store, account, apiKey, connect: connect || defaultConnect, fetcher, model }); }

  async run({ goalId = FEEDBACK_GOAL, status = 'todo', today = new Date() } = {}) {
    const key = this.apiKey?.();
    if (!key) return { ok: false, needsKey: true, tellThePerson: NO_KEY };
    const account = this.account?.();
    if (!account?.token) return { ok: false, needsOrbit: true, tellThePerson: 'Orbit is not connected in Rex Desk. Ask the person to open Settings, Connectors, find Orbit and press Sign in.' };
    const day = today.toISOString().slice(0, 10), memoryId = `${goalId}:${status}`;
    const memory = this.store.get('triage', memoryId) || { tasks: {} };
    let client;
    try { client = await this.connect(account); }
    catch (error) { if (/401|403|unauthori[sz]ed|forbidden/i.test(error.message)) return { ok: false, needsOrbit: true, tellThePerson: 'The Orbit sign-in in Rex Desk has expired. Ask the person to sign in to Orbit again in Settings, Connectors.' }; throw new Error(`Orbit could not be reached: ${error.message}`); }
    try {
      const call = async (name, args) => { const result = await client.callTool({ name, arguments: args }); if (result.isError) throw new Error(textOf(result) || `Orbit ${name} failed.`); return textOf(result); };
      const listed = listedObjects(await call('recent_activity', { goal_id: goalId, types: ['task'], limit: 100 }), 'task');
      const open = [];
      for (const row of listed) {
        const task = { id: row.id, ...readTask(await call('read_object', { id: row.id })) };
        if (task.status.toLowerCase().replace(/\s+/g, '_') === status) open.push(task);
      }
      const thisWeek = weekStart(day), nextWeek = addDays(thisWeek, 7);
      const load = { thisWeek: open.filter(task => task.end >= thisWeek && task.end < nextWeek).length, nextWeek: open.filter(task => task.end >= nextWeek && task.end < addDays(nextWeek, 7)).length };
      const changed = [];
      for (const task of open) {
        const seen = memory.tasks[task.id], hash = hashOf(task);
        const commentIds = listedObjects(await call('get_backlinks', { id: task.id }), 'comment').map(row => row.id);
        const fresh = commentIds.filter(id => !(seen?.comments || []).includes(id));
        if (seen && seen.hash === hash && !fresh.length) continue;
        changed.push({ task, hash, commentIds, fresh, isNew: !seen });
      }
      const asked = changed.slice(0, MAX_ASKED), items = [], failed = [];
      for (const entry of asked) {
        const { task } = entry;
        const comments = [];
        for (const id of entry.commentIds.slice(-8)) { const comment = readTask(await call('read_object', { id })); comments.push({ author: comment.author, text: clip(comment.body, 800), new: entry.fresh.includes(id) }); }
        try { items.push(await this.judge(key, { task, comments, others: open.filter(other => other.id !== task.id), load, day, entry })); }
        catch (error) { failed.push({ id: task.id, title: task.title, error: clip(error.message, 200) }); }
      }
      const gone = Object.keys(memory.tasks).filter(id => !open.some(task => task.id === id));
      const tasks = { ...memory.tasks };
      for (const id of gone) delete tasks[id];
      for (const item of items) tasks[item.id] = { hash: item.hash, comments: item.commentIds, title: item.title, severity: item.severity };
      this.store.put('triage', memoryId, { id: memoryId, goalId, status, at: today.toISOString(), tasks });
      items.sort((left, right) => right.score - left.score || Number(right.isNew) - Number(left.isNew));
      const ranked = items.map(({ hash, commentIds, score, ...item }) => item);
      const waiting = changed.length - asked.length;
      return { ok: true, goalId, status, open: open.length, changed: ranked.length, unchanged: open.length - changed.length, ...(gone.length ? { closedOrMoved: gone.map(id => memory.tasks[id]?.title || id) } : {}),
        ...(waiting ? { waitingForNextRun: waiting } : {}), ...(failed.length ? { notJudged: failed } : {}), ...(listed.length >= 100 ? { note: 'Only the 100 most recently changed tasks of the goal were read.' } : {}),
        lines: ranked.map((item, index) => line(item, index)), items: ranked };
    } finally { await client.close?.().catch(() => {}); }
  }

  async judge(apiKey, { task, comments, others, load, day, entry }) {
    const guess = /^\s*bug\s*:/i.test(task.title) ? 'bug' : /^\s*feature\s*:/i.test(task.title) ? 'feature' : '';
    const candidates = others.map(other => ({ other, score: likeness(other.title, task.title) })).sort((left, right) => right.score - left.score).slice(0, 8).map(item => item.other);
    const questions = {
      severity: severityQuestion,
      ...(guess ? {} : { kind: { type: 'choice', instructions: 'Is this task a bug report (something that is broken or wrong) or a feature request (something new or changed)?', criteria: { bug: 'A bug: something is broken, wrong or slow', feature: 'A feature request: something new or a change in how it works' } } }),
      enough: yesNo('Is there enough information in the task and its comments to start fixing or building it without asking the reporter anything?', 'Yes, someone could start now', 'No, the reporter must add something first'),
      ...Object.fromEntries(Object.entries(BUG_FIELDS).map(([field, what]) => [`has_${field}`, yesNo(`If this is a bug report: does the task or a comment give ${what}? For a feature request answer yes.`, `Yes, ${what} is given (or this is a feature request)`, `No, ${what} is missing`)])),
      duplicate: { type: 'choice', instructions: 'Is this task very likely the same problem or request as one of the other open tasks?', criteria: { none: 'No, it is not the same as any of them', ...Object.fromEntries(candidates.map((other, index) => [`task${index + 1}`, clip(other.title, 200)])) } },
      when: { type: 'choice', instructions: `When should work on it start? Critical and major problems go this week; cosmetic and minor ones next week, unless this week is nearly empty. Tasks already due this week: ${load.thisWeek}; next week: ${load.nextWeek}.`, criteria: { this_week: 'This week', next_week: 'Next week' } },
      ...(entry.fresh.length ? { answered: { type: 'choice', instructions: 'Comments marked new came in since the last check. Did a new comment answer a question asked in an earlier comment?', criteria: { yes: 'Yes, the reporter answered our question', no: 'No, a question is still open', none: 'There was no earlier question' } } } : {}),
    };
    const state = { today: day, title: task.title, status: task.status, due: task.end || undefined, description: clip(task.body, 6000), comments, otherOpenTasks: candidates.map(other => other.title) };
    const { answers = {} } = await askTypesafe({ apiKey, model: this.model, fetcher: this.fetcher, state, questions });
    const pick = name => answers[name]?.choice;
    const kind = guess || (pick('kind') === 'feature' ? 'feature' : 'bug');
    const score = Math.max(1, Math.min(5, Number(answers.severity?.score) || 1));
    const missing = kind === 'bug' ? Object.keys(BUG_FIELDS).filter(field => pick(`has_${field}`) === 'no') : [];
    const enough = pick('enough') !== 'no' && !missing.length;
    const duplicate = candidates[Number(String(pick('duplicate') || '').replace('task', '')) - 1];
    const answered = entry.fresh.length ? ({ yes: true, no: false }[pick('answered')] ?? null) : null;
    return { id: task.id, title: task.title, isNew: entry.isNew, hash: entry.hash, commentIds: entry.commentIds, score, severity: severityLabels[score - 1], kind, enoughInfo: enough, missing,
      ...(duplicate ? { duplicateOf: { id: duplicate.id, title: duplicate.title } } : {}), suggest: pick('when') === 'this_week' ? 'this week' : 'next week',
      ...(entry.fresh.length ? { newComments: entry.fresh.length, reporterAnswered: answered } : {}), ...(missing.length || !enough ? { ask: missing.length ? `Please add ${missing.map(field => BUG_FIELDS[field]).join(', ')}.` : 'Ask the reporter what is unclear.' } : {}) };
  }
}

function line(item, index) {
  const parts = [`${index + 1}. [${item.severity}] ${item.title}${item.isNew ? ' (new)' : ''}`];
  if (item.reporterAnswered === true) parts.push('reporter answered');
  if (item.duplicateOf) parts.push(`likely same as "${clip(item.duplicateOf.title, 60)}"`);
  parts.push(item.enoughInfo ? `ready, ${item.suggest}` : `missing ${item.missing.length ? item.missing.join(', ') : 'details'}`);
  return `${parts.join(' - ')} (id ${item.id.slice(0, 8)})`;
}
