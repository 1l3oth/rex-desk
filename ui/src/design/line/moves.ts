import { calm, less, still } from '../../lib/calm';

// The movements of the light line. Each runs once, only transform and opacity, and one that is cut short goes on from where it is.
// What the screen measures is written back divided by the text size: the app is drawn at 90 %, a rectangle comes back at that size.
export const GLIDE = 'cubic-bezier(.22,.8,.24,1)';
const MINE = 'light-line', FADE = [{ opacity: 0 }, { opacity: 1 }];
export const zoomOf = (node: HTMLElement) => node.getBoundingClientRect().width / node.offsetWidth || 1;

export function move(node: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
  if (less()) return null;
  const run = node.animate(frames, { easing: GLIDE, ...options }); run.id = MINE;
  return run;
}
/** Calm has no way to go: things are there, softly. */
export const fadeIn = (node: Element, duration = 500, delay = 0) => move(node, FADE, { duration, delay, fill: 'backwards' });
export const comeUp = (node: Element) => calm() ? fadeIn(node) : move(node, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 520 });

/** Glides to where it stands now, from x and y beside it, and from wherever an earlier glide has brought it. */
export function slideFrom(node: HTMLElement, x: number, y: number, duration: number) {
  if (still()) return;
  const runs = node.getAnimations().filter(run => run.id === MINE), style = getComputedStyle(node);
  const from = new DOMMatrix(runs.length && style.transform !== 'none' ? style.transform : ''), opacity = runs.length ? style.opacity : '1';
  for (const run of runs) run.cancel();
  from.e += x; from.f += y;
  if (from.isIdentity && opacity === '1') return;
  move(node, [{ transform: from.toString(), transformOrigin: '0 0', opacity }, { transform: 'none', transformOrigin: '0 0', opacity: 1 }], { duration });
}

// ---- The chat around the line
const feedOf = (node: Element) => node.closest<HTMLElement>('.feed');
const rowsOf = (node: Element) => [...(node.closest('.feed-flow') || node.parentElement)?.children || []].filter(row => row instanceof HTMLElement);
/** The rows in sight, and those a glide of `by` brings into sight. The last ones first, so a long chat costs nothing. */
function inSight(node: Element, by = 0) {
  const box = feedOf(node)?.getBoundingClientRect(), rows = rowsOf(node); if (!box) return rows;
  const first = rows.findLastIndex(row => { const at = row.getBoundingClientRect(); return at.height > 0 && at.bottom < box.top - by; });
  return rows.slice(first + 1);
}
const clips = new WeakMap<HTMLElement, number>();
/** What glides up from below must not make the chat longer meanwhile: it would be followed to an end that is not there. */
function clip(box: HTMLElement, duration: number) {
  const inner = box.firstElementChild; if (!(inner instanceof HTMLElement)) return;
  clearTimeout(clips.get(inner)); inner.style.overflow = 'clip';
  clips.set(inner, window.setTimeout(() => { inner.style.overflow = ''; }, duration + 60));
}
/** The chat stands at its end and got longer: goes there at once, and says how far that was. The rows glide with glideRows. */
export function toEnd(node: Element) {
  const box = feedOf(node); if (box?.dataset.end !== 'on') return 0;
  const was = box.scrollTop; box.scrollTop = box.scrollHeight;
  const by = box.scrollTop - was; return still() || by < 1 || by > box.clientHeight ? 0 : by;
}
export function glideRows(node: Element, by: number, duration = 620) {
  const box = feedOf(node); if (!by || !box) return;
  clip(box, duration);
  for (const row of inSight(node, by * zoomOf(box))) slideFrom(row, 0, by, duration);
}
export const makeRoom = (node: Element) => glideRows(node, toEnd(node));

// ---- One icon joins those that are done
/** From the big icon along the line, behind the words, to its place at the right end. */
export function dock(one: HTMLElement, x: number, y: number) {
  if (calm()) { fadeIn(one); return; }
  one.style.zIndex = '-1';
  const run = move(one, [
    { transform: `translate(${x}px,${y}px) scale(1.333)`, transformOrigin: '0 0', opacity: 1 }, { opacity: 0.3, offset: 0.25 }, { opacity: 0.3, offset: 0.6 },
    { transform: 'none', transformOrigin: '0 0', opacity: 1 },
  ], { duration: 900, easing: 'cubic-bezier(.5,.05,.15,1)' });
  const ready = () => { one.style.zIndex = ''; };
  if (run) run.finished.then(ready, ready); else ready();
}

// ---- The turn ends: the line that worked leaves in the same moment as the one that is done comes
type Left = { feed: HTMLElement | null; steps: Set<string>; icons: Map<string, DOMRect>; big: DOMRect; ghost: HTMLElement; by: number | null; taken: boolean };
let left: Left | null = null;
/** Called while it is still on the page. */
export function leave(row: HTMLElement, steps: string[]) {
  const big = row.querySelector('.wl-i')?.getBoundingClientRect(); if (!big?.width || less() || !row.closest('.feed-flow > .steps')) return;
  const icons = [...row.querySelectorAll<HTMLElement>('.wl-sm')].map(one => [one.dataset.step || '', one.getBoundingClientRect()] as const).filter(([, at]) => at.width);
  const ghost = row.cloneNode(true) as HTMLElement; ghost.classList.add('wl-gone'); ghost.setAttribute('aria-hidden', 'true'); ghost.tabIndex = -1;
  left = { feed: feedOf(row), steps: new Set(steps), icons: new Map(icons), big, ghost, by: null, taken: false };
  queueMicrotask(() => { left = null; });
}
function fadeOut(was: Left, place: HTMLElement) {
  was.taken = true; place.append(was.ghost);
  const gone = () => was.ghost.remove(), run = move(was.ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, fill: 'forwards' });
  if (run) run.finished.then(gone, gone); else gone();
}
const homeward = (one: HTMLElement, from: { x: number; y: number; size: number; opacity: number }, slot: { x: number; y: number }, at: number) => {
  one.style.zIndex = '-1';
  const ready = () => { one.style.zIndex = ''; }, origin = { transformOrigin: '0 0', opacity: 1 };
  move(one, [
    { transform: `translate(${from.x}px,${from.y}px) scale(${from.size})`, ...origin, opacity: from.opacity, easing: 'cubic-bezier(.45,.05,.2,1)' },
    { transform: `translate(${slot.x}px,${slot.y}px)`, ...origin, offset: 0.4 + at * 0.022, easing: 'cubic-bezier(.6,0,.12,1)' }, { transform: 'none', ...origin },
  ], { duration: 1250, easing: 'linear' })?.finished.then(ready, ready);
};
/** The last icon joins the others at the right end, as after every step; then all of them come home to the left together. */
export function comeHome(place: HTMLElement, steps: string[]) {
  const was = left; if (!was || was.feed !== feedOf(place) || !steps.some(id => was.steps.has(id))) return;
  const row = place.querySelector<HTMLElement>('.wl'); if (!row) return;
  fadeOut(was, place);
  const by = toEnd(place), zoom = zoomOf(place), all = [...row.querySelectorAll<HTMLElement>('.wl-sm')], words = row.querySelectorAll('.wl-n, time, .wl-more');
  const had = [...was.icons.values()], end = had.at(-1)?.left ?? was.big.left, level = had[0]?.top ?? was.big.top + 3 * zoom;
  was.by = by;
  if (calm()) { for (const one of [...all, ...words]) fadeIn(one, 500, 100); return; }
  const sames = new Map([...was.ghost.querySelectorAll<HTMLElement>('.wl-sm')].map(one => [one.dataset.kind, was.icons.get(one.dataset.step || '')]));
  all.map(one => [one, one.getBoundingClientRect()] as const).forEach(([one, is], at) => {
    // Its own picture, the large one for the last step, another one of its kind; and a kind that is no more in sight comes out of the "+38".
    const id = one.dataset.step || '', seen = was.icons.get(id) || (id === steps.at(-1) || !had.length ? was.big : sames.get(one.dataset.kind)), from = seen || had[0];
    const slot = had.length ? end - (all.length - 1 - at) * 26 * zoom : was.big.left, near = (x: number, y: number) => ({ x: (x - is.left) / zoom, y: (y - is.top) / zoom - by });
    homeward(one, { ...near(from.left, from.top), size: from.width / is.width, opacity: seen ? 1 : 0 }, near(slot, level), at);
  });
  for (const one of words) fadeIn(one, 480, 1010);
  glideRows(place, by);
}
/** The answer that takes the place of the line glides in. */
export function answers(msg: HTMLElement) {
  const was = left, bubble = msg.querySelector('.bubble'); if (!was || !bubble || was.feed !== feedOf(msg)) return;
  if (!was.taken) fadeOut(was, msg);
  if (was.by === null) { was.by = toEnd(msg); glideRows(msg, was.by); }
  const quiet = calm();
  move(bubble, [{ opacity: 0, transform: quiet ? 'none' : 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: quiet ? 100 : 480, fill: 'backwards' });
}

// ---- Press: the steps unroll, what stands below glides down
type Unroll = {
  /** The line or the step that was pressed. */ from: HTMLElement; change: () => void; fresh: () => Element | null;
  /** It works: the chat stays at its end. */ follow: boolean; duration?: number;
};
export function unroll({ from, change, fresh, follow, duration = 520 }: Unroll) {
  const place = from.closest<HTMLElement>('.steps') || from, mates = from === place ? [] : [...from.parentElement?.children || []].filter(one => one instanceof HTMLElement);
  const tops = new Map([...inSight(place), ...mates].map(one => [one, one.getBoundingClientRect().top]));
  change();
  if (follow) toEnd(place); else feedOf(place)?.dispatchEvent(new Event('rex-read'));
  if (still()) { const now = fresh(); if (now) fadeIn(now, 240); return; }
  const zoom = zoomOf(place), high = innerHeight, by = new Map([...tops].map(([one, top]) => [one, (top - one.getBoundingClientRect().top) / zoom]));
  const whole = by.get(place) || 0;
  for (const [one, far] of by) { const own = mates.includes(one) ? far - whole : far; if (Math.abs(own) > 0.5 && Math.abs(own) < high) slideFrom(one, 0, own, duration); }
  const box = feedOf(place); if (box) clip(box, duration);
  const now = fresh(); if (now) move(now, [{ opacity: 0, clipPath: 'inset(0 0 100% 0)' }, { opacity: 1, clipPath: 'inset(0 0 0% 0)' }], { duration });
}
