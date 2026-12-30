import { t } from '../lib/i18n';
import { nameOf } from './blocks';
import { nameOfWho, whoAt } from './give';
import { scaleOf } from './glide';
import { queryClient } from '../lib/query';
import type { Block, BoardSnap } from './types';

// A widget on its way from the right side to a desk of the left one: a small sign at the pointer, and the desk under it lights up.
type Point = { x: number; y: number };
let chip: HTMLElement | null = null, lit: HTMLElement | null = null;
const light = (desk: HTMLElement | null) => { if (desk === lit) return; lit?.classList.remove('give'); lit = desk; desk?.classList.add('give'); };

/** The desk under the pointer. */
export function leftDesk({ x, y }: Point, was: HTMLElement | null) {
  const at = document.elementFromPoint(x, y)?.closest<HTMLElement>('#rail [data-desk]') || null;
  if (at !== was || at !== lit) light(at);
  return at;
}
/** The same picture as in its head: the face of who made it, or its small sign. */
function make(node: HTMLElement) {
  const sign = document.createElement('div'), face = node.querySelector('header :is(.av, svg)'), words = document.createElement('b');
  sign.className = 'b-pop b-carry'; if (face) sign.append(face.cloneNode(true)); sign.append(words);
  document.querySelector('.chat-shell')?.append(sign); return sign;
}
export function chipAt(node: HTMLElement, block: Block, { x, y }: Point, desk: HTMLElement | null) {
  chip ||= make(node);
  const snap = queryClient.getQueryData<BoardSnap>(['state']), who = desk && whoAt(desk.dataset.desk || ''), words = chip.querySelector('b'), scale = scaleOf(document.getElementById('side') || node);
  const text = who && snap ? t`Give it to ${nameOfWho(snap, who).name}` : nameOf(block); if (words && words.textContent !== text) words.textContent = text;
  chip.style.transform = `translate(${x / scale + 10}px, ${y / scale - 18}px)`;
}
export function dropChip() { chip?.remove(); chip = null; light(null); }
