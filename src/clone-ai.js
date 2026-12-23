import { AI_PROVIDERS, providerTitle } from './codex.js';
import { effortsFor, modelList, offeredModel } from './choices.js';
import { agentTools } from './agent-tools.js';
import { canonical } from './agents.js';

const MAIN_WINDOWS = ['five_hour', 'seven_day'];

function usedUpUntil(desk, provider, profile) {
  const record = desk.store.get('accounts', 'limited') || {}, key = canonical(profile || ''), until = record.until?.[key] || 0;
  // One folder key can stand for more than one AI (the default folder), so the account it was noted for must be of this AI.
  const limited = until > Date.now() && record.accounts?.[`${provider}:${key}`] !== undefined ? until : 0;
  const windows = desk.store.get('usage', `${provider}:${profile || 'default'}`)?.windows || {};
  return Math.max(limited, ...MAIN_WINDOWS.map(name => windows[name]).filter(item => item && item.used >= 100 && item.resetsAt > Date.now()).map(item => item.resetsAt));
}

// Whether a clone can work on this AI now: { ok } or why not ('not-installed', 'signed-out', 'no-usage' with until).
export async function aiState(desk, provider) {
  const profile = desk.agents.selected(provider), status = await desk.agents.status(provider, profile).catch(() => null);
  if (status?.installed === false) return { ok: false, why: 'not-installed' };
  if (!status?.loggedIn) return { ok: false, why: 'signed-out' };
  const until = usedUpUntil(desk, provider, profile);
  if (until && !await desk.agents.alternative(provider, profile).catch(() => null)) return { ok: false, why: 'no-usage', until };
  return { ok: true };
}
export async function aiStates(desk) {
  return Promise.all(AI_PROVIDERS.map(async provider => ({ provider, ...await aiState(desk, provider) })));
}
export function aiProblem(provider, state) {
  if (state.ok) return '';
  const name = providerTitle(provider);
  if (state.why === 'not-installed') return `${name} is not installed on this computer.`;
  if (state.why === 'no-usage') return `${name} has no usage left until ${new Date(state.until).toISOString().slice(0, 16).replace('T', ' ')} UTC.`;
  return `${name} is not signed in on this computer.`;
}

// The Claude commands, skills and tools of this agent that another AI cannot reach through desk_find.
export function onlyOnClaude(desk, agent) {
  if ((agent.provider || 'claude') !== 'claude') return [];
  const projectPath = desk.specialists.folder(agent) || '';
  try {
    const own = agentTools({ profile: agent.profile || desk.agents.selected('claude') || '', projectPath });
    const shared = new Set([...desk.toolbox.skills(projectPath).map(item => item.name), ...Object.keys(desk.toolbox.servers(projectPath)), 'rex_desk'].map(name => name.toLowerCase()));
    return [...new Set([...own.commands.map(item => `/${item.name}`), ...own.skills.filter(item => !item.notInstalled).map(item => item.name), ...own.mcp.map(item => item.name)].filter(name => !shared.has(name.toLowerCase())))];
  } catch { return []; }
}

export async function pickProblem(desk, pick, own) {
  const problem = pick.provider === own ? '' : aiProblem(pick.provider, await aiState(desk, pick.provider));
  return problem || (pick.model && !offeredModel(desk.store, pick.provider, pick.model) ? `${providerTitle(pick.provider)} does not offer ${pick.model} now.` : '');
}
export function cleanPick(store, pick) {
  const provider = String(pick?.provider || '');
  if (!AI_PROVIDERS.includes(provider)) throw new Error('Choose one of the listed AIs.');
  const model = pick.model ? offeredModel(store, provider, pick.model) : '', effort = String(pick.effort || '');
  if (pick.model && !model) throw new Error(`${providerTitle(provider)} does not offer that model now. Choose another one.`);
  if (effort && !effortsFor(provider).includes(effort)) throw new Error(`Choose ${effortsFor(provider).join(', ')} effort.`);
  return { provider, model, effort };
}
export const pickName = (store, pick) => [modelList(store, pick.provider).find(item => item.id === pick.model)?.label || pick.model || providerTitle(pick.provider), pick.effort].filter(Boolean).join(', ');
