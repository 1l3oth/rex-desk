import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { now } from '../src/store.js';

// Shop Agent rests while one clone works, Docs Agent rests while two do, Menu Agent works itself next to its clone, Video Agent's clone only waits.
const PEOPLE = [['Shop Agent', 'finished', ['running']], ['Docs Agent', 'finished', ['running', 'running']], ['Menu Agent', 'running', ['running']], ['Video Agent', 'finished', ['finished']]];
const WORDS = { en: ['1 clone working', '2 clones working'], km: ['ក្លូន 1 កំពុងធ្វើការ', 'ក្លូន 2 កំពុងធ្វើការ'], ko: ['분신 1개 작업 중', '분신 2개 작업 중'] };

async function withDesk(job) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-clone-rows-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  let browser;
  try {
    const { store, desk } = app;
    store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Rex' });
    const add = (name, state, extra = {}) => {
      const agent = desk.specialists.create({ name, purpose: `${name} for the shop` }), runId = `chat-${agent.id}`;
      store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state, title: name, provider: 'claude', createdAt: now(), updatedAt: now() });
      store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, ...extra }); return agent.id;
    };
    for (const [name, state, clones] of PEOPLE) { const id = add(name, state); clones.forEach((cloneState, i) => add(`${name} ${i + 2}`, cloneState, { shadowOf: id })); }
    browser = await chromium.launch();
    const open = async (lang, phone) => {
      const context = await browser.newContext({ ...(phone ? devices['Pixel 7'] : { viewport: { width: 1280, height: 900 } }), locale: 'en-US', serviceWorkers: 'block' });
      await context.addInitScript(lang => { localStorage.setItem('rex-lang', lang); localStorage.setItem('rex-install-guide-seen', '1'); }, lang);
      const page = await context.newPage(); await page.goto(`http://127.0.0.1:${app.server.address().port}/?lang=${lang}#/chat`);
      await page.locator(phone ? '.m-row' : '.rail .item').filter({ hasText: 'Shop Agent' }).first().waitFor({ timeout: 30000 });
      return page;
    };
    await job({ store, open });
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  }
}
const line = (page, phone, name) => page.locator(phone ? '.m-row' : '.rail .item').filter({ hasText: name }).first().locator(phone ? '.m-sub' : '.sub').innerText();

test('a resting agent\'s row says how many of its clones work, on the computer and the phone, in every language', { timeout: 240000 }, () => withDesk(async ({ open }) => {
  for (const [lang, [one, two]] of Object.entries(WORDS)) for (const phone of [false, true]) {
    const page = await open(lang, phone), where = `${lang} ${phone ? 'phone' : 'computer'}`;
    assert.ok((await line(page, phone, 'Shop Agent')).includes(one), `${where}: one clone`);
    assert.ok((await line(page, phone, 'Docs Agent')).includes(two), `${where}: two clones`);
    assert.ok(!(await line(page, phone, 'Menu Agent')).includes(one), `${where}: an agent at work says its own work`);
    assert.ok(!(await line(page, phone, 'Video Agent')).includes(one), `${where}: a clone at rest is not counted`);
    await page.context().close();
  }
}));

test('clones can be stopped from the phone list, and the rows stop saying they work', { timeout: 120000 }, () => withDesk(async ({ store, open }) => {
  const page = await open('en', true), bar = page.locator('.m-chats .cl-stopall');
  assert.match(await bar.innerText(), /4 clones/);
  await bar.getByRole('button', { name: 'Stop all clones' }).tap();
  await bar.waitFor({ state: 'detached', timeout: 20000 });
  assert.equal(store.list('specialist').filter(agent => agent.shadowOf).length, 0, 'every clone is gone');
  assert.equal(store.list('specialist').filter(agent => PEOPLE.some(([name]) => name === agent.name)).length, PEOPLE.length, 'the agents stay');
  assert.doesNotMatch(await line(page, true, 'Shop Agent'), /clone/);
}));
