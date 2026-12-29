import os from 'node:os';
import path from 'node:path';
import { discoverProfiles } from '../agents.js';
import { runAgentId } from '../market.js';
import { openrouterHome } from '../openrouter.js';
import { brainOf } from '../shadow-clone.js';
import { flat, slashed } from './who.js';

// Everything the counter must know to say whose a chat is, as plain data: it runs in a process of its own without the desk's database.
export function whoMap(store) {
  const agents = {}, slugs = {}, chats = {}, tasks = {}, projects = [], work = [];
  for (const agent of store.list('specialist')) {
    const id = brainOf(store, agent.id) || 'main', project = agent.projectSlug === 'all projects' ? '' : agent.projectSlug || '';
    agents[agent.id] = { agent: id, project, task: agent.shadowTask || '' };
    if (agent.shadowOf) continue;
    if (agent.slug) slugs[flat(agent.slug)] = id;
    if (project && agent.projectPath) projects.push([slashed(agent.projectPath), project]);
  }
  for (const item of store.list('repository')) if (item.path) projects.push([slashed(item.path), path.basename(slashed(item.path))]);
  for (const task of store.list('task')) if (task.local && task.taskNumber) tasks[String(task.taskNumber).replace(/\D/g, '')] = task.id;
  const runs = new Map(store.list('run').map(run => [run.id, run]));
  for (const run of runs.values()) {
    // A talk that went on as a small copy has more than one id.
    const talks = [...run.pastTalks || [], run.sessionId].filter(Boolean); if (!talks.length) continue;
    let owner = run, seen = 0; while (owner.parentRunId && runs.has(owner.parentRunId) && seen++ < 5) owner = runs.get(owner.parentRunId);
    const id = owner.netAgent || runAgentId(owner);
    for (const talk of talks) chats[talk] = { chat: owner.id, agent: agents[id]?.agent || id, task: owner.taskId || agents[id]?.task || '', ai: run.provider || 'claude' };
  }
  for (const item of store.list('team-task')) { const task = item.deskTaskId || item.boardTaskId; if (task && item.workerId && item.startedAt) work.push([agents[item.workerId]?.agent || item.workerId, item.startedAt, item.endedAt || '9999', task]); }
  return { desk: path.basename(store.directory || ''), agents, slugs, chats, tasks, projects: projects.sort((left, right) => right[0].length - left[0].length), work: work.sort((left, right) => (left[1] < right[1] ? 1 : -1)) };
}

// Where the AIs of this computer write their logs, for every account.
export function logRoots(store, { homes, profiles = provider => discoverProfiles(provider, homes ? { roots: homes } : {}) } = {}) {
  const home = homes?.home || os.homedir(), of = (provider, folder) => profiles(provider).map(item => path.join(item.profile || path.join(home, `.${provider}`), folder));
  return [...of('claude', 'projects').map(folder => ({ path: folder, log: 'claude', ai: 'claude' })),
    ...['sessions', 'archived_sessions'].flatMap(name => of('codex', name)).map(folder => ({ path: folder, log: 'codex', ai: 'codex' })),
    { path: path.join(openrouterHome(store.directory), 'projects'), log: 'claude', ai: 'openrouter', pay: 'key' }];
}
