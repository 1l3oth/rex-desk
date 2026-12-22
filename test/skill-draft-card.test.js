import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const built = existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'app', 'index.html'));
const shots = process.env.SHOTS_DIR;

test('a skill draft shows its whole text, where it goes and what it changes before the person keeps it; English, Korean, Khmer, desktop and phone', { skip: !built && 'npm run build:ui first' }, async t => {
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = temporary('skill-memory'); t.after(() => { if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; });
  const app = await createApp({ dataDirectory: temporary('skill-card'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), { store, desk } = app;
  let browser; t.after(async () => { await browser?.close(); await app.close(); });
  const repo = path.join(temporary('skill-shop'), 'shop'); mkdirSync(repo, { recursive: true }); writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['commit', '-q', '-m', 'start']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, windowsHide: true });
  store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Rex', repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main' }] });
  desk.memory.scan({ roots: [path.dirname(repo)] });
  const agent = desk.specialists.create({ name: 'Translator', projectSlug: 'shop' }), runId = `chat-${agent.id}`;
  store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, repositoryId: 'repo-shop' });
  for (const page of ['settings', 'billing', 'profile']) { const task = await desk.localTasks.create({ title: `Translate the ${page} page to Korean`, project: 'shop', assignee: agent.id }); mkdirSync(path.join(store.directory, 'task-notes'), { recursive: true }); writeFileSync(path.join(store.directory, 'task-notes', `${String(task.id).replace(/[^a-z0-9._-]+/gi, '-')}.md`), `## Done\n- Read the ${page} page and list every English line\n- Translate each line and keep product names in English\n- Open the page in Korean on a phone and check nothing is cut\n`); store.put('task', task.id, { ...store.get('task', task.id), status: 'done', doneAt: new Date().toISOString() }); }
  const ask = store.get('specialist', agent.id).skillDrafts[0].ask, { file, text } = store.get('interaction', ask).request.skill;
  browser = await chromium.launch();
  const open = async (lang, viewport = { width: 1280, height: 800 }) => {
    const context = await browser.newContext({ viewport }); await context.addInitScript(lang => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', lang); }, lang);
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.address}/#/inbox?id=${ask}`); const card = page.locator('[data-feature="skill-draft"]').first(); await card.waitFor({ timeout: 30000 }); return { page, card, errors };
  };
  const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); if (page.viewportSize().width < 500) await page.evaluate(() => { const note = document.createElement('div'); note.id = 'shot-note'; note.textContent = 'Emulated, not a real iPhone'; note.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#111;color:#fff;font:600 12px/22px system-ui;text-align:center'; document.body.append(note); }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); await page.evaluate(() => document.getElementById('shot-note')?.remove()); } };
  for (const [lang, keep] of [['ko', '이 스킬 저장'], ['km', 'រក្សាទុកជំនាញនេះ'], ['en', 'Keep this skill']]) for (const [size, viewport] of [['desktop', undefined], ['phone', { width: 390, height: 844 }]]) {
    const { page, card, errors } = await open(lang, viewport); await card.getByRole('button', { name: keep }).waitFor(); assert.equal(await card.locator('.sk-text.cut').count(), 1); assert.ok(await card.locator('.sk-more').isVisible(), 'a cut text says there is more'); if (lang !== 'en') assert.doesNotMatch(await page.locator('body').innerText(), /drafted a skill/, `${lang}: the list row too`); const button = await card.getByRole('button', { name: keep }).boundingBox(); assert.ok(button.y + button.height <= page.viewportSize().height, `${lang} ${size}: the buttons are on the screen without scrolling`); await shot(page, `skill-${lang}-${size}`);
    assert.ok(await card.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }), `${lang} ${size}: it fits`); assert.deepEqual(errors, []); if (size === 'phone') { await card.locator('.sk-more').click(); const text = card.locator('.sk-text'); assert.ok(await text.evaluate(node => node.scrollHeight <= node.clientHeight + 1), 'the whole text is open'); await text.evaluate(node => node.scrollIntoView({ block: 'end' })); await shot(page, `skill-${lang}-phone-open`); }
    await page.context().close();
  }
  if (shots) for (const [size, viewport] of [['desktop', undefined], ['phone', { width: 390, height: 844 }]]) { const { page } = await open('en', viewport); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await shot(page, `skill-dark-${size}`); await page.context().close(); }
  const { page, card, errors } = await open('en');
  assert.equal(await card.locator('.sk-text').textContent(), text, 'the whole file, word for word');
  assert.ok((await card.innerText()).includes(file)); assert.match(await card.innerText(), /Agents on shop can use it/); assert.doesNotMatch(await page.locator('body').innerText(), /Approve once/); assert.ok(!existsSync(file));
  await card.getByRole('button', { name: 'Keep this skill' }).click(); await card.waitFor({ state: 'detached' });
  for (let n = 0; n < 50 && !existsSync(file); n++) await page.waitForTimeout(100);
  assert.equal(readFileSync(file, 'utf8'), text); assert.deepEqual(errors, []);
});
