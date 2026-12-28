// The look settings of the classic app (public/chat-glass.js): skin, text size and glass, and the skins' moving effects.
// Same saved keys and root attributes, so the classic styles draw them the same way.
import { svgEl } from '../lib/svg-el';
import { t } from '../lib/i18n';
const root = document.documentElement;
const save = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
const pickOn = (selector: string, picked: Element) => { for (const button of document.querySelectorAll(selector)) { const on = button === picked; button.classList.toggle('on', on); button.setAttribute('aria-checked', String(on)); } };

const SCENE = '/waterfest-scene.js';
let waterfest: { dispose?: () => void } | null = null;
function dressSkin(fx: HTMLElement) {
  waterfest?.dispose?.(); waterfest = null;
  fx.replaceChildren();
  const skin = root.dataset.skin, reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The Christmas theme (xmas.ts) brings its own snow.
  if (root.classList.contains('xmas')) return;
  // Water Festival handles its own pausing and still frame, so it mounts even with reduced motion.
  if (skin === 'waterfest') {
    const canvas = document.createElement('canvas'); canvas.className = 'wf-canvas'; canvas.setAttribute('aria-hidden', 'true');
    fx.append(canvas);
    import(/* @vite-ignore */ SCENE).then(module => {
      if (root.dataset.skin !== 'waterfest') return;
      try { waterfest = module.mountWaterFestival(canvas); } catch { canvas.remove(); }
    }).catch(() => canvas.remove());
    return;
  }
  if (skin !== 'sakura' || reduced) return;
  for (let i = 0; i < 18; i++) {
    const petal = document.createElement('i');
    petal.style.left = `${(i * 53) % 100}%`; petal.style.animationDuration = `${11 + (i * 7) % 9}s`; petal.style.animationDelay = `${-((i * 1.7) % 14)}s`;
    petal.style.setProperty('--dx', `${((i % 5) - 2) * 60}px`); petal.style.setProperty('--turn', `${360 + (i % 4) * 120}deg`);
    petal.style.scale = String(0.6 + (i % 4) * 0.2);
    fx.append(petal);
  }
}

let wired = false;
export function wireSkins() {
  if (wired) return; wired = true;
  const fx = document.createElement('div'); fx.className = 'skin-fx'; fx.setAttribute('aria-hidden', 'true');
  document.body.prepend(fx);
  // Crayon needs a small SVG filter that makes lines look drawn by hand.
  const rough = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  rough.setAttribute('width', '0'); rough.setAttribute('height', '0'); rough.setAttribute('aria-hidden', 'true');
  rough.append(svgEl('filter', { id: 'crayon-rough' }, [svgEl('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.035, numOctaves: 2, seed: 3 }), svgEl('feDisplacementMap', { in: 'SourceGraphic', scale: 4 })]));
  rough.style.position = 'absolute'; // in the flow even an empty drawing is as high as a line of text, and a page that scrolls gets longer by that
  document.body.append(rough);
  dressSkin(fx);
  // Dressed again when the skin changes or the Christmas theme turns on or off, not on every other class change.
  let dressed = `${root.dataset.skin}|${root.classList.contains('xmas')}`;
  new MutationObserver(() => { const now = `${root.dataset.skin}|${root.classList.contains('xmas')}`; if (now !== dressed) { dressed = now; dressSkin(fx); } }).observe(root, { attributes: true, attributeFilter: ['data-skin', 'class'] });
  // Effects stop while Rex Desk is hidden or minimised, so a theme never uses the computer when nobody is looking.
  const rest = () => root.classList.toggle('fx-rest', document.hidden);
  document.addEventListener('visibilitychange', rest); rest();
  // Each skin button shows its own colours.
  let queued = false;
  const paint = () => { queued = false; for (const button of document.querySelectorAll<HTMLElement>('.st-skin:not([data-painted])')) { button.dataset.painted = '1'; button.style.setProperty('--a', button.dataset.a || ''); button.style.setProperty('--b', button.dataset.b || ''); button.style.setProperty('--base', button.dataset.base || ''); } };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(paint); } }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('click', event => {
    const target = event.target as Element;
    const skin = target.closest?.<HTMLElement>('[data-st-skin]');
    if (skin) { (window as any).rexSkin?.set(skin.dataset.stSkin); pickOn('[data-st-skin]', skin); return; } // eslint-disable-line @typescript-eslint/no-explicit-any
    const size = target.closest?.<HTMLElement>('[data-st-size]');
    if (size) { (window as any).rexSize?.set(size.dataset.stSize); pickOn('[data-st-size]', size); return; } // eslint-disable-line @typescript-eslint/no-explicit-any
    const calm = target.closest?.<HTMLElement>('[data-st-calm]');
    if (calm) { (window as any).rexCalm?.set(calm.dataset.stCalm === 'on'); pickOn('[data-st-calm]', calm); return; } // eslint-disable-line @typescript-eslint/no-explicit-any
    const preset = target.closest?.<HTMLElement>('[data-glass]');
    if (preset) { const set = preset.closest('[data-glass-box]')?.querySelector<HTMLInputElement>('[data-glass-set]'); if (set) { set.value = preset.dataset.glass || '72'; set.dispatchEvent(new Event('input', { bubbles: true })); } }
  });
  document.addEventListener('input', event => {
    const set = (event.target as Element).closest?.<HTMLInputElement>('[data-glass-set]'); if (!set) return;
    root.style.setProperty('--g', (Number(set.value) / 100).toFixed(2)); save('rex-glass', set.value);
    const out = set.closest('[data-glass-box]')?.querySelector('[data-glass-value]'); if (out) out.textContent = `${set.value}%`;
  });
  // An asleep agent whose cache is still warm counts down in the list (public/chat-glass.js tickWarm). The text node React
  // drew is changed in place, so React's next update still finds it.
  const say = (sub: HTMLElement, text: string) => { const node = sub.firstChild; if (node?.nodeType === 3) { if (node.nodeValue !== text) node.nodeValue = text; } else sub.textContent = text; };
  const tickWarm = () => {
    for (const item of document.querySelectorAll<HTMLElement>('.item[data-warm],.seat[data-warm]')) {
      const left = Math.round((new Date(item.dataset.warm || '').getTime() - Date.now()) / 1000), sub = item.querySelector<HTMLElement>('.sub'), ring = () => item.style.setProperty('--warm', String(Math.max(0, Math.min(1, left / Number(item.dataset.ttl || 300)))));
      // A face at its desk has no line of text, only the ring.
      if (item.classList.contains('seat')) { if (left > 0) ring(); else item.removeAttribute('data-warm'); continue; }
      if (!sub) continue;
      if (!sub.dataset.base) sub.dataset.base = (sub.firstChild?.nodeValue || sub.textContent || '').replace(/^Asleep · ?/, '');
      if (left <= 0) { item.removeAttribute('data-warm'); say(sub, sub.dataset.base ? t`Asleep · ${sub.dataset.base}` : t('Asleep')); item.title = t('Asleep: not running and using no memory. Its cache has gone cold, so the next message starts from scratch.'); continue; }
      say(sub, t`Warm ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
      item.title = t`Asleep, cache still warm for ${Math.ceil(left / 60)} min: a message now is quicker and cheaper.`;
      ring();
    }
  };
  setInterval(() => { if (!document.hidden) tickWarm(); }, 1000);
}
