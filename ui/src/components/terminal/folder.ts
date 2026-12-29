import { chatKey, mainRunOf } from '../../lib/detach';
import { chatWorktrees } from '../../features/pages/worktrees';
import type { Snapshot } from '../../lib/types';

type Place = { id: string; name?: string; path?: string };
type Member = { id: string; name?: string; runId?: string; remote?: boolean; repositoryId?: string; projectPath?: string };
const plain = (folder = '') => folder.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();

// The folder ids are the server's own (foldersOf in src/terminals.js); it opens nothing that is not in its list.
function folderOf(agent: Member | undefined, projects: Place[], agents: Member[]) {
  if (!agent || agent.remote) return '';
  const at = plain(agent.projectPath), project = projects.find(item => at ? plain(item.path) === at : item.id === agent.repositoryId);
  return project ? `project:${project.id}` : at ? `agent:${agents.find(item => plain(item.projectPath) === at)!.id}` : '';
}
/** Where "New terminal" opens in this chat: the project of its agent, the one project a room is about, else the person's home folder. */
export function chatFolder(snap: Snapshot | undefined, path: string) {
  const key = chatKey(path, mainRunOf(snap)), id = key.slice(key.indexOf(':') + 1);
  const agents = (snap?.specialists || []) as Member[], projects = ((snap as unknown as { config?: { repositories?: Place[] } })?.config?.repositories || []);
  const room = key.startsWith('room:') ? (snap?.rooms || []).find(item => item.id === id) as { members?: ({ id?: string } | string)[] } | undefined : undefined;
  const members = room ? (room.members || []).map(item => typeof item === 'string' ? item : item.id) : [], mine = room ? agents.filter(agent => members.includes(agent.id)) : agents.filter(agent => id && agent.runId === id);
  const found = [...new Set(mine.map(agent => folderOf(agent, projects, agents)).filter(Boolean))];
  return {
    folder: found.length === 1 ? found[0] : 'home',
    trees: chatWorktrees(snap, room ? { roomId: id } : { runId: id, agentId: mine[0]?.id }).filter((item: { state?: string }) => item.state !== 'gone').map((item: { id: string }) => item.id) as string[],
  };
}
