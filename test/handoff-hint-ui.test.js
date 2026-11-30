import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// The "start fresh" suggestion on screen (L125): a hint in the middle of the person's work, so one small muted line above
// the message box with two text actions. When it shows is the server's rule (test/handoff.test.js: from 65%, never when
// Handoff is Off).
test('the start fresh hint is one quiet line that covers nothing, and nothing starts fresh unless pressed', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-hint-ui-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const store = app.desk.store, at = new Date().toISOString();
  store.saveConfig({ ...store.publicConfig(), tourDismissed: true });
  const chat = id => {
    const run = { id, role: 'worker', title: 'Long chat', provider: 'claude', state: 'finished', sessionId: 's1', contextUsed: 140000, contextWindow: 200000, createdAt: at, taskIds: [] };
    store.put('run', id, run);
    for (let i = 1; i <= 8; i++) { store.event(id, 'human-message', { text: `Check step ${i}.` }, true); store.event(id, 'agent-text', { text: `Step ${i} is checked and its tests pass.` }, true); }
    return run;
  };
  let browser;
  try {
    browser = await chromium.launch();
    for (const device of [{ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, { viewport: { width: 1280, height: 800 } }]) {
      // A chat of its own for each screen: pressing Start fresh really clears it.
      const width = device.viewport.width, run = chat(`long-${width}`);
      const page = await (await browser.newContext({ ...device, serviceWorkers: 'block' })).newPage();
      const posted = [], errors = []; page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { const found = request.method() === 'POST' && /\/api\/runs\/long-\d+\/(fresh|handoff-hint)$/.exec(new URL(request.url()).pathname); if (found) posted.push(found[1]); });
      await page.goto(`http://127.0.0.1:${app.server.address().port}/#/run/${run.id}`);
      await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Step 8 is checked'), null, { timeout: 30000 });
      await page.waitForTimeout(1200);
      const look = () => page.evaluate(() => {
        const feed = document.getElementById('feed'), hint = document.querySelector('.handoff-hint');
        const style = element => { const css = getComputedStyle(element); return { border: css.borderTopWidth, background: css.backgroundColor }; };
        return { box: Math.round(document.getElementById('draft').getBoundingClientRect().top), feed: Math.round(feed.getBoundingClientRect().height), below: Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight),
          sideways: document.documentElement.scrollWidth - innerWidth,
          hint: hint && { height: Math.round(hint.getBoundingClientRect().height), coversChat: hint.getBoundingClientRect().top < feed.getBoundingClientRect().bottom - 1, icons: hint.querySelectorAll('svg,img').length,
            parts: [hint, ...hint.querySelectorAll('button')].map(style), outside: [...hint.querySelectorAll('button,.hh-text')].some(item => { const r = item.getBoundingClientRect(); return r.right > innerWidth || r.left < 0; }) } };
      });
      const without = await look();
      assert.equal(without.hint, null, `${width}: no line until the server suggests it`);
      store.put('run', run.id, { ...run, handoffHint: 'show' });
      await page.waitForSelector('.handoff-hint', { timeout: 15000 });
      await page.waitForTimeout(600);
      const shown = await look();
      assert.ok(shown.hint.height <= 20, `${width}: one line, ${shown.hint.height}px`);
      assert.ok(without.feed - shown.feed <= 18, `${width}: the chat gives up only ${without.feed - shown.feed}px`);
      assert.equal(shown.box, without.box, `${width}: the message box does not move`);
      assert.ok(shown.below <= 1, `${width}: the newest message is still all in view (${shown.below}px below)`);
      assert.deepEqual([shown.hint.coversChat, shown.hint.icons, shown.hint.outside, shown.sideways > 0], [false, 0, false, false], `${width}: over nothing, no icon, nothing off screen`);
      for (const part of shown.hint.parts) assert.deepEqual(part, { border: '0px', background: 'rgba(0, 0, 0, 0)' }, `${width}: plain text, no card and no filled button`);
      assert.deepEqual(posted, [], `${width}: showing it starts nothing`);
      await page.click('.handoff-hint [data-hint="later"]');
      await page.waitForSelector('.handoff-hint', { state: 'detached', timeout: 15000 });
      assert.deepEqual(posted, ['handoff-hint'], `${width}: Not now only dismisses`);
      assert.equal(store.get('run', run.id).handoffHint, 'dismissed');
      store.put('run', run.id, { ...run, handoffHint: 'late' });
      await page.waitForSelector('.handoff-hint', { timeout: 15000 });
      const fresh = page.waitForRequest(request => request.url().endsWith(`/api/runs/${run.id}/fresh`));
      await page.click('.handoff-hint [data-hint="fresh"]');
      await fresh;
      assert.equal(posted.filter(item => item === 'fresh').length, 1, `${width}: Start fresh is asked once, by the press`);
      assert.deepEqual(errors, []);
      await page.context().close();
    }
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
