import { useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useUi } from './ui-store';
import type { Snapshot, Task } from './task-types';

type Change = (snap: Snapshot) => Snapshot;

export const patchTask = (id: string, fields: Partial<Task>): Change => snap => ({ ...snap, tasks: (snap.tasks || []).map(task => (task.id === id ? { ...task, ...fields } : task)) });

let pending = 0;

// Local first: the screen changes at once, the call runs after, and a failure puts the old desk back with the reason.
// With another edit still in flight the old copy would drop that edit, so the saved desk is fetched again instead.
export function useDeskAction() {
  const client = useQueryClient();
  const say = useUi(state => state.say);
  return async function act<T>({ change, call, ok, quiet }: { change?: Change; call: () => Promise<T>; ok?: string; quiet?: (error: Error) => boolean }): Promise<T | null> {
    await client.cancelQueries({ queryKey: ['state'] });
    const before = client.getQueryData<Snapshot>(['state']);
    if (change && before) client.setQueryData(['state'], change(before));
    pending++;
    try {
      const out = await call();
      if (ok) say(ok);
      return out;
    } catch (error) {
      if (change && before && pending === 1) client.setQueryData(['state'], before);
      else await client.cancelQueries({ queryKey: ['state'] });
      if (!quiet?.(error as Error)) say((error as Error).message, true);
      throw error;
    } finally {
      pending--;
      void client.invalidateQueries({ queryKey: ['state'] });
    }
  };
}

export const saveTask = (id: string, data: Record<string, unknown>) => api(`/local-tasks/${encodeURIComponent(id)}`, { method: 'PUT', data });
export const moveInLane = (id: string, data: { action: 'now' | 'next' | 'place' | 'move'; agent?: string; position?: number }) => api(`/local-tasks/${encodeURIComponent(id)}/lane`, { method: 'POST', data });

// Moving a task in a line changes the order on screen before the server answers.
export function laneChange(id: string, data: { action: string; agent?: string; position?: number }): Change {
  return snap => {
    const lanes = { ...(snap.lanes || {}) }, task = (snap.tasks || []).find(item => item.id === id);
    const from = Object.keys(lanes).find(key => lanes[key].includes(id)) || '';
    const to = data.action === 'move' ? data.agent || '' : from;
    if (!to) return snap;
    if (from) lanes[from] = lanes[from].filter(item => item !== id);
    const line = [...(lanes[to] || [])];
    const live = line.findLastIndex(item => (snap.tasks || []).find(task => task.id === item)?.status === 'in_progress');
    const at = data.action === 'now' ? 0 : data.action === 'next' ? live + 1 : data.position ? data.position - 1 : line.length;
    line.splice(Math.max(0, Math.min(at, line.length)), 0, id);
    lanes[to] = line;
    return { ...snap, lanes, tasks: data.action === 'move' && task ? (snap.tasks || []).map(item => (item.id === id ? { ...item, assignee: to, status: item.status === 'backlog' ? 'todo' : item.status } : item)) : snap.tasks };
  };
}
