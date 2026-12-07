import { mkdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Island WebKit tests starve each other of CPU, so they take turns across files; a turn wait counts toward a test's limit, hence 10 minutes.
const shared = /^rex-desk-run-/.test(path.basename(os.tmpdir())) ? path.dirname(os.tmpdir()) : os.tmpdir();
const LOCK = path.join(shared, 'rex-desk-webkit-turn');
const STALE = 10 * 60 * 1000;

export async function webkitTurn() {
  for (;;) {
    try { mkdirSync(LOCK); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try { if (Date.now() - statSync(LOCK).mtimeMs > STALE) rmSync(LOCK, { recursive: true, force: true }); } catch { /* the other test just let go */ }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  return () => { try { rmSync(LOCK, { recursive: true, force: true }); } catch { /* already gone */ } };
}

export const still = (page, { quiet = 500, timeout = 30000 } = {}) => page.evaluate(({ quiet, timeout }) => new Promise((resolve, reject) => {
  let last = performance.now();
  const observer = new MutationObserver(() => { last = performance.now(); });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  const started = performance.now();
  const check = () => {
    if (document.getAnimations().some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity)) last = performance.now();
    if (performance.now() - last >= quiet) { observer.disconnect(); resolve(); return; }
    if (performance.now() - started > timeout) { observer.disconnect(); reject(new Error(`the page did not settle within ${timeout} ms`)); return; }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}), { quiet, timeout });
