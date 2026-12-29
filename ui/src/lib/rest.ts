// Never-ending animations run at the screen's own rate for as long as the window can be seen: in front or behind another
// window, in use or not. The browser runs them; no timer here moves them (Rex: stepped or held motion looks frozen).
// They hold still only when nobody can see them (hidden, minimized, closed to the tray or fully behind other windows) and with reduced
// motion. Such a desktop window still calls itself visible, so the shell says when it is out of sight (tell_sight in desktop main.rs).
// Calm holds nothing here: who works and what loads must stay visible. It stills only what is there for show, each in its own style file.
// They are held by a style rule, never by pause() and play(): an animation the page code has paused or played stops
// listening to the page's own styles, so a sleeping agent's still ring would start turning. The rule marks only elements that
// carry an endless animation; one-shot ones (a panel sliding in, a toast) always finish.
import { less, onStill } from './calm';

const root = document.documentElement;
const MARK = 'data-rest-hold';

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
  if (less() || !seen()) {
    root.classList.add('at-rest'); hold();
    // Rings and pings added meanwhile (a new reply, an agent starting) hold still too.
    if (!sweep) sweep = window.setInterval(hold, 1500);
  } else if (sweep) {
    window.clearInterval(sweep); sweep = 0;
    root.classList.remove('at-rest');
    for (const element of document.querySelectorAll(`[${MARK}]`)) element.removeAttribute(MARK);
  }
}

// React listens for every kind of event there is. Once anything listens for "animationiteration", the browser wakes the page at the end of
// each round of each animation, 25 times a second while four agents work, only to find that nobody wants to know. Nothing here uses it.
function ignoreRounds() {
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: [EventListenerOrEventListenerObject | null, (boolean | AddEventListenerOptions)?]) {
    if (type !== 'animationiteration') listen.call(this, type, ...rest);
  };
}

let wired = false;
// Before the first React root: a listener that was there once counts for as long as the page lives.
export function wireRest() {
  if (wired) return; wired = true;
  ignoreRounds();
  addRule();
  document.addEventListener('visibilitychange', look);
  addEventListener('rex-sight', look);
  onStill(look);
  look();
}
