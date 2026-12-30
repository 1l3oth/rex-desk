import type { BoardAgent, SideInfo, TeamTask } from './types';
import { subagentsFromEvents } from '../components/chat/sidebits';
import { clonesAtWork } from '../lib/clones';
import { t } from '../lib/i18n';
import type { DoneRow } from '../lib/way';

// What several blocks ask about an agent's work.
export const tasksWith = ({ snap, agent }: SideInfo) => (snap.teamTasks || []).filter(task => task.managerId === agent.id || task.workerId === agent.id);

/** The other agent of a task between two. */
export function withWhom(task: TeamTask, { agent, snap }: SideInfo): { id: string; name: string; agent: BoardAgent | null } {
  const mine = task.managerId === agent.id, id = (mine ? task.workerId : task.managerId) || '';
  const other = id === 'main' ? snap.mainAgent : snap.specialists?.find(one => one.id === id);
  return { id, name: (mine ? task.workerName : task.managerName) || other?.name || t('Rex Agent'), agent: id === 'main' ? { id, name: '', main: true } : other || null };
}

/** Another word when there is something new to read about what the agent did (useDoings). */
export function markOf(info: SideInfo): string {
  const { events, run } = info, newest = events.findLast(event => event.sequence)?.sequence || 0;
  const talks = tasksWith(info).map(task => `${task.id}${task.state}`).join();
  return [newest, run.state, run.workNotes?.at || '', run.workNotes?.plan?.at || '', talks].join('|');
}

export function helpersAtWork({ snap, agent, events, run, working }: SideInfo): number {
  const subs = working ? subagentsFromEvents(events, { runId: run.id }).filter(sub => !sub.done).length : 0;
  return subs + clonesAtWork(snap, agent.id);
}

export type ChangedFile = { name: string; what: DoneRow['title']; added: number; removed: number };
/** The files of these rows, the newest change first, each once. */
export function filesOf(rows: DoneRow[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const row of rows) for (const step of row.steps || []) {
    if (!step.file) continue;
    const had = files.get(step.file); files.delete(step.file);
    files.set(step.file, { name: step.file, what: row.title, added: (had?.added || 0) + (step.added || 0), removed: (had?.removed || 0) + (step.removed || 0) });
  }
  return [...files.values()].reverse();
}

/** Text of an agent on one line, without the signs of Markdown. */
export const flat = (text = '') => text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`#>|]+/g, '').replace(/\s+/g, ' ').trim();
