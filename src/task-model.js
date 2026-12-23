import { randomUUID } from 'node:crypto';
import { effortsFor, listedModels, modelList } from './choices.js';
import { providerTitle } from './codex.js';

const now = () => new Date().toISOString();
const LEVELS = ['fast', 'standard', 'strong'], LOG = 20;
export const KINDS = {
  simple: { level: 'fast', effort: 'low', why: 'a simple job with a clear pattern' },
  bulk: { level: 'fast', effort: 'medium', why: 'many small edits from examples' },
  build: { level: 'standard', effort: 'medium', why: 'a clear plan to build' },
  unclear: { level: 'strong', effort: 'high', why: 'the cause or the plan is not clear yet' },
  risky: { level: 'strong', effort: 'high', why: 'security, money or data is at risk' },
  review: { level: 'strong', effort: 'high', why: 'a review needs a model at least as strong as the builder' },
};
// Only kinds that ask for more care are read from the words of a task; a cheaper model is a choice the manager makes.
export function kindFrom(text) {
  const words = String(text || '').toLowerCase();
  if (/\b(security|vulnerab\w*|payments?|billing|refund logic|password|encrypt\w*|data loss|delete (the )?data|migrat\w+)\b/.test(words)) return 'risky';
  if (/\b(code review|review (the|this|pr|pull)|security review)\b/.test(words)) return 'review';
  if (/\b(root cause|find (out )?why|investigate|unknown cause|make a plan|write a plan)\b/.test(words)) return 'unclear';
  return '';
}

// How strong a model is, read from what its own AI says about it, so a new model finds its place by itself.
export function levelOf(item) {
  const said = `${item?.hint || ''} ${item?.label || ''}`.toLowerCase();
  if (/\b(fast(est)?|quick(est)?|simpler|easier|affordable|cheap(est)?|lightweight|mini|nano|lite|flash)\b/.test(said)) return 'fast';
  if (/\b(most capable|most powerful|most intelligent|complex|hardest|frontier|flagship|deepest|advanced|pro)\b/.test(said)) return 'strong';
  if (/\b(everyday|balanced|daily|routine|efficient|most tasks|general|best for coding)\b/.test(said)) return 'standard';
  return '';
}
const usedUp = (store, provider, profile, item) => {
  const windows = store.get('usage', `${provider}:${profile || 'default'}`)?.windows || {}, words = String(item.label || item.id).toLowerCase().split(/[^a-z]+/).filter(word => word.length > 2);
  return Object.entries(windows).some(([key, value]) => key.startsWith('seven_day_') && value?.used >= 100 && value.resetsAt > Date.now() && key.slice(10).split('_').some(word => words.includes(word)));
};
export function modelAt(store, provider, level, profile = '') {
  return listedModels(store, provider).find(item => item.id !== 'default' && !item.disabled && levelOf(item) === level && !usedUp(store, provider, profile, item)) || null;
}

// How often this task just failed for the same reason. Each time after the second goes one step stronger; after two steps it stops.
export function stepsUp(tasks, record) {
  const alike = item => record.deskTaskId ? item.deskTaskId === record.deskTaskId : !item.deskTaskId && item.workerId === record.workerId && item.title === record.title;
  const ended = tasks.filter(item => alike(item) && item.id !== record.id && ['done', 'failed', 'stalled'].includes(item.state)).sort((a, b) => String(b.endedAt).localeCompare(String(a.endedAt)));
  const reason = item => String(item.answer || '').toLowerCase().replace(/[\d\s]+/g, ' ').trim().slice(0, 120);
  let same = 0; for (const item of ended) { if (item.state === 'done' || reason(item) !== reason(ended[0])) break; same += 1; }
  return Math.max(0, same - 1);
}

const nameOf = (store, provider, model) => modelList(store, provider).find(item => item.id === model)?.label || model || 'the default model';
const setUp = ({ provider, model, effort }) => ({ provider: provider || 'claude', model: model || '', effort: effort || '' });

// The words an AI is called by, so a move the person just asked for is not asked again.
const CALLED = { claude: ['claude', 'anthropic'], codex: ['codex', 'gpt', 'openai', 'chatgpt'], gemini: ['gemini', 'google', 'antigravity'], openrouter: ['openrouter'] };
const BY_AGENT = /^(message from|task \w+ from|scheduled message (?!from the person))/i;
export function personAsked(desk, runId, { provider = '', model = '' } = {}) {
  const run = runId ? desk.store.get('run', runId) : null; if (!run) return false;
  const names = [...(CALLED[provider] || []), ...String(model).toLowerCase().split(/[^\p{L}]+/u).filter(word => word.length > 2)];
  return desk.recentAsks(run).filter(text => !BY_AGENT.test(text.trim())).some(text => names.some(name => text.toLowerCase().includes(name)));
}

export class TaskModels {
  constructor(desk) { this.desk = desk; this.store = desk.store; }
  agent(id) { return this.store.get('specialist', id); }

  // The AI for one task: the person's Always, then what the manager named, then the kind of task. null: the agent's own.
  choose(agent, record) {
    const ai = record.ai; if (!ai || agent.keepModel || agent.shadowOf || agent.kind === 'main') return null;
    const provider = agent.provider || 'claude', own = setUp(agent), efforts = effortsFor(provider), configured = own.model || this.store.config().models?.[provider] || '';
    if (configured.startsWith('local:')) return null;
    const steps = stepsUp(this.store.list('team-task'), record), kind = KINDS[ai.kind];
    const current = modelList(this.store, provider).find(item => item.id === (configured || 'default'));
    let model = ai.model || '', effort = ai.effort || '', why = ai.why || '';
    if (steps) {
      const base = LEVELS.indexOf(levelOf(model ? modelList(this.store, provider).find(item => item.id === model) : current) || (kind?.level ?? 'standard')), level = Math.min(2, base + steps);
      const found = !model && levelOf(current) === LEVELS[level] ? { id: own.model } : modelAt(this.store, provider, LEVELS[level], agent.profile); if (!found) return null;
      model = found.id; effort = efforts[Math.min(efforts.length - 1, efforts.indexOf('high') + Math.max(0, base + steps - 2))]; why = 'it failed twice for the same reason';
    } else if (!model && kind) {
      const found = levelOf(current) === kind.level ? { id: own.model } : modelAt(this.store, provider, kind.level, agent.profile);
      why ||= kind.why; effort ||= kind.level === 'strong' && efforts.indexOf(own.effort) > efforts.indexOf(kind.effort) ? own.effort : kind.effort;
      if (!found && !ai.effort) return null;
      model = found?.id || own.model;
    }
    if (!model && !effort) return null;
    const pick = { provider, model: model || own.model, effort: efforts.includes(effort) ? effort : own.effort, why };
    return pick.model === own.model && pick.effort === own.effort ? null : pick;
  }

  begin(agentId, record) {
    const agent = this.agent(agentId); if (!agent || agent.taskAi) return null;
    if (this.log(agent).some(entry => entry.task === record.id && entry.ended === 'undone')) return null;
    const pick = this.choose(agent, record); if (!pick) return null;
    const run = agent.runId ? this.store.get('run', agent.runId) : null, told = this.log(agent).find(entry => entry.task === record.id), id = told?.id || randomUUID();
    const before = run ? { model: run.model, cardModel: run.cardModel, modelPicked: run.modelPicked, effort: run.effort } : { model: agent.model || '', cardModel: agent.model || '' };
    const entry = { id, kind: 'task', at: now(), by: record.ai.by || '', from: setUp(agent), to: setUp(pick), why: pick.why || '', task: record.id, title: record.title || '', ended: '' };
    this.store.put('specialist', agentId, { ...agent, taskAi: { ...setUp(pick), id, task: record.id, before }, aiLog: [entry, ...this.log(agent).filter(item => item.id !== id)].slice(0, LOG) });
    if (run) this.store.put('run', run.id, { ...run, model: pick.model, cardModel: pick.model, modelPicked: undefined, effort: pick.effort || run.effort, modelFallback: undefined });
    if (!told) this.pending = { ...this.pending, [agentId]: entry };
    return entry;
  }
  // The chat may be made by the task's own first turn, so its line is written once that chat is there.
  say(agentId) {
    const entry = this.pending?.[agentId]; if (!entry) return;
    delete this.pending[agentId]; this.line(agentId, entry);
  }
  line(agentId, entry) {
    const runId = this.agent(agentId)?.runId; if (!runId || !this.store.get('run', runId)) return;
    const model = nameOf(this.store, entry.to.provider, entry.to.model);
    this.store.event(runId, 'ai-pick', { pick: entry.id, agentId, by: entry.by, model, effort: entry.to.effort, why: entry.why, scope: entry.kind, title: entry.title, text: `${entry.by || 'Rex Desk'} set ${model}${entry.to.effort ? `, ${entry.to.effort} effort` : ''}${entry.kind === 'task' ? ' for this task' : ''}${entry.why ? `: ${entry.why}` : ''}.` }, true);
  }
  log(agent) { return agent?.aiLog || []; }
  mark(agentId, id, ended) { const agent = this.agent(agentId); if (agent) this.store.put('specialist', agentId, { ...agent, aiLog: this.log(agent).map(entry => entry.id === id ? { ...entry, ended } : entry) }); }

  // The task is over (or its pick was undone): the chat goes back to what it ran on before. A model the person picked meanwhile stays.
  end(agentId, { task = '', how = 'done', quiet = false } = {}) {
    const agent = this.agent(agentId), pick = agent?.taskAi; if (!pick || (task && pick.task !== task)) return false;
    const { taskAi: _over, ...rest } = agent; this.store.put('specialist', agentId, rest); this.mark(agentId, pick.id, how);
    const run = agent.runId ? this.store.get('run', agent.runId) : null;
    if (run && (run.model || '') === pick.model && how !== 'person') {
      this.store.put('run', run.id, { ...run, model: pick.before.model, cardModel: pick.before.cardModel, modelPicked: pick.before.modelPicked, effort: pick.before.effort, modelFallback: undefined });
      this.desk.specialists.syncRuns(this.agent(agentId));
      if (!quiet) { const back = nameOf(this.store, agent.provider, this.store.get('run', run.id).model || this.store.config().models?.[agent.provider || 'claude'] || ''); this.store.event(run.id, 'ai-back', { agentId, model: back, text: `Back to ${back}.` }, true); }
    }
    return true;
  }
  // A model the person picks in the chat ends the task's pick: theirs always wins.
  personPicked(runId, model) {
    const run = model && this.store.get('run', runId), agent = run?.specialistId && !run.roomOf ? this.agent(run.specialistId) : null;
    if (agent?.taskAi && agent.runId === runId && model !== agent.taskAi.model) this.end(agent.id, { how: 'person', quiet: true });
  }

  changed(agentId, before, { by = '', why = '' } = {}) {
    const agent = this.agent(agentId), entry = { id: randomUUID(), kind: 'card', at: now(), by, from: setUp(before), to: setUp(agent), why, task: '', title: '', ended: '' };
    if (JSON.stringify(entry.from) === JSON.stringify(entry.to)) return null;
    this.store.put('specialist', agentId, { ...agent, aiLog: [entry, ...this.log(agent)].slice(0, LOG) }); this.line(agentId, entry); return entry;
  }
  // Another AI keeps its own history and account, so the person says yes first unless they just asked for it.
  askMove(runId, agent, { changes, wanted = null, by = '', why = '' }) {
    const from = providerTitle(agent.provider || 'claude'), to = providerTitle(changes.provider), model = wanted?.name || nameOf(this.store, changes.provider, changes.model);
    const same = this.store.list('interaction').find(item => item.state === 'pending' && item.aiMoveOk?.agentId === agent.id);
    if (same) throw new Error(`The person is already asked about another AI for ${agent.name}. Wait for that answer.`);
    this.desk.beginAsk(runId, { kind: 'approval', method: 'ai-move', title: `Move ${agent.name} from ${from} to ${to}?`, request: { input: [`It would run on ${model}. It starts fresh there and first reads a summary of its chat.`, why && `Why: ${why}`].filter(Boolean).join('\n') }, aiMoveOk: { agentId: agent.id, changes, wanted, by, why } }, { parked: true });
    return `asked the person if ${agent.name} may move to ${to}; nothing moved yet, and it moves by itself on their yes`;
  }
  moved(interaction) {
    const { agentId, changes, wanted, by, why } = interaction.aiMoveOk, before = this.agent(agentId); if (!before) throw new Error('That agent is gone.');
    this.desk.specialists.update(agentId, changes); this.desk.specialists.want(agentId, wanted || null);
    this.changed(agentId, before, { by: `${by}, with your OK`, why });
  }
  undo(agentId, id) {
    const agent = this.agent(agentId), entry = this.log(agent).find(item => item.id === id);
    if (!entry || entry.ended) throw new Error('This change is over already, so there is nothing to undo.');
    if (entry.kind === 'task') { if (!this.end(agentId, { task: entry.task, how: 'undone' })) throw new Error('This change is over already, so there is nothing to undo.'); return { undone: true }; }
    if (JSON.stringify(setUp(agent)) !== JSON.stringify(entry.to)) throw new Error('Something changed after this, so it was not undone. Pick the model on the profile.');
    this.desk.specialists.update(agentId, entry.from); this.mark(agentId, id, 'undone');
    const back = nameOf(this.store, entry.from.provider, entry.from.model); if (agent.runId && this.store.get('run', agent.runId)) this.store.event(agent.runId, 'ai-back', { agentId, model: back, text: `Back to ${back}.` }, true);
    return { undone: true };
  }
}
