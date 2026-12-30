// Opens the browser for a test file. test/setup-tmp.js knows a file that imports this one as a browser test and makes it wait for its turn first.
import { chromium, devices, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';
import { relay } from './phone-relay.js';
import { webkitTurn } from './webkit-turn.js';

// A desk and a browser that close with the test, for a page whose answers the test makes up.
export async function deskAndBrowser(t, label) {
  const app = await createApp({ dataDirectory: temporary(label), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  return { app, browser };
}

// An iPhone page that reaches the desk through the relay. before: a script to run in the page first, with its argument.
export async function onIphone(app, body, { before, argument } = {}) {
  const way = await relay(app.server.address().port);
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => { if (window.top !== window) return; localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
    if (before) await context.addInitScript(before, argument);
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await body({ page, errors, address: `http://127.0.0.1:${way.port}` });
    await context.close();
  } finally { await browser?.close(); release?.(); way.server.closeAllConnections?.(); way.server.close(); }
}
