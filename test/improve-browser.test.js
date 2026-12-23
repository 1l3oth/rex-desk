import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { onIphone } from './test-browser.js';
import { quietRunner, shopProject, testFolder } from './test-desk.js';


test('iPhone: an agent page shows Getting better: score trend, a lesson kept, a reverted one with its reason, and a skill draft waiting for the OK', { timeout: 150000 }, async () => {
  const { dir, remove } = testFolder('better-phone');
  const repo = shopProject(dir, { git: true, description: 'Online shop' });
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory: quietRunner });
  const { store, desk } = app;
  store.saveConfig({ ...store.config(), tourDismissed: true });
  desk.memory.scan({ roots: [path.dirname(repo)] });
  const agent = desk.specialists.create({ name: 'Translator', projectSlug: 'shop' }), runId = `chat-${agent.id}`;
  store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId });
  let clock = Date.parse('2026-12-01T09:00:00Z');
  const finish = async (title, sendBacks = 0) => { const task = await desk.localTasks.create({ title, project: 'shop', assignee: agent.id }); const started = new Date(clock += 3600000).toISOString(); store.put('task', task.id, { ...store.get('task', task.id), startedAt: started, stepHistory: Array.from({ length: sendBacks }, () => ({ to: 'Build', by: 'review: Reviewer changes', at: started })) }); const done = new Date(clock += 3600000).toISOString(); store.put('task', task.id, { ...store.get('task', task.id), status: 'done', doneAt: done }); };
  await finish('Fix the cart badge', 1);
  desk.improve.trial(agent.id, 'Run the phone tests before saying it is done', { why: 'The same correction came back' });
  for (const title of ['Translate the settings page to Korean', 'Translate the billing page to Korean', 'Translate the profile page to Korean']) await finish(title);
  desk.improve.trial(agent.id, 'Always write a long summary of every file you read', { why: 'Self-review' });
  for (const title of ['Fix the price filter', 'Fix the size picker', 'Fix the wish list']) await finish(title, 1);
  try {
    await onIphone(app, async ({ page, errors, address }) => {
      await page.goto(`${address}/#/specialist?id=${agent.id}`);
      await page.getByRole('tab', { name: 'Getting better' }).click({ timeout: 30000 });
      await page.locator('[data-feature="getting-better"]').waitFor({ timeout: 20000 });
      assert.equal(await page.locator('.gb-bar').count(), 7, 'one bar per scored task');
      await page.getByText('Run the phone tests before saying it is done').first().waitFor();
      assert.ok(await page.locator('.gb-tag.good', { hasText: 'Kept' }).count() >= 1, 'the kept lesson');
      assert.ok(await page.locator('.gb-tag.bad', { hasText: 'Reverted' }).count() >= 1, 'the reverted lesson with its reason');
      assert.ok(await page.getByText(/Scores fell/).first().isVisible());
      assert.equal(await page.getByRole('button', { name: 'Review' }).count(), 1, 'the skill draft waits for the OK');
      const fit = await page.evaluate(() => { const box = document.querySelector('[data-feature="getting-better"]').getBoundingClientRect(); return { right: box.right, width: innerWidth, wide: [...document.querySelectorAll('[data-feature="getting-better"] *')].filter(node => node.getBoundingClientRect().right > box.right + 1).length }; });
      assert.ok(fit.right <= fit.width && fit.wide === 0, `it fits the phone: ${JSON.stringify(fit)}`);
      if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'better-iphone.png'), fullPage: true });
      assert.deepEqual(errors, []);
    });
  } finally {
    await app.close?.();
    remove();
  }
});
