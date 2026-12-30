import { still } from '../lib/calm';
import { focusBlock, put, useArrange } from './arrange';
import { holdPlaces } from './glide';
import { StyleRows } from './style-rows';
import type { Block } from './types';

// A widget turns around, and on its back stands how it looks. What it shows goes on behind it, so nothing in it starts anew.
const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.b[data-block="${CSS.escape(id)}"]`);
const FAR = 'perspective(900px) rotateY(', EDGE = 90;
function flip(id: string) { holdPlaces(); put({ flipped: useArrange.getState().flipped === id ? '' : id }); }
async function half(node: HTMLElement) {
  try { await node.animate([{ transform: `${FAR}0)` }, { transform: `${FAR}${EDGE}deg)` }], { duration: 150, easing: 'ease-in' }).finished; }
  catch { /* the board moved meanwhile: it turns at once */ }
}
export async function turn(id: string) {
  const node = nodeOf(id); if (!node) return;
  if (!still()) await half(node);
  flip(id);
  requestAnimationFrame(() => {
    if (!still()) node.animate([{ transform: `${FAR}-${EDGE}deg)` }, { transform: `${FAR}0)` }], { duration: 240, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    node.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' });
    if (useArrange.getState().flipped === id) node.querySelector<HTMLElement>('.b-back [aria-pressed=true]')?.focus({ preventScroll: true }); else focusBlock(id);
  });
}
export const Back = ({ agent, block }: { agent: string; block: Block }) => <div className="b-back"><StyleRows agent={agent} block={block} asks={() => void turn(block.id)} /></div>;
