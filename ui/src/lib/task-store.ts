import { create } from 'zustand';
import { NO_FILTERS, type ListFilters } from './tasks';
import type { Grouping } from './inbox';

export type TaskView = 'list' | 'lanes' | 'tree';
const read = (key: string, allowed: string[], fallback: string) => { try { const saved = localStorage.getItem(key); return saved && allowed.includes(saved) ? saved : fallback; } catch { return fallback; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

type TaskUi = {
  view: TaskView;
  filters: ListFilters;
  project: string;
  chip: string;
  showDone: boolean;
  showBacklog: boolean;
  folded: string[];
  focus: string;
  addProject: string;
  syncing: string;
  group: Grouping;
  picked: string;
  nyOpen: boolean;
  setView: (view: TaskView) => void;
  setFilters: (change: Partial<ListFilters>) => void;
  set: (change: Partial<Omit<TaskUi, 'setView' | 'setFilters' | 'set' | 'setGroup' | 'fold'>>) => void;
  setGroup: (group: Grouping) => void;
  fold: (id: string) => void;
};

// What the person picked on the Tasks and Needs you pages; it stays while they open a task and come back.
export const useTaskUi = create<TaskUi>(set => ({
  view: read('rex-tasks-view', ['list', 'lanes', 'tree'], 'list') as TaskView,
  filters: NO_FILTERS,
  project: '',
  chip: '',
  showDone: false,
  showBacklog: false,
  folded: [],
  focus: '',
  addProject: '',
  syncing: '',
  group: read('rex-ny-group', ['time', 'agent', 'project'], 'time') as Grouping,
  picked: '',
  nyOpen: false,
  setView: view => { keep('rex-tasks-view', view); set({ view }); },
  setFilters: change => set(state => ({ filters: { ...state.filters, ...change } })),
  set: change => set(change),
  setGroup: group => { keep('rex-ny-group', group); set({ group }); },
  fold: id => set(state => ({ folded: state.folded.includes(id) ? state.folded.filter(item => item !== id) : [...state.folded, id] })),
}));
