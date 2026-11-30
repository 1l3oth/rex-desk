import { mkdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The island tests drive WebKit with animations and timing checks. Run side by side they starve each other of CPU and
// fail on a half-finished animation, so they take turns: one WebKit island test at a time across test files. Waiting for a
// turn counts toward a test's own time limit, so these tests allow 10 minutes; a real hang still fails there, by name.
// test/setup-tmp.js gives every file its own temp folder (rex-desk-run-*), so the lock sits in the shared one above it.
const shared = /^rex-desk-run-/.test(path.basename(os.tmpdir())) ? path.dirname(os.tmpdir()) : os.tmpdir();
const LOCK = path.join(shared, 'rex-desk-webkit-turn');
const STALE = 10 * 60 * 1000;

export async function webkitTurn() {
  for (;;) {
    try { mkdirSync(LOCK); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // A test that crashed without letting go never blocks the others for long.
      try { if (Date.now() - statSync(LOCK).mtimeMs > STALE) rmSync(LOCK, { recursive: true, force: true }); } catch { /* the other test just let go */ }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  return () => { try { rmSync(LOCK, { recursive: true, force: true }); } catch { /* already gone */ } };
}

// Waits until the page is still: no animation or transition running and nothing in the DOM changed for quiet ms.
export const still = (page, { quiet = 500, timeout = 30000 } = {}) => page.evaluate(({ quiet, timeout }) => new Promise((resolve, reject) => {
  let last = performance.now();
  const observer = new MutationObserver(() => { last = performance.now(); });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  const started = performance.now();
  const check = () => {
    // Endless ones (a spinner, a pulse) never finish, so only the ones that will end count.
    if (document.getAnimations().some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity)) last = performance.now();
    if (performance.now() - last >= quiet) { observer.disconnect(); resolve(); return; }
    if (performance.now() - started > timeout) { observer.disconnect(); reject(new Error(`the page did not settle within ${timeout} ms`)); return; }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}), { quiet, timeout });
