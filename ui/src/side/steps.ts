import { t } from '../lib/i18n';
import { boardNow, change, focusBlock, put, setPop, speak, tell, wayBack } from './arrange';
import { nameOf } from './blocks';
import { pinsFirst } from './boards';
import { show } from './glide';
import type { Block, Size } from './types';

// Every step of editing a board, whatever started it: the minus, the menu, the back of a widget or a key. Each has its way back.
export function remove(agent: string, block: Block) {
  const board = boardNow(agent), at = board.findIndex(one => one.id === block.id), name = nameOf(block);
  if (at < 0) return;
  const next = board.filter(one => one.id !== block.id), back = wayBack(agent, next), after = next[at] || next.at(-1);
  setPop(null); put({ menu: null, flipped: '' }); change(agent, next); tell(t`${name} is off your board`, back); speak(t`${name} is off your board`);
  requestAnimationFrame(() => focusBlock(after?.id));
}
export function pin(agent: string, block: Block) {
  const name = nameOf(block), { pinned, ...rest } = block, text = pinned ? t`${name} moves with the others` : t`${name} stays on top`;
  const next = pinsFirst(boardNow(agent).map(one => one.id !== block.id ? one : { ...rest, ...(pinned ? {} : { pinned: true }) })), back = wayBack(agent, next);
  setPop(null); change(agent, next); tell(text, back); speak(text); requestAnimationFrame(() => show(block.id));
}
/** Size, what it shows, look or colour. */
export function set(agent: string, block: Block, part: Partial<Pick<Block, 'size' | 'view' | 'look' | 'colour'>>) {
  const board = boardNow(agent), now = board.find(one => one.id === block.id); if (!now || Object.entries(part).every(([field, value]) => now[field as 'size'] === value)) return;
  const next = board.map(one => one.id === block.id ? { ...one, ...part } : one), back = wayBack(agent, next);
  change(agent, next); tell(t`${nameOf(block)} changed`, back);
}
const SIZES: Size[] = ['s', 'm', 'l'];
export function grow(agent: string, block: Block, by: number) {
  const now = boardNow(agent).find(one => one.id === block.id), size = now && SIZES[SIZES.indexOf(now.size) + by];
  if (size) set(agent, block, { size });
}
