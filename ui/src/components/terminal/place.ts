import { create } from 'zustand';
import { layout, setStyle, topEdge, type Geo } from '../files/window';

// Where the terminal window stands. Until the person moves it: over the chat, clear of the message box.
const MIN_W = 380, MIN_H = 200, HEAD = 64, TALL = 318, GEO = 'rex-desk-terminals-geo', AWAY = 'rex-desk-terminals-away';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
// away: it moves out of the way while the person types in the chat.
export const usePlace = create<{ big: boolean; away: boolean }>(() => ({ big: false, away: read(AWAY) !== 'off' }));
const narrow = () => innerWidth <= 760;
const box = () => document.querySelector<HTMLElement>('section.tw');
const composer = () => document.getElementById('composer');

let moved: Geo | null = null, dodged: { big: boolean } | null = null;
try { moved = JSON.parse(read(GEO) || 'null'); } catch { /* not a place */ }

const lowest = () => (composer()?.getBoundingClientRect().top ?? innerHeight) - 8;
function home(): Geo {
  const { main, side } = layout(), at = main || document.getElementById('stage')?.getBoundingClientRect(), x = (at?.left ?? 0) + 8, right = at?.right ?? innerWidth, y = topEdge() + HEAD;
  const usual = { x, y, w: Math.min(right, side && side.left > x + MIN_W ? side.left : right) - 8 - x, h: TALL };
  // The card that starts a command stays free, because its buttons are still needed: below the window, or above it in a short chat.
  const card = document.querySelector('.scard')?.getBoundingClientRect(); if (!card || card.bottom <= y || card.top >= y + TALL + 8) return usual;
  const over = card.top - 8 - y, under = lowest() - card.bottom - 8;
  return over >= MIN_H ? { ...usual, h: over } : under >= MIN_H ? { ...usual, y: card.bottom + 8, h: Math.min(under, TALL) } : usual;
}
// Whole on the screen, also when the app's window has become smaller since.
function fit({ x, y, w, h }: Geo): Geo {
  const top = topEdge(), wide = Math.min(Math.max(w, MIN_W), innerWidth - 16), high = Math.min(Math.max(h, MIN_H), innerHeight - 16 - top);
  return { w: wide, h: high, x: Math.min(Math.max(x, 0), innerWidth - wide), y: Math.min(Math.max(y, top), innerHeight - high) };
}
// Just above the message box, as tall as it was when there is room.
function above(): Geo {
  const at = fit(moved || home()), low = lowest(), h = Math.min(at.h, low - topEdge() - 8);
  return { ...at, h, y: low - h };
}
export function place() {
  const node = box(); if (!node) return;
  if (usePlace.getState().big || narrow()) for (const key of ['left', 'top', 'width', 'height', 'right', 'bottom'] as const) node.style[key] = '';
  else setStyle(node, dodged ? above() : fit(moved || home()));
}
// Its size and place change in one short move, so the eye can follow it.
function slide(run: () => void) { const node = box(); node?.classList.add('easing'); run(); setTimeout(() => node?.classList.remove('easing'), 220); }

/** A card for the terminal came, went, or changed its size. */
export const settle = () => { if (!moved && !dodged && !usePlace.getState().big) slide(place); };

export function dodge() {
  const node = box(), under = document.querySelector('#composer .composer-inner')?.getBoundingClientRect(); if (!node || !under || dodged || narrow() || !usePlace.getState().away || node.classList.contains('hidden')) return;
  const at = node.getBoundingClientRect(); if (at.bottom <= under.top + 2 || at.top >= under.bottom || at.right <= under.left || at.left >= under.right) return;
  dodged = { big: usePlace.getState().big }; usePlace.setState({ big: false }); slide(place);
}
export function undodge() { const before = dodged; if (!before) return; dodged = null; usePlace.setState({ big: before.big }); slide(place); }
export function toggleBig() { dodged = null; usePlace.setState({ big: !usePlace.getState().big }); slide(place); }
export function toggleAway() { const away = !usePlace.getState().away; write(AWAY, away ? 'on' : 'off'); usePlace.setState({ away }); return away; }

export function startMove(event: PointerEvent) {
  const node = event.currentTarget as HTMLElement, target = event.target as HTMLElement; if (event.button !== 0 || usePlace.getState().big || narrow()) return;
  const edge = target.closest<HTMLElement>('.fw-rs')?.dataset.edge || '', grab = !edge && target.closest('.fw-head') && !target.closest('button'); if (!edge && !grab) return;
  event.preventDefault();
  const start = node.getBoundingClientRect(), from = { x: event.clientX, y: event.clientY };
  let last: Geo | null = null;
  node.classList.add('moving'); node.setPointerCapture(event.pointerId);
  const move = (next: PointerEvent) => {
    const dx = next.clientX - from.x, dy = next.clientY - from.y, top = topEdge(); if (!last && !dx && !dy) return;
    let { left: x, top: y, width: w, height: h } = start;
    if (grab) { x += dx; y += dy; }
    if (edge.includes('e')) w = Math.max(w + dx, MIN_W);
    if (edge.includes('s')) h = Math.max(h + dy, MIN_H);
    if (edge.includes('w')) { const width = Math.max(w - dx, MIN_W); x += w - width; w = width; }
    if (edge.includes('n')) { const height = Math.max(h - dy, MIN_H); y += h - height; h = height; }
    last = { w: Math.min(w, innerWidth - 16), h: Math.min(h, innerHeight - 16 - top), x: Math.min(Math.max(x, 8 - w + 120), innerWidth - 120), y: Math.min(Math.max(y, top), innerHeight - 40) };
    setStyle(node, last);
  };
  const stop = () => {
    node.classList.remove('moving'); node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', stop); node.removeEventListener('pointercancel', stop);
    if (last) { moved = last; write(GEO, JSON.stringify(last)); }
  };
  node.addEventListener('pointermove', move); node.addEventListener('pointerup', stop); node.addEventListener('pointercancel', stop);
}

/** Follows the chat: another page, the list or the side panel opened, the message box grew. Gives back what ends it. */
export function follow() {
  const seen = new ResizeObserver(() => { if (!moved || dodged) place(); }), stage = document.getElementById('stage');
  const look = () => { seen.disconnect(); for (const item of [stage, document.querySelector('.stage-main'), composer()]) if (item) seen.observe(item); };
  // The page inside comes and goes with the address; the stage around it stays.
  const pages = new MutationObserver(look); if (stage) pages.observe(stage, { childList: true });
  look(); addEventListener('resize', place);
  return () => { seen.disconnect(); pages.disconnect(); removeEventListener('resize', place); };
}
