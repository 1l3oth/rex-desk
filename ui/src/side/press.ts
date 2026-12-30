import { useArrange } from './arrange';
import { PHONE } from './drag';
import { openMenu } from './menu';

// What opens the menu of a widget without editing the board: a right click, or a finger that rests on it.
const HOLD = 480, FAR = 8, OWN_MENU = 'input, textarea, [contenteditable]';
let clock = 0, from = { x: 0, y: 0 };
const blockAt = (target: EventTarget) => target instanceof Element && !target.closest(OWN_MENU) ? target.closest<HTMLElement>('.b-board > .b')?.dataset.block : undefined;

export function rightClick(event: React.MouseEvent<HTMLElement>) {
  const id = blockAt(event.target); if (!id || event.defaultPrevented || matchMedia(PHONE).matches) return;
  event.preventDefault(); endWait(); openMenu(id, { x: event.clientX, y: event.clientY });
}
export function waitForMenu(event: React.PointerEvent<HTMLElement>) {
  endWait(); const id = blockAt(event.target), title = event.target instanceof Element && event.target.closest('.b > header');
  // The title line picks the widget up, and opens the menu when it is let go in its place (drag.ts).
  if (!id || title || event.pointerType === 'mouse' || useArrange.getState().on || matchMedia(PHONE).matches) return;
  from = { x: event.clientX, y: event.clientY }; clock = window.setTimeout(() => openMenu(id, from), HOLD);
}
export function keepsStill(event: React.PointerEvent<HTMLElement>) { if (clock && Math.hypot(event.clientX - from.x, event.clientY - from.y) > FAR) endWait(); }
export function endWait() { clearTimeout(clock); clock = 0; }
