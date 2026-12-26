// The sign-in page in a real browser, with a stand-in for the account server: what every test of it starts from.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { accountApp, browser as client, fakeTurso } from './fake-cloud.js';
import { API, fakeDoor, fakeLock, MAIL_CODE } from './fake-door.js';
import { temporary } from './helpers.js';

export const OWN = 'correct horse battery', LINA = 'lina@example.com', TOM = 'tom@example.com';

// What must be true of every screen, whatever it looks like. Read in the page, so it only uses what a page has.
export const audit = lang => {
  const out = [], all = selector => [...document.querySelectorAll(selector)].filter(node => node.type !== 'hidden' && !node.closest('.win-bar')), name = node => (node.getAttribute('aria-label') || node.labels?.[0]?.textContent || node.textContent || '').trim();
  if (document.documentElement.lang !== lang) out.push('language not named');
  if (all('h1').length !== 1 || all('main').length !== 1) out.push('needs one title and one main part');
  for (const node of all('button,input,select,a')) if (!name(node)) out.push(`no name: ${node.outerHTML.slice(0, 80)}`);
  for (const node of all('button')) if (node.getBoundingClientRect().height < 43.5) out.push(`small to press: ${name(node)}`);
  for (const node of all('#signin svg, #signin img')) if (!node.closest('[aria-hidden=true]') && node.getAttribute('alt') === null) out.push('a drawing without a name');
  for (const node of all('[aria-invalid=true]')) if (document.getElementById(node.getAttribute('aria-describedby') || '-')?.getAttribute('role') !== 'alert') out.push('a mistake nobody hears');
  for (const node of all('#signin h1, #signin p, #signin b, #signin small, #signin label, #signin button')) if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') out.push(`cut off: ${node.textContent} (${node.scrollWidth} in ${node.clientWidth})`);
  if (getComputedStyle(document.documentElement).colorScheme !== 'dark' || document.querySelector('meta[name=theme-color]').content !== '#111622') out.push('not one dark look');
  const field = document.querySelector('#signin input:not([type=hidden],[type=checkbox])'); if (field && !document.activeElement?.closest('form, .signin-code')) out.push('the field has no focus');
  if (document.activeElement?.matches('h1') && getComputedStyle(document.activeElement).outlineStyle !== 'none') out.push('a box around the title');
  if (document.documentElement.scrollWidth > innerWidth) out.push('wider than the window');
  for (const node of all('#signin p')) for (const quote of node.textContent.match(/[“«][^”»]{1,20}[”»]/g) || []) if (![...node.querySelectorAll('*')].some(part => part.textContent.includes(quote) && getComputedStyle(part).whiteSpace === 'nowrap')) out.push(`can break inside ${quote}`);
  const plate = document.querySelector('.door-plate'), door = plate.getBoundingClientRect(); if (plate.dataset.look === 'above' && door.top + 375 * (door.width / 1240) > document.querySelector('#signin h1').getBoundingClientRect().top + 1) out.push('the door stands behind the title');
  if (document.documentElement.scrollHeight > Math.max(innerHeight, scrollY + document.querySelector('#signin .signin-lang').getBoundingClientRect().bottom) + 1) out.push('empty space under the page');
  return out;
};

// Every button and field by Tab alone, each with a ring that shows where you are.
export const byTab = async page => {
  const all = '#signin :is(button:not(:disabled),input:not([type=hidden]),select)', count = await page.locator(all).count(), seen = new Set(), out = []; await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < count + 2; i++) { await page.keyboard.press('Tab'); const [at, ring] = await page.evaluate(all => { const node = document.activeElement, look = getComputedStyle(node); return [[...document.querySelectorAll(all)].indexOf(node), look.outlineStyle !== 'none' || node.name === 'code']; }, all); if (at >= 0) seen.add(at); if (at >= 0 && !ring) out.push(`no ring on ${at}`); }
  return seen.size < count ? [...out, `Tab reaches ${seen.size} of ${count}`] : out;
};

export async function bench(t, options = {}) {
  const door = fakeDoor(), app = await accountApp(temporary('signin-page'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: door.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock(), ...options }), chrome = await chromium.launch();
  t.after(async () => { await chrome.close(); await app.close(); });
  const desk = async (email, password = OWN) => { const call = client(app), post = (route, data) => call(`/api/auth/${route}`, { method: 'POST', data }); await post('door/code', { email, otp: MAIL_CODE }); assert.equal((await post('create', { passphrase: password })).status, 200); await post('logout', {}); };
  const visit = async ({ lang = 'en', viewport = { width: 1100, height: 760 } } = {}) => {
    const context = await chrome.newContext({ viewport, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] }), heard = [], errors = [];
    await context.addInitScript(code => { localStorage.setItem('rex-lang', code); window.open = url => { window.opened = String(url); return null; }; new MutationObserver(() => { if (document.querySelector('.walk-in-room')) window.walked = true; }).observe(document, { childList: true, subtree: true }); }, lang);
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
    return { page, context, heard, title, says, press, type, inside, out, mailed };
  };
  return { door, app, desk, visit };
}
