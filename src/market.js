// Market: one list of what agents can use on this computer (skills, commands, MCP servers) and the connectors, with a switch
// per agent. Everything is on by default; an agent's record keeps only what is switched off (toolsOff: ["skill:x", "mcp:y"]),
// and that list is filtered out of its start prompt, its / menu, desk_find and desk_run, and (for MCP) its Claude Code session.
import { readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { agentTools } from './agent-tools.js';
import { HOOK_EVENTS } from './toolbox.js';
import { connections, connector } from './connectors.js';
import { loadCatalog } from './connector-catalog.js';
import { ORBIT_URL } from './orbit.js';

export const TOOL_KINDS = ['skill', 'command', 'mcp'];
export const toolKey = (kind, name) => `${kind}:${name}`;

// The agent behind a run: a specialist, the room agent it speaks for, or Rex Agent.
export const runAgentId = run => run ? run.specialistId || run.roomAgent || (run.main || run.role === 'coordinator' ? 'main' : '') : '';

// Where each item is on (L434): absent means all teams; a team slug means only the agents of that team. A team is the agents
// that work on one project. Kept in this computer's settings, like the items themselves.
export const itemTeams = store => Object.fromEntries(store.list('marketteam').filter(item => item?.key && item.team).map(item => [item.key, item.team]));
export const teamOf = (store, agentId) => String((agentId && store.get('specialist', agentId)?.projectSlug) || '').toLowerCase();

// What is off for one agent: what it switched off itself, and every item kept for another team.
export function toolsOff(store, agentId) {
  const record = agentId ? store.get('specialist', agentId) : null;
  const off = new Set(Array.isArray(record?.toolsOff) ? record.toolsOff.map(String) : []);
  const team = teamOf(store, agentId);
  for (const [key, only] of Object.entries(itemTeams(store))) if (only && only !== team) off.add(key);
  return off;
}

// "All teams" ('') or "Only <team>" for one item. Rex Desk itself is always on everywhere.
export function setItemTeam(store, key, team = '') {
  const [kind, ...rest] = String(key || '').split(':');
  if (!TOOL_KINDS.includes(kind) || !rest.join(':')) throw new Error('Unknown tool.');
  if (key === 'mcp:rex_desk') throw new Error('Rex Desk itself is always on.');
  const slug = String(team || '').trim().toLowerCase();
  if (slug && !/^[\w.-]{1,80}$/.test(slug)) throw new Error('Unknown team.');
  if (slug) store.put('marketteam', key, { key, team: slug }); else store.delete('marketteam', key);
  const teams = itemTeams(store);
  return teams;
}

// Hooks kept for one team (L434) are not in Claude Code's shared settings file: each of that team's Claude Code sessions gets them.
export const teamHookList = store => store.list('teamhook').filter(hook => hook?.event && hook.command && hook.team);
export function hooksForAgent(store, agentId) {
  const team = teamOf(store, agentId), out = {};
  if (!team) return null;
  for (const hook of teamHookList(store).filter(item => item.team === team)) (out[hook.event] ||= []).push({ ...(hook.matcher ? { matcher: hook.matcher } : {}), hooks: [{ type: 'command', command: hook.command }] });
  return Object.keys(out).length ? out : null;
}

// A hook moves between Claude Code's shared settings file (all teams) and Rex Desk's own list for one team.
export function setHookTeam(desk, id, team = '') {
  const store = desk.store, slug = String(team || '').trim().toLowerCase(), ref = String(id || '');
  if (slug && !/^[\w.-]{1,80}$/.test(slug)) throw new Error('Unknown team.');
  if (ref.startsWith('team:')) {
    const record = store.get('teamhook', ref.slice(5)); if (!record) throw new Error('That hook is gone. Open Market again.');
    if (slug) { store.put('teamhook', record.id, { ...record, team: slug }); return { moved: slug }; }
    desk.toolbox.addHook({ event: record.event, matcher: record.matcher || '', command: record.command }); store.delete('teamhook', record.id); return { moved: '' };
  }
  if (!slug) return { moved: '' };
  const hook = (desk.toolbox.listHooks?.() || []).find(item => item.id === ref); if (!hook) throw new Error('The hooks changed since this list was shown. Open Market again.');
  if (!hook.full) throw new Error('Only a hook that runs a command can be kept for one team.');
  desk.toolbox.removeHook(ref);
  const key = randomUUID(); store.put('teamhook', key, { id: key, event: hook.event, matcher: hook.matcher || '', command: hook.full, team: slug });
  return { moved: slug };
}
export function removeTeamHook(store, id) { const key = String(id || '').replace(/^team:/, ''); if (!store.get('teamhook', key)) throw new Error('No such hook.'); store.delete('teamhook', key); return { removed: key }; }

// A new hook for one team goes straight to that team's list, never into the shared settings file.
export const HOOK_EVENTS_OK = HOOK_EVENTS;
export function addTeamHook(store, { event, matcher = '', command, team }) {
  if (!HOOK_EVENTS.includes(event)) throw new Error('Pick when the hook runs.');
  const line = String(command || '').trim(), slug = String(team || '').trim().toLowerCase();
  if (!line) throw new Error('Give the command the hook runs.');
  if (!/^[\w.-]{1,80}$/.test(slug)) throw new Error('Unknown team.');
  const key = randomUUID(); store.put('teamhook', key, { id: key, event, matcher: String(matcher || '').trim(), command: line, team: slug });
  return { added: event };
}
// After an install for one team: every item it added is kept for that team.
export function placeInstalled(store, what, result, team) {
  const slug = String(team || '').trim().toLowerCase(); if (!slug || !result) return [];
  const keys = what === 'install' && result.kind === 'skill' ? (result.skills || []).map(name => toolKey('skill', name))
    : what === 'install' ? (result.check || []).filter(item => item.ok !== false || item.tools).map(item => toolKey('mcp', item.name))
    : what === 'add-skill-file' ? [toolKey('skill', result.added)] : what === 'add-command' ? [toolKey('command', String(result.added || '').replace(/^\//, ''))] : [];
  for (const key of keys.filter(key => !key.endsWith(':'))) setItemTeam(store, key, slug);
  return keys;
}

// Which AIs can use each kind. Claude Code and OpenRouter (which runs through Claude Code) read them natively; Codex, Gemini and
// local agents reach skills through Rex Desk's own tool server (desk_find, desk_run), Codex and Gemini MCP servers and
// connectors too, and Rex Desk expands a / command itself for every AI. A small local model gets skills only (no tool that
// acts without asking, see lightCall). Hooks are a Claude Code feature only.
export const AI_ALL = ['claude', 'openrouter', 'codex', 'gemini', 'local'];
export const worksWith = (kind, name = '') => (kind === 'hook' ? ['claude', 'openrouter']
  : ['mcp', 'connector'].includes(kind) && name !== 'rex_desk' ? AI_ALL.filter(ai => ai !== 'local') : AI_ALL);

// Ready-made skills that install with one click from their public source (the same "npx skills add" line a person would paste).
export const SKILL_PICKS = [
  ['pdf', 'Read, fill, split and merge PDF files'],
  ['docx', 'Create and edit Word documents'],
  ['xlsx', 'Build and edit Excel spreadsheets with formulas'],
  ['pptx', 'Make and edit slide decks'],
  ['frontend-design', 'Design polished web pages and app screens'],
  ['webapp-testing', 'Test a web app in a real browser'],
  ['mcp-builder', 'Build a new MCP server step by step'],
  ['skill-creator', 'Write a new skill of your own'],
  ['doc-coauthoring', 'Write a document together, section by section'],
].map(([name, description]) => ({ kind: 'skill', name, description, install: `npx skills add anthropics/skills --skill ${name}` }));

// Team packs: ready-made AI teams (agents and roles, a playbook, skills and setup) that only Rex Desk publishes. A slot for now.
export const TEAM_PACKS = [{ kind: 'pack', name: 'Web app team', description: 'A planner, a builder and a tester that ship a web app feature together',
  agents: [['Planner', 'Turns a request into small tasks'], ['Builder', 'Writes the code and its tests'], ['Tester', 'Checks it in a real browser']],
  playbook: ['Plan', 'Build', 'Test', 'Review', 'Ship'], skills: ['frontend-design', 'webapp-testing'], setup: 'Pick the folder it works in, and the team is ready.', soon: true }];

export function setToolOff(store, agentId, key, off) {
  const record = store.get('specialist', agentId);
  if (!record) throw new Error('No such agent.');
  const [kind, ...rest] = String(key || '').split(':');
  if (!TOOL_KINDS.includes(kind) || !rest.join(':')) throw new Error('Unknown tool.');
  if (key === 'mcp:rex_desk') throw new Error('Rex Desk itself is always on.');
  const list = new Set(Array.isArray(record.toolsOff) ? record.toolsOff : []);
  if (off) list.add(key); else list.delete(key);
  store.put('specialist', agentId, { ...record, toolsOff: [...list].sort() });
  return [...list];
}

// desk_find and desk_run ids: "skill:name" or "server/tool".
export function useIsOff(off, use) {
  const id = String(use || '');
  if (id.startsWith('skill:')) return off.has(id);
  const cut = id.indexOf('/');
  return cut > 0 && off.has(toolKey('mcp', id.slice(0, cut)));
}

// What the inventory for one agent holds once its switched-off tools are taken out.
export function filterInventory(list, off) {
  if (!off.size) return list;
  const name = line => String(line).replace(/^-\s*/, '').split(':')[0].trim();
  const items = list.items || { servers: [], skills: [], more: [] };
  const skillOn = item => !off.has(toolKey('skill', item.name)), serverOn = item => !off.has(toolKey('mcp', item.name));
  const more = (items.more || []).filter(skillOn);
  return {
    ...list,
    servers: (list.servers || []).filter(line => !off.has(toolKey('mcp', name(line)))),
    skills: (list.skills || []).filter(line => !off.has(toolKey('skill', name(line)))),
    moreSkills: more.length,
    items: { ...items, servers: (items.servers || []).filter(serverOn), skills: (items.skills || []).filter(skillOn), more },
  };
}

export function filterSlash(tools, off) {
  if (!tools || !off.size) return tools;
  return { ...tools, skills: (tools.skills || []).filter(item => !off.has(toolKey('skill', item.name))), commands: (tools.commands || []).filter(item => !off.has(toolKey('command', item.name))) };
}

// A skill that is only its SKILL.md (no scripts or other files beside it), shown as "Skill file".
const onlyFile = folder => { try { return readdirSync(folder).filter(name => !name.startsWith('.')).length === 1; } catch { return false; } };

// The Market page's data: every item once, and each agent with what it has switched off.
export function marketList(desk) {
  // First one wins: the toolbox reads folded YAML descriptions (description: >-) that the plain reader leaves as '>-'.
  const unique = list => { const seen = new Map(); for (const item of list) { const id = `${item.kind}:${item.name}`; if (!seen.has(id)) seen.set(id, item); } return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)); };
  const text = value => { const line = String(value || '').replace(/\s+/g, ' ').trim(); if (/^[>|][-+]?$/.test(line)) return ''; if (line.length <= 200) return line; const cut = line.slice(0, 200), space = cut.lastIndexOf(' '); return `${(space > 120 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`; };
  let skills = [], servers = {}, account = { skills: [], commands: [] };
  try { skills = desk.toolbox.skills('').filter(item => item.name); } catch { /* no skills folder */ }
  try { servers = desk.toolbox.servers(''); } catch { /* no MCP config */ }
  try { account = agentTools({ profile: desk.agents.selected('claude') || '' }); } catch { /* no profile */ }
  const items = unique([
    ...skills.map(item => ({ kind: 'skill', name: item.name, description: text(item.description), ...(onlyFile(item.folder) ? { file: true } : {}), ...(item.error ? { error: item.error } : {}) })),
    ...account.skills.map(item => ({ kind: 'skill', name: item.name, description: text(item.description) })),
    ...account.commands.map(item => ({ kind: 'command', name: item.name, description: text(item.description) })),
    ...Object.keys(servers).map(name => { const tools = desk.toolbox.lists?.get(name)?.tools || [], error = desk.toolbox.failed?.get(name)?.error || ''; return { kind: 'mcp', name, description: error ? '' : tools.length ? tools.slice(0, 4).map(tool => tool.name).join(', ') : '', tools: tools.length, ...(error ? { error } : {}) }; }),
    { kind: 'mcp', name: 'rex_desk', description: 'Rex Desk itself: chats, tasks, Needs you, evidence', fixed: true },
  ]);
  // Connectors are the apps Rex Desk reaches through their API with a pasted key (API). Orbit only speaks MCP, so its goals and
  // its account sign-in show once, as an MCP server, and its Manage button opens the Orbit form.
  const linked = connections(desk.store.config()), goals = linked.filter(item => item.connectorId === 'orbit');
  const connectorsList = linked.filter(item => item.connectorId !== 'orbit').map(item => ({ kind: 'connector', name: item.name || connector(item.connectorId)?.name || item.connectorId, description: connector(item.connectorId)?.name || item.connectorId, enabled: item.enabled, id: item.id }));
  let signedIn = false; try { signedIn = Boolean(desk.orbitAccount?.()?.token); } catch { /* no account */ }
  // Always listed: it left the Connectors picker, so this row is also how a new person connects Orbit.
  // Orbit has two MCP servers: Goal (one goal's tasks and notes, a goal key) and Brain (your goals, notes and knowledge, the account sign-in).
  const orbitServers = [{ name: 'Goal', url: `${ORBIT_URL}/api/mcp` }, { name: 'Brain', url: `${ORBIT_URL}/api/mcp-server` }];
  const orbit = [{ kind: 'mcp', name: 'Orbit', orbit: { signedIn, goals: goals.length, servers: orbitServers }, fixed: true }];
  // Flow and Morningmate also run their own MCP servers (OAuth sign-in). Until one is linked it shows here with a Connect button.
  // Both are hidden in the catalog for now (Rex Desk's MCP client cannot finish their OAuth yet), so this list is empty until then.
  let catalog = []; try { catalog = loadCatalog().items; } catch { /* no catalog */ }
  const remote = catalog.filter(item => ['flow-mcp', 'morningmate-mcp'].includes(item.id) && !servers[item.id])
    .map(item => ({ kind: 'mcp', name: item.name, description: item.connect.url, remote: item.id, fixed: true }));
  const hookName = hook => hook.matcher ? `${hook.event} · ${hook.matcher}` : hook.event;
  const hooks = [...(desk.toolbox.listHooks?.() || []).map(hook => ({ kind: 'hook', name: hookName(hook), description: hook.command, id: hook.id })),
    ...teamHookList(desk.store).map(hook => ({ kind: 'hook', name: hookName(hook), description: hook.command, id: `team:${hook.id}`, team: hook.team }))];
  const main = desk.store.get('specialist', 'main'), specialists = desk.specialists.list();
  const agents = [...(main ? [{ id: 'main', name: main.name || 'Rex Agent' }] : []), ...specialists.map(agent => ({ id: agent.id, name: agent.name }))]
    .map(agent => ({ ...agent, off: [...toolsOff(desk.store, agent.id)] }));
  // Teams: the agents of one project. Named after the project, and counted by how many agents are in each.
  let projects = []; try { projects = desk.memory?.list?.() || []; } catch { /* no memory */ }
  const slugs = [...new Set([...specialists.map(agent => String(agent.projectSlug || '').toLowerCase()), ...Object.values(itemTeams(desk.store))].filter(Boolean))];
  const teams = slugs.map(slug => ({ id: slug, name: projects.find(item => String(item.slug).toLowerCase() === slug)?.name || slug, agents: specialists.filter(agent => String(agent.projectSlug || '').toLowerCase() === slug).length }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const scoped = itemTeams(desk.store), placed = item => (item.fixed || item.kind === 'connector' ? item : { ...item, team: item.team ?? scoped[`${item.kind}:${item.kind === 'hook' ? item.id : item.name}`] ?? '' });
  const installed = [...items, ...orbit, ...remote, ...hooks, ...connectorsList].map(item => ({ ...placed(item), ai: worksWith(item.kind, item.name) }));
  // To get: the ready-made skills not on this computer yet, and the apps of the connector catalog not connected yet.
  const have = new Set(installed.map(item => `${item.kind}:${String(item.name).toLowerCase()}`));
  const picks = SKILL_PICKS.filter(item => !have.has(`skill:${item.name}`)).map(item => ({ ...item, ai: worksWith('skill') }));
  const taken = new Set([...linked.map(item => item.connectorId), ...Object.keys(servers).map(name => name.toLowerCase()), ...remote.map(item => item.remote), 'orbit', 'flow', 'morningmate', 'flow-mcp', 'morningmate-mcp']);
  const apps = catalog.filter(item => !taken.has(item.id) && !taken.has(String(item.name || '').toLowerCase()) && item.phase === 1)
    .map(item => ({ kind: /mcp/.test(item.connect?.kind || '') ? 'mcp' : 'connector', name: item.name, description: '', group: item.group || '', icon: item.icon || '', app: item.id, ai: AI_ALL }));
  return { items: installed, picks: [...picks, ...apps], packs: TEAM_PACKS, teams, agents, computer: desk.toolbox.computer?.() || '' };
}
