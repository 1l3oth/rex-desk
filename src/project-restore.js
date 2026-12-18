import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noteId } from './linked-memory.js';

// On a computer that just received the memory: each agent's project comes back. A missing folder is cloned from the address
// its project note keeps; a folder that is there is pulled, only when nothing in it is uncommitted. Once per computer.
const git = (cwd, args) => new Promise((resolve, reject) => execFile('git', args, { cwd, windowsHide: true, timeout: 600000 }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message).trim().split('\n').at(-1))) : resolve(String(stdout).trim())));

export function projectFacts(linked, slug) {
  const about = linked.get(noteId('project', slug, `${slug}: about`))?.body || '';
  const remote = /^- Remote: (\S+)/m.exec(about)?.[1] || '', branch = /^- Branch when scanned: (\S+)/m.exec(about)?.[1] || '', folder = /^- Path: `([^`]+)`/m.exec(about)?.[1] || '';
  return { remote: remote === 'none' ? '' : remote, branch: branch === 'unknown' ? '' : branch, folder };
}

export async function restoreProjects(desk, { run = git, home = os.homedir() } = {}) {
  const store = desk.store, mark = `projects-restored:${store.nodeId}`;
  if (store.get('meta', mark)) return null;
  const results = [];
  for (const agent of store.list('specialist').filter(item => item.projectSlug && !item.shadowOf && item.kind !== 'main' && !store.privateAgent(item.id))) {
    const facts = projectFacts(desk.linked, agent.projectSlug), wanted = agent.projectPath || facts.folder;
    if (!wanted) { results.push({ project: agent.projectSlug, state: 'no folder known' }); continue; }
    try {
      if (existsSync(path.join(wanted, '.git'))) {
        if (await run(wanted, ['status', '--porcelain'])) { results.push({ project: agent.projectSlug, state: 'kept: uncommitted changes', path: wanted }); continue; }
        await run(wanted, ['pull', '--ff-only']); results.push({ project: agent.projectSlug, state: 'pulled', path: wanted }); continue;
      }
      if (!facts.remote) { results.push({ project: agent.projectSlug, state: 'missing, no address to clone from' }); continue; }
      if (existsSync(wanted)) { results.push({ project: agent.projectSlug, state: 'kept: folder is there but not a Git checkout', path: wanted }); continue; }
      // The same place as on the other computer when that drive exists here, else the projects folder in the home folder.
      const target = existsSync(path.parse(path.resolve(wanted)).root) && existsSync(path.dirname(path.resolve(wanted))) ? wanted : path.join(home, 'projects', path.basename(wanted));
      if (existsSync(target)) { results.push({ project: agent.projectSlug, state: 'kept: the projects folder already has one', path: target }); continue; }
      mkdirSync(path.dirname(target), { recursive: true });
      await run(path.dirname(target), ['clone', ...(facts.branch ? ['--branch', facts.branch] : []), facts.remote, target]);
      // The agent card is shared by every computer, so a different place is only added as a project on this one.
      if (target !== wanted) await desk.addProject?.(target, { by: 'Rex Desk', change: false }).catch(() => {});
      results.push({ project: agent.projectSlug, state: 'cloned', path: target });
    } catch (error) { results.push({ project: agent.projectSlug, state: `failed: ${error.message}`, path: wanted }); }
  }
  store.put('meta', mark, { id: mark, at: new Date().toISOString(), results });
  return results;
}
