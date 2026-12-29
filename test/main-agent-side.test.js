import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const shots = process.env.MAIN_SIDE_SHOTS || '';

test('Rex Agent\'s side panel shows its profile like any other agent: picture, what it is for and its AI and model', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-main-side-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const at = new Date().toISOString();
  app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
  app.store.event('main-chat', 'agent-text', { text: 'Hello from Rex Agent.' }, true);
  app.store.put('run', 'writer-chat', { id: 'writer-chat', role: 'coordinator', computer: thisComputer(), title: 'Writer', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
  app.store.event('writer-chat', 'agent-text', { text: 'Hello from Writer.' }, true);
  app.store.put('specialist', 'writer', { id: 'writer', kind: 'general', name: 'Writer', slug: 'writer', projectSlug: '', purpose: 'Writes and edits blog posts.', provider: 'claude', model: 'claude-opus-4-8', runId: 'writer-chat', createdAt: at, updatedAt: at });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const state = await (await fetch(`${base}/api/state`, { headers: { 'x-rex-desk': '1' } })).json();
  const browser = await chromium.launch();
  const failed = [], tabsOf = {};
  if (!/Knows every project/.test(String(state.mainAgent?.purpose))) failed.push('the state carries only the name of Rex Agent, not its card');
  if (!state.mainAgent?.status?.state) failed.push('the state has no live status for Rex Agent');
  try {
    for (const [device, size] of [['desktop', DESKTOP], ['phone', PHONE]]) for (const theme of ['light', 'dark']) for (const who of ['main', 'writer']) {
      const context = await browser.newContext({ ...size, serviceWorkers: 'block' });
      await context.addInitScript(({ who, theme }) => {
        if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1'); localStorage.clear();
        const view = who === 'main' ? { type: 'main', id: '' } : { type: 'specialist', id: 'writer' };
        localStorage.setItem('rex-desk-view', JSON.stringify(view)); localStorage.setItem('rex-last-chat', JSON.stringify(view)); localStorage.setItem('rex-desk-theme', theme);
      }, { who, theme });
      const page = await context.newPage();
      await page.goto(`${base}/#/chat/${who === 'main' ? 'main-chat' : 'writer-chat'}`);
      const said = who === 'main' ? 'Hello from Rex Agent.' : 'Hello from Writer.';
      await page.waitForFunction(text => document.querySelector('#feed-inner')?.textContent.includes(text), said, { timeout: 15000 });
      if (!await page.locator('#side .wk-tabs').isVisible()) {
        if (device === 'phone') { await page.locator('.head-more').click(); await page.locator('.ch-item[data-item="side"]').click(); } else await page.keyboard.press('Control+.');
        await page.locator('#side .wk-tabs').waitFor({ timeout: 5000 }).catch(() => {});
      }
      await page.locator('[data-side-tab=about]').click({ timeout: 5000 }).catch(() => {}); await page.locator('.aps-head').waitFor({ timeout: 5000 }).catch(() => {});
      if (!await page.locator('.aps-head').isVisible()) failed.push(`${device} ${theme} ${who}: the side panel does not open`);
      const seen = await page.evaluate(() => ({
        head: !!document.querySelector('.aps-head .av'), core: !!document.querySelector('.aps-head .rex-core'), about: document.querySelector('.aps-about')?.textContent || '',
        sections: [...document.querySelectorAll('.aps-sec h3')].map(item => item.textContent), tabs: [...document.querySelectorAll('.wk-tabs [role=tab]')].map(item => item.textContent),
      }));
      const label = `${device} ${theme} ${who}`;
      tabsOf[label] = seen.tabs.join(', ');
      if (who === 'writer' && tabsOf[`${device} ${theme} main`] !== tabsOf[label]) failed.push(`${device} ${theme}: Rex Agent's tabs (${tabsOf[`${device} ${theme} main`]}) differ from another agent's (${tabsOf[label]})`);
      if (!seen.head) failed.push(`${label}: no picture in the side panel`);
      if (who === 'main' && !seen.core) failed.push(`${label}: Rex Agent's own picture is missing`);
      if (!/Knows every project|Writes and edits/.test(seen.about)) failed.push(`${label}: no "what it is for" line (${JSON.stringify(seen.about)})`);
      if (!seen.sections.includes('Its AI and computer')) failed.push(`${label}: no part for its AI and computer (AI and model): ${seen.sections.join(', ')}`);
      if (shots) await page.screenshot({ path: path.join(shots, `${device}-${theme}-${who}.png`) });
      const full = page.locator('.aps-head .aps-open');
      if (!await full.count()) failed.push(`${label}: no button to open the full profile`);
      else if (who === 'main' && device === 'desktop' && theme === 'light') {
        await full.click();
        await page.locator('.agp-head, .empty').first().waitFor({ timeout: 10000 }).catch(() => {});
        const profile = await page.evaluate(() => ({ gone: !!document.querySelector('.empty h2'), name: document.querySelector('#sp-name')?.value || '', tabs: [...document.querySelectorAll('.agp-tabs [role=tab]')].map(item => item.textContent), remove: document.querySelectorAll('.agp .btn.danger').length }));
        if (profile.gone || profile.name !== 'Rex Agent') failed.push(`Rex Agent's full profile does not open: ${JSON.stringify(profile)}`);
        if (!profile.tabs.some(text => text.includes('Soul and memory'))) failed.push(`Rex Agent's full profile has no Soul and memory tab: ${profile.tabs.join(', ')}`);
        if (profile.remove) failed.push('Rex Agent\'s full profile offers Remove, which the server refuses');
        if (shots) await page.screenshot({ path: path.join(shots, 'desktop-light-main-full-profile.png') });
      }
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  assert.deepEqual(failed, []);
});
