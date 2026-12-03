import { aiProvider } from './codex.js';
import { randomUUID } from 'node:crypto';
import { modelName, thisComputer } from './store.js';
import { modelList, effortsFor } from './choices.js';
import { redactText } from './memory.js';
import { brainOf } from './shadow-clone.js';
import { mkdirSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { findProjectLogo } from './project-logo.js';
import { fileURLToPath } from 'node:url';
// The skills that ship with Rex Desk (skills/ next to src/, also in the desktop app): every agent of every person has them.
export const SKILLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
const skillFile = name => path.join(SKILLS, name, 'SKILL.md');
// The explainer page is rendered with the Node.js Rex Desk runs on (the app's own copy): a computer may have no other.
export const EXPLAIN_RENDER = `"${process.execPath}" "${path.join(SKILLS, 'rex-code-explainer', 'scripts', 'render.mjs')}"`;
// Explaining an idea, a cause or how something works: a picture page in eli5 style, the way the person likes to learn.
export const LOOP_EVERY = [15, 30, 60, 120, 240, 1440];
const LOOP_DEFAULT = { on: true, every: 60, prompt: '', hours: { on: false, start: '08:00', end: '17:00', days: [1, 2, 3, 4, 5] } };
const clock = (value, fallback) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? String(value) : fallback;
// Work hours, like an employee's shift: the loop checks only on these days between start and end (an end before the start runs past midnight).
export const cleanHours = (hours = {}) => ({ on: Boolean(hours.on), start: clock(hours.start, '08:00'), end: clock(hours.end, '17:00'),
  days: [...new Set((Array.isArray(hours.days) ? hours.days : [1, 2, 3, 4, 5]).map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort() });
const minutesOf = value => { const [hour, minute] = String(value).split(':').map(Number); return hour * 60 + minute; };
export function inHours(hours, date = new Date()) {
  if (!hours?.on) return true;
  const start = minutesOf(hours.start), end = minutesOf(hours.end), at = date.getHours() * 60 + date.getMinutes();
  if (start === end) return hours.days.includes(date.getDay());
  if (start < end) return hours.days.includes(date.getDay()) && at >= start && at < end;
  // A night shift: the evening part belongs to today, the early-morning part to the day before.
  return at >= start ? hours.days.includes(date.getDay()) : at < end && hours.days.includes((date.getDay() + 6) % 7);
}
const cleanLoop = loop => ({ ...(loop.hours !== undefined ? { hours: cleanHours(loop.hours) } : {}), ...(loop.on !== undefined ? { on: Boolean(loop.on) } : {}), ...(loop.every !== undefined ? { every: LOOP_EVERY.includes(Number(loop.every)) ? Number(loop.every) : 60 } : {}), ...(loop.prompt !== undefined ? { prompt: String(loop.prompt || '').slice(0, 2000) } : {}) });
// L220: every agent knows how Rex Desk bugs and feature requests reach Orbit.
// Every agent, every provider: tight work and short reports cost fewer tokens and finish sooner. Kept short: it rides on every new chat.
export const LEAN_RULE = 'Work lean: do only what was asked, no extra features. Prove a fix with a programmatic test and run only the tests it affects; no long manual click-through (one visual check at the end, only for a UI change). Keep the task status and step up to date. Report in 2 or 3 plain lines.';
// What a manager puts in every handoff, so the agent taking it needs no back-and-forth.
export const HANDOFF_RULE = 'Every task you hand to another agent states: the one goal, what done looks like (the test that proves it), what is out of scope, and a report back in 2 or 3 plain lines.';
export const REPORT_RULE = `When the person reports a problem with Rex Desk or asks for a Rex Desk feature, or you hit a Rex Desk bug yourself, file it in Orbit with desk_report_to_orbit, in the format of the rex-report-to-orbit skill (${skillFile('rex-report-to-orbit')}). If Orbit is not connected, it tells you the steps to guide the person through, one at a time.`;
export const ELI5_RULE = `When you explain how something works, why something broke or what a choice means (anything longer than a few lines), use the rex-eli5 skill: read ${skillFile('rex-eli5')} and follow it.`;
// After each code change the person gets a page of it to read and OK (Settings, Agents, "Show code changes after each change").
// With a code reviewer on the team the page waits for the reviewer's approval; without one it goes to the person at once.
export function explainRule({ on = true, reviewer = '' } = {}) {
  const how = `use the rex-code-explainer skill: read ${skillFile('rex-code-explainer')} and follow it. Render command (in PowerShell put & first): ${EXPLAIN_RENDER} <spec.json> --out <file.html>`;
  if (!on) return `When the person asks what you changed or to explain code, ${how}`;
  return `After you change code, always ${how}\nThen show the page with desk_show_page and needsOk: true, ${reviewer ? `only once ${reviewer} (the team's code reviewer) has approved the change` : 'right away, asking the person to OK the change'}.`;
}
// Short standing rules every chat agent gets (L62: the start prompt stays small; the long versions were re-sent on every step).
export const NOTICE_RULE = 'Notice what the person likes and dislikes from how they react (corrections, praise, frustration, repeats) and save it with desk_learn_person (pass replaces when it changes an old note); what they say now wins over old notes.';
export const LEARN_RULE = 'When the person corrects you or tells you how they want something done, save one short, general lesson with desk_learn, then follow it. Never save secrets.';
export const WORKFLOW_RULE = 'When the person tells you how work on a project is done (branch, pull request target, testing, sign-in, review, what never to touch) or corrects a step, save it at once as one short rule with desk_learn_workflow (pass replaces when it changes an old rule). Check those rules before asking the person how something is done.';
export const EVIDENCE_RULE = 'Whenever you test something (run the tests, check it in a browser or the app), share the proof with desk_share_evidence: a screenshot or a short screen recording of what you saw, or the test output file, marked passed or failed, with one line on what you tested. It is posted in the chat you are talking in and kept on the task, so the person can check your work without asking.';

const now = () => new Date().toISOString();
const slugOf = name => String(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const atomic = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); const temporary = `${file}.${process.pid}.tmp`; writeFileSync(temporary, text); renameSync(temporary, file); };

// A specialist is the identity of one agent for one project: its name, what it knows, its rules, and which model it uses.
// The identity card is saved in .rexdesk/agents so every other agent can read it. A duplicate shares the project but is its own agent.
// Claude keeps a chat's prompt cache 5 minutes or 1 hour after its last reply. The countdown stops 10 minutes early on the
// hour cache (so 50 minutes) and 1 minute early on the 5-minute one, so a message sent before it ends still finds it warm.
export const warmFor = ttl => ttl >= 3600 ? ttl - 600 : Math.max(0, ttl - 60);
// Until when the chat's prompt cache is still warm, from its last reply ('' when it is cold or never replied).
const warmUntil = run => { const last = run?.lastTokens; if (!last?.at || !last.cacheTtl) return ''; const until = new Date(last.at).getTime() + warmFor(last.cacheTtl) * 1000; return until > Date.now() ? new Date(until).toISOString() : ''; };
export class Specialists {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.memory = desk.memory; }
  // An agent card is shared by every computer, and its folder is the one on the computer that made it. Here the same project
  // is found by its name. A folder that is not on this computer is never used: a drive letter with no disk in it fails with
  // "UNKNOWN: unknown error" instead of "not found", and an agent told to work in F:\studybook went looking for it.
  folder(agent) {
    const stored = agent?.projectPath || '';
    if (!stored || existsSync(stored)) return stored;
    const slug = String(agent.projectSlug || '').toLowerCase(), project = slug ? this.memory.list().find(item => item.slug === slug) : null;
    return project?.path && existsSync(project.path) ? project.path : '';
  }
  // The same for a project's repository settings (Settings, Projects is shared too).
  repository(repositoryId, folder) {
    const repositories = this.store.config().repositories, same = item => folder && path.resolve(item.path).toLowerCase() === path.resolve(folder).toLowerCase();
    const byId = repositories.find(item => item.id === repositoryId);
    if (byId?.path && existsSync(byId.path)) return byId;
    return repositories.find(same) || (byId && folder ? { ...byId, path: folder } : null);
  }

  list() { return this.store.list('specialist').filter(item => item.kind !== 'main').sort((left, right) => left.name.localeCompare(right.name) || Number(Boolean(left.shadowOf)) - Number(Boolean(right.shadowOf))); }
  // The main agent as a room member. Its session is the main agent's run, so it answers in rooms with everything it knows.
  ensureMain() {
    const existing = this.store.get('specialist', 'main');
    // The main agent is called Rex Agent (@rex); a record saved under its old name is renamed once.
    if (existing && existing.name === 'Main agent') { const renamed = { ...existing, name: 'Rex Agent', slug: 'rex' }; this.store.put('specialist', 'main', renamed); for (const run of this.store.list('run').filter(item => item.title === 'Main agent')) this.store.put('run', run.id, { ...run, title: 'Rex Agent' }); return renamed; }
    if (existing) return existing;
    const item = { id: 'main', kind: 'main', name: 'Rex Agent', slug: 'rex', projectSlug: 'all projects', projectPath: '', repositoryId: '', purpose: 'Knows every project and agent, and helps the person decide who does what.', rules: '', unsure: [], provider: this.store.config().provider, model: '', createdBy: 'Rex Desk', cloneOf: '', runId: '', roomSeen: {}, createdAt: now(), updatedAt: now() };
    this.store.put('specialist', 'main', item); return item;
  }
  get(id) { const item = this.store.get('specialist', id); if (!item) throw new Error('Specialist not found.'); return item; }
  cardFile(item) { return this.memory.file('agents', `${item.slug}.md`); }

  // The agent's own effort (L64): empty means the chat's pick, else one of the AI's efforts.
  cleanEffort(value, provider = 'claude') { const text = String(value || '').trim().toLowerCase(); if (!text) return ''; if (!effortsFor(provider).includes(text)) throw new Error(`Choose ${effortsFor(provider).join(', ')} effort.`); return text; }
  // The model must be one of the listed ones. A value typed by hand in an older version ("Opus 5.5") is turned into the listed id, or dropped.
  cleanModel(value, { strict = false, provider = 'claude' } = {}) {
    const text = String(value || '').trim();
    if (!text) return '';
    const list = modelList(this.store, provider), id = modelName(provider, text);
    if (list.some(item => item.id === text)) return text;
    if (list.some(item => item.id === id)) return id;
    const byName = list.find(item => item.label.toLowerCase() === text.toLowerCase()); if (byName) return byName.id;
    // A full model id (claude-haiku-5-5) where the signed-in Claude Code lists that model by its short name (haiku, "Haiku 5.5"):
    // the same model, so it is kept instead of falling back to the default (L199: clones ran on the default model).
    const full = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(text.toLowerCase());
    const sameModel = full && list.find(item => item.label.toLowerCase() === `${full[1]} ${full[2]}.${full[3]}`); if (sameModel) return sameModel.id;
    // A short name like "sonnet" or "opus" picks the first listed model of that family, the same for every agent (L63).
    const word = text.toLowerCase(), family = /^[a-z]+$/.test(word) && list.find(item => item.id.toLowerCase().includes(word) || item.label.toLowerCase().includes(word));
    if (family) return family.id;
    if (provider !== 'claude' && !list.length) return text;
    if (strict) throw new Error('Choose a model from the list.');
    return '';
  }
  // A saved model that the current list does not have is set back to the default, so an agent never fails to start on it.
  normalizeModels() {
    for (const agent of this.store.list('specialist')) {
      const model = this.cleanModel(agent.model, { provider: agent.provider }), fixed = model !== (agent.model || '') ? { ...agent, model } : agent;
      if (fixed !== agent) this.store.put('specialist', agent.id, fixed);
      // A chat made before its card's model was set kept the old one (L68): the card's model wins.
      this.syncRuns(fixed);
    }
  }
  // The agent's own chats (personal and group) run on the model on its card. A chat keeps the model it was made with and every
  // turn uses it, so a model changed on the card later never reached a chat that already existed (L68: card Sonnet, chat Opus).
  // cardModel is the card's model the chat last followed: a chat whose model is still that one follows the card, Default
  // included; a model the person picked in the chat itself (modelPicked, set when the message carried it) stays. A chat from
  // before cardModel existed takes the card's model once, when the card has one.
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

  // Avatars: one of the 128 pictures in public/avatars.js ("a:<number>"), or a small picture the person uploaded (a data URL).
  static AVATARS = 128;
  cleanAvatar(value) {
    const text = String(value || '');
    if (!text) return '';
    const preset = /^a:(\d{1,3})$/.exec(text);
    if (preset && Number(preset[1]) < Specialists.AVATARS) return text;
    // A project's SVG logo too (shown through an image, where an SVG cannot run anything).
    if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(text) && text.length <= 82000) return text;
    throw new Error('Pick one of the avatars, or a PNG, JPEG or WebP picture under 60 KB.');
  }
  // A cover picture for the profile page: a small JPEG, PNG or WebP data URL, or empty for the generated cover.
  cleanCover(value) {
    const text = String(value || '');
    if (!text) return '';
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(text) && text.length <= 260000) return text;
    throw new Error('Pick a PNG, JPEG or WebP picture under 190 KB.');
  }
  // The lowest avatar no agent of this person has yet, so no two agents look the same (after 128, they repeat).
  nextAvatar(except = '') {
    const used = new Set(this.list().filter(item => item.id !== except).map(item => item.avatar).filter(Boolean));
    for (let index = 0; index < Specialists.AVATARS; index++) if (!used.has(`a:${index}`)) return `a:${index}`;
    return `a:${Math.floor(Math.random() * Specialists.AVATARS)}`;
  }
  // A new agent's avatar: its project's own logo when the project has one (see project-logo.js), else the next robot.
  firstAvatar(projectPath, except = '') {
    try { const logo = findProjectLogo(projectPath); if (logo) return this.cleanAvatar(logo.dataUrl); } catch { /* no usable logo */ }
    return this.nextAvatar(except);
  }
  // Agents from before avatars get one each, oldest first. Only this computer's own agents: another computer gives its own.
  ensureAvatars(nodeId = '') {
    for (const item of this.list().filter(agent => !agent.avatar && (!agent.node || !nodeId || agent.node === nodeId)).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))))
      this.store.put('specialist', item.id, { ...this.store.get('specialist', item.id), avatar: this.firstAvatar(item.projectPath, item.id) });
  }

  // The project must be one Rex Desk has in memory, so the specialist starts from what is already known about it.
  // An agent can also be for anything else the person wants (writing, research, study, planning): it has no project, only a
  // purpose, and works in its own folder (or in a folder the person names).
  create({ name, projectSlug, purpose = '', rules = '', unsure = [], provider, model = '', by = 'you', cloneOf = '', folder = '' }) {
    const general = !String(projectSlug || '').trim();
    const project = general ? { slug: '', path: this.generalFolder(folder), purpose: '' } : this.memory.list().find(item => item.slug === String(projectSlug || '').toLowerCase());
    if (!project) throw new Error(`No project "${projectSlug}" in memory. Scan this computer first, then pick one of the projects.`);
    if (general && !String(purpose || '').trim()) throw new Error('Say what this agent is for.');
    const { name: clean, slug } = this.checkName(name);
    const repository = general ? null : this.store.config().repositories.find(item => path.resolve(item.path).toLowerCase() === path.resolve(project.path).toLowerCase());
    const item = { id: randomUUID(), name: clean, slug, projectSlug: project.slug, projectPath: project.path, repositoryId: repository?.id || '', purpose: String(purpose || '').trim().slice(0, 400) || project.purpose || '',
      rules: String(rules).slice(0, 4000), unsure: [].concat(unsure).map(text => String(text).trim().slice(0, 300)).filter(Boolean).slice(0, 12),
      provider: aiProvider(provider || this.store.config().provider), model: this.cleanModel(model, { strict: true, provider: provider || this.store.config().provider }), createdBy: String(by).slice(0, 40), cloneOf, ...(general ? { general: true } : {}), runId: '', roomSeen: {}, loop: { ...LOOP_DEFAULT }, avatar: this.firstAvatar(project.path), createdAt: now(), updatedAt: now() };
    this.store.put('specialist', item.id, item); this.writeCard(item); return this.desk.projectRules?.inherit(this.store.get('specialist', item.id)) || item;
  }
  // The folder a no-project agent may be given: it must be a real folder on this computer. Empty means its own home folder.
  generalFolder(folder) {
    const text = String(folder || '').trim(); if (!text) return '';
    if (!path.isAbsolute(text) || !existsSync(text)) throw new Error('Give the full path of a folder that is on this computer, or leave it out.');
    return path.resolve(text);
  }
  update(id, { rules, unsure, provider, model, effort, taskSources, profile, loop, avatar, cover }) {
    const item = this.get(id);
    const selectedProvider = aiProvider(provider || item.provider || 'claude');
    const updated = { ...item, provider: selectedProvider, ...(selectedProvider !== item.provider ? { model: '', profile: '' } : {}), ...(rules !== undefined ? { rules: String(rules).slice(0, 4000) } : {}), ...(unsure !== undefined ? { unsure: [].concat(unsure).map(text => String(text).trim().slice(0, 300)).filter(Boolean).slice(0, 12) } : {}),
      ...(model !== undefined ? { model: this.cleanModel(model, { strict: true, provider: selectedProvider }) } : {}), ...(effort !== undefined ? { effort: this.cleanEffort(effort, selectedProvider) } : {}), ...(taskSources !== undefined ? { taskSources: this.cleanSources(taskSources) } : {}), ...(profile !== undefined ? { profile: String(profile || '').slice(0, 500) } : {}), ...(loop !== undefined ? { loop: { ...this.loopOf(item), ...cleanLoop(loop) } } : {}), ...(cover !== undefined ? { cover: this.cleanCover(cover) } : {}), ...(avatar !== undefined ? { avatar: this.cleanAvatar(avatar) || this.nextAvatar(id) } : {}), updatedAt: now() };
    this.store.put('specialist', id, updated); this.writeCard(updated);
    if ((updated.model || '') !== (item.model || '') || updated.provider !== item.provider) this.syncRuns(updated);
    // Its Shadow Clones (L199) follow the agent's AI, model and effort from their next turn.
    for (const clone of this.store.list('specialist').filter(other => other.shadowOf === id)) {
      if (clone.provider === updated.provider && (clone.model || '') === (updated.model || '') && (clone.effort || '') === (updated.effort || '') && (clone.profile || '') === (updated.profile || '')) continue;
      const next = { ...clone, provider: updated.provider, model: updated.model || '', effort: updated.effort || '', profile: updated.profile || '' };
      this.store.put('specialist', clone.id, next); this.syncRuns(next);
    }
    // Moved to another account or AI: its chats waiting on a usage limit try again now.
    if ((updated.profile || '') !== (item.profile || '') || updated.provider !== item.provider) void this.desk.accountChanged?.(updated.provider, id)?.catch?.(() => {});
    return updated;
  }
  // The manager mark: this agent may set the task order (task graph). Not part of update(), so no agent sets it through the
  // agent tools; only the person (dashboard) or Rex Agent on the person's word (desk_update_agent). Rex Agent is always one.
  setManager(id, on) {
    const item = this.get(id);
    if (item.kind === 'main') return item;
    const updated = { ...item, manager: Boolean(on), updatedAt: now() };
    this.store.put('specialist', id, updated); return updated;
  }
  // Renaming moves the card too; the run history and the project stay as they are.
  rename(id, name) {
    const item = this.get(id), { name: clean, slug } = this.checkName(name, id);
    if (slug !== item.slug) rmSync(this.cardFile(item), { force: true });
    const updated = { ...item, name: clean, slug, updatedAt: now() };
    this.store.put('specialist', id, updated); this.writeCard(updated); return updated;
  }
  // A duplicate has the same project, rules and notes, a new name, and no conversation of its own yet: it starts fresh from the card.
  duplicate(id, name) {
    const item = this.get(id);
    return this.create({ name, projectSlug: item.projectSlug, rules: item.rules, unsure: item.unsure, provider: item.provider, model: item.model, by: 'you', cloneOf: item.id });
  }
  remove(id) {
    const item = this.get(id);
    if (this.store.list('run').some(run => run.specialistId === id && ['starting', 'running', 'waiting', 'queued', 'verifying'].includes(run.state))) throw new Error('This agent is working. Stop its run first.');
    rmSync(this.cardFile(item), { force: true }); this.desk.notes?.remove(id); this.store.delete('specialist', id); return { removed: true };
  }

  // A run an agent did (a task run, or the chat of another agent on the same project) becomes this agent's personal chat,
  // so the person sees that work when they click the agent and keeps talking there. The old personal chat stays under Earlier chats.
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
  // What the agent is doing right now, for the chat: working on a task, answering a message, waiting for the person, or idle.
  status(agent) {
    if (this.desk.peers?.isRemote(agent)) return this.desk.peers.statusOf(agent);
    if (agent.kind === 'main') {
      const run = this.store.list('run').filter(item => item.role === 'coordinator' && (item.main ? item.computer === thisComputer() : item.roomAgent === 'main')).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0];
      if (run?.state === 'waiting') return { state: 'waiting', label: 'Needs you', runId: run.id };
      if (run && ['starting', 'running', 'queued', 'verifying'].includes(run.state)) return { state: 'replying', label: 'Working…', runId: run.id };
      return { state: 'idle', label: 'Asleep', runId: run?.id || '', warmUntil: warmUntil(run), warmTtl: warmFor(run?.lastTokens?.cacheTtl || 0) };
    }
    const working = ['starting', 'running', 'queued', 'verifying'], runs = this.store.list('run').filter(run => run.specialistId === agent.id);
    const task = runs.find(run => run.role === 'worker' && [...working, 'waiting'].includes(run.state));
    if (task) {
      const record = this.store.get('task', task.taskId) || {};
      return task.state === 'waiting' ? { state: 'waiting', label: 'Needs you', taskId: task.taskId, runId: task.id }
        : { state: 'busy', label: `Working on #${record.taskNumber || record.externalId || ''} ${record.titleEn || record.title || ''}`.replace(/\s+/g, ' ').trim(), taskId: task.taskId, runId: task.id };
    }
    const sessions = runs.filter(run => run.role === 'specialist' || run.id === agent.runId), personal = sessions.find(run => run.id === agent.runId) || sessions.find(run => !run.roomAgent);
    const waiting = sessions.find(run => run.state === 'waiting'), active = sessions.find(run => working.includes(run.state));
    if (waiting) return { state: 'waiting', label: 'Needs you', runId: waiting.id };
    if (active) return { state: 'replying', label: active.roomAgent ? 'Replying in a room…' : 'Replying…', runId: active.id };
    return { state: 'idle', label: 'Asleep', runId: personal?.id || sessions[0]?.id || '', warmUntil: warmUntil(personal || sessions[0]), warmTtl: warmFor((personal || sessions[0])?.lastTokens?.cacheTtl || 0) };
  }
  // Lessons the agent learned from the person's corrections. Kept on the agent (newest last, at most 30) and given to it with every turn.
  // A lesson a Shadow Clone learns is its original's at once, so every clone has it on its next turn (one brain, L199). All
  // writes go through this one process and are synchronous, so two clones saving at the same moment never overwrite each other.
  learn(agentId, text, by = 'agent') {
    agentId = brainOf(this.store, agentId);
    if (agentId === 'main') this.ensureMain();
    const agent = this.get(agentId), lesson = redactText(String(text || '').replace(/\s+/g, ' ').trim()).slice(0, 300);
    if (!lesson) throw new Error('Write the lesson first.');
    const lessons = (agent.lessons || []).filter(item => item.text.toLowerCase() !== lesson.toLowerCase());
    const updated = { ...agent, lessons: [...lessons, { text: lesson, at: now(), by: String(by).slice(0, 40) }].slice(-30), updatedAt: now() };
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
    return lessons.length ? `Lessons you learned from the person (follow them):\n${lessons.map(item => `- ${item.text}`).join('\n')}` : '';
  }
  // The agent's own folder. It is named by id, so renaming the agent never loses its session.
  homeDirectory(agent) { return this.memory.file('agents', 'home', agent.id); }
  // Where an agent's tasks come from: "local" (Rex Desk tasks) and/or connected trackers by id. Names are accepted too.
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
  // Each agent's own loop: every so often it looks at its own tasks and starts work, following its project's workflow.
  loopOf(agent) { const loop = { ...LOOP_DEFAULT, ...(agent?.loop || {}) }; return { ...loop, hours: cleanHours({ ...LOOP_DEFAULT.hours, ...(loop.hours || {}) }) }; }
  // The tasks that are this agent's to look at: from the sources chosen for its project, Rex Desk tasks given to it or to nobody on its project, never done ones.
  ownTasks(agent) {
    const sources = agent.taskSources || [];
    return this.store.list('task').filter(task => !task.demo && (task.active || task.local) && task.status !== 'done')
      .filter(task => task.local ? sources.includes('local') && (task.assignee === agent.id || (!task.assignee && (!task.projectSlug || task.projectSlug === agent.projectSlug))) : sources.includes(task.sourceId));
  }
  // The code reviewer on this agent's team: another agent of the same project whose name or purpose says it reviews code.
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
      this.memory.chatStyle(), this.memory.personBrief(), this.lessonsText(agent.id), this.desk.notes?.contextText(agent.id) || '', NOTICE_RULE, this.memory.secondBrainPointer(),
      LEARN_RULE,
      EVIDENCE_RULE, this.explainText(agent),
      this.memory.workflowText(agent.projectSlug), WORKFLOW_RULE,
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
