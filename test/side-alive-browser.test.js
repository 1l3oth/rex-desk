import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// The widgets Now and Messages show the same faces as the left side, and they move there at the same time.
const SHOTS = process.env.GLASS_SHOTS || '';
const MOODS = ['working', 'waiting', 'stopped', 'here', 'asleep', 'away'];
/** How the Code Reviewer looks on the left side, on the desk of Now and in Messages. */
const watch = page => page.evaluate(moods => {
  const moodOf = node => moods.find(mood => node?.classList.contains(`is-${mood}`)) || '';
  const faces = () => ['#rail .seat[data-drag-id="review"]', '.b.t-now .seat[data-face="review"]', '.b.t-messages .seat[data-face="review"]'].map(spot => moodOf(document.querySelector(spot)));
  window.faces = faces; window.apart = 0;
  const look = () => { if (new Set(faces()).size > 1) window.apart++; requestAnimationFrame(look); };
  requestAnimationFrame(look);
}, MOODS);

test('a face wakes up on both sides in the same moment', { timeout: 120_000 }, async () => {
  const app = await activityDesk(), browser = await chromium.launch();
  try {
    await app.card(); app.work(); app.now();
    const { page, errors } = await openActivity(browser, app, { tab: '', skin: 'angkor' }), shot = name => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    await page.locator('.b.t-now .nd-line canvas').waitFor(); await watch(page);
    const faces = () => page.evaluate(() => window.faces().join());
    await becomes(faces, 'asleep,asleep,asleep');
    app.store.put('run', 'run-review', { ...app.store.get('run', 'run-review'), state: 'running' }); app.desk.setActivity('run-review', 'Read', { file_path: '/work/notes/score.ts' });
    await becomes(faces, 'working,working,working');
    assert.equal(await page.evaluate(() => window.apart), 0, 'no picture showed two moods of one face');
    if (SHOTS) await page.waitForTimeout(3000);
    await shot('now-lively');
    const moving = () => page.evaluate(() => {
      const side = document.getElementById('side');
      return document.getAnimations().filter(one => one.playState === 'running' && side.contains(one.effect.target)).length;
    });
    assert.ok(await moving() > 3, 'the right side is alive');
    await page.evaluate(() => window.rexCalm.set(true));
    await becomes(() => page.locator('.b.t-now .nd-line').count(), 0, 'Calm has no flowing line');
    await becomes(() => page.locator('.b.t-now').innerText(), /Search finds every note[\s\S]*Putting notes with the word in the title first[\s\S]*Step 3 of 5/);
    await shot('now-calm'); assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});
