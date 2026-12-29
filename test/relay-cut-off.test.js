import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { DEVICES, isRead, quietRunner, standBetween, testFolder, twoChats } from './test-desk.js';

// Through the phone relay, a desk that drops mid-answer leaves the phone a 200 whose body breaks off, and a reply can come back empty.
// Neither is an empty desk: the open chat, the chat list and the history stay on screen with the "Cannot reach" line, never "That chat is gone".

// A stand-in for the relay between the page and the desk: it passes everything on, or breaks the desk's reads the way a dropped relay does.
async function relay(target) {
  const state = { mode: 'pass' };
  const proxy = await standBetween(target, (request, response, pass) => {
    if (isRead(request) && state.mode === 'cut') { response.writeHead(200, { 'content-type': 'application/json', 'content-length': '40000' }); response.write('{"runs":[{"id":"main-chat","ti'); setTimeout(() => response.socket.destroy(), 50); }
    else if (isRead(request) && state.mode === 'empty') { response.writeHead(200, { 'content-type': 'application/json', 'content-length': '0' }); response.end(); }
    else pass(request, response);
  });
  return { ...proxy, state };
}

for (const mode of ['cut', 'empty', 'blip']) for (const { name, device } of DEVICES) {
  const what = { cut: 'that drops mid-answer keeps the open chat and the list', empty: 'that answers empty keeps the open chat and the list', blip: 'that drops for a few seconds is not seen' }[mode];
  test(`a relay ${what} on the ${name}, never "gone"`, async () => {
    const { dir, remove } = testFolder('relay-cut');
    const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
    twoChats(app.store);
    const proxy = await relay(app.server.address().port);
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
      const page = await context.newPage();
      await page.goto(`${proxy.address}/#/chat/side-chat`);
      await page.waitForFunction(() => document.body.innerText.includes('Side chat reply is here.'), null, { timeout: 20000 });
      if (mode === 'blip') {
        // The desk's line to the relay drops and dials back a few seconds later, as it does a few times a day: the phone rides it out unseen.
        await page.evaluate(() => { const look = () => { if (document.querySelector('.offline') || document.body.innerText.includes('That chat is gone')) window.sawTrouble = true; }; new MutationObserver(look).observe(document.body, { childList: true, subtree: true }); });
        proxy.state.mode = 'cut';
        app.store.event('side-chat', 'agent-text', { text: 'A later reply.' }, true);
        await new Promise(resolve => setTimeout(resolve, 8000));
        proxy.state.mode = 'pass';
        await page.waitForFunction(() => document.body.innerText.includes('A later reply.'), null, { timeout: 20000 });
        assert.equal(await page.evaluate(() => Boolean(window.sawTrouble)), false, 'a short drop shows no line and no gone screen');
        await context.close();
        return;
      }
      proxy.state.mode = mode;
      // A change on the desk makes the page read the desk again, through the broken relay.
      app.store.event('side-chat', 'agent-text', { text: 'A later reply.' }, true);
      await page.waitForFunction(() => document.querySelector('.offline') || document.body.innerText.includes('That chat is gone'), null, { timeout: 30000 });
      if (process.env.RELAY_CUT_SHOT) await page.screenshot({ path: path.join(process.env.RELAY_CUT_SHOT, `${mode}-${name}.png`) });
      const look = async () => {
        const seen = await page.evaluate(() => document.body.innerText);
        assert.ok(!seen.includes('That chat is gone'), 'a broken read is not a gone chat');
        assert.ok(seen.includes('Side chat reply is here.'), 'the history stays on screen');
        return seen;
      };
      await look();
      // The chat and the whole desk are two reads. When the chat's gives up first, its own line ("... was cut off. Trying again.") stands there until the desk's does too.
      await page.waitForFunction(() => document.body.innerText.includes('Cannot reach your computer'), null, { timeout: 20000 }).catch(() => { /* the check below says what stands there instead */ });
      const line = await page.evaluate(() => document.querySelector('.offline')?.textContent);
      assert.ok((await look()).includes('Cannot reach your computer'), `it says the computer is not answering: ${line}`);
      // The relay is back: the next read lands and the line goes.
      proxy.state.mode = 'pass';
      app.store.event('side-chat', 'agent-text', { text: 'Back again.' }, true);
      await page.waitForFunction(() => document.body.innerText.includes('Back again.') && !document.querySelector('.offline'), null, { timeout: 20000 });
      await context.close();
    } finally {
      await browser.close(); proxy.close(); await app.close?.();
      remove();
    }
  });
}
