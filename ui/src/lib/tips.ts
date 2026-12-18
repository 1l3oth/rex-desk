// One tooltip for every icon button that has data-tip: its name, and its shortcut from data-keys. It sits under the button
// (above it when there is no room, or beside it with data-tip-side="right") and stays inside the window, so it never covers
// what is hovered and is never cut off. Icons sit in rows, so below never hides the next icon. Touch has no hover: no tooltip.
const GAP = 8, EDGE = 8, FIRST = 450, WARM = 600;
let box: HTMLDivElement | null = null, owner: HTMLElement | null = null, timer = 0, lastHide = 0;

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
type Size = { width: number; height: number };
// Where the tip goes for a button: beside it on the preferred side, else the opposite side, else above or below; then kept inside the window.
export function placeTip(at: Rect, tip: Size, view: Size, side: 'right' | 'bottom' = 'bottom') {
  const fitsRight = at.right + GAP + tip.width <= view.width - EDGE, fitsLeft = at.left - GAP - tip.width >= EDGE;
  const fitsBelow = at.bottom + GAP + tip.height <= view.height - EDGE;
  const clampX = (x: number) => Math.max(EDGE, Math.min(x, view.width - EDGE - tip.width));
  const clampY = (y: number) => Math.max(EDGE, Math.min(y, view.height - EDGE - tip.height));
  if (side === 'right' && (fitsRight || fitsLeft)) return { left: fitsRight ? at.right + GAP : at.left - GAP - tip.width, top: clampY(at.top + at.height / 2 - tip.height / 2), side: fitsRight ? 'right' : 'left' };
  return { left: clampX(at.left + at.width / 2 - tip.width / 2), top: fitsBelow ? at.bottom + GAP : Math.max(EDGE, at.top - GAP - tip.height), side: fitsBelow ? 'bottom' : 'top' };
}

function hide() {
  clearTimeout(timer);
  if (owner) lastHide = Date.now();
  owner = null;
  if (box) box.hidden = true;
}
function show(target: HTMLElement) {
  if (!box) { box = document.createElement('div'); box.className = 'tip-pop'; box.setAttribute('aria-hidden', 'true'); box.hidden = true; document.body.append(box); }
  const name = target.dataset.tip || '', keys = target.dataset.keys || '';
  if (!name || !target.isConnected) return;
  box.replaceChildren(Object.assign(document.createElement('span'), { textContent: name }));
  if (keys) box.append(Object.assign(document.createElement('kbd'), { textContent: keys }));
  box.hidden = false;
  const side = target.dataset.tipSide === 'right' ? 'right' : 'bottom';
  const spot = placeTip(target.getBoundingClientRect(), { width: box.offsetWidth, height: box.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, side);
  box.style.left = `${Math.round(spot.left)}px`; box.style.top = `${Math.round(spot.top)}px`; box.dataset.side = spot.side;
}
function arm(target: HTMLElement) {
  if (owner === target) return;
  hide(); owner = target;
  timer = window.setTimeout(() => { if (owner === target) show(target); }, Date.now() - lastHide < WARM ? 0 : FIRST);
}
const tipOf = (node: EventTarget | null) => (node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null);

let installed = false;
export function installTips() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('pointerover', event => { if (event.pointerType === 'touch') return; const target = tipOf(event.target); if (target) arm(target); else if (owner) hide(); }, true);
  document.addEventListener('pointerout', event => { if (owner && !owner.contains(event.relatedTarget as Node | null)) hide(); }, true);
  document.addEventListener('focusin', event => { const target = tipOf(event.target); if (target && target.matches(':focus-visible')) arm(target); else hide(); });
  document.addEventListener('focusout', hide);
  for (const kind of ['pointerdown', 'scroll', 'wheel']) document.addEventListener(kind, hide, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, true);
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
}
