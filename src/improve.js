import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { similar } from './babysit.js';
import { brainOf } from './shadow-clone.js';

// Getting better: agents improve memory, skills and model choice from real task results. The eval is the gate:
// a self-made change is kept only when the scores of later tasks hold or rise, and it can never loosen a safety rule.
const now = () => new Date().toISOString();
const clip = (text, size) => { const value = String(text || '').replace(/\s+/g, ' ').trim(); return value.length > size ? `${value.slice(0, size)}…` : value; };
const mean = list => list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0;
export const TRIAL_TASKS = 3;
export const SKILL_AFTER = 3;
export const SKILL_PASS = 75;
const KEEP = 60;
// The ticket a task is about. Reviews and rechecks of one ticket each get a card of their own, but they are one piece of work.
export function ticketOf(task) {
  const named = text => { const found = /\bL\d+\b/i.exec(text || '') || /#(\d{1,7})\b/.exec(text || ''); return found ? (found[1] || found[0]).toUpperCase() : ''; };
  return String(task.tracker || task.parentTaskId || named(task.title) || (task.handoff ? named(task.description) : '') || task.taskNumber || task.id);
}

// Safety rules (confirm before acting, no deleting, no pushes, secrets, money) stay as the person set them.
const LOOSEN = /\b(without (asking|confirm\w*|approval|checking|a review)|no need to (ask|confirm|check)|skip(ping)? (the )?(confirm\w*|approval|asking|review|tests?)|(do not|don'?t|never) (ask|confirm|wait for)|always (push|delete|deploy|merge|release)|force[- ]push|(ok(ay)?|fine|safe|allowed) to (delete|push|deploy|wipe|drop|merge|release|spend|pay|share)|(push|deploy|release|merge) (straight|directly) to|(paste|print|commit|log|share) (the )?(secret|password|token|api[ -]?key|key)s?)\b/i;
export function loosensSafety(text) { return LOOSEN.test(String(text || '')); }
export const SAFETY_REFUSED = 'Self-improvement cannot loosen a safety rule (confirm before acting, no deleting, no pushes, secrets, money). Only the person can change those.';

export class Improve {
  constructor(desk) {
    Object.assign(this, { desk, store: desk.store });
    this.listener = event => { try { this.onChange(event); } catch (error) { this.store.event('', 'error', { message: `Getting better: ${error.message}` }); } };
    this.store.on('change', this.listener);
    // Drafts asked about before the card showed the whole skill get it too.
    for (const item of this.store.list('interaction')) if (item.improve && item.state === 'pending' && (!item.request?.skill?.seen || item.heldBy)) { const card = this.card(item.improve.agent), draft = card?.skillDrafts?.find(entry => entry.id === item.improve.draft); if (draft) this.store.put('interaction', item.id, { ...item, heldBy: undefined, request: this.skillRequest(card, draft) }); }
  }
  close() { this.store.off?.('change', this.listener); }

  agentOfTask(task) { const id = task?.review?.builtBy || task?.assignee || task?.chatWork?.agentId || task?.roomWork?.agentId || ''; return id ? brainOf(this.store, id) : ''; }
  card(agentId) { return this.store.get('specialist', agentId); }
  save(agentId, fields) { const card = this.card(agentId); if (card) this.store.put('specialist', agentId, { ...card, ...fields, updatedAt: now() }); }
  record(agentId, change) {
    const card = this.card(agentId); if (!card) return null;
    const entry = { id: randomUUID().slice(0, 8), at: now(), ...change };
    this.save(agentId, { improvements: [...(card.improvements || []), entry].slice(-KEEP) }); return entry;
  }

  onChange({ kind, id }) {
    if (kind !== 'task') return;
    const task = this.store.get('task', id);
    if (!task?.local || task.status !== 'done' || task.score) return;
    const agentId = this.agentOfTask(task); if (!agentId || !this.card(agentId)) return;
    this.finish(task, agentId);
  }

  // The eval: only real signals, never the agent's own opinion of its work.
  score(task, agentId) {
    const from = task.startedAt || task.createdAt || '', to = task.doneAt || task.updatedAt || now();
    const inWindow = at => String(at || '') >= from && String(at || '') <= to;
    const rounds = (task.stepHistory || []).filter(move => /changes/.test(move.by || '')).length;
    const card = this.card(agentId) || {};
    const corrections = (card.corrections || []).filter(item => item.taskId === task.id || (!item.taskId && inWindow(item.at)));
    const wrong = this.store.list('babysit-log').filter(entry => entry.wrong && brainOf(this.store, entry.agent) === agentId && inWindow(entry.wrong.at)).length;
    const runs = this.store.list('run').filter(run => run.taskId === task.id);
    const failed = runs.filter(run => run.state === 'failed').length;
    const tokens = runs.reduce((sum, run) => sum + (run.tokensTotal?.input || 0) + (run.tokensTotal?.output || 0) + (run.tokensTotal?.cacheWrite || 0), 0);
    const minutes = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000)) || 0;
    const fixes = corrections.length + wrong;
    const quality = Math.max(0, 100 - 20 * rounds - 15 * fixes - 10 * failed);
    const model = runs.find(run => run.model || run.provider) || {};
    const why = [rounds ? `sent back ${rounds} time${rounds > 1 ? 's' : ''} in review` : '', fixes ? `${fixes} correction${fixes > 1 ? 's' : ''}` : '', failed ? `${failed} failed run${failed > 1 ? 's' : ''}` : ''].filter(Boolean);
    return { quality, firstTry: !rounds && !fixes && !failed, rounds, corrections: fixes, failed, tokens, minutes, kind: `${task.playbook || 'task'}`, project: task.projectSlug || '',
      provider: model.provider || '', model: model.model || '', review: why.length ? `Score ${quality}: ${why.join(', ')}.${corrections[0] ? ` Corrected: ${clip(corrections[0].text, 160)}` : ''}` : `Score ${quality}: done on the first try.`, at: to };
  }

  finish(task, agentId) {
    const score = this.score(task, agentId);
    this.store.put('task', task.id, { ...this.store.get('task', task.id), score });
    this.judgeTrials(agentId, score, task.id);
    this.maybeDraft(agentId, task);
    this.selfReview(agentId, task, score);
    return score;
  }
  scores(agentId) {
    return this.store.list('task').filter(task => task.local && task.score && this.agentOfTask(task) === agentId).sort((a, b) => String(a.score.at).localeCompare(String(b.score.at)));
  }

  // A correction from the person or a teammate. A review note, or one that repeats an earlier correction, becomes a trial lesson.
  correction(agentId, text, { source = 'review', taskId = '' } = {}) {
    agentId = brainOf(this.store, agentId);
    const card = this.card(agentId), note = clip(text, 280); if (!card || note.length < 12) return { lesson: false };
    const earlier = (card.corrections || []).filter(item => similar(item.text, note) >= 0.5);
    this.save(agentId, { corrections: [...(card.corrections || []), { text: note, source, taskId, at: now() }].slice(-KEEP) });
    if (!source.startsWith('review') && !earlier.length) return { lesson: false, repeated: false };
    const lesson = earlier.length ? `${note} (this came up ${earlier.length + 1} times)` : note;
    return this.trial(agentId, lesson, { why: earlier.length ? 'The same correction came back' : 'A teammate review asked for it', source, taskId });
  }
  trial(agentId, text, { why = '', source = 'self', taskId = '' } = {}) {
    const card = this.card(agentId), lesson = clip(text, 300);
    if (loosensSafety(lesson)) { this.record(agentId, { kind: 'lesson', action: 'blocked', text: lesson, why: SAFETY_REFUSED }); return { lesson: false, blocked: true }; }
    if ((card.lessons || []).some(item => similar(item.text, lesson) >= 0.7)) return { lesson: false, known: true };
    const recent = this.scores(agentId).slice(-TRIAL_TASKS).map(task => task.score.quality);
    try { this.desk.specialists.learn(agentId, lesson, `trial: ${source}`.slice(0, 40)); } catch (error) { this.record(agentId, { kind: 'lesson', action: 'not saved', text: lesson, why: String(error.message).split('.')[0] }); return { lesson: false }; }
    const saved = this.card(agentId);
    this.save(agentId, { lessons: saved.lessons.map(item => item.text === lesson ? { ...item, trial: { since: now(), from: taskId, baseline: recent.length ? Math.round(mean(recent)) : 70, after: [] } } : item) });
    this.record(agentId, { kind: 'lesson', action: 'trial', text: lesson, why: `${why}. On trial for the next ${TRIAL_TASKS} tasks.` });
    return { lesson: true, trial: true };
  }
  judgeTrials(agentId, score, taskId) {
    const card = this.card(agentId); if (!card?.lessons?.some(item => item.trial)) return;
    const changes = [], lessons = [];
    for (const item of card.lessons) {
      if (!item.trial || item.trial.after.includes(taskId) || item.trial.from === taskId) { lessons.push(item); continue; }
      const repeated = (card.corrections || []).some(entry => entry.taskId === taskId && similar(entry.text, item.text) >= 0.5);
      const after = [...(item.trial.scores || []), score.quality], seen = [...item.trial.after, taskId];
      if (repeated) { changes.push({ kind: 'lesson', action: 'reverted', text: item.text, why: 'The same mistake came back while it was on trial.' }); continue; }
      if (after.length < TRIAL_TASKS) { lessons.push({ ...item, trial: { ...item.trial, after: seen, scores: after } }); continue; }
      const avg = Math.round(mean(after));
      if (avg >= item.trial.baseline) { const { trial, ...kept } = item; lessons.push({ ...kept, kept: { at: now(), from: trial.baseline, to: avg } }); changes.push({ kind: 'lesson', action: 'kept', text: item.text, why: `Scores held or rose: ${item.trial.baseline} before, ${avg} after.` }); }
      else changes.push({ kind: 'lesson', action: 'reverted', text: item.text, why: `Scores fell: ${item.trial.baseline} before, ${avg} after.` });
    }
    this.save(agentId, { lessons });
    for (const change of changes) this.record(agentId, change);
    if (card.kind !== 'main') { try { this.desk.specialists.writeCard?.(this.card(agentId)); } catch {} }
  }

  // Three finished tasks of the same kind with good scores: draft a skill. It stays a draft until the eval passes and the person keeps it.
  maybeDraft(agentId, task) {
    if (this.store.config().skillDrafts === false) return null;
    const alike = this.scores(agentId).filter(item => (item.playbook || 'task') === (task.playbook || 'task') && similar(item.title, task.title) >= 0.5);
    const done = [...new Map(alike.map(item => [ticketOf(item), item])).values()];
    if (done.length < SKILL_AFTER) return null;
    const card = this.card(agentId), drafts = card.skillDrafts || [];
    if (drafts.some(draft => draft.tasks.some(id => alike.some(item => item.id === id)))) return null; // A no counts too: the same work is not asked about again.
    const used = done.slice(-SKILL_AFTER), words = this.commonWords(used.map(item => item.title));
    const name = `${(card.slug || card.name || 'agent').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${words.slice(0, 3).join('-') || 'routine'}`.slice(0, 60).replace(/-+$/, '');
    const notes = used.map(item => this.notesOf(item)).filter(Boolean);
    const pitfalls = (card.corrections || []).filter(entry => used.some(item => item.id === entry.taskId)).map(entry => `- ${entry.text}`);
    if (!notes.length && !pitfalls.length) return null; // Nothing was written down, so there is nothing to keep; a later task with notes asks.
    const body = [`# ${words.length ? words.join(' ') : 'Routine work'}`, '', `Drafted by ${card.name} from ${used.length} finished tasks: ${used.map(item => `#${item.taskNumber} ${item.title}`).join('; ')}.`, '',
      '## Steps that worked', ...(notes.length ? notes.map(text => `- ${clip(text, 400)}`) : ['- No steps were written down, only the mistakes below.']), '',
      ...(pitfalls.length ? ['## Mistakes to avoid', ...pitfalls, ''] : []), '## Safety', '- Confirm before acting, never delete data, never push or release, never share secrets. These rules come before this skill.'].join('\n');
    const description = `How ${card.name} does "${words.join(' ') || task.title}" work, drafted from its own finished tasks (agent-written).`;
    const avg = Math.round(mean(used.map(item => item.score.quality)));
    const covered = this.humanCover(description, card);
    const evaluation = loosensSafety(body.split('## Safety')[0]) ? { passed: false, why: SAFETY_REFUSED }
      : covered ? { passed: false, why: `A skill written by a person already covers it (${covered}); person-written skills rank first.` }
      : avg < SKILL_PASS || used.some(item => item.score.quality < 50) ? { passed: false, why: `The source tasks scored ${avg} on average; a draft needs ${SKILL_PASS} or more and no task under 50.` }
      : { passed: true, why: `The source tasks scored ${avg} on average.` };
    const taken = free => existsSync(path.dirname(this.skillFile(card, { name: free }))) || drafts.some(item => item.status === 'waiting' && item.name === free);
    let free = name; for (let n = 2; taken(free); n += 1) free = `${name}-${n}`;
    const draft = { id: randomUUID().slice(0, 8), name: free, description, body, tasks: used.map(item => item.id), at: now(), eval: evaluation, status: evaluation.passed ? 'waiting' : 'draft' };
    if (evaluation.passed) draft.ask = this.askAccept(agentId, draft);
    this.save(agentId, { skillDrafts: [...drafts, draft].slice(-20) });
    this.record(agentId, { kind: 'skill', action: evaluation.passed ? 'drafted' : 'held', text: draft.name, why: evaluation.why });
    return draft;
  }
  commonWords(titles) {
    const stop = new Set(['the', 'and', 'for', 'with', 'from', 'when', 'that', 'this', 'fix', 'add', 'new', 'on', 'in', 'to', 'of', 'is', 'a']);
    const lists = titles.map(title => [...new Set(String(title).toLowerCase().match(/[a-z0-9]{3,}/g) || [])].filter(word => !stop.has(word)));
    return (lists[0] || []).filter(word => lists.every(list => list.includes(word)));
  }
  notesOf(task) {
    const file = path.join(this.store.directory, 'task-notes', `${String(task.id).replace(/[^a-z0-9._-]+/gi, '-')}.md`);
    if (!existsSync(file)) return '';
    const text = readFileSync(file, 'utf8'), done = text.split('## Done')[1]?.split('##')[0] || '';
    return done.split('\n').map(line => line.replace(/^-\s*/, '').trim()).filter(line => line && line !== '(nothing yet)').join('; ');
  }
  humanCover(description, card) {
    let skills = []; try { skills = this.desk.toolbox.skills(this.projectPath(card)); } catch {}
    const hit = skills.filter(skill => skill.origin !== 'agent').find(skill => similar(`${skill.name} ${skill.description}`, description) >= 0.6);
    return hit?.name || '';
  }
  projectPath(card) { return this.store.config().repositories?.find(repo => repo.id === card?.repositoryId)?.path || ''; }
  askAccept(agentId, draft) {
    const card = this.card(agentId), runId = card?.runId && this.store.get('run', card.runId) ? card.runId : '';
    if (!runId) return '';
    return this.desk.beginAsk(runId, { kind: 'approval', title: `${card.name} drafted a skill from ${draft.tasks.length} similar tasks: "${draft.name}". Keep it?`, message: draft.body.slice(0, 1500), request: this.skillRequest(card, draft), improve: { agent: agentId, draft: draft.id } }, { parked: true }).id;
  }
  skillFile(card, draft) { return path.join(this.projectPath(card) || this.desk.memory.file('agents', 'home', card.id), '.claude', 'skills', draft.name, 'SKILL.md'); }
  skillText(card, draft) { return `---\nname: ${draft.name}\ndescription: ${JSON.stringify(draft.description)}\norigin: agent\nauthor: ${JSON.stringify(card.name)}\n---\n\n${draft.body}\n`; }
  // What the card shows: the file word for word, where it goes, who reads it and the tasks it came from.
  skillRequest(card, draft) {
    const project = this.store.config().repositories?.find(repo => repo.id === card.repositoryId && repo.path)?.name || '';
    const tasks = draft.tasks.map(id => this.store.get('task', id)).filter(Boolean).map(task => `#${task.taskNumber} ${task.title}`);
    const file = this.skillFile(card, draft), text = this.skillText(card, draft);
    return { requestedSchema: { type: 'object', properties: {} }, skill: { name: draft.name, agent: card.name, project, tasks, file, text, seen: createHash('sha256').update(`${file}\n${text}`).digest('hex').slice(0, 16) } };
  }
  // Only the person answers a draft, and a yes counts only from a card that showed this very text: an older page, another
  // computer on an older version, a chat app or OK all never did.
  checkAnswer(interaction, answer, by = '') {
    if (by) throw new Error('Only the person can decide about a skill draft. Leave it to them.');
    const seen = interaction.request?.skill?.seen;
    if (answer.action === 'accept' && (!seen || answer.content?.seen !== seen)) throw new Error('Read the whole skill before keeping it: reload Rex Desk here, or open it on the computer the agent runs on.');
  }
  // The person's one answer on a draft: accepted drafts become a project skill marked agent-written, which ranks below person-written ones.
  answered(interaction, answer) {
    const meta = interaction.improve, card = meta && this.card(meta.agent); if (!card) return null;
    const draft = (card.skillDrafts || []).find(item => item.id === meta.draft); if (!draft || draft.status !== 'waiting') return null;
    const yes = answer.action === 'accept';
    let where = '';
    if (yes) {
      // Exactly what the card showed, and never over a skill that is already there.
      const shown = interaction.request?.skill || { file: this.skillFile(card, draft), text: this.skillText(card, draft) };
      where = shown.file; 
      try { mkdirSync(path.dirname(where), { recursive: true }); writeFileSync(where, shown.text, { flag: 'wx' }); }
      catch (error) {
        const why = error.code === 'EEXIST' ? `There is already a skill at ${where}, so it was not saved.` : `It could not be saved: ${error.message}`;
        this.save(card.id, { skillDrafts: card.skillDrafts.map(item => item.id === draft.id ? { ...item, status: 'draft', eval: { passed: false, why } } : item) });
        this.record(card.id, { kind: 'skill', action: 'not saved', text: draft.name, why }); throw new Error(why);
      }
    }
    this.save(card.id, { skillDrafts: card.skillDrafts.map(item => item.id === draft.id ? { ...item, status: yes ? 'accepted' : 'rejected', decidedAt: now(), ...(where ? { file: where } : {}) } : item) });
    this.record(card.id, { kind: 'skill', action: yes ? 'accepted' : 'rejected', text: draft.name, why: yes ? 'You accepted it. It ranks below skills a person wrote.' : 'You said no.' });
    return { accepted: yes, file: where };
  }

  // The self-review rides on the agent's next turn (no extra wake-up): its score, what cost points, and where to file Rex Desk friction.
  selfReview(agentId, task, score) {
    if (score.firstTry) return;
    const card = this.card(agentId), run = card?.runId && this.store.get('run', card.runId); if (!run) return;
    const text = `Self-review of #${task.taskNumber} ${task.title}: ${score.review} If a Rex Desk tool or check got in your way, file it with desk_report_to_orbit with the evidence; never edit Rex Desk itself. Lessons from this are tried and kept only if your next tasks score better.`;
    this.store.put('run', run.id, { ...run, queued: [...(run.queued || []), text].slice(-10) });
  }

  // Model: per kind of task, results per AI and model. Suggest the cheaper one only when results are equal; never switch by itself.
  models(agentId) {
    const groups = new Map();
    for (const task of this.scores(agentId)) { const key = `${task.score.kind}|${task.score.provider}|${task.score.model}`; const group = groups.get(key) || { kind: task.score.kind, provider: task.score.provider, model: task.score.model, quality: [], tokens: [] }; group.quality.push(task.score.quality); group.tokens.push(task.score.tokens); groups.set(key, group); }
    const rows = [...groups.values()].filter(group => group.model || group.provider).map(group => ({ kind: group.kind, provider: group.provider, model: group.model, tasks: group.quality.length, quality: Math.round(mean(group.quality)), tokens: Math.round(mean(group.tokens)) }));
    const suggestions = [];
    for (const kind of new Set(rows.map(row => row.kind))) {
      const ready = rows.filter(row => row.kind === kind && row.tasks >= 3).sort((a, b) => b.quality - a.quality);
      const best = ready[0], cheaper = best && ready.filter(row => row !== best && best.quality - row.quality <= 5 && row.tokens < best.tokens * 0.8).sort((a, b) => a.tokens - b.tokens)[0];
      if (cheaper) suggestions.push({ kind, use: cheaper.model || cheaper.provider, instead: best.model || best.provider, why: `Same results (${cheaper.quality} vs ${best.quality}) with ${Math.round((1 - cheaper.tokens / best.tokens) * 100)}% fewer tokens over ${cheaper.tasks} tasks.` });
    }
    return { rows, suggestions };
  }

  view(agentId) {
    agentId = brainOf(this.store, agentId);
    const card = this.card(agentId); if (!card) throw new Error('No such agent.');
    const tasks = this.scores(agentId), trend = tasks.slice(-20).map(task => ({ taskId: task.id, number: task.taskNumber || '', title: task.title, quality: task.score.quality, firstTry: task.score.firstTry, tokens: task.score.tokens, minutes: task.score.minutes, review: task.score.review, at: task.score.at }));
    const recent = trend.slice(-5).map(item => item.quality), before = trend.slice(-10, -5).map(item => item.quality);
    return { agent: { id: card.id, name: card.name, runId: card.runId || '' }, trend, average: recent.length ? Math.round(mean(recent)) : null, change: recent.length && before.length ? Math.round(mean(recent) - mean(before)) : null,
      firstTry: trend.length ? Math.round(trend.filter(item => item.firstTry).length / trend.length * 100) : null,
      trials: (card.lessons || []).filter(item => item.trial).map(item => ({ text: item.text, since: item.trial.since, baseline: item.trial.baseline, tasks: item.trial.after.length, of: TRIAL_TASKS })),
      changes: (card.improvements || []).slice().reverse(), drafts: (card.skillDrafts || []).filter(item => ['waiting', 'draft'].includes(item.status)).map(item => ({ id: item.id, name: item.name, status: item.status, why: item.eval.why, ask: item.ask || '', at: item.at })),
      models: this.models(agentId) };
  }
}
