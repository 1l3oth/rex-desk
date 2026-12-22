// Never-ending animations hold still when nobody is using the window: a few seconds after the last mouse move, key or touch,
// at once when the window is hidden or not in front, and always with reduced motion. They run again on the next move. Left
// running, they repainted the page every frame for hours, which kept the page and the drawing process busy at rest (over one
// core each) and went with the window turning black.
// Motion that means an agent is working (WORKING below) keeps moving while the window can be seen, in front or not, so a
// glance at a second monitor tells who works. At rest it moves at its normal speed in 15 steps a second, all in the same frame:
// held like the rest, with its time moved on by a timer. Setting the time of a held animation does not cut it off from the
// page's styles, unlike pause() and play(). Hidden or minimized, and with reduced motion, it stops too. A minimized desktop
// window still calls itself visible, so the shell says when the window is out of sight (tell_sight in desktop main.rs).
// They are held by a style rule, never by pause() and play(): an animation the page code has paused or played stops
// listening to the page's own styles, so a sleeping agent's still ring would start turning, and the skins' own rest rules
// would stop working. The rule marks only elements that carry an endless animation; one-shot ones (a panel sliding in,
// a toast) always finish. Tests may shorten the wait (globalThis.rexRestMs).
const restAfter = () => (globalThis as { rexRestMs?: number }).rexRestMs ?? 4000;
const root = document.documentElement;
const MARK = 'data-rest-hold';
// 15 frames a second at normal speed, picked by Rex 12-22 (five at half speed looked like lag). A late timer moves the motion
// on by the time that really passed, so its speed stays right; after a long stall it goes on from where it was.
const STEP_MS = 1000 / 15, LONGEST_MS = 500;
// Drawn only while an agent works: its row in the list, its clones, the title bar count, the island's step, the chat's live parts.
const WORKING = [
  '.item.is-working .avwrap', '.item.is-working .sub', '.item.is-working .rex-core *', '.mini.on', '.win-working i', '.island .pbt-step.current .pbt-dot',
  '.ch-badge svg', '.typing .dots i', '.live-caret', '.lw-segs i.current', '.lw-dot', '.tl-st.run', '.sa-dot.working', '.tm-dot.live',
].join(',');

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
let stepper = 0;
let stepping: Animation[] = [];
let steppedAt = 0;

const targetOf = (animation: Animation) => (animation.effect as KeyframeEffect | null)?.target;
const visible = () => document.visibilityState === 'visible' && !(globalThis as { __rexOutOfSight?: boolean }).__rexOutOfSight;
const inUse = () => visible() && document.hasFocus();
const seen = () => visible() && !reduced.matches;

function hold() {
  const all = document.getAnimations().filter(endless);
  for (const animation of all) {
    const target = targetOf(animation);
    if (animation.playState === 'running' && target && !target.hasAttribute(MARK)) target.setAttribute(MARK, '');
  }
  stepping = seen() ? all.filter(animation => targetOf(animation)?.matches(`[${MARK}]:is(${WORKING})`)) : [];
  if (stepping.length && !stepper) { steppedAt = performance.now(); stepper = window.setInterval(step, STEP_MS); }
  else if (!stepping.length) stopSteps();
}
function step() {
  // One that ended, or whose agent stopped working, is left where it is.
  stepping = stepping.filter(animation => animation.playState === 'paused' && targetOf(animation)?.matches(WORKING));
  const now = performance.now(), passed = Math.min(now - steppedAt, LONGEST_MS); steppedAt = now;
  for (const animation of stepping) animation.currentTime = Number(animation.currentTime) + passed;
  if (!stepping.length) stopSteps();
}
function stopSteps() { window.clearInterval(stepper); stepper = 0; stepping = []; }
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
    window.clearInterval(sweep); sweep = 0; stopSteps();
    for (const element of document.querySelectorAll(`[${MARK}]`)) element.removeAttribute(MARK);
  }
  if (!inUse()) { rest(); return; }
  timer = window.setTimeout(rest, restAfter());
}
// Clicking into a frame inside the page blurs the page but the window is still in front: hasFocus() says so.
const left = () => window.setTimeout(() => { if (!document.hasFocus()) rest(); }, 0);

let wired = false;
export function wireRest() {
  if (wired) return; wired = true;
  addRule();
  let last = 0;
  // The mouse passing over a window that is not in front changes nothing: waking each time would hold the steps back.
  const moved = () => { if (still && !inUse()) return; const now = performance.now(); if (still || now - last > 500) { last = now; wake(); } };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, moved, { passive: true, capture: true });
  addEventListener('focus', wake);
  addEventListener('blur', left);
  const sight = () => (visible() ? wake() : rest());
  document.addEventListener('visibilitychange', sight);
  addEventListener('rex-sight', sight);
  reduced.addEventListener('change', wake);
  wake();
}

export const atRest = () => still;
(globalThis as { __rexRest?: () => boolean }).__rexRest = atRest;
