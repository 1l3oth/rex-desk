import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { DEVICES, isRead, quietRunner, standBetween, testFolder, twoChats } from './test-desk.js';

// Rex 12-22: his desk took 6 minutes to open after an update, and opening a chat showed "This page did not open" with
// Try again. "It should load the chat, not the error." A desk that does not answer (or answers too slowly) leaves the page
// open with a quiet line and the chat's shape; the chat fills in once the desk answers. Only a real failure shows the error page.

// Stands between the page and the desk: passes everything on, or makes the desk's reads fail ("down") or never answer ("hang").
async function gate(target) {
  const state = { mode: 'pass', held: [] };
  const proxy = await standBetween(target, (request, response, pass) => {
    if (isRead(request) && state.mode === 'down') response.socket.destroy();
    else if (isRead(request) && state.mode === 'hang') state.held.push(response);
    else pass(request, response);
  });
  return { ...proxy, state };
}

for (const { name, device } of DEVICES) {
  test(`opening a chat while the desk does not answer shows the chat and a quiet line on the ${name}, never the error page`, { timeout: 300000 }, async () => {
    const mode = process.env.SLOW_OPEN_MODE || 'down';
    const { dir, remove } = testFolder('slow-open');
    const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
    twoChats(app.store);
    const proxy = await gate(app.server.address().port);
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
      const page = await context.newPage();
      // Any sight of the error page, kept across reloads.
      await context.addInitScript(() => { addEventListener('DOMContentLoaded', () => { new MutationObserver(() => { if (document.body.innerText.includes('This page did not open')) sessionStorage.setItem('sawError', '1'); }).observe(document.body, { childList: true, subtree: true, characterData: true }); }); });
      const shot = async label => { if (process.env.SLOW_OPEN_SHOT) await page.screenshot({ path: path.join(process.env.SLOW_OPEN_SHOT, `${label}-${name}.png`) }); };
      const quiet = async label => {
        // Long enough for every quiet try of the desk and chat reads to give up (about 11 s each, after the reads' own time limit).
        await page.waitForTimeout(Number(process.env.SLOW_OPEN_WAIT || (mode === 'hang' ? 150000 : 75000)));
        await shot(label);
        const seen = await page.evaluate(() => document.body.innerText);
        assert.ok(!seen.includes('This page did not open'), `${label}: no error page while the desk does not answer`);
        assert.match(seen, /Cannot reach your computer|answered too slowly/, `${label}: a quiet line says the computer is not answering yet`);
        assert.equal(await page.locator('.offline').count(), 1, `${label}: one line, not two`);
      };
      // The window is open on the main chat; then the desk stops answering and the person opens another chat.
      await page.goto(`${proxy.address}/#/chat/main-chat`);
      await page.waitForFunction(() => document.querySelector('.feed-flow'), null, { timeout: 30000 });
      proxy.state.mode = mode;
      await page.evaluate(() => { location.hash = '#/chat/side-chat'; });
      await quiet('open');
      // The desk answers again: the chat fills in by itself and the line goes, with no press of Try again.
      proxy.state.mode = 'pass'; for (const held of proxy.state.held.splice(0)) held.socket?.destroy();
      await page.waitForFunction(() => document.body.innerText.includes('Side chat reply is here.') && !document.querySelector('.offline'), null, { timeout: 30000 });
      assert.equal(await page.evaluate(() => sessionStorage.getItem('sawError')), null, 'the error page never showed');
      await context.close();
    } finally {
      await browser.close(); proxy.close(); await app.close?.();
      remove();
    }
  });
}
