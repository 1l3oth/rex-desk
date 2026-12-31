import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, ago, openActivity } from './activity-desk.js';

// A picture for an OK that is still on its way from the other computer (ui/src/lib/late-picture.ts): its place turns into the picture by itself.
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const places = [
  { name: 'the island', path: '', gone: '.isl-gone', shown: '.isl-shot img[data-small=ready]', open: page => page.locator('#island').hover() },
  { name: 'Needs you', path: 'inbox', gone: '.yd-gone', shown: '.yd-look img', open: async () => {} },
];

for (const place of places) test(`a picture that arrives later takes its place in ${place.name} without a reload`, { timeout: 240_000 }, async t => {
  const app = await activityDesk(), browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const pictures = [{ url: '/artifacts/ab12/late.png', type: 'image/png', title: 'The new list' }];
  app.store.put('interaction', 'late', { id: 'late', runId: 'run-app', kind: 'review', state: 'pending', title: 'Look at the new list', createdAt: ago(1), request: { pictures } });
  const { page, errors } = await openActivity(browser, app, { tab: '', chat: 'run-review' });
  if (place.path) await page.evaluate(hash => { location.hash = `#/${hash}`; }, place.path);
  const gone = page.locator(place.gone).first(); await place.open(page); await gone.waitFor(); assert.equal(await gone.textContent(), 'Not on this computer yet');
  const folder = path.join(app.store.media('artifacts'), 'ab12'); mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, 'late.png'), PICTURE);
  await page.locator(place.shown).first().waitFor({ timeout: 90_000 });
  await page.waitForFunction(where => document.querySelector(where)?.naturalWidth > 0, place.shown); assert.equal(await page.locator(place.gone).count(), 0); assert.deepEqual(errors, []);
});
