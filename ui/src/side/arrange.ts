import { create } from 'zustand';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { boardFor } from './boards';
import { holdPlaces } from './glide';
import type { Block, BoardAgent, BoardSnap } from './types';

// Arranging a board. A change shows at once and is kept by the desk behind it; `ahead` is what the desk does not have yet.
export type Scope = 'this' | 'all';
type Ahead = { of: string; board: Block[] };
type Note = { text: string; undo?: () => void; more?: { text: string; run: () => void } };
type Arrange = {
  on: boolean; scope: Scope; tray: boolean; ahead: Ahead | null; preview: Block[] | null; held: string; /** The held one is pulled at its corner. */ pulled: boolean;
  note: Note | null; pop: { id: string; kind: 'size' | 'style' } | null; spoken: string;
  /** On a computer: the small menu of one widget, the sheet with the widgets to add, and the widget that shows its back. */
  menu: { id: string; x: number; y: number } | null; sheet: '' | 'add' | 'who'; flipped: string;
  /** The widget the sheet "Who has it" is about; empty: the whole board. */ whose: string;
  /** The widget the person asked an agent for, until it is here. */ asked: { agent: string; before: string[] } | null;
};
const REST = { on: false, scope: 'this' as Scope, tray: false, preview: null, held: '', pulled: false, pop: null, spoken: '', menu: null, sheet: '' as const, flipped: '', whose: '' };
export const useArrange = create<Arrange>(() => ({ ...REST, ahead: null, note: null, asked: null }));
export const put = useArrange.setState;
const get = useArrange.getState;

export const idOf = (agent: BoardAgent) => agent.main ? 'main' : agent.id;
export function shownBoard(snap: BoardSnap, agent: BoardAgent, ahead: Ahead | null): Block[] {
  return ahead && (ahead.of === 'all' || ahead.of === idOf(agent)) ? ahead.board : boardFor(snap, agent);
}
const desk = () => queryClient.getQueryData<BoardSnap>(['state']);
const agentIn = (snap: BoardSnap | undefined, id: string) => id === 'main' ? snap?.mainAgent : snap?.specialists?.find(agent => agent.id === id);
const ownOf = (id: string) => (agentIn(desk(), id) as BoardAgent | undefined)?.board || null;
/** The board as it is at this moment, also when the page has not drawn it yet. */
export function boardNow(id: string): Block[] {
  const snap = desk(), agent = agentIn(snap, id);
  return snap && agent ? shownBoard(snap, { ...agent, main: id === 'main' }, get().ahead) : [];
}

// One save at a time, and of each place only the newest waits: arrow keys held down must not queue a save each.
// `base` is what the page showed before: the desk puts only the difference onto what it has, so another window's change stays.
type Data = { board?: Block[] | null; base?: Block[]; of?: string };
type Save = { path: string; data: Data; done?: (answer: unknown) => void };
const waiting = new Map<string, Save>();
let saving = false;
async function sendOne(next: Save) {
  waiting.delete(next.path);
  const answer = await api(next.path, { method: 'PUT', data: next.data });
  next.done?.(answer);
  if (waiting.size) return;
  await queryClient.refetchQueries({ queryKey: ['state'] });
  // The page draws a new desk a moment after it is here; without this the old board shows for a blink.
  await new Promise(done => { setTimeout(done, 50); });
}
async function send() {
  if (saving) return;
  saving = true;
  for (let next = [...waiting.values()][0]; next; next = [...waiting.values()][0]) {
    try { await sendOne(next); }
    // "For all agents" that was not kept must not stay chosen: the next small change would take every agent's own board.
    catch (error) { waiting.clear(); put({ scope: 'this' }); useUi.getState().say(error instanceof Error ? error.message : t('That did not work. Try again.'), true); }
  }
  saving = false; holdPlaces(); put({ ahead: null });
}
function save(next: Save) {
  const had = waiting.get(next.path), done = next.done || had?.done, data = had ? { ...next.data, base: had.data.base } : next.data;
  waiting.delete(next.path); waiting.set(next.path, { path: next.path, data, ...(done ? { done } : {}) }); void send();
}
const saveFor = (id: string, scope: Scope, board: Block[] | null, base: Block[]): Save => scope === 'all'
  ? { path: '/side-board', data: { board, base, of: id } } : { path: `/specialists/${id}`, data: { board, base } };

let clock = 0;
export function tell(text: string, undo?: () => void, more?: Note['more']) {
  clearTimeout(clock); put({ note: { text, undo, more } }); clock = window.setTimeout(() => put({ note: null }), 9000);
}
export const hush = () => { clearTimeout(clock); put({ note: null }); };

/** Shows the board and keeps it, for this agent or for all. `kept` is what is saved when that is another thing (null: no own board). */
export function change(id: string, board: Block[], kept: Block[] | null = board) {
  const { scope } = get(), base = boardNow(id);
  holdPlaces(); put({ ahead: { of: scope === 'all' ? 'all' : id, board }, preview: null });
  save(saveFor(id, scope, kept, base));
}
/** The way back from `next` to how it is now; ask for it before the change. It takes back only that change, not what came after it. */
export function wayBack(id: string, next: Block[]) {
  const { scope } = get(), board = boardNow(id), own = scope === 'all' ? board : ownOf(id);
  // Without a board of its own, what was given to it would stay off when nothing is put back.
  const kept = get().ahead || board.some(block => block.data?.given) ? board : own;
  return () => {
    hush(); holdPlaces(); put({ ahead: { of: scope === 'all' ? 'all' : id, board }, preview: null, pop: null });
    save(saveFor(id, scope, kept, next));
  };
}

/** This board becomes the one of every agent. Undo gives each agent its own back. */
export function forAll(id: string) {
  const board = boardNow(id); put({ scope: 'all', ahead: { of: 'all', board } });
  const done = (before: unknown) => tell(t('Every agent has this board now'), () => {
    hush(); put({ scope: 'this', pop: null }); save({ path: '/side-board', data: before as Data });
  });
  save({ path: '/side-board', data: { board, base: board, of: id }, done });
}
export function forThis() { put({ scope: 'this' }); tell(t('Changes stay with this agent')); }

export function start() { holdPlaces(); put({ ...REST, on: true }); }
export function stop() { if (!get().on) return; holdPlaces(); put({ ...REST }); }
/** The keyboard goes to a widget, or to what adds one. */
export const focusBlock = (id = '') => {
  const node = document.querySelector<HTMLElement>(id ? `.b[data-block="${CSS.escape(id)}"]` : '.b-add'), into = node && node.tabIndex < 0 ? node.querySelector<HTMLElement>('header button') : node;
  into?.focus({ preventScroll: true });
};
export const setPop = (pop: Arrange['pop']) => put({ pop });
export const speak = (spoken: string) => put({ spoken });

// The quiet line of the first visit: it is there until the first press.
const HINT = 'rex-side-hint';
const isNew = () => { try { return !localStorage.getItem(HINT); } catch { return false; } };
export const useHint = create<{ on: boolean }>(() => ({ on: isNew() }));
export function sawHint() { try { localStorage.setItem(HINT, '1'); } catch { /* private window */ } }
export const endHint = () => { if (useHint.getState().on) { sawHint(); useHint.setState({ on: false }); } };
