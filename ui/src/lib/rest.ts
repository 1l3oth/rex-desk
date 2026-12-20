// Never-ending animations (working rings, pings, shines, breathing dots) hold still when nobody is using the window: a few
// seconds after the last mouse move, key or touch, at once when the window is hidden or not in front, and always with
// reduced motion. They run again on the next move. Left running, they repainted the page every frame for hours, which
// kept the page and the drawing process busy at rest (over one core each) and went with the window turning black.
// Only endless animations are touched: one-shot ones (a panel sliding in, a toast) always finish.
// Tests may shorten the wait (globalThis.rexRestMs).
const restAfter = () => (globalThis as { rexRestMs?: number }).rexRestMs ?? 4000;
const root = document.documentElement;

const endless = (animation: Animation) => animation.effect?.getTiming().iterations === Infinity;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let still = false;
let timer = 0;
let sweep = 0;

function hold() {
  for (const animation of document.getAnimations()) if (endless(animation) && animation.playState === 'running') animation.pause();
}
function rest() {
  still = true;
  root.classList.add('at-rest');
  hold();
  // Rings and pings added while at rest (a new reply, an agent starting) hold still too.
  if (!sweep) sweep = window.setInterval(hold, 1500);
}
function wake() {
  window.clearTimeout(timer);
  if (reduced.matches) { rest(); return; }
  if (still) {
    still = false;
    root.classList.remove('at-rest');
    window.clearInterval(sweep); sweep = 0;
    for (const animation of document.getAnimations()) if (endless(animation) && animation.playState === 'paused') animation.play();
  }
  if (document.visibilityState !== 'visible' || !document.hasFocus()) { rest(); return; }
  timer = window.setTimeout(rest, restAfter());
}

let wired = false;
export function wireRest() {
  if (wired) return; wired = true;
  let last = 0;
  const moved = () => { const now = performance.now(); if (still || now - last > 500) { last = now; wake(); } };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, moved, { passive: true, capture: true });
  addEventListener('focus', wake);
  addEventListener('blur', rest);
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? wake() : rest()));
  reduced.addEventListener('change', wake);
  wake();
}

export const atRest = () => still;
(globalThis as { __rexRest?: () => boolean }).__rexRest = atRest;
