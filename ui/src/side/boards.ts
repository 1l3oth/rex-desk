import { giftsFor, withGifts } from '../../../public/side-gifts.js';
import type { Block, BoardAgent, BoardSnap, Gift, Size } from './types';

// Which board an agent shows: its own, the person's default, or the one Rex Desk brings; and the ready-made ones.
type Spec = [type: string, size: Size, view: string];
const DEFAULT: Spec[] = [['now', 'm', 'line'], ['messages', 'm', 'talks'], ['gallery', 'm', 'tabs'], ['files', 's', 'names'], ['terminal', 's', 'last'], ['about', 'm', 'short']];
export type ReadyMade = 'default' | 'essentials' | 'builder';
export const READY: Record<ReadyMade, Spec[]> = {
  default: DEFAULT,
  essentials: [['now', 'm', 'only'], ['messages', 'm', 'lines']],
  builder: [['now', 'm', 'only'], ['terminal', 'l', 'last'], ['files', 'l', 'changes']],
};

const blockOf = ([type, size, view]: Spec): Block => ({ id: type, type, size, view, look: 'glass', colour: 'grey' });
const BUILT_IN = DEFAULT.map(blockOf);

const hasBoard = (agent?: BoardAgent) => agent?.board || null;
const NONE: Gift[] = [];
const parentOf = (snap: BoardSnap, agent: BoardAgent) => agent.shadowOf ? snap.specialists?.find(one => one.id === agent.shadowOf) : undefined;
const givenTo = (snap: BoardSnap, agent: BoardAgent): { gifts: Gift[]; off: string[] } => giftsFor(snap.sideGifts || NONE, { ...agent, id: agent.main ? 'main' : agent.id }, parentOf(snap, agent));
// The same list as long as nothing in it changed: a new one would make the board glide.
const shown = new Map<string, { key: string; own: Block[]; board: Block[] }>();
/** A clone shows the board of the agent it is a clone of, until it has its own. What was given to an agent comes with it. */
export function boardFor(snap: BoardSnap, agent: BoardAgent): Block[] {
  const own = hasBoard(agent) || hasBoard(parentOf(snap, agent)) || snap.sideBoard || BUILT_IN;
  if (!snap.sideGifts?.length && !own.some(block => block.data?.given)) return own;
  const { gifts, off } = givenTo(snap, agent), key = JSON.stringify([gifts.map(gift => [gift.id, gift.at, gift.block]), off]), had = shown.get(agent.id);
  if (had?.own === own && had.key === key) return had.board;
  const board: Block[] = withGifts(own, gifts, off); shown.set(agent.id, { key, own, board });
  return board;
}
/** The widgets that were given to this agent and that the person took off its board. */
export function takenOff(snap: BoardSnap, agent: BoardAgent) {
  const { gifts, off } = givenTo(snap, agent);
  return new Set(gifts.filter(gift => off.includes(gift.id)).map(gift => gift.block.data?.widget));
}
/** The other agents that have a board of their own; clones go with theirs. */
export const othersWithBoard = (snap: BoardSnap, id: string) => [snap.mainAgent, ...(snap.specialists || [])].filter(agent => agent?.board && agent.id !== id && !agent.shadowOf).length;

/** Pinned blocks stand first. The desk keeps it that way too (src/side-board.js). */
export const pinsFirst = (board: Block[]) => [...board.filter(block => block.pinned), ...board.filter(block => !block.pinned)];
/** Where each block stands: a small one takes the next small one beside it, one left over has the whole width. The pinned ones are laid on their own. */
export function laid(board: Block[]) {
  const order = new Map<string, number>(), rows: Block[][] = [];
  for (const part of [board.filter(block => block.pinned), board.filter(block => !block.pinned)]) {
    for (const [at, block] of part.entries()) {
      if (order.has(block.id)) continue;
      const beside = block.size === 's' ? part.slice(at + 1).find(one => one.size === 's' && !order.has(one.id)) : undefined, row = beside ? [block, beside] : [block];
      for (const one of row) order.set(one.id, order.size);
      rows.push(row);
    }
  }
  return { order, rows };
}

/** The ready-made board; a block that was on the board keeps its own data and what it is called by. */
export function readyMade(name: ReadyMade, old: Block[]): Block[] {
  const left = [...old];
  return READY[name].map(spec => {
    const at = left.findIndex(block => block.type === spec[0]), had = at < 0 ? null : left.splice(at, 1)[0];
    return { ...blockOf(spec), ...(had ? { id: had.id, ...(had.data ? { data: had.data } : {}) } : {}) };
  });
}
const shapeOf = (list: { type: string; size: string; view: string }[]) => list.map(block => `${block.type} ${block.size} ${block.view}`).join();
export const isReady = (name: ReadyMade, board: Block[]) => shapeOf(board) === shapeOf(READY[name].map(blockOf));

const freeId = (type: string, board: Block[]) => { let id = type, count = 2; while (board.some(block => block.id === id)) id = `${type}-${count++}`; return id; };
/** A new block stands second when the first one is Now, else in front. */
export function withNew(type: string, view: string, board: Block[]): Block[] {
  const size = DEFAULT.find(spec => spec[0] === type)?.[1] || 'm', next = [...board];
  next.splice(board[0]?.type === 'now' ? 1 : 0, 0, { ...blockOf([type, size, view]), id: freeId(type, board) });
  return pinsFirst(next);
}
/** A widget an agent made, back on the board. */
export function withMade(widget: string, board: Block[], size: Size = 'm'): Block[] {
  const next = [...board];
  next.splice(board[0]?.type === 'now' ? 1 : 0, 0, { ...blockOf(['made', size, '']), id: widget, data: { widget } });
  return pinsFirst(next);
}
/** The block stands where the other one stood. */
export function moved(board: Block[], id: string, to: number): Block[] {
  const from = board.findIndex(block => block.id === id), next = [...board];
  if (from < 0) return board;
  next.splice(Math.max(0, Math.min(next.length - 1, to)), 0, ...next.splice(from, 1));
  return pinsFirst(next);
}
/** What was dragged, put onto the board as it is now: another window can have changed it meanwhile. */
export function settled(preview: Block[], now: Block[], id: string): Block[] {
  const place = new Map(preview.map((block, at) => [block.id, at])), size = preview.find(block => block.id === id)?.size;
  const next = now.map(block => block.id === id && size ? { ...block, size } : block);
  return pinsFirst(next.sort((left, right) => (place.get(left.id) ?? preview.length) - (place.get(right.id) ?? preview.length)));
}
