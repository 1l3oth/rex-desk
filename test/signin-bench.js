// The sign-in page in a real browser, with a stand-in for the account server: what every test of it starts from.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { accountApp, browser as client, fakeTurso } from './fake-cloud.js';
import { API, fakeDoor, fakeLock, MAIL_CODE } from './fake-door.js';
import { temporary } from './helpers.js';
import { atOnce, audit } from './signin-audit.js';

export const OWN = 'correct horse battery', LINA = 'lina@example.com', TOM = 'tom@example.com';

export async function bench(t, options = {}) {
  const door = fakeDoor(), app = await accountApp(temporary('signin-page'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: door.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock(), ...options }), chrome = await chromium.launch();
  t.after(async () => { await chrome.close(); await app.close(); });
  const desk = async (email, password = OWN) => { const call = client(app), post = (route, data) => call(`/api/auth/${route}`, { method: 'POST', data }); await post('door/code', { email, otp: MAIL_CODE }); assert.equal((await post('create', { passphrase: password })).status, 200); await post('logout', {}); };
  const visit = async ({ lang = 'en', viewport = { width: 1100, height: 760 }, first } = {}) => {
    const context = await chrome.newContext({ viewport, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] }), heard = [], errors = [];
    await context.addInitScript(code => { localStorage.setItem('rex-lang', code); window.open = url => { window.opened = String(url); return null; }; new MutationObserver(() => { if (document.querySelector('.walk-in-room')) window.walked = true; }).observe(document, { childList: true, subtree: true }); }, lang);
    if (first) await context.addInitScript(atOnce, first);
    const page = await context.newPage(); page.setDefaultTimeout(30000); page.on('pageerror', error => errors.push(error.message));
    page.on('response', async answer => { if (answer.url().includes('/api/auth')) heard.push(await answer.text().catch(() => '')); });
    const title = async text => { await page.locator('#signin h1', { hasText: text }).waitFor().catch(async () => { throw new Error(`waited for "${text}", the page shows: ${await page.locator('body').innerText()}`); }); assert.deepEqual(await page.evaluate(audit, lang), [], `on "${text}"`); };
    const says = text => page.locator('#signin').getByText(text).first().waitFor(), press = id => page.locator(`#signin [data-do="${id}"]`).click(), type = (text, then = 'Enter') => page.keyboard.type(text).then(() => then && page.keyboard.press(then));
    const inside = async email => { await page.waitForURL(url => !/signin/.test(url.href)); const { current } = await page.evaluate(() => fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json())); assert.equal(current?.email, email); assert.deepEqual(errors, []);
      await page.waitForFunction(() => window.walked && document.querySelector('.chat-shell') && !document.querySelector('.walk-in-room') && !document.documentElement.classList.contains('walk-in')); // through the door, and nothing of it is left over the desk
      await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: '{}' })); await context.close(); };
    const out = async () => { assert.deepEqual(errors, []); await context.close(); };
    const mailed = async email => { await title('Sign in to Rex Desk'); await type(email); await title('Enter the code we sent'); await type(MAIL_CODE, ''); };
    await page.goto(`${app.address}/signin`);
    // The first sign was typed as the words appeared (first): it is still there, and the rest follows.
    const rest = async (words, name, text, then) => { await title(words); assert.equal(await page.locator(`#signin input[name=${name}]`).inputValue(), text[0], `typed as "${words}" appeared`); await type(text.slice(1), then); };
    return { page, context, heard, title, says, press, type, inside, out, mailed, rest };
  };
  return { door, app, desk, visit };
}
