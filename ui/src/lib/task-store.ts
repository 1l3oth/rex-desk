import { create } from 'zustand';
import { NO_FILTERS, type ListFilters } from './tasks';

export type TaskView = 'list' | 'lanes' | 'tree';
const read = (key: string, allowed: string[], fallback: string) => { try { const saved = localStorage.getItem(key); return saved && allowed.includes(saved) ? saved : fallback; } catch { return fallback; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

type TaskUi = {
  view: TaskView;
  filters: ListFilters;
  chip: string;
  showDone: boolean;
  showBacklog: boolean;
  folded: string[];
  focus: string;
  addProject: string;
  syncing: string;
  /** Needs you: the line at the desk, the one in front first. */
  line: string[];
  /** The Needs you page is open. */
  atDesk: boolean;
  picked: string;
  /** The phone that is asked about in front of every page: its row on the page behind does not ask a second time. */
  atDoor: string;
  nyOpen: boolean;
  setView: (view: TaskView) => void;
  setFilters: (change: Partial<ListFilters>) => void;
  set: (change: Partial<Omit<TaskUi, 'setView' | 'setFilters' | 'set' | 'fold'>>) => void;
  fold: (id: string) => void;
};

// What the person picked on the Tasks and Needs you pages; it stays while they open a task and come back.
export const useTaskUi = create<TaskUi>(set => ({
  view: read('rex-tasks-view', ['list', 'lanes', 'tree'], 'list') as TaskView,
  filters: NO_FILTERS,
  chip: '',
  showDone: false,
  showBacklog: false,
  folded: [],
  focus: '',
  addProject: '',
  syncing: '',
  line: [],
  atDesk: false,
  picked: '',
  atDoor: '',
  nyOpen: false,
  setView: view => { keep('rex-tasks-view', view); set({ view }); },
  setFilters: change => set(state => ({ filters: { ...state.filters, ...change } })),
  set: change => set(change),
  fold: id => set(state => ({ folded: state.folded.includes(id) ? state.folded.filter(item => item !== id) : [...state.folded, id] })),
}));
