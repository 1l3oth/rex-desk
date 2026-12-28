import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { DEVICES, needsPage, quietRunner, testFolder } from './test-desk.js';

const CLAUDE = loggedIn => ({ claude: { selected: 'p', profiles: [{ profile: 'p', installed: true, loggedIn }] } }), LONG = { timeout: 60000 };

// A desk without agents, its page, and the open window for a new one. ai.in: whether an AI is signed in there.
async function open(t, label, signedIn = true) {
  const { dir, remove } = testFolder(label), app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner }), browser = await chromium.launch(), ai = { in: signedIn };
  t.after(async () => { await browser.close(); await app.close(); remove(); });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const context = await browser.newContext({ ...DEVICES[0].device, serviceWorkers: 'block', reducedMotion: 'no-preference' });
  await context.addInitScript(() => localStorage.setItem('rex-install-guide-seen', '1'));
  await context.route(/\/api\/agents(\?|$)/, route => route.fulfill({ json: CLAUDE(ai.in) }));
  const page = await context.newPage(); await page.goto(`http://127.0.0.1:${app.server.address().port}/#/chat`);
  const box = page.getByRole('dialog', { name: /^Who do you need/ }), show = async () => { await page.locator('[data-spot=add]').click(LONG); const more = page.getByRole('menuitem', { name: 'New agent' }); if (await more.count()) await more.click(LONG); await box.waitFor(LONG); };
  await show();
  return { page, box, ai, show, agents: () => app.store.list('specialist').filter(item => item.kind !== 'main'), over: () => page.waitForFunction(() => !document.querySelector('.na-back, .na-flight'), null, LONG) };
}

test('New agent: a press on a job makes that agent with its face, and its chat opens with the job in it once', { skip: needsPage, timeout: 240000 }, async t => {
  const { page, box, show, agents, over } = await open(t, 'new-agent-job'), mine = page.locator('.feed-flow .msg.mine .bubble');
  await box.getByRole('button', { name: 'Write five posts for next week' }).waitFor(LONG);
  await page.keyboard.press('ArrowRight');
  await box.getByRole('button', { name: 'Turn one video into five posts' }).click(LONG);
  await mine.first().waitFor(LONG); await over();
  const [writer] = agents();
  assert.deepEqual(agents().map(item => [item.name, item.avatar, item.purpose]), [['Writing Partner', 'a:18', 'Drafts scripts, captions and posts in your voice']]);
  assert.ok(page.url().includes(writer.runId), page.url()); assert.equal(await page.locator('.chat-head .ch-name').innerText(), 'Writing Partner');
  assert.deepEqual((await mine.locator('p').allInnerTexts()).map(text => text.trim()), ['Turn my last video into five short posts, in my own words.']);
  assert.equal(await mine.evaluate(node => getComputedStyle(node).opacity), '1', 'the message is there once the flying words have landed');
  assert.equal(await page.locator('#rail .plate b').count(), 0, 'the first agent sits at a desk without a team name'); assert.equal(await page.locator('[data-spot=add]').getAttribute('aria-haspopup'), null, 'and the + says nothing about groups yet');

  await show(); await box.getByRole('button', { name: 'Just say hello' }).click(LONG); await over();
  assert.equal(agents().length, 2); await page.locator('[data-spot=add][aria-haspopup=menu]').waitFor(LONG);
  await page.waitForFunction(id => location.hash.includes(id), agents().find(item => item.id !== writer.id).runId, LONG);
  assert.equal(await page.locator('.feed-flow').getByText('Introduce yourself').count(), 0, 'what the desk asks a new agent is not shown as words of the person');
});

test('New agent: without an AI the sign-in stands in the window and nobody is made; an error is said there too, and the button works again', { skip: needsPage, timeout: 240000 }, async t => {
  const { page, box, ai, agents, over } = await open(t, 'new-agent-wrong', false), job = box.getByRole('button', { name: 'Write five posts for next week' });
  await job.click(LONG); const signIn = page.getByRole('dialog', { name: 'First, connect your AI' }); await signIn.waitFor(LONG); assert.equal(agents().length, 0);
  assert.equal(await signIn.locator('.wlq-row').first().evaluate(row => getComputedStyle(row).paddingLeft), '16px', 'the rows of the welcome keep their own looks in this window');
  await signIn.getByRole('button', { name: 'Back', exact: true }).click(LONG); ai.in = true;
  await page.route('**/api/specialists', route => route.request().method() === 'POST' ? route.fulfill({ status: 400, json: { error: 'The disk is full.' } }) : route.fallback());
  await job.click(LONG); await box.getByRole('alert').getByText('The disk is full.').waitFor(LONG); assert.equal(agents().length, 0);
  await page.unroute('**/api/specialists');
  await job.click(LONG); await over(); assert.equal(agents().length, 1, 'the same press works once everything is there');
});
