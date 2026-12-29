import { aiProvider } from './codex.js';
import { randomUUID } from 'node:crypto';
import { modelName, thisComputer } from './store.js';
import { listedModels, modelList, offeredModel, effortsFor } from './choices.js';
import { redactText } from './memory.js';
import { brainOf } from './shadow-clone.js';
import { loosensSafety, SAFETY_REFUSED } from './improve.js';
import { mkdirSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { findProjectLogo } from './project-logo.js';
import { fileURLToPath } from 'node:url';
import { dropRepeats } from './notes-merge.js';
import { boardAfter } from './side-board.js';
export const SKILLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
const skillFile = name => path.join(SKILLS, name, 'SKILL.md');
export const EXPLAIN_RENDER = `"${process.execPath}" "${path.join(SKILLS, 'rex-code-explainer', 'scripts', 'render.mjs')}"`;
const LOOP_EVERY = [15, 30, 60, 120, 240, 1440];
const LOOP_DEFAULT = { on: true, idle: true, every: 60, prompt: '', hours: { on: false, start: '08:00', end: '17:00', days: [1, 2, 3, 4, 5] } };
const clock = (value, fallback) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? String(value) : fallback;
export const cleanHours = (hours = {}) => ({ on: Boolean(hours.on), start: clock(hours.start, '08:00'), end: clock(hours.end, '17:00'),
  days: [...new Set((Array.isArray(hours.days) ? hours.days : [1, 2, 3, 4, 5]).map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort() });
const minutesOf = value => { const [hour, minute] = String(value).split(':').map(Number); return hour * 60 + minute; };
export function inHours(hours, date = new Date()) {
  if (!hours?.on) return true;
  const start = minutesOf(hours.start), end = minutesOf(hours.end), at = date.getHours() * 60 + date.getMinutes();
  if (start === end) return hours.days.includes(date.getDay());
  if (start < end) return hours.days.includes(date.getDay()) && at >= start && at < end;
  return at >= start ? hours.days.includes(date.getDay()) : at < end && hours.days.includes((date.getDay() + 6) % 7);
}
const cleanLoop = loop => ({ ...(loop.hours !== undefined ? { hours: cleanHours(loop.hours) } : {}), ...(loop.on !== undefined ? { on: Boolean(loop.on) } : {}), ...(loop.idle !== undefined ? { idle: Boolean(loop.idle) } : {}), ...(loop.every !== undefined ? { every: LOOP_EVERY.includes(Number(loop.every)) ? Number(loop.every) : 60 } : {}), ...(loop.prompt !== undefined ? { prompt: String(loop.prompt || '').slice(0, 2000) } : {}) });
export const LEAN_RULE = 'Work lean: do only what was asked, no extra features. Prove a fix with a programmatic test and run only the tests it affects; no long manual click-through (one visual check at the end, only for a UI change). Keep the task status and step up to date. Report in 2 or 3 plain lines.';
export const HANDOFF_RULE = 'Every task you hand to another agent states: the one goal, what done looks like (the test that proves it), what is out of scope, and a report back in 2 or 3 plain lines.';
export const REPORT_RULE = `When the person reports a problem with Rex Desk or asks for a Rex Desk feature, or you hit a Rex Desk bug yourself, file it in Orbit with desk_report_to_orbit, in the format of the rex-report-to-orbit skill (${skillFile('rex-report-to-orbit')}). If Orbit is not connected, it tells you the steps to guide the person through, one at a time.`;
export const ELI5_RULE = `When you explain how something works, why something broke or what a choice means (anything longer than a few lines), use the rex-eli5 skill: read ${skillFile('rex-eli5')} and follow it.`;
export function explainRule({ on = true, reviewer = '' } = {}) {
  const how = `use the rex-code-explainer skill: read ${skillFile('rex-code-explainer')} and follow it. Render command (in PowerShell put & first): ${EXPLAIN_RENDER} <spec.json> --out <file.html>`;
  if (!on) return `When the person asks what you changed or to explain code, ${how}`;
  return `After you change code, always ${how}\nThen show the page with desk_show_page and needsOk: true, ${reviewer ? `only once ${reviewer} (the team's code reviewer) has approved the change` : 'right away, asking the person to OK the change'}.`;
}
export const NOTICE_RULE = 'Notice what the person likes and dislikes from how they react (corrections, praise, frustration, repeats) and save it with desk_learn_person (pass replaces when it changes an old note); what they say now wins over old notes.';
export const LEARN_RULE = 'When the person corrects you or tells you how they want something done, save one short, general lesson with desk_learn, then follow it. Never save secrets.';
export const WORKFLOW_RULE = 'When the person tells you how work on a project is done (branch, pull request target, testing, sign-in, review, what never to touch) or corrects a step, save it at once as one short rule with desk_learn_workflow (pass replaces when it changes an old rule). Check those rules before asking the person how something is done.';
export const EVIDENCE_RULE = 'Whenever you test something (run the tests, check it in a browser or the app), share the proof with desk_share_evidence: a screenshot or a short screen recording of what you saw, or the test output file, marked passed or failed, with one line on what you tested. It is posted in the chat you are talking in and kept on the task, so the person can check your work without asking.';

const now = () => new Date().toISOString();
const slugOf = name => String(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const atomic = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); const temporary = `${file}.${process.pid}.tmp`; writeFileSync(temporary, text); renameSync(temporary, file); };

// Ends early (10 min on the 1 h cache, 1 min on the 5 min one) so a message sent just before still finds it warm.
const warmFor = ttl => ttl >= 3600 ? ttl - 600 : Math.max(0, ttl - 60);
const warmUntil = run => { const last = run?.lastTokens; if (!last?.at || !last.cacheTtl) return ''; const until = new Date(last.at).getTime() + warmFor(last.cacheTtl) * 1000; return until > Date.now() ? new Date(until).toISOString() : ''; };
const LESSON_LIMIT = 30;
export class Specialists {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.memory = desk.memory; }
  // The folder belongs to the computer that made the card; one not on this computer is never used (a missing drive letter fails with "UNKNOWN: unknown error").
  folder(agent) {
    const stored = agent?.projectPath || '';
    if (!stored || existsSync(stored)) return stored;
    const slug = String(agent.projectSlug || '').toLowerCase(), project = slug ? this.memory.list().find(item => item.slug === slug) : null;
    return project?.path && existsSync(project.path) ? project.path : '';
  }
  repository(repositoryId, folder) {
    const repositories = this.store.config().repositories, same = item => folder && path.resolve(item.path).toLowerCase() === path.resolve(folder).toLowerCase();
    const byId = repositories.find(item => item.id === repositoryId);
    if (byId?.path && existsSync(byId.path)) return byId;
    return repositories.find(same) || (byId && folder ? { ...byId, path: folder } : null);
  }

  list() { return this.store.list('specialist').filter(item => item.kind !== 'main').sort((left, right) => left.name.localeCompare(right.name) || Number(Boolean(left.shadowOf)) - Number(Boolean(right.shadowOf))); }
  ensureMain() {
    const existing = this.store.get('specialist', 'main');
    if (existing && existing.name === 'Main agent') { const renamed = { ...existing, name: 'Rex Agent', slug: 'rex' }; this.store.put('specialist', 'main', renamed); for (const run of this.store.list('run').filter(item => item.title === 'Main agent')) this.store.put('run', run.id, { ...run, title: 'Rex Agent' }); return renamed; }
    if (existing) return existing;
    const item = { id: 'main', kind: 'main', name: 'Rex Agent', slug: 'rex', projectSlug: 'all projects', projectPath: '', repositoryId: '', purpose: 'Knows every project and agent, and helps the person decide who does what.', rules: '', unsure: [], provider: this.store.config().provider, model: '', createdBy: 'Rex Desk', cloneOf: '', runId: '', roomSeen: {}, createdAt: now(), updatedAt: now() };
    this.store.put('specialist', 'main', item); return item;
  }
  get(id) { const item = this.store.get('specialist', id); if (!item) throw new Error('Specialist not found.'); return item; }
  cardFile(item) { return this.memory.file('agents', `${item.slug}.md`); }

  cleanEffort(value, provider = 'claude') { const text = String(value || '').trim().toLowerCase(); if (!text) return ''; if (!effortsFor(provider).includes(text)) throw new Error(`Choose ${effortsFor(provider).join(', ')} effort.`); return text; }
  cleanModel(value, { strict = false, provider = 'claude' } = {}) {
    const text = String(value || '').trim();
    if (!text) return '';
    const list = modelList(this.store, provider), id = modelName(provider, text);
    if (list.some(item => item.id === text)) return text;
    if (list.some(item => item.id === id)) return id;
    const byName = list.find(item => item.label.toLowerCase() === text.toLowerCase()); if (byName) return byName.id;
    const full = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(text.toLowerCase());
    const sameModel = full && list.find(item => item.label.toLowerCase() === `${full[1]} ${full[2]}.${full[3]}`); if (sameModel) return sameModel.id;
    const word = text.toLowerCase(), family = /^[a-z]+$/.test(word) && list.find(item => item.id.toLowerCase().includes(word) || item.label.toLowerCase().includes(word));
    if (family) return family.id;
    if (!listedModels(this.store, provider).length && !text.startsWith('local:')) { const typed = offeredModel(this.store, provider, text); if (typed) return typed; }
    if (strict) throw new Error('Choose a model from the list.');
    return '';
  }
  // The model the person asked for that the account does not offer yet; null forgets it, undefined leaves it.
  want(id, wanted) {
    if (wanted === undefined) return; const item = this.get(id), { wantModel, ...rest } = item;
    this.store.put('specialist', id, wanted ? { ...rest, wantModel: { provider: wanted.provider, name: String(wanted.name).slice(0, 80) } } : rest);
  }
  normalizeModels() {
    for (const agent of this.store.list('specialist')) {
      const model = this.cleanModel(agent.model, { provider: agent.provider }), fixed = model !== (agent.model || '') ? { ...agent, model } : agent;
      if (fixed !== agent) this.store.put('specialist', agent.id, fixed);
      this.syncRuns(fixed);
    }
  }
  syncRuns(agent) {
    const card = agent.model || '';
    for (const runId of [agent.runId, ...Object.values(agent.roomRuns || {})].filter(Boolean)) {
      const run = this.store.get('run', runId);
      if (!run || (run.provider || 'claude') !== (agent.provider || 'claude')) continue;
      const follows = !run.modelPicked && (run.cardModel === undefined ? Boolean(card) : (run.model || '') === run.cardModel);
      if (!follows || ((run.model || '') === card && run.cardModel === card)) continue;
      this.store.put('run', runId, { ...run, model: card, cardModel: card, modelFallback: undefined });
    }
  }
  checkName(name, exceptId = '') {
    const text = String(name || '').trim().replace(/\s+/g, ' ');
    if (!text) throw new Error('Give the agent a name.');
    if (text.length > 40) throw new Error('Keep the name under 40 characters.');
    const slug = slugOf(text);
    if (!slug) throw new Error('Use letters or numbers in the name.');
    if (this.list().some(item => item.id !== exceptId && (item.slug === slug || item.name.toLowerCase() === text.toLowerCase()))) throw new Error(`An agent named "${text}" already exists. Choose another name.`);
    return { name: text, slug };
  }

  static AVATARS = 128;
  cleanAvatar(value) {
    const text = String(value || '');
    if (!text) return '';
    const preset = /^a:(\d{1,3})$/.exec(text);
    if (preset && Number(preset[1]) < Specialists.AVATARS) return text;
    if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(text) && text.length <= 82000) return text;
    throw new Error('Pick one of the avatars, or a PNG, JPEG or WebP picture under 60 KB.');
  }
  cleanCover(value) {
    const text = String(value || '');
    if (!text) return '';
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(text) && text.length <= 260000) return text;
    throw new Error('Pick a PNG, JPEG or WebP picture under 190 KB.');
  }
  nextAvatar(except = '') {
    const used = new Set(this.list().filter(item => item.id !== except).map(item => item.avatar).filter(Boolean));
    for (let index = 0; index < Specialists.AVATARS; index++) if (!used.has(`a:${index}`)) return `a:${index}`;
    return `a:${Math.floor(Math.random() * Specialists.AVATARS)}`;
  }
  firstAvatar(projectPath, except = '') {
    try { const logo = findProjectLogo(projectPath); if (logo) return this.cleanAvatar(logo.dataUrl); } catch {}
    return this.nextAvatar(except);
  }
  ensureAvatars(nodeId = '') {
    for (const item of this.list().filter(agent => !agent.avatar && (!agent.node || !nodeId || agent.node === nodeId)).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))))
      this.store.put('specialist', item.id, { ...this.store.get('specialist', item.id), avatar: this.firstAvatar(item.projectPath, item.id) });
  }

  create({ name, projectSlug, purpose = '', rules = '', unsure = [], provider, model = '', by = 'you', cloneOf = '', folder = '', avatar = '' }) {
    const general = !String(projectSlug || '').trim();
    const project = general ? { slug: '', path: this.generalFolder(folder), purpose: '' } : this.memory.list().find(item => item.slug === String(projectSlug || '').toLowerCase());
    if (!project) throw new Error(`No project "${projectSlug}" in memory. Scan this computer first, then pick one of the projects.`);
    if (general && !String(purpose || '').trim()) throw new Error('Say what this agent is for.');
    const { name: clean, slug } = this.checkName(name);
    const repository = general ? null : this.store.config().repositories.find(item => path.resolve(item.path).toLowerCase() === path.resolve(project.path).toLowerCase());
    const item = { id: randomUUID(), name: clean, slug, projectSlug: project.slug, projectPath: project.path, repositoryId: repository?.id || '', purpose: String(purpose || '').trim().slice(0, 400) || project.purpose || '',
      rules: String(rules).slice(0, 4000), unsure: [].concat(unsure).map(text => String(text).trim().slice(0, 300)).filter(Boolean).slice(0, 12),
      provider: aiProvider(provider || this.store.config().provider), model: this.cleanModel(model, { strict: true, provider: provider || this.store.config().provider }), createdBy: String(by).slice(0, 40), cloneOf, ...(general ? { general: true } : {}), runId: '', roomSeen: {}, loop: { ...LOOP_DEFAULT }, avatar: this.cleanAvatar(avatar) || this.firstAvatar(project.path), createdAt: now(), updatedAt: now() };
    this.store.put('specialist', item.id, item); this.writeCard(item); return this.desk.projectRules?.inherit(this.store.get('specialist', item.id)) || item;
  }
  generalFolder(folder) {
    const text = String(folder || '').trim(); if (!text) return '';
    if (!path.isAbsolute(text) || !existsSync(text)) throw new Error('Give the full path of a folder that is on this computer, or leave it out.');
    return path.resolve(text);
  }
  update(id, { rules, unsure, provider, model, effort, taskSources, profile, loop, avatar, cover, board, base }) {
    const item = this.get(id);
    const selectedProvider = aiProvider(provider || item.provider || 'claude');
    const updated = { ...item, provider: selectedProvider, ...(selectedProvider !== item.provider ? { model: '', profile: '' } : {}), ...(rules !== undefined ? { rules: String(rules).slice(0, 4000) } : {}), ...(unsure !== undefined ? { unsure: [].concat(unsure).map(text => String(text).trim().slice(0, 300)).filter(Boolean).slice(0, 12) } : {}),
      ...(model !== undefined ? { model: this.cleanModel(model, { strict: true, provider: selectedProvider }) } : {}), ...(effort !== undefined ? { effort: this.cleanEffort(effort, selectedProvider) } : {}), ...(taskSources !== undefined ? { taskSources: this.cleanSources(taskSources) } : {}), ...(profile !== undefined ? { profile: String(profile || '').slice(0, 500) } : {}), ...(loop !== undefined ? { loop: { ...this.loopOf(item), ...cleanLoop(loop) } } : {}), ...(cover !== undefined ? { cover: this.cleanCover(cover) } : {}), ...(avatar !== undefined ? { avatar: this.cleanAvatar(avatar) || this.nextAvatar(id) } : {}), updatedAt: now() };
    if (model !== undefined) delete updated.wantModel;
    if (board !== undefined) { const own = boardAfter(this.store, item, { board, base }); if (own) updated.board = own; else delete updated.board; }
    this.store.put('specialist', id, updated); this.writeCard(updated); if (board !== undefined) this.desk.widgets?.tidy(id);
    if ((updated.model || '') !== (item.model || '') || updated.provider !== item.provider) this.syncRuns(updated);
    for (const clone of this.store.list('specialist').filter(other => other.shadowOf === id)) {
      if (clone.provider === updated.provider && (clone.model || '') === (updated.model || '') && (clone.effort || '') === (updated.effort || '') && (clone.profile || '') === (updated.profile || '')) continue;
      const next = { ...clone, provider: updated.provider, model: updated.model || '', effort: updated.effort || '', profile: updated.profile || '' };
      this.store.put('specialist', clone.id, next); this.syncRuns(next);
    }
    if ((updated.profile || '') !== (item.profile || '') || updated.provider !== item.provider) void this.desk.accountChanged?.(updated.provider, id)?.catch?.(() => {});
    return updated;
  }
  setManager(id, on) {
    const item = this.get(id);
    if (item.kind === 'main') return item;
    const updated = { ...item, manager: Boolean(on), updatedAt: now() };
    this.store.put('specialist', id, updated); return updated;
  }
  rename(id, name) {
    const item = this.get(id), { name: clean, slug } = this.checkName(name, id);
    if (slug !== item.slug) rmSync(this.cardFile(item), { force: true });
    const updated = { ...item, name: clean, slug, updatedAt: now() };
    this.store.put('specialist', id, updated); this.writeCard(updated);
    if (clean !== item.name) this.renameInQuestions(item.name, clean, item.createdAt);
    return updated;
  }
  // A question still waiting in Needs you that names the agent by its old name reads with the new one (only questions asked since the agent was made).
  // Approvals stay as they are: what the person approves must be exactly what was asked.
  renameInQuestions(before, after, since = '') {
    const old = new RegExp(`\\b${before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), swap = value => typeof value === 'string' ? value.replace(old, after) : Array.isArray(value) ? value.map(swap) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, swap(inner)])) : value;
    for (const item of this.store.list('interaction').filter(entry => entry.state === 'pending' && entry.kind === 'question' && String(entry.createdAt || '') >= String(since || ''))) {
      const renamed = { title: swap(item.title), request: swap(item.request) };
      if (JSON.stringify(renamed) !== JSON.stringify({ title: item.title, request: item.request })) this.store.put('interaction', item.id, { ...item, ...renamed });
    }
  }
  duplicate(id, name) {
    const item = this.get(id);
    return this.create({ name, projectSlug: item.projectSlug, purpose: item.purpose, rules: item.rules, unsure: item.unsure, provider: item.provider, model: item.model, by: 'you', cloneOf: item.id });
  }
  remove(id) {
    const item = this.get(id);
    if (this.store.list('run').some(run => run.specialistId === id && ['starting', 'running', 'waiting', 'queued', 'verifying'].includes(run.state))) throw new Error('This agent is working. Stop its run first.');
    rmSync(this.cardFile(item), { force: true }); this.desk.notes?.remove(id); this.store.delete('specialist', id); this.desk.widgets?.dropAgent(id); this.desk.livePages?.dropAgent(id); this.desk.peers?.dropUnwritten?.(file => file.agentId === id); return { removed: true };
  }

  moveToChat(runId, agentId = '') {
    const run = this.store.get('run', runId); if (!run) throw new Error('That run is gone.');
    if (run.roomAgent || run.roomOf) throw new Error('A group chat session cannot become a personal chat.');
    if (!agentId && !run.specialistId) throw new Error('This run belongs to no agent. Name the agent whose chat it should go to.');
    const agent = this.get(agentId || run.specialistId);
    if (agent.kind === 'main') throw new Error('Only a project agent can take a run into its chat.');
    if (agent.runId === run.id) return agent;
    const owner = run.specialistId ? this.store.get('specialist', run.specialistId) : null, same = (left, right) => Boolean(left && right) && path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
    const sameProject = owner ? owner.projectSlug === agent.projectSlug : (Boolean(run.repositoryId) && run.repositoryId === agent.repositoryId) || same(run.projectPath, agent.projectPath);
    if (!sameProject) throw new Error(`That run is not on ${agent.projectSlug}, the project ${agent.name} looks after.`);
    const earlier = [agent.runId, ...(agent.earlierRuns || [])].filter((id, index, list) => id && id !== run.id && list.indexOf(id) === index && this.store.get('run', id)).slice(0, 10);
    this.store.put('run', run.id, { ...run, specialistId: agent.id, ...(owner && owner.id !== agent.id ? { movedFrom: owner.id } : {}) });
    if (owner && owner.id !== agent.id && owner.runId === run.id) this.store.put('specialist', owner.id, { ...owner, runId: '', updatedAt: now() });
    const updated = { ...agent, runId: run.id, earlierRuns: earlier, updatedAt: now() };
    this.store.put('specialist', agent.id, updated); return updated;
  }
  // One answer to "does this agent need the person": a question of one of its runs waiting in Needs you. A question the agent
  // asked without stopping (desk_ask returns at once) leaves the run working or ended, so the run's own state cannot tell.
  // The loop asks with questions: false: an open question parks one step, not the agent, so its loop still runs.
  status(agent, { questions = true } = {}) {
    if (this.desk.peers?.isRemote(agent)) return this.desk.peers.statusOf(agent);
    const watching = this.desk.babysit?.watching?.(agent.id) || 0, resting = watching ? { label: watching === 1 ? 'Watching 1 agent' : `Watching ${watching} agents`, watching } : { label: 'Asleep' };
    const main = agent.kind === 'main', runs = this.store.list('run').filter(run => main ? run.role === 'coordinator' && (run.main ? run.computer === thisComputer() : run.roomAgent === 'main') : run.specialistId === agent.id || run.roomAgent === agent.id);
    const asking = questions ? new Set(this.store.list('interaction').filter(item => item.state === 'pending' && !item.heldBy).map(item => item.runId)) : null;
    const waits = run => asking ? asking.has(run.id) : run.state === 'waiting';
    const asked = asking && runs.filter(waits).sort((left, right) => String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt)))[0];
    if (asked) return { state: 'waiting', label: 'Needs you', runId: asked.id, ...(asked.role === 'worker' && asked.taskId ? { taskId: asked.taskId } : {}) };
    if (main) {
      const run = runs.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0];
      if (run && waits(run)) return { state: 'waiting', label: 'Needs you', runId: run.id };
      if (run && ['starting', 'running', 'queued', 'verifying'].includes(run.state)) return { state: 'replying', label: 'Working…', runId: run.id, now: this.desk.liveStatus?.(run.id) || null };
      return { state: 'idle', ...resting, runId: run?.id || '', now: run ? this.desk.liveStatus?.(run.id) || null : null, warmUntil: warmUntil(run), warmTtl: warmFor(run?.lastTokens?.cacheTtl || 0) };
    }
    const working = ['starting', 'running', 'queued', 'verifying'];
    const task = runs.find(run => run.specialistId === agent.id && run.role === 'worker' && (working.includes(run.state) || waits(run)));
    if (task) {
      const record = this.store.get('task', task.taskId) || {};
      return waits(task) ? { state: 'waiting', label: 'Needs you', taskId: task.taskId, runId: task.id }
        : { state: 'busy', label: `Working on #${record.taskNumber || record.externalId || ''} ${record.titleEn || record.title || ''}`.replace(/\s+/g, ' ').trim(), taskId: task.taskId, runId: task.id, now: this.desk.liveStatus?.(task.id) || null };
    }
    const sessions = runs.filter(run => run.specialistId === agent.id && (run.role === 'specialist' || run.id === agent.runId)), personal = sessions.find(run => run.id === agent.runId) || sessions.find(run => !run.roomAgent);
    const waiting = sessions.find(waits), active = sessions.find(run => working.includes(run.state));
    if (waiting) return { state: 'waiting', label: 'Needs you', runId: waiting.id };
    if (active) return { state: 'replying', label: active.roomAgent ? 'Replying in a room…' : 'Replying…', runId: active.id, now: this.desk.liveStatus?.(active.id) || null };
    const held = personal && this.desk.liveStatus?.(personal.id);
    return { state: 'idle', ...resting, runId: personal?.id || sessions[0]?.id || '', now: held || null, warmUntil: warmUntil(personal || sessions[0]), warmTtl: warmFor((personal || sessions[0])?.lastTokens?.cacheTtl || 0) };
  }
  // A card keeps at most LESSON_LIMIT lessons. At the limit nothing is dropped: the agent merges the new one into an older one (replaces).
  learn(agentId, text, by = 'agent', { replaces = '' } = {}) {
    agentId = brainOf(this.store, agentId);
    if (agentId === 'main') this.ensureMain();
    const agent = this.get(agentId), lesson = redactText(String(text || '').replace(/\s+/g, ' ').trim()).slice(0, 300);
    if (!lesson) throw new Error('Write the lesson first.');
    if (/^(trial|review|self)\b/.test(String(by)) && loosensSafety(lesson)) throw new Error(SAFETY_REFUSED);
    let lessons = (agent.lessons || []).filter(item => item.text.toLowerCase() !== lesson.toLowerCase());
    const old = String(replaces || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (old) {
      const matches = lessons.filter(item => item.text.toLowerCase().includes(old));
      if (matches.length !== 1) throw new Error(`${matches.length ? 'More than one' : 'No'} saved lesson has the words "${replaces}". Nothing was saved. Give words found in only the one lesson this replaces.`);
      lessons = lessons.filter(item => item !== matches[0]);
    }
    if (lessons.length >= LESSON_LIMIT) throw new Error(`You already keep ${lessons.length} lessons, the most a card holds. Nothing was saved and nothing was dropped. Merge this lesson with an older one that says something close (or is no longer needed): call desk_learn again with the merged text and replaces set to words from that older lesson. Your lessons:\n${lessons.map((item, index) => `${index + 1}. ${item.text}`).join('\n')}`);
    const updated = { ...agent, lessons: [...lessons, { text: lesson, at: now(), by: String(by).slice(0, 40) }], updatedAt: now() };
    this.store.put('specialist', agentId, updated); if (agent.kind !== 'main') this.writeCard(updated); return { saved: true, lessons: updated.lessons.length };
  }
  forget(agentId, index) {
    agentId = brainOf(this.store, agentId);
    const agent = this.get(agentId), lessons = [...(agent.lessons || [])];
    if (!lessons[index]) throw new Error('That lesson is gone.');
    lessons.splice(index, 1); const updated = { ...agent, lessons, updatedAt: now() };
    this.store.put('specialist', agentId, updated); if (agent.kind !== 'main') this.writeCard(updated); return updated;
  }
  lessonsText(agentId) {
    const agent = agentId && this.store.get('specialist', brainOf(this.store, agentId)), lessons = agent?.lessons || [];
    return lessons.length ? `Lessons you learned from the person (follow them):\n${dropRepeats(lessons.map(item => `- ${item.text}`)).join('\n')}` : '';
  }
  homeDirectory(agent) { return this.memory.file('agents', 'home', agent.id); }
  cleanSources(value) {
    const sources = this.store.config().sources;
    return [...new Set([].concat(value || []).map(item => String(item).trim()).filter(Boolean).map(item => {
      const key = item.toLowerCase();
      if (['local', 'rex desk', 'rex desk tasks', 'here'].includes(key)) return 'local';
      const found = sources.find(source => [source.id, source.name, source.type].some(field => String(field || '').toLowerCase() === key));
      if (!found) throw new Error(`No task source "${item}". Use "local" or one of: ${sources.map(source => source.name).join(', ') || 'no trackers connected'}.`);
      return found.id;
    }))];
  }
  sourceNames(agent) {
    const sources = this.store.config().sources;
    return (agent.taskSources || []).map(id => id === 'local' ? 'Rex Desk tasks (kept here)' : sources.find(source => source.id === id)?.name || 'a tracker that was removed');
  }
  tasksText(agent) {
    const names = this.sourceNames(agent);
    return names.length ? `Your tasks come from: ${names.join(' and ')}. Read them with desk_tasks; it lists only those. Create and update Rex Desk tasks with desk_create_task and desk_update_task. To work on one of your tasks (or start it again after a failed run), start it yourself with desk_take_task; in a room you then do it right there in the room. Never ask Rex Agent or the person to start a run for you.`
      : 'Nobody has told you where this project keeps its tasks yet. Before looking for tasks, ask the person (desk_ask) whether they live in a connected tracker, in Rex Desk tasks, or somewhere else, and save the answer with desk_set_task_sources. Never assume Flow or Morningmate.';
  }
  loopOf(agent) { const loop = { ...LOOP_DEFAULT, ...(agent?.loop || {}) }; return { ...loop, hours: cleanHours({ ...LOOP_DEFAULT.hours, ...(loop.hours || {}) }) }; }
  ownTasks(agent) {
    const sources = agent.taskSources || [];
    return this.store.list('task').filter(task => !task.demo && (task.active || task.local) && task.status !== 'done')
      .filter(task => task.local ? sources.includes('local') && (task.assignee === agent.id || (!task.assignee && (!task.projectSlug || task.projectSlug === agent.projectSlug))) : sources.includes(task.sourceId));
  }
  reviewerOf(agent) {
    if (!agent?.projectSlug) return '';
    return this.list().find(item => item.id !== agent.id && item.projectSlug === agent.projectSlug && /review/i.test(`${item.name} ${item.purpose || ''}`))?.name || '';
  }
  explainText(agent) { return explainRule({ on: this.store.config().showChanges !== false, reviewer: this.reviewerOf(agent) }); }
  identity(agent) {
    const folder = this.folder(agent);
    const who = agent.projectSlug ? `the specialist agent for the project "${agent.projectSlug}"${folder ? ` at ${folder}` : ''}`
      : `an agent the person made for this: ${agent.purpose}. You are not tied to a code project${folder ? `; you work in the folder ${folder}` : '; you work in your own folder'}. Do what you are for, whatever kind of work it is (writing, research, study, planning, numbers, anything), with the tools you have`;
    return [`You are ${agent.name}, ${who}. You keep one conversation of your own, and you take part in the person's group chats when you are mentioned. Your name is ${agent.name} and nothing else: other names you read in notes, memory, workflow rules or handoffs (like "(2026-11-12, SomeName)") belong to other agents, never to you.`,
      agent.purpose && agent.projectSlug ? `What the project is for: ${agent.purpose}` : '', agent.rules ? `Rules from the person:\n${agent.rules}` : '', agent.unsure?.length ? `Still unsure about: ${agent.unsure.join('; ')}` : '', this.tasksText(agent),
      this.memory.chatStyle(), this.memory.personBrief(), ...(this.desk.linkedOn?.() ? [this.desk.memoryStart(agent.id)] : [this.lessonsText(agent.id), this.desk.notes?.contextText(agent.id) || '']), NOTICE_RULE, this.memory.secondBrainPointer(),
      LEARN_RULE,
      EVIDENCE_RULE, this.explainText(agent),
      this.desk.linkedOn?.() ? '' : this.memory.workflowText(agent.projectSlug), WORKFLOW_RULE,
      `${agent.projectSlug ? `Read your project's memory first: desk_memory("${agent.projectSlug}"). You work in this project the way the person asks: read it, answer, change it, test it and send it out.` : 'You work the way the person asks.'} Always call a task by its English name. Do what the person asks; when widening the scope (sub-tasks, related tasks, other projects) is not clearly what they want, ask first. Use desk_rooms and desk_room_history to read any group chat you are in.`].filter(Boolean).join('\n');
  }
  writeCard(item) {
    const lines = [`# ${item.name}`, '', item.projectSlug ? `- Project: ${item.projectSlug} (\`${item.projectPath}\`)` : `- For: anything the person asks (no code project)${item.projectPath ? ` in \`${item.projectPath}\`` : ''}`, `- Agent: Claude Code${item.model ? ` · ${item.model}` : ''}`,
      `- Created by: ${item.createdBy}${item.cloneOf ? ` · duplicate of ${this.store.get('specialist', item.cloneOf)?.name || 'another agent'}` : ''}`, `- Updated: ${item.updatedAt}`, '',
      item.projectSlug ? '## What this project is for' : '## What this agent is for', '', item.purpose || 'Not recorded yet.', '', '## Rules from the person', '', item.rules || 'None yet.', '',
      '## Still not sure about', '', (item.unsure || []).length ? item.unsure.map(text => `- ${text}`).join('\n') : 'Nothing open.', '', '## Tasks come from', '', this.sourceNames(item).join(', ') || 'Not set yet.', '',
      '## Lessons learned', '', (item.lessons || []).length ? item.lessons.map(lesson => `- ${lesson.text}`).join('\n') : 'None yet.', '',
      '## Read first', '', `- Project memory: \`projects/${item.projectSlug}.md\` (set up, test, run, and the project's own instructions)`, '- The repository\'s own CLAUDE.md and AGENTS.md before changing anything', ''];
    atomic(this.cardFile(item), lines.join('\n'));
  }
}
