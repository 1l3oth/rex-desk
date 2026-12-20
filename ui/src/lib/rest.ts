// Never-ending animations (working rings, pings, shines, breathing dots) hold still when nobody is using the window: a few
// seconds after the last mouse move, key or touch, at once when the window is hidden or not in front, and always with
// reduced motion. They run again on the next move. Left running, they repainted the page every frame for hours, which
// kept the page and the drawing process busy at rest (over one core each) and went with the window turning black.
// They are held by a style rule, never by pause() and play(): an animation the page code has paused or played stops
// listening to the page's own styles, so a sleeping agent's still ring would start turning, and the skins' own rest rules
// would stop working. The rule marks only elements that carry an endless animation; one-shot ones (a panel sliding in,
// a toast) always finish. Tests may shorten the wait (globalThis.rexRestMs).
const restAfter = () => (globalThis as { rexRestMs?: number }).rexRestMs ?? 4000;
const root = document.documentElement;
const MARK = 'data-rest-hold';

const endless = (animation: Animation) => animation.effect?.getTiming().iterations === Infinity;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// The page's content policy refuses inline <style>; a constructed sheet is allowed.
function addRule() {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`html.at-rest [${MARK}],html.at-rest [${MARK}]::before,html.at-rest [${MARK}]::after{animation-play-state:paused!important}`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch { /* an old engine keeps its animations running */ }
}

let still = false;
let timer = 0;
let sweep = 0;

function hold() {
  for (const animation of document.getAnimations()) {
    if (!endless(animation) || animation.playState !== 'running') continue;
    const target = (animation.effect as KeyframeEffect | null)?.target;
    if (target && !target.hasAttribute(MARK)) target.setAttribute(MARK, '');
  }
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
    for (const element of document.querySelectorAll(`[${MARK}]`)) element.removeAttribute(MARK);
  }
  if (document.visibilityState !== 'visible' || !document.hasFocus()) { rest(); return; }
  timer = window.setTimeout(rest, restAfter());
}
// Clicking into a frame inside the page blurs the page but the window is still in front: hasFocus() says so.
const left = () => window.setTimeout(() => { if (!document.hasFocus()) rest(); }, 0);

let wired = false;
export function wireRest() {
  if (wired) return; wired = true;
  addRule();
  let last = 0;
  const moved = () => { const now = performance.now(); if (still || now - last > 500) { last = now; wake(); } };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, moved, { passive: true, capture: true });
  addEventListener('focus', wake);
  addEventListener('blur', left);
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? wake() : rest()));
  reduced.addEventListener('change', wake);
  wake();
}

export const atRest = () => still;
(globalThis as { __rexRest?: () => boolean }).__rexRest = atRest;
