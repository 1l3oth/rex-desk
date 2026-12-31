import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Block } from './types';

// Pinned blocks stay in sight while the others scroll away under them. Each row of them stands below the one before, so every row
// must know how high those are. More of them than fit scroll along, or nothing else could be reached.
const MOST = 0.6;
const nodeOf = (board: HTMLElement, { id }: Block) => board.querySelector<HTMLElement>(`:scope > .b[data-block="${CSS.escape(id)}"]`);

function place(scroll: HTMLElement, board: HTMLElement, rows: Block[][]) {
  let top = 0;
  const gap = Number.parseFloat(getComputedStyle(board).rowGap) || 0;
  for (const row of rows) {
    const nodes = row.flatMap(block => nodeOf(board, block) || []);
    for (const node of nodes) node.style.setProperty('--at', `${top}px`);
    top += Math.max(0, ...nodes.map(node => node.offsetHeight)) + gap;
  }
  // While it is arranged, the tray at the foot takes a part of the height.
  const room = scroll.clientHeight - (scroll.querySelector<HTMLElement>('.b-tray')?.offsetHeight || 0);
  const loose = top > room * MOST;
  if (loose) board.dataset.loose = ''; else delete board.dataset.loose;
  scroll.style.setProperty('--pins', `${loose ? 0 : top}px`);
}

/** How much of the part that scrolls the pinned blocks cover. */
export const covered = (scroll: HTMLElement) => Number.parseFloat(scroll.style.getPropertyValue('--pins')) || 0;

/** Keeps the pinned blocks in their place; the answer goes on the part that scrolls. */
export function usePins(board: RefObject<HTMLElement | null>, rows: Block[][]) {
  const scroll = useRef<HTMLDivElement>(null), pinned = rows.filter(([block]) => block.pinned), latest = useRef(pinned), key = pinned.flat().map(block => `${block.id} ${block.size}`).join();
  useLayoutEffect(() => { latest.current = pinned; });
  useLayoutEffect(() => {
    const box = scroll.current, list = board.current; if (!box || !list) return;
    const again = () => place(box, list, latest.current), watch = new ResizeObserver(again);
    again(); watch.observe(box);
    for (const block of latest.current.flat()) { const node = nodeOf(list, block); if (node) watch.observe(node); }
    return () => watch.disconnect();
  }, [board, key]);
  useEffect(() => {
    const box = scroll.current; if (!box) return;
    const look = () => { if (box.scrollTop > 1) box.dataset.scrolled = ''; else delete box.dataset.scrolled; };
    look(); box.addEventListener('scroll', look, { passive: true }); return () => box.removeEventListener('scroll', look);
  }, []);
  // When there is more than fits, its scrollbar stays for good. Left to the browser it was taken away and put back at every change,
  // and every block was laid out twice for it.
  useLayoutEffect(() => {
    const box = scroll.current, list = board.current; if (!box || !list) return;
    const measure = () => { box.toggleAttribute('data-long', box.scrollHeight > box.clientHeight); }, watch = new ResizeObserver(measure);
    watch.observe(box); watch.observe(list); return () => watch.disconnect();
  }, [board]);
  return scroll;
}
