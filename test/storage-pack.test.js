import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { DEVICES, needsPage, quietRunner, testFolder } from './test-desk.js';
import { webkitTurn } from './webkit-turn.js';

const API = 'https://accounts.test', reply = (status, data) => ({ status, ok: status < 300, json: async () => data }), NEXT = '2027-01-24T09:00:00.000Z';
const quote = { packs: 0, at: 1798000000, addMb: 5120, price: 1, interval: 'month', today: 0.9, held: 0, next: 5.89, nextAt: NEXT };

// A stand-in account service: one person on Plus, whose packs cost what the test says.
async function desk(label) {
  const service = { calls: [], quote, refuse: null, space: { paid: true, status: 'active', interval: 'month', amount: 4.89, nextAmount: 4.89, packAmount: 0, renews: NEXT, endsAtPeriodEnd: false, packs: 0, files: { used: 0, limit: 1024 ** 3 } } };
  const fetcher = async (url, options = {}) => {
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`; service.calls.push({ route, body: options.body ? JSON.parse(options.body) : null });
    if (route === 'GET /v1/me') return reply(200, { user: { email: 'demo@example.com' }, plan: 'cloud', space: service.space, offer: null });
    if (route === 'GET /v1/billing/details') return reply(200, { card: null, invoices: [] });
    if (route === 'GET /v1/billing/pack') return service.quote ? reply(200, service.quote) : reply(502, { error: { message: 'The payment service did not answer. Try again in a minute.' } });
    if (route === 'POST /v1/billing/pack') { if (service.refuse) return reply(402, { error: { message: service.refuse } }); service.space = { ...service.space, packs: 1, amount: 5.89, nextAmount: 5.89, packAmount: 1, files: { used: 0, limit: 6 * 1024 ** 3 } }; return reply(200, { addedMb: 5120 }); }
    if (route === 'POST /v1/billing/portal') return reply(200, { url: 'https://pay.test/card' });
    return reply(404, { error: { message: 'not in the stand-in' } });
  };
  const { dir, remove } = testFolder(label), app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner, accountApi: API, accountFetcher: fetcher });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.cloud.account.save({ token: 'session-1', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u1', email: 'demo@example.com', name: 'Demo' } }, { url: '', expiresAt: '' });
  return { service, base: `http://127.0.0.1:${app.server.address().port}`, sent: () => service.calls.filter(call => call.route === 'POST /v1/billing/pack').map(call => call.body), close: async () => { await app.close?.(); remove(); } };
}

for (const { name, device } of DEVICES) test(`adding 5 GB on a ${name}: the amounts first, then one yes, and the page shows the same next bill`, { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk(`pack-${name}`), phone = name === 'phone', release = phone ? await webkitTurn() : () => {}; let browser;
  try {
    browser = await (phone ? webkit : chromium).launch(); const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
    const page = await context.newPage(); await page.goto(`${where.base}/#/settings?tab=plan`);
    const add = page.locator('.pl-actions').getByRole('button', { name: 'Add 5 GB' }), box = page.getByRole('alertdialog'), text = async () => (await box.innerText()).replace(/\s+/g, ' ').trim();
    const ask = async () => { await add.click({ timeout: 30000 }); await box.waitFor(); return text(); }, no = () => box.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await ask(), 'Add 5 GB of cloud space? $1 a month, on the card your plan uses. Today: $0.90, for the days until 24 January Next bill, 24 January 2027: $5.89 Cancel Add 5 GB');
    await no(); assert.deepEqual(where.sent(), [], 'Cancel charges nothing');
    where.service.quote = { ...quote, today: 0, held: 0.19, next: 6.08 }; assert.match(await ask(), /Today: \$0\. The \$0\.19 for the days until 24 January goes on your next bill\. Next bill, 24 January 2027: \$6\.08/); await no();
    where.service.quote = { ...quote, price: 10, interval: 'year', next: null }; assert.match(await ask(), /\$10 a year, on the card.*Rex Desk Plus ends on 24 January 2027, so there is no next bill\./); await no();
    where.service.quote = null; await add.click(); await page.getByText('The payment service did not answer.').waitFor(); assert.equal(await box.count(), 0, 'without the amounts nothing is asked');
    where.service.quote = quote; where.service.refuse = 'Your bank did not accept the payment. Nothing was charged and no space was added. Check your card in Manage billing and try again.';
    await ask(); await box.getByRole('button', { name: 'Add 5 GB' }).click();
    // Under the button that was pressed, over nothing else, with the way to another card in it.
    const why = page.locator('.pl-current [role=alert]'); await why.getByText('Your bank did not accept the payment, so no space was added.').waitFor(); assert.match(await why.innerText(), /^Nothing was charged/); assert.equal(await page.getByText('Next payment $4.89').count(), 1);
    const above = await add.boundingBox(), below = await why.boundingBox(); assert.ok(below.y >= above.y + above.height, 'under the button'); assert.ok(below.y + below.height <= page.viewportSize().height, 'in sight');
    await context.route('https://pay.test/**', route => route.fulfill({ body: 'card' })); await Promise.all([page.waitForResponse(answer => answer.url().endsWith('/api/billing/portal')), why.getByRole('button', { name: 'Change card' }).click()]);
    assert.ok(where.service.calls.some(call => call.route === 'POST /v1/billing/portal')); await page.bringToFront();
    where.service.refuse = null; where.service.calls.length = 0; await ask(); await box.getByRole('button', { name: 'Add 5 GB' }).dblclick();
    await page.getByText('Next payment $5.89').waitFor(); await page.getByText('Includes 5 GB of extra space').waitFor(); assert.equal(await why.count(), 0, 'the refusal is gone');
    assert.equal((await page.locator('.pl-price b').innerText()).trim(), '$4.89', 'the plan by itself costs what it did'); assert.deepEqual(where.sent(), [{ packs: 0, at: quote.at }], 'one yes, with what was shown');
  } finally { await browser?.close(); release(); await where.close(); }
});

const APPROVE = 'Your bank wants you to approve this payment, and that cannot be done here. Nothing was charged and no space was added. Try another card in Manage billing.', SAID = 'Your bank wants you to approve this payment, and that cannot be done here. No space was added. Use another card.';
test('a payment the bank wants approved is said in the person\'s own language', { skip: needsPage, timeout: 180000 }, async () => {
  const where = await desk('pack-approve'); let browser;
  try {
    where.service.refuse = APPROVE; browser = await chromium.launch();
    for (const lang of ['en', 'km', 'ko']) {
      const words = lang === 'en' ? {} : JSON.parse(readFileSync(new URL(`../public/i18n/${lang}.json`, import.meta.url), 'utf8')), said = text => words[text] || text;
      const context = await browser.newContext({ ...DEVICES[0].device, serviceWorkers: 'block' });
      await context.addInitScript(code => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', code); }, lang);
      const page = await context.newPage(); await page.goto(`${where.base}/#/settings?tab=plan`);
      await page.locator('.pl-actions').getByRole('button', { name: said('Add 5 GB') }).click({ timeout: 30000 });
      await page.getByRole('alertdialog').getByRole('button', { name: said('Add 5 GB') }).click();
      if (lang !== 'en') assert.notEqual(said(SAID), SAID, `${lang} has its own words`);
      await page.getByText(said(SAID)).waitFor({ timeout: 15000 });
      await context.close();
    }
  } finally { await browser?.close(); await where.close(); }
});
