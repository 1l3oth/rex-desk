import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { boardNow, change, setPop, tell, useArrange, wayBack } from './arrange';
import { nameOf } from './blocks';
import { moved, settled } from './boards';
import { give, whoAt } from './give';
import { holdPlaces, play, scaleOf } from './glide';
import { openMenu } from './menu';
import { covered } from './pins';
import { chipAt, dropChip, leftDesk } from './carry';
import type { Block, BoardSnap, Size } from './types';

// Moving a block by hand, and pulling its corner. Our own small piece: a library stands beside the pointer when the page is drawn
// smaller, and its styles are refused by our page rules. The held block moves with `transform` only; the list changes when the
// pointer is over another block. The board catches the pointer, because the pointer leaves the title long before the block is where it goes. Outside of Arrange a block is held by its title line.
type Point = { x: number; y: number };
type Held = {
  id: string; agent: string; node: HTMLElement; board: HTMLElement; scroll: HTMLElement; scale: number; corner: boolean; size: Size; touch: boolean;
  grab: Point; from: Point; at: Point; shift: Point; on: boolean; still: boolean; over: string; hold: number;
  /** Outside of the panel, on its way to a desk of the left side; `desk` is the one it is over. */ out: boolean; desk: HTMLElement | null;
};
export const PHONE = '(max-width: 760px)';
const START = 5, EDGE = 46, STEP = 12, HOLD = 300;
let held: Held | null = null;
const put = useArrange.setState, listOf = (now: Held) => useArrange.getState().preview || boardNow(now.agent);
const showList = (preview: Block[]) => { holdPlaces(); put({ preview }); };

/** The held block stays under the pointer; its place in the list can have changed since. */
export function follow() {
  const now = held; if (!now?.on || now.corner) return;
  if (now.out) { now.shift = { x: 0, y: 0 }; now.node.style.transform = ''; return; }
  const base = now.board.getBoundingClientRect();
  now.shift = { x: (now.at.x - now.grab.x - base.left) / now.scale - now.node.offsetLeft, y: (now.at.y - now.grab.y - base.top) / now.scale - now.node.offsetTop };
  now.node.style.transformOrigin = `${now.grab.x / now.scale}px ${now.grab.y / now.scale}px`;
  now.node.style.transform = `translate(${now.shift.x}px, ${now.shift.y}px) scale(${matchMedia(PHONE).matches ? 1 : 1.02})`;
}
/** The block under the pointer, by its place in the list and not by where it glides at this moment. */
function under({ board, node, scale, at }: Held) {
  const base = board.getBoundingClientRect(), x = (at.x - base.left) / scale, y = (at.y - base.top) / scale;
  const inside = (one: HTMLElement) => x > one.offsetLeft && x < one.offsetLeft + one.offsetWidth && y > one.offsetTop + 8 && y < one.offsetTop + one.offsetHeight - 8;
  const all = [...board.querySelectorAll<HTMLElement>(':scope > .b')], first = all.filter(one => one.classList.contains('pin'));
  // The others slide away under the pinned ones.
  return [...first, ...all].find(one => one !== node && inside(one))?.dataset.block || '';
}
/** Over the edge to the left it goes along as a small sign, and a desk there lights up. */
function outside(now: Held) {
  const panel = now.scroll.getBoundingClientRect(), out = now.at.x < panel.left - 12 && !matchMedia(PHONE).matches;
  if (out !== now.out) { now.out = out; now.node.classList.toggle('away', out); if (!out) dropChip(); }
  now.desk = out ? leftDesk(now.at, now.desk) : null;
  if (out) { const block = boardNow(now.agent).find(one => one.id === now.id); if (block) chipAt(now.node, block, now.at, now.desk); }
  return out;
}
function drag(now: Held) {
  if (outside(now)) { now.over = ''; follow(); return; }
  const over = under(now);
  if (over && over !== now.over) { const list = listOf(now); showList(moved(list, now.id, list.findIndex(block => block.id === over))); }
  now.over = over; follow();
}
function sizeFor({ size, from, at, scale }: Held): Size {
  const x = (at.x - from.x) / scale, y = (at.y - from.y) / scale;
  if (size === 's' && y > 150) return 'l';
  if (size === 's') return x > 40 || y > 60 ? 'm' : 's';
  if (x < -80) return 's';
  if (size === 'm') return y > 60 ? 'l' : 'm';
  return y < -60 ? 'm' : 'l';
}
function pull(now: Held) {
  const list = listOf(now), size = sizeFor(now);
  if (list.find(block => block.id === now.id)?.size !== size) showList(list.map(block => block.id === now.id ? { ...block, size } : block));
}
/** Near the upper or lower edge the board scrolls, also while the hand is still. */
function scrolls() {
  const now = held; if (!now?.on || now.corner || now.node.classList.contains('pin')) return;
  if (now.out) { requestAnimationFrame(scrolls); return; }
  const box = now.scroll.getBoundingClientRect(), before = now.scroll.scrollTop;
  if (now.at.y < box.top + covered(now.scroll) * now.scale + EDGE) now.scroll.scrollTop -= STEP;
  else if (now.at.y > box.bottom - EDGE) now.scroll.scrollTop += STEP;
  if (now.scroll.scrollTop !== before) drag(now);
  requestAnimationFrame(scrolls);
}
/** Escape puts it back, wherever the keyboard is. */
function escape(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); drop(false); }
}
function begin(now: Held) {
  now.on = true; clearTimeout(now.hold); setPop(null); addEventListener('keydown', escape, true); put({ held: now.id, pulled: now.corner, menu: null, preview: boardNow(now.agent) });
  if (!now.corner) requestAnimationFrame(scrolls);
}

const PRESSED = 'button, a, input, select, textarea, [contenteditable]';
export function grab(event: React.PointerEvent<HTMLElement>, agent: string) {
  const target = event.target instanceof Element ? event.target : null, node = target?.closest<HTMLElement>('.b');
  const board = event.currentTarget, scroll = board.closest<HTMLElement>('.b-scroll');
  if (event.button || held || !node || !scroll || target?.closest(PRESSED) || node.classList.contains('flip')) return;
  if (!useArrange.getState().on && (!target?.closest('.b > header') || matchMedia(PHONE).matches)) return;
  const rect = node.getBoundingClientRect(), at = { x: event.clientX, y: event.clientY }, id = node.dataset.block || '', touch = event.pointerType === 'touch';
  board.setPointerCapture(event.pointerId);
  const now: Held = {
    id, agent, node, board, scroll, touch, scale: scaleOf(board), corner: Boolean(target?.closest('.b-corner')),
    size: boardNow(agent).find(block => block.id === id)?.size || 'm',
    grab: { x: at.x - rect.left, y: at.y - rect.top }, from: at, at, shift: { x: 0, y: 0 }, on: false, still: true, over: '', hold: 0, out: false, desk: null,
  };
  held = now;
  if (touch) now.hold = window.setTimeout(() => { if (held === now) begin(now); }, HOLD);
}
const shapeOf = (board: Block[]) => board.map(block => `${block.id} ${block.size}`).join();
/** Saves what the hand did; one that came back to its place changed nothing. */
function keep({ agent, id, corner }: Held, preview: Block[]) {
  const now = boardNow(agent), next = settled(preview, now, id), block = now.find(one => one.id === id);
  if (!block || shapeOf(next) === shapeOf(now)) return;
  const back = wayBack(agent, next); change(agent, next);
  tell(corner ? t`${nameOf(block)} changed` : t`${nameOf(block)} moved`, back);
}
function giveTo({ agent, id }: Held, desk: HTMLElement) {
  const snap = queryClient.getQueryData<BoardSnap>(['state']), who = whoAt(desk.dataset.desk || ''), block = boardNow(agent).find(one => one.id === id);
  const from = agent === 'main' ? snap?.mainAgent : snap?.specialists?.find(one => one.id === agent);
  if (who && block && from) void give({ ...from, main: agent === 'main' }, who, block);
}
/** Ends it. A press without a move only picks the block for the keyboard. */
export function drop(kept = true) {
  const now = held; if (!now) return;
  held = null; clearTimeout(now.hold); removeEventListener('keydown', escape, true);
  if (now.on) {
    const { preview } = useArrange.getState(), { x, y } = now.shift;
    now.node.style.transform = ''; now.node.style.transformOrigin = '';
    if (!now.corner) play(now.node, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }]);
    now.node.classList.remove('away'); dropChip(); put({ held: '', pulled: false, preview: null });
    if (now.out) { if (kept && now.desk) giveTo(now, now.desk); } else if (preview && kept) keep(now, preview);
  }
  now.node.focus({ preventScroll: true });
  // On a computer a press without a move opens the menu, and so does a finger that only rests on it.
  if (kept && now.still && !now.corner && (useArrange.getState().on || now.touch) && !matchMedia(PHONE).matches) openMenu(now.id, now.at);
}
export function move(event: React.PointerEvent<HTMLElement>) {
  const now = held; if (!now) return;
  now.at = { x: event.clientX, y: event.clientY };
  if (now.still && Math.hypot(now.at.x - now.from.x, now.at.y - now.from.y) < START) return;
  now.still = false;
  if (!now.on) {
    // A finger that moves at once wants to scroll.
    if (now.touch && !now.corner) { held = null; clearTimeout(now.hold); return; }
    begin(now);
  }
  if (now.corner) pull(now); else drag(now);
}
/** Holds the page still under a finger that carries a block. */
export const holdsPage = (event: TouchEvent) => { if (held?.on && event.cancelable) event.preventDefault(); };
