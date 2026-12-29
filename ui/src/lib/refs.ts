import { create } from 'zustand';
import { t } from './i18n';
import type { Agent, Run, Snapshot } from './types';

// Files and folders of a project that wait in the message box of a chat. The agent gets their path, never a copy.
export type Ref = { path: string; name: string; dir: boolean; /** Empty for a folder outside the projects. */ project: string; projectName: string; gone?: boolean };
/** The message box on the screen: which chat it writes to, and how it takes a copy of a file (false when that failed). */
export type Box = { chat: string; add: (files: File[]) => Promise<boolean> };
const KEY = 'rex-refs';
const isRef = (item: Ref) => Boolean(item) && typeof item.path === 'string' && typeof item.name === 'string';
const kept = (): Record<string, Ref[]> => { try { return Object.fromEntries(Object.entries(JSON.parse(sessionStorage.getItem(KEY) || '{}') as Record<string, Ref[]>).filter(([, list]) => Array.isArray(list)).map(([chat, list]) => [chat, list.filter(isRef)])); } catch { return {}; } };
export const useRefs = create<{ all: Record<string, Ref[]>; box: Box | null }>(() => ({ all: kept(), box: null }));
const NONE: Ref[] = [];
export const refsOf = (chat: string) => useRefs.getState().all[chat] || NONE;
export const useRefsOf = (chat: string) => useRefs(state => state.all[chat] || NONE);
// References of a message that is not on its way yet stay stored, for a page that loads again right then.
const held = new Map<string, Ref[]>();
export const holdRefs = (chat: string, list: Ref[]) => { if (list.length) held.set(chat, list); else held.delete(chat); keep(); };
function keep() {
  const all = { ...useRefs.getState().all }; for (const [chat, list] of held) all[chat] = [...list, ...(all[chat] || []).filter(ref => !list.some(old => old.path === ref.path))];
  try { sessionStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
}
export function setRefs(chat: string, list: Ref[]) {
  const all = { ...useRefs.getState().all }; if (list.length) all[chat] = list; else delete all[chat];
  useRefs.setState({ all }); keep();
}
export const addRef = (chat: string, ref: Ref) => { const list = refsOf(chat); if (!list.some(item => item.path === ref.path)) setRefs(chat, [...list, ref]); };
export const dropRef = (chat: string, path: string) => setRefs(chat, refsOf(chat).filter(item => item.path !== path));
// A folder ends with a slash in the message, so the agent and the chat both see that it is one.
export const refPath = (ref: Ref) => ref.dir ? `${ref.path.replace(/[\\/]+$/, '')}/` : ref.path;

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);
/** What tells two references with one name apart: the project when it is another one, else the folder it is in. */
export function refTag(ref: Ref, list: Ref[], home: string) {
  if (ref.project && home && ref.project !== home) return t`in project ${ref.projectName}`;
  if (!list.some(item => item !== ref && item.name === ref.name)) return '';
  if (!ref.project) return parts(ref.path).at(-2) || '';
  const inside = parts(ref.path).slice(parts(ref.project).length, -1);
  return inside.length ? inside.join('/') : ref.projectName;
}

type Named = Agent & { repositoryId?: string; projectSlug?: string; projectPath?: string };
export type ChatHome = { repositoryId: string; slug: string; /** The computer its agent works on, when that is another one. */ away: string };
/** The project of a chat (a run, or "room:<id>") and whether its agents work on another computer. */
export function homeOf(snap: Snapshot | undefined, chat: string): ChatHome {
  const agents = (snap?.specialists || []) as Named[], rooms = (snap as { rooms?: { id: string; members: { id: string }[] }[] } | undefined)?.rooms || [];
  const members = chat.startsWith('room:') ? (rooms.find(item => `room:${item.id}` === chat)?.members || []).map(member => agents.find(agent => agent.id === member.id)) : [agents.find(agent => agent.runId === chat)];
  const found = members.filter((agent): agent is Named => Boolean(agent)), first = found.find(agent => agent.repositoryId || agent.projectSlug), far = found.find(agent => agent.remote);
  const run = (snap?.runs || []).find(item => item.id === chat) as (Run & { repositoryId?: string; remote?: string }) | undefined;
  return { repositoryId: first?.repositoryId || run?.repositoryId || '', slug: first?.projectSlug || '', away: far ? far.device || '?' : run?.remote ? '?' : '' };
}
