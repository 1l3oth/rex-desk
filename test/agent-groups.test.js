import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// Agent groups: the person's own folders in the agent list. Made, filled with agents of two projects and one with no project,
// renamed, one deleted (its agents stay), folded, and still there after Rex Desk restarts; on a computer and on a phone.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };
const AGENTS = [['ana', 'Ana', 'shop'], ['ben', 'Ben', 'shop'], ['cam', 'Cam', 'blog'], ['dee', 'Dee', 'blog'], ['eli', 'Eli', '']];
const shots = process.env.GROUP_SHOTS || '';
const json = (base, url, data) => fetch(`${base}${url}`, { method: data ? 'POST' : 'GET', headers: { 'x-rex-desk': '1', 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

test('the server keeps groups clean: one group per agent, names cut, bad ids dropped', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-groups-api-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  try {
    const base = `http://127.0.0.1:${app.server.address().port}`;
    await json(base, '/api/sidebar', { kind: 'agents', order: ['ana'], pins: [] });
    const saved = await json(base, '/api/sidebar/groups', { groups: [{ id: 'g1', name: '  Shop  ', agents: ['ana', 'ben', 'bad id!'] }, { id: 'g2', name: 'x'.repeat(90), agents: ['ana', 'cam'] }, { id: 'g1', name: 'Again', agents: [] }, { id: '', name: 'No id' }] });
    assert.deepEqual(saved.groups, [{ id: 'g1', name: 'Shop', agents: ['ana', 'ben'] }, { id: 'g2', name: 'x'.repeat(60), agents: ['cam'] }]);
    assert.deepEqual(saved.agents.order, ['ana'], 'the order and pins stay');
    assert.deepEqual((await json(base, '/api/sidebar', { kind: 'agents', pins: ['cam'] })).groups.length, 2, 'saving pins keeps the groups');
  } finally {
    await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});

test('groups on a computer and a phone: make three, move agents in, rename, delete one, and they stay after a restart', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-groups-'));
  if (shots) mkdirSync(shots, { recursive: true });
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const start = async (port = 0) => {
    const app = await createApp({ dataDirectory: path.join(dir, 'data'), port, requireAccount: false, runnerFactory });
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    for (const [id, name, projectSlug] of AGENTS) if (!app.store.get('specialist', id)) app.store.put('specialist', id, { id, name, ...(projectSlug ? { projectSlug } : {}), purpose: 'Test agent', createdAt: new Date().toISOString() });
    return app;
  };
  let app = await start();
  const browser = await chromium.launch();
  const names = groups => groups.map(group => `${group.name}:${group.agents.join(',')}`);
  try {
    let base = `http://127.0.0.1:${app.server.address().port}`;
    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await desk.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); localStorage.setItem('rex-tour-done', '1'); } });
    const page = await desk.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/`);
    const rail = page.locator('.sec .sec-body').filter({ has: page.locator('.drag-row[data-drag-kind="agents"]') });
    await rail.locator('.group-new').waitFor({ timeout: 20000 });
    assert.match(await rail.locator('.group-what').innerText(), /A group is a folder in your agent list/, 'with no groups, one line says what a group is');
    const make = async (name, ids) => {
      await rail.locator('.group-new').click();
      const dialog = page.locator('.group-dialog'); await dialog.locator('input[name="name"]').fill(name);
      for (const id of ids) await dialog.locator(`[data-pick="${id}"]`).click();
      await dialog.locator('[data-gd-go]').click(); await dialog.waitFor({ state: 'detached' });
    };
    await make('Marketing', ['ana', 'cam']); await make('Shop', ['ben']); await make('Study', []);
    await page.waitForFunction(() => document.querySelectorAll('.sec .group-head').length >= 3);
    // Move to group from the agent's own menu (right-click): the agent with no project, and one of the other project.
    const moveVia = async (id, group) => { await rail.locator(`.drag-row[data-drag-id="${id}"]`).click({ button: 'right' }); await page.locator('.group-menu .m-sheet-item', { hasText: group }).first().click(); };
    await moveVia('eli', 'Study'); await moveVia('dee', 'Study');
    await page.waitForFunction(() => [...document.querySelectorAll('.sec .group-head')].some(head => head.textContent.includes('Study') && head.querySelector('.cnt')?.textContent === '2'));
    assert.deepEqual(names((await json(base, '/api/state')).sidebar.groups), ['Marketing:ana,cam', 'Shop:ben', 'Study:eli,dee']);
    // Rename Shop to Store from its menu.
    const groupMenu = async name => { const head = rail.locator('.group-head', { hasText: name }); await head.hover(); await head.locator('.group-more').click(); };
    await groupMenu('Shop'); await page.locator('.group-menu .m-sheet-item', { hasText: 'Edit group' }).click();
    await page.locator('.group-dialog input[name="name"]').fill('Store'); await page.locator('.group-dialog [data-gd-go]').click();
    await page.locator('.group-dialog').waitFor({ state: 'detached' });
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop-groups.png') });
    // Delete Marketing: Ana and Cam stay and go back to the list.
    await groupMenu('Marketing'); await page.locator('.group-menu .m-sheet-item', { hasText: 'Delete group' }).click();
    await page.locator('.confirm [data-confirm="yes"]').click();
    await page.waitForFunction(() => ![...document.querySelectorAll('.sec .group-head')].some(head => head.textContent.includes('Marketing')));
    for (const id of ['ana', 'cam']) assert.equal(await rail.locator(`.drag-row[data-drag-id="${id}"]`).count(), 1, `${id} is still in the list`);
    assert.deepEqual(names((await json(base, '/api/state')).sidebar.groups), ['Store:ben', 'Study:eli,dee']);
    // The group menu starts a meeting room with the group's agents, and says it is a group chat.
    await groupMenu('Study'); assert.match(await page.locator('.group-menu').innerText(), /Start a meeting room with this group[\s\S]*2 agents join a new group chat/);
    await page.keyboard.press('Escape'); await page.locator('.group-menu').waitFor({ state: 'detached' }).catch(() => page.locator('.group-menu').evaluate(node => node.remove()));
    // Fold Store; it stays folded after the page opens again.
    await rail.locator('.group-head', { hasText: 'Store' }).locator('.group-sec').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.sec .group-head')].some(head => head.textContent.includes('Store') && head.querySelector('.group-sec.shut')));
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop-after-delete.png') });
    assert.deepEqual(errors, []);

    // Restart Rex Desk on the same data: the groups are kept, and the fold too.
    const port = app.server.address().port; await app.close?.(); app = await start(port); base = `http://127.0.0.1:${app.server.address().port}`;
    assert.deepEqual(names((await json(base, '/api/state')).sidebar.groups), ['Store:ben', 'Study:eli,dee'], 'kept after a restart');
    await page.goto(`${base}/`);
    await page.waitForFunction(() => [...document.querySelectorAll('.sec .group-head')].length === 2, null, { timeout: 20000 });
    assert.equal(await rail.locator('.group-head', { hasText: 'Store' }).locator('.group-sec.shut').count(), 1, 'Store is still folded');
    assert.equal(await rail.locator('.group-head', { hasText: 'Study' }).locator('.group-sec.shut').count(), 0, 'Study is still open');
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop-after-restart.png') });
    await desk.close();

    // A phone: the groups fold in the chat list, a long press on an agent opens Move to group.
    const phone = await browser.newContext({ ...PHONE, serviceWorkers: 'block' });
    await phone.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); localStorage.setItem('rex-tour-done', '1'); } });
    const mobile = await phone.newPage(); const phoneErrors = []; mobile.on('pageerror', error => phoneErrors.push(error.message));
    await mobile.goto(`${base}/`);
    const list = mobile.locator('.m-chats');
    await list.locator('.m-group .group-head', { hasText: 'Study' }).waitFor({ timeout: 20000 });
    assert.equal(await list.locator('.m-group', { hasText: 'Study' }).locator('.m-row[data-open="specialist"]').count(), 2, 'Study shows Eli and Dee on the phone');
    await list.locator('.m-row[data-id="ana"]').dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 100, clientY: 300, isPrimary: true });
    await mobile.locator('.group-menu').waitFor({ timeout: 3000 });
    assert.match(await mobile.locator('.group-menu').innerText(), /Move Ana to group[\s\S]*Store[\s\S]*Study[\s\S]*New group/);
    await mobile.locator('.group-menu .m-sheet-item', { hasText: 'Store' }).click();
    await mobile.waitForFunction(() => document.querySelector('.m-chats .m-group .group-head')?.textContent.includes('Store'));
    await mobile.waitForFunction(() => [...document.querySelectorAll('.m-chats .m-group')].some(group => group.textContent.includes('Store') && group.querySelectorAll('.m-row').length === 2));
    assert.deepEqual(names((await json(base, '/api/state')).sidebar.groups), ['Store:ben,ana', 'Study:eli,dee']);
    if (shots) await mobile.screenshot({ path: path.join(shots, 'phone-groups.png') });
    assert.deepEqual(phoneErrors, []);
    await phone.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
