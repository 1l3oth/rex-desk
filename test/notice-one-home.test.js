import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

// One event, one place (de6184c3): a question shows in the island only, never also as a pop-up card; its answer is
// confirmed once (by the island where it can say Sent, else by a toast); news with no live home (a stop) still pops up.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

test('a question shows once in the island, its answer is confirmed once, and a stop still pops up', { timeout: 600000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-one-home-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const base = `http://127.0.0.1:${app.server.address().port}`, at = () => new Date().toISOString();
  const agent = { id: 'shop', name: 'Shop_bot', slug: 'shop-bot', purpose: 'Builds the shop.', provider: 'claude', createdAt: at() };
  app.store.put('specialist', agent.id, agent);
  // The question's run is a room session, so answering it brings no stop notice of its own into the check.
  app.store.put('run', 'asking', { id: 'asking', role: 'coordinator', roomAgent: agent.id, specialistId: agent.id, title: 'Shop_bot', provider: 'claude', computer: thisComputer(), state: 'running', createdAt: at() });
  // The agent's own chat stops (a worker run would need a task, and its stop goes to the task's report instead).
  app.store.put('run', 'work', { id: 'work', role: 'specialist', specialistId: agent.id, title: 'Shop_bot', provider: 'claude', computer: thisComputer(), state: 'running', createdAt: at() });
  const browser = await chromium.launch();
  try {
    for (const [device, size, islandSays] of [['desktop', { viewport: { width: 1280, height: 760 } }, true], ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, false]]) {
      const context = await browser.newContext({ ...size, serviceWorkers: 'block', locale: 'en-US' });
      await context.addInitScript(() => { localStorage.setItem('rex-lang', 'en'); localStorage.setItem('rex-install-guide-seen', '1'); });
      const page = await context.newPage();
      await page.goto(`${base}/#/`, { timeout: 90000 }); await page.waitForSelector('#island', { state: 'attached', timeout: 60000 });
      // The desk is on screen first (its agent listed), so the question arrives as new and the island opens on it, as in use.
      await page.waitForFunction(() => document.body.textContent.includes('Shop_bot'), null, { timeout: 60000 }).catch(async error => {
        const shown = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 600)).catch(() => '');
        const listed = await fetch(`${base}/api/state`, { headers: { 'x-rex-desk': '1' } }).then(async response => `${response.status} ${(await response.text()).slice(0, 400)}`).catch(cause => cause.message);
        throw new Error(`${device}: the desk did not show its agent. Page: ${shown} | State: ${listed} | ${error.message}`);
      }); await page.waitForTimeout(1500);
      const seen = () => page.evaluate(() => ({ pops: document.querySelectorAll('.nt-pop').length, island: document.querySelector('#island:not([hidden])')?.textContent || '', toast: document.querySelector('#toast.on')?.textContent || '' }));
      const ask = app.desk.beginAsk('asking', { kind: 'approval', title: `Change the discount rule? (${device})`, request: { requestedSchema: { type: 'object', properties: {}, required: [] } }, method: 'desk' }, { parked: true });
      await page.waitForFunction(text => document.querySelector('#island')?.textContent.includes(text), `(${device})`, { timeout: 60000 });
      await page.waitForTimeout(800);
      const now = await seen();
      assert.equal(now.pops, 0, `${device}: the question is in the island, not also in a pop-up card`);
      assert.ok(app.store.list('notice').some(notice => notice.kind === 'ask' && notice.target.id === ask.id), `${device}: the bell still lists the question`);
      // Everything shown after the click is recorded, as the island's Sent lasts only a moment.
      await page.evaluate(() => {
        const said = window.__said = { island: false, toasts: [] };
        new MutationObserver(() => {
          if (/Sent/.test(document.querySelector('#island:not([hidden]) .isl-done')?.textContent || '')) said.island = true;
          const toast = document.querySelector('#toast.on')?.textContent; if (toast && !said.toasts.includes(toast)) said.toasts.push(toast);
        }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      });
      await page.locator('#island button[value=accept]').click();
      await page.waitForFunction(() => window.__said.island || window.__said.toasts.length, null, { timeout: 60000 });
      await page.waitForTimeout(1500);
      const said = await page.evaluate(() => window.__said);
      if (islandSays) { assert.ok(said.island, `${device}: the island says Sent`); assert.deepEqual(said.toasts, [], `${device}: no toast says it again`); }
      else assert.deepEqual(said.toasts, ['Sent to the agent.'], `${device}: the island is a thin line here, so the toast says it, once`);
      app.store.put('run', 'work', { ...app.store.get('run', 'work'), state: 'running', updatedAt: at() });
      app.store.put('run', 'work', { ...app.store.get('run', 'work'), state: 'failed', error: `The checkout tests did not pass (${device}).`, updatedAt: at() });
      await page.waitForFunction(() => document.querySelectorAll('.nt-pop').length === 1, null, { timeout: 60000 });
      assert.match((await page.textContent('.nt-pop')) || '', /did not pass/, `${device}: a stop has no live home, so it pops up`);
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
