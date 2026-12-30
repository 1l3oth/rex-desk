import { live } from '../../classic/live';
import { voiceOnScreen } from '../../lib/query';
import { inSight } from './data';

// The moment a banner may pop up: it never comes between the person and what they are doing.
const REST = 3000, LOOK = 250, WORDS = ['keydown', 'input', 'compositionupdate'];
const OPEN = '[role=dialog],[role=alertdialog],[aria-modal=true],[role=menu],[role=listbox],dialog[open],.dialog-back,.agp-modal,.tour-back,.tour-wait,.survey-back,.wlc,.cp-back,#star-card';
const isShown = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
/** Another window lies over the desk: a dialog, a menu, the first setup. */
export const isCovered = () => [...document.querySelectorAll(OPEN)].some(element => !element.closest('.bn') && isShown(element));
// Inside a frame (a widget, a page) nobody can see from here whether the person types.
const inFrame = () => document.hasFocus() && document.activeElement?.tagName === 'IFRAME' && !document.activeElement.closest('.bn');
// A notice of an agent goes away by itself after a few seconds.
const isTold = () => document.querySelector('.nt-pop') !== null;
const isTalking = () => voiceOnScreen() || live.micBusy?.() === true;

/** Runs once when it is quiet: for 3 seconds nobody typed, nothing else is open and nobody talks. may: what else must hold. Gives back what ends it. */
export function whenQuiet(may: () => boolean, run: () => void) {
  let typed = performance.now();
  const types = () => { typed = performance.now(); };
  for (const kind of WORDS) addEventListener(kind, types, { capture: true, passive: true });
  const end = () => { clearInterval(timer); for (const kind of WORDS) removeEventListener(kind, types, true); };
  const timer = setInterval(() => {
    if (performance.now() - typed < REST || !may() || !inSight() || inFrame() || isTalking() || isTold() || isCovered()) return;
    end(); run();
  }, LOOK);
  return end;
}
