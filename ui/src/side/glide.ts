import { still } from '../lib/calm';
import { covered } from './pins';

// Blocks that change their place glide there. Only transform and opacity move, and nothing runs between two changes.
const SOFT = 'cubic-bezier(.22, 1, .36, 1)';
let before: Map<Element, DOMRect> | null = null, focused: HTMLElement | null = null;
const blocksOf = (board: Element) => [...board.querySelectorAll<HTMLElement>(':scope > .b')];
/** The page is drawn smaller or larger with the text size; the pointer is not. */
export const scaleOf = (node: HTMLElement) => node.getBoundingClientRect().width / node.offsetWidth || 1;

export function play(node: Element, frames: Keyframe[], duration = 210, then: () => void = () => undefined) {
  if (still()) { then(); return; }
  node.animate(frames, { duration, easing: SOFT }).finished.then(then, then);
}
/** Call it right before the board changes. */
export function holdPlaces() {
  const board = document.querySelector('.b-board'); if (!board) return;
  focused = document.activeElement instanceof HTMLElement && board.contains(document.activeElement) ? document.activeElement : null;
  before = new Map(blocksOf(board).map(node => [node, node.getBoundingClientRect()]));
  requestAnimationFrame(() => { before = null; focused = null; }); // nothing changed after all
}
function glideOne(node: HTMLElement, from: DOMRect | undefined, scale: number) {
  if (!from) return play(node, [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], 220);
  for (const old of node.getAnimations()) if (!(old instanceof CSSAnimation)) old.cancel();
  const to = node.getBoundingClientRect(), x = (from.left - to.left) / scale, y = (from.top - to.top) / scale, resized = Math.abs(from.width - to.width) > 3 || Math.abs(from.height - to.height) > 3;
  const size = resized ? ` scale(${from.width / to.width}, ${from.height / to.height})` : '';
  if (resized) node.style.transformOrigin = '0 0';
  if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5 || resized) play(node, [{ transform: `translate(${x}px, ${y}px)${size}` }, { transform: 'none' }], 320, () => { node.style.transformOrigin = ''; });
  if (Math.abs(from.width - to.width) < 2) return;
  for (const child of node.children) play(child, [{ opacity: 0.15 }, { opacity: 1 }], 200);
}
/** Call it right after: every block but the held one glides from where it was. A block that was moved in the page keeps the keyboard. */
export function glide(board: HTMLElement, held = '') {
  const from = before, was = focused; before = null; focused = null;
  if (!from) return;
  const scale = scaleOf(board);
  for (const node of blocksOf(board)) if (node.dataset.block !== held) glideOne(node, from.get(node), scale);
  if (was?.isConnected && was !== document.activeElement) was.focus({ preventScroll: true });
}
/** Scrolls only as far as needed to show the block. */
export function show(id: string) {
  const node = document.querySelector<HTMLElement>(`.b[data-block="${CSS.escape(id)}"]`), box = node?.closest<HTMLElement>('.b-scroll'); if (!node || !box) return;
  // A pinned one is always in sight, and the others go under the pinned ones.
  const pins = covered(box); if (pins && node.classList.contains('pin')) return;
  const foot = box.querySelector<HTMLElement>('.b-foot')?.offsetHeight || 0, view = box.clientHeight - foot, top = node.offsetTop, bottom = top + node.offsetHeight;
  if (top >= box.scrollTop + pins && bottom <= box.scrollTop + view) return;
  box.scrollTo({ top: Math.max(0, Math.min(top - pins - 8, bottom - view + 24)), behavior: still() ? 'auto' : 'smooth' });
}
