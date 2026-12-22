// Never-ending animations run at the screen's own rate for as long as the window can be seen: in front or behind another
// window, in use or not. The browser runs them; no timer here moves them (Rex: stepped or held motion looks frozen).
// They hold still only when nobody can see them (hidden, minimized or closed to the tray) and with reduced motion. A minimized
// desktop window still calls itself visible, so the shell says when it is out of sight (tell_sight in desktop main.rs).
// They are held by a style rule, never by pause() and play(): an animation the page code has paused or played stops
// listening to the page's own styles, so a sleeping agent's still ring would start turning. The rule marks only elements that
// carry an endless animation; one-shot ones (a panel sliding in, a toast) always finish.
const root = document.documentElement;
const MARK = 'data-rest-hold';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// The page's content policy refuses inline <style>; a constructed sheet is allowed.
function addRule() {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`html.at-rest [${MARK}],html.at-rest [${MARK}]::before,html.at-rest [${MARK}]::after{animation-play-state:paused!important}`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch { /* an old engine keeps its animations running */ }
}

let sweep = 0;
const seen = () => document.visibilityState === 'visible' && !(globalThis as { __rexOutOfSight?: boolean }).__rexOutOfSight;

function hold() {
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running' || animation.effect?.getTiming().iterations !== Infinity) continue;
    (animation.effect as KeyframeEffect).target?.setAttribute(MARK, '');
  }
}
function look() {
  const still = reduced.matches || !seen();
  if (still) {
    root.classList.add('at-rest'); hold();
    // Rings and pings added meanwhile (a new reply, an agent starting) hold still too.
    if (!sweep) sweep = window.setInterval(hold, 1500);
  } else if (sweep) {
    window.clearInterval(sweep); sweep = 0;
    root.classList.remove('at-rest');
    for (const element of document.querySelectorAll(`[${MARK}]`)) element.removeAttribute(MARK);
  }
}

let wired = false;
export function wireRest() {
  if (wired) return; wired = true;
  addRule();
  document.addEventListener('visibilitychange', look);
  addEventListener('rex-sight', look);
  reduced.addEventListener('change', look);
  look();
}
