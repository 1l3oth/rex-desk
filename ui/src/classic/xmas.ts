// The Christmas look (public/xmas.css): on by itself from Dec 1 to Jan 6, off after that, and one switch in Settings > General
// turns it off at any time. It adds snow behind the glass panels, a frost line on the panels, warm lights along the message box,
// a quiet line in empty states and a small gold sparkle when an agent finishes. Text and button colours stay as they are.
import { t } from '../lib/i18n';

const KEY = 'rex-desk-xmas';
const root = document.documentElement;

// Dec 1 to Jan 6, in the computer's own time.
export const inSeason = (day = new Date()) => (day.getMonth() === 11) || (day.getMonth() === 0 && day.getDate() <= 6);
const saved = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
// "off" turns it off for this season only: the choice is kept with the year, so next December it comes back by itself.
const season = (day = new Date()) => String(day.getMonth() === 0 ? day.getFullYear() - 1 : day.getFullYear());
// "never" keeps it off in every season (tests that look at a skin's own scene set it).
export const xmasOn = () => inSeason() && saved() !== `off:${season()}` && saved() !== 'never';
export function setXmas(on: boolean) {
  try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, `off:${season()}`); } catch { /* private window */ }
  apply();
}

let snow: { stop: () => void } | null = null;
function apply() {
  const on = xmasOn();
  root.classList.toggle('xmas', on);
  if (on) { root.style.setProperty('--xmas-line', JSON.stringify(t('Quiet here. Happy holidays.'))); root.style.setProperty('--xmas-hello', JSON.stringify(t('Happy holidays from Rex Desk.'))); }
  if (on && !snow) snow = letItSnow();
  if (!on && snow) { snow.stop(); snow = null; }
}

// One canvas behind the panels, so their blur softens it. Slow, sparse and capped at 12 frames a second; it stops while
// the window is hidden or not in front, and with reduced motion it is a still frost of flakes that never moves.
function letItSnow() {
  const canvas = document.createElement('canvas'); canvas.className = 'xmas-snow'; canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) { canvas.remove(); return { stop: () => {} }; }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  type Flake = { x: number; y: number; r: number; v: number; sway: number; phase: number; a: number };
  let flakes: Flake[] = [], width = 0, height = 0, frame = 0, last = 0;
  const make = (anywhere: boolean): Flake => {
    const r = 0.6 + Math.random() * 1.9;
    return { x: Math.random() * width, y: anywhere ? Math.random() * height : -4, r, v: 8 + r * 7, sway: 6 + Math.random() * 14, phase: Math.random() * Math.PI * 2, a: 0.35 + Math.random() * 0.45 };
  };
  const size = () => {
    // One canvas pixel per screen point, even on sharp screens: soft flakes look right and the canvas costs a quarter as much.
    const dpr = 1;
    width = innerWidth; height = innerHeight;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // About one flake per 14,000 square pixels: around 70 on a laptop screen. A phone gets fewer: about 16.
    const count = Math.round(Math.min(110, Math.max(16, (width * height) / (width <= 760 ? 24000 : 14000))));
    flakes = Array.from({ length: count }, () => make(true));
  };
  const tint = () => root.dataset.theme === 'dark' ? '255,250,240' : '150,175,215';
  // Where the panels and the title bar are. Under them a flake is only a faint dot, so it never sits sharp behind text.
  const PANELS = '.rail,.stage-main,.stage>.side,.win-bar,.side.on,.dialog,[role=dialog]';
  let boxes: DOMRect[] = [], boxesAt = 0;
  const panels = (time: number) => {
    if (time - boxesAt < 1000 && boxes.length) return boxes;
    boxesAt = time; boxes = [...document.querySelectorAll(PANELS)].map(el => el.getBoundingClientRect()).filter(box => box.width > 40 && box.height > 20);
    return boxes;
  };
  const under = (x: number, y: number, list: DOMRect[]) => list.some(box => x >= box.left - 3 && x <= box.right + 3 && y >= box.top - 3 && y <= box.bottom + 3);
  const draw = (time: number) => {
    ctx.clearRect(0, 0, width, height);
    const rgb = tint(), list = panels(time);
    for (const f of flakes) {
      const x = f.x + Math.sin(time / 1000 / 3 + f.phase) * f.sway, hidden = under(x, f.y, list);
      ctx.beginPath(); ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb},${hidden ? f.a * 0.18 : f.a})`; ctx.fill();
    }
  };
  const tick = (time: number) => {
    frame = 0;
    if (!running()) { root.classList.add('xmas-rest'); return; }
    frame = requestAnimationFrame(tick);
    if (time - last < 1000 / 12) return;
    const step = Math.min(0.1, (time - (last || time)) / 1000); last = time;
    for (const f of flakes) { f.y += f.v * step; if (f.y > height + 4) Object.assign(f, make(false)); }
    draw(time);
  };
  // It also rests after a minute with no mouse or keys, so a window left open uses nothing; the next touch starts it again.
  let touched = performance.now();
  const touch = () => { const idle = !frame; touched = performance.now(); if (idle) wake(); };
  const running = () => !still.matches && !document.hidden && document.hasFocus() && root.classList.contains('xmas') && performance.now() - touched < (Number((globalThis as { rexSnowRestMs?: number }).rexSnowRestMs) || 60000);
  // While it rests, the lights hold still too (xmas.css html.xmas-rest).
  const wake = () => { const on = running(); root.classList.toggle('xmas-rest', !on); if (on && !frame) { last = 0; frame = requestAnimationFrame(tick); } else if (!on) draw(performance.now()); };
  const resize = () => { size(); boxesAt = 0; draw(performance.now()); };
  size(); draw(0); wake();
  addEventListener('resize', resize); addEventListener('focus', wake); addEventListener('blur', wake);
  for (const type of ['pointermove', 'keydown', 'wheel']) addEventListener(type, touch, { passive: true });
  document.addEventListener('visibilitychange', wake); still.addEventListener('change', wake);
  const recolour = new MutationObserver(() => draw(performance.now())); recolour.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  return { stop() {
    cancelAnimationFrame(frame); frame = 0; canvas.remove(); recolour.disconnect(); root.classList.remove('xmas-rest');
    removeEventListener('resize', resize); removeEventListener('focus', wake); removeEventListener('blur', wake);
    for (const type of ['pointermove', 'keydown', 'wheel']) removeEventListener(type, touch);
    document.removeEventListener('visibilitychange', wake); still.removeEventListener('change', wake);
  } };
}

// A small gold sparkle on an agent's picture when it stops working (its row leaves is-working).
function sparkleOnFinish() {
  new MutationObserver(records => {
    if (!root.classList.contains('xmas')) return;
    for (const record of records) {
      const item = record.target as HTMLElement;
      if (!item.classList?.contains('item') || !String(record.oldValue || '').includes('is-working') || item.classList.contains('is-working')) continue;
      const at = item.querySelector<HTMLElement>('.avwrap') || item.querySelector<HTMLElement>('.av'); if (!at || at.querySelector('.xmas-spark')) continue;
      const spark = document.createElement('i'); spark.className = 'xmas-spark'; spark.setAttribute('aria-hidden', 'true');
      at.append(spark); setTimeout(() => spark.remove(), 1400);
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
}

let wired = false;
export function wireXmas() {
  if (wired) return; wired = true;
  apply(); sparkleOnFinish();
  // The switch in Settings > General.
  document.addEventListener('change', event => {
    const box = (event.target as Element).closest?.<HTMLInputElement>('[data-xmas]'); if (box) setXmas(box.checked);
  });
  // A window left open over New Year's turns it off on Jan 7 without a reload.
  setInterval(() => { if (root.classList.contains('xmas') !== xmasOn()) apply(); }, 60 * 60 * 1000);
}
