import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { quietRunner, shopProject, testFolder } from './test-desk.js';
import { becomes } from './becomes.js';

const SHOTS = process.env.RIGHT_SIDE_SHOTS || '';

async function desk() {
  const { dir, remove } = testFolder('right-side'), own = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].map(name => [name, process.env[name]]); for (const [name] of own) delete process.env[name];
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => quietRunner() });
  // The programs and accounts of the computer the test runs on stay out of it.
  Object.assign(app.desk.agents, { roots: { home: path.join(dir, 'home'), appData: path.join(dir, 'home') }, found: () => false, run: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }) });
  const shut = app.close.bind(app); app.close = async () => { await shut(); for (const [name, value] of own) if (value !== undefined) process.env[name] = value; remove(); };
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true, name: 'Kim' });
  const at = new Date().toISOString(), put = (id, name, more = {}, run = {}) => {
    app.store.put('run', `run-${id}`, { id: `run-${id}`, role: 'specialist', specialistId: id, computer: thisComputer(), title: name, provider: 'claude', state: 'finished', createdAt: at, taskIds: [], ...run });
    app.store.put('specialist', id, { id, kind: 'specialist', name, slug: id, projectSlug: 'garden', purpose: `${name} for the garden app.`, provider: 'claude', runId: `run-${id}`, createdAt: at, updatedAt: at, ...more });
  };
  put('ann', 'Garden Agent', { lessons: [{ text: 'Short answers.' }, { text: 'Ask before a push.' }] }, { workNotes: { file: '', at, plan: { goal: 'Garden', at: 2, changedAt: at, steps: [{ text: 'Read the plan', ms: 60000 }, { text: 'Draw the beds', ms: 0, since: at }, { text: 'Show it to you', ms: 0 }] } } });
  put('bob', 'Code Reviewer');
  app.store.event('run-ann', 'human-message', { text: 'Draw the garden.' }, true);
  app.store.event('run-ann', 'agent-tool', { id: 'c1', tool: 'Bash', input: { command: 'npm test', description: 'Runs the tests' } }, true);
  app.store.event('run-ann', 'agent-tool-result', { id: 'c1', text: 'pass 12' }, true);
  app.store.event('run-ann', 'agent-tool', { id: 'h1', tool: 'Agent', input: { description: 'Look for old plans' } }, true);
  app.store.event('run-ann', 'agent-text', { text: 'The beds are drawn.' }, true);
  const task = (id, state, more) => app.store.put('team-task', id, { id, managerId: 'ann', managerRunId: 'run-ann', managerName: 'Garden Agent', workerId: 'bob', workerName: 'Code Reviewer', runId: 'run-bob', title: `Task ${id}`, task: 'Read it', state, createdAt: at, ...more });
  task('old', 'done', { answer: 'It is good.', endedAt: '2026-01-02T00:00:00.000Z' }); task('new', 'done', { answer: 'Also good.', endedAt: at }); task('ask', 'needs-manager', { question: 'Which colour?' });
  // Its own copy of the project, with one changed and one new file.
  const repo = shopProject(dir, { git: true }); writeFileSync(path.join(repo, 'package.json'), '{\n  "name": "garden"\n}\n'); writeFileSync(path.join(repo, 'beds.txt'), 'roses\n');
  app.copy = () => app.store.put('worktree', 'wt-1', { id: 'wt-1', path: repo, branch: 'draw-the-beds', project: 'garden', state: 'active', chats: ['run:run-ann'], tasks: [], createdAt: at });
  app.works = () => { app.store.put('run', 'run-ann', { ...app.store.get('run', 'run-ann'), state: 'running' }); app.desk.setActivity('run-ann', 'Reading', 'Read', { call: { tool: 'Read', input: { file_path: '/a/beds.ts' } } }); };
  return app;
}
const open = async (browser, app, { width = 1536, height = 864, lang = 'en', look = 'dark', size = 'normal', skin = 'midnight', tab = '' } = {}) => {
  const page = await (await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })).newPage(), errors = [], reads = [];
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => reads.push(new URL(request.url()).pathname));
  await page.addInitScript(({ lang, look, size, skin, tab }) => { if (sessionStorage.getItem('set')) return; sessionStorage.setItem('set', '1'); localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', lang); localStorage.setItem('rex-desk-theme', look); localStorage.setItem('rex-desk-size', size); localStorage.setItem('rex-desk-skin', skin); if (tab) localStorage.setItem('rex-side-page', tab); }, { lang, look, size, skin, tab });
  await page.goto(`${app.address}/#/chat/run-ann`);
  await page.locator('#side #side-page').waitFor({ timeout: 30000 });
  return { page, errors, reads };
};
const on = page => page.locator('#side-page').getAttribute('data-side-page');
const wide = page => page.evaluate(() => document.getElementById('side').offsetWidth);

test('a task from another agent stands whole in Messages, and the chat keeps all that is for the person', async () => {
  const app = await desk(), browser = await chromium.launch(), ask = 'Which can shall I take?';
  const whole = `Water the beds.\n\n${'Look at each rose and write down what it needs. '.repeat(100)}\n\nThe last word is compost.`;
  const answer = `${'The roses are fine. '.repeat(150)}One tulip is missing.`;
  try {
    app.store.put('team-task', 'ask', { ...app.store.get('team-task', 'ask'), state: 'done' });
    app.store.event('run-ann', 'message', { text: '**Task from Code Reviewer: Old work**\n\nAn old task.', team: '1a2b3c4d' }, true);
    await app.desk.team.delegate('run-bob', { agent: 'Garden Agent', title: 'Water everything', task: whole });
    const given = app.store.list('team-task').find(task => task.title === 'Water everything');
    while (app.desk.team.busy(app.store.get('run', 'run-ann'))) await new Promise(done => { setTimeout(done, 50); });
    const kept = app.store.events('run-ann', { visible: true }).filter(event => event.team);
    assert.equal(kept.length, 2, 'the record keeps both tasks');
    app.store.put('team-task', given.id, { ...app.store.get('team-task', given.id), state: 'done', answer });
    app.desk.message('run-ann', 'The beds need water today.');
    const request = { message: ask, requestedSchema: { type: 'object', properties: { answer: { type: 'string', title: 'Your answer' } }, required: ['answer'] } };
    app.store.put('interaction', 'can', { id: 'can', runId: 'run-ann', kind: 'question', state: 'pending', title: ask, createdAt: new Date().toISOString(), request });
    const { page, errors } = await open(browser, app), side = page.locator('#side');
    await page.locator('.qfloat').getByText(ask).first().waitFor({ timeout: 15000 });
    await side.locator('[data-block-open=messages]').click();
    const card = side.locator('.tm-task', { hasText: 'Water everything' }); await card.waitFor();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'agent-talk.png') });
    await becomes(() => card.innerText(), /From Code Reviewer/);
    await card.locator('summary', { hasText: 'Task' }).click(); await card.getByText('The last word is compost.').waitFor({ timeout: 15000 });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'agent-talk-open.png') });
    await becomes(() => card.locator('p', { hasText: 'Water the beds.' }).textContent(), whole);
    await card.locator('summary', { hasText: 'Result' }).click(); await card.getByText('One tulip is missing.').waitFor({ timeout: 15000 });
    const chat = await page.locator('.feed-flow').innerText();
    for (const words of ['Task from', 'Water the beds', 'An old task']) assert.ok(!chat.includes(words), `"${words}" is not in the chat: ${chat}`);
    for (const words of ['Draw the garden.', 'The beds are drawn.', 'The beds need water today.']) assert.ok(chat.includes(words), `"${words}" is in the chat: ${chat}`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});

test('the right side has six pages behind its blocks, and everything it showed before has its place', async () => {
  const app = await desk(), browser = await chromium.launch();
  try {
    const { page, errors } = await open(browser, app), side = page.locator('#side'), pick = async name => {
      const back = side.locator('[data-side-back]'); if (await back.count()) await back.click();
      await side.locator(`[data-block-open=${name}]`).click();
    };
    await becomes(() => on(page), 'board'); await becomes(() => side.locator('.b.t-messages').innerText(), /Waits for an answer|Which colour/);
    await pick('now'); await becomes(() => on(page), 'activity');
    await becomes(() => side.locator('[data-side-now]').count(), 0, 'Activity has no second line of the same');
    await becomes(() => side.locator('#side-page').innerText(), /Helpers[\s\S]*Look for old plans/);
    await pick('messages');
    await becomes(() => side.locator('#side-page').innerText(), /Task old/);
    const talk = await side.locator('#side-page').innerText();
    assert.ok(talk.indexOf('Which colour?') < talk.indexOf('Task new') && talk.indexOf('Task new') < talk.indexOf('Task old'), `the open question first, then the newest: ${talk}`);
    await pick('files'); await side.getByText('All files').waitFor();
    await side.locator('.wk-every').click(); await page.locator('.fw .fl').waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape'); await page.evaluate(() => document.querySelector('.fw')?.remove());
    await pick('terminal'); await becomes(() => side.locator('#side-page').innerText(), /Runs the tests|npm test/);
    await pick('about');
    await becomes(() => side.locator('#side-page').innerText(), /Lessons learned/);
    const about = await side.locator('#side-page').innerText();
    for (const word of ['Garden Agent for the garden app.', 'Model', 'Account', 'Where it works', 'Tasks from', 'Connectors', 'Tools', 'Lessons learned']) assert.ok(about.includes(word), `About has "${word}"`);
    assert.ok(!about.includes('Pinned'), 'pictures, files, links and pins stand in the Gallery only');
    assert.equal(await side.locator('.cn').count(), 0, 'connectors are read only when they are opened');
    await side.locator('.wk-fold summary', { hasText: 'Connectors' }).click(); await side.locator('.cn').first().waitFor();
    await side.locator('[data-side-now]').click(); await becomes(() => on(page), 'activity');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});

test('while it works, the bar at the bottom says what it does and which step it is on', async () => {
  const app = await desk(), browser = await chromium.launch();
  try {
    app.works(); app.copy();
    const { page } = await open(browser, app, { tab: 'files' }), bar = page.locator('[data-side-now]');
    await bar.getByText('Step 2 of 3').waitFor({ timeout: 15000 });
    await becomes(() => bar.locator('b').innerText(), 'Reads beds.ts');
    await page.locator('.scm-file', { hasText: 'beds.txt' }).waitFor({ timeout: 15000 }); await becomes(() => page.locator('.scm-file').count(), 2, 'the files it changed');
  } finally { await browser.close(); await app.close(); }
});

test('the edge makes the panel wider and is kept; a double click puts it back; the chat keeps its room', async () => {
  const app = await desk(), browser = await chromium.launch();
  try {
    for (const size of ['normal', 'compact']) {
      const { page } = await open(browser, app, { size }), first = await wide(page), grip = page.locator('.edge.of-side');
      const drag = async by => { const box = await grip.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + by, y, { steps: 5 }); await page.mouse.up(); };
      const scale = size === 'compact' ? 0.9 : 1;
      await drag(-90); await becomes(async () => Math.abs(await wide(page) - first - 90 / scale) <= 2, true, `${size}: it follows the pointer`);
      const kept = await wide(page); await page.reload(); await page.locator('.edge.of-side').waitFor(); await becomes(() => wide(page), kept, 'it is kept');
      await drag(-900);
      await becomes(() => page.evaluate(() => { const side = document.querySelector('#side').offsetWidth, chat = document.querySelector('.stage-main').offsetWidth;
        return chat >= 399 && (side === 900 || chat <= 401); }), true, 'as wide as the chat allows, at most 900');
      await drag(1200); await becomes(() => wide(page), 312);
      await grip.dblclick(); await becomes(() => wide(page), first, 'a double click puts it back');
      await grip.focus(); await page.keyboard.press('ArrowLeft'); await becomes(() => wide(page), first + 16);
      await page.keyboard.press('End'); await page.setViewportSize({ width: 1024, height: 640 }); await page.waitForTimeout(400);
      assert.ok(await page.evaluate(() => document.querySelector('.stage-main').offsetWidth) >= 380, 'a small window leaves the chat its room');
      await page.context().close();
    }
  } finally { await browser.close(); await app.close(); }
});

test('a closed panel draws nothing and reads nothing', async () => {
  const app = await desk(), browser = await chromium.launch();
  try {
    const { page, reads } = await open(browser, app, { tab: 'about' });
    await page.locator('#draft').focus(); await page.keyboard.press('Control+.'); await page.waitForFunction(() => !document.querySelector('#side-page'));
    reads.length = 0; app.store.event('run-ann', 'agent-text', { text: 'One more bed.' }, true); await page.getByText('One more bed.').waitFor({ timeout: 15000 }); await page.waitForTimeout(500);
    assert.deepEqual(reads.filter(at => /\/(links|doing|telegram|tools|agents)$/.test(at)), []);
    await page.keyboard.press('Control+.'); await page.locator('#side-page').waitFor(); await becomes(() => on(page), 'about');
  } finally { await browser.close(); await app.close(); }
});

test('all six pages fit at every width, in three languages', async () => {
  const app = await desk(), browser = await chromium.launch(), cut = []; app.works(); app.copy();
  try {
    for (const lang of ['en', 'km', 'ko']) for (const [width, height] of [[1536, 864], [1024, 640]]) for (const look of lang === 'en' ? ['dark', 'light', 'lacquer'] : ['dark']) for (const size of ['compact', 'normal']) {
      const { page } = await open(browser, app, { width, height, lang, size, look: look === 'lacquer' ? 'dark' : look, skin: look === 'lacquer' ? look : 'midnight' });
      for (const name of ['activity', 'messages', 'gallery', 'files', 'terminal', 'about']) {
        await page.evaluate(to => localStorage.setItem('rex-side-page', to), name); await page.reload(); await page.locator(`#side-page[data-side-page=${name}]`).waitFor(); await page.waitForTimeout(SHOTS ? 700 : 50);
        if (SHOTS && size === 'compact') await page.screenshot({ path: path.join(SHOTS, `${name}-${look}-${lang}-${width}.png`) });
        const over = await page.evaluate(() => { const row = document.querySelector('.wk-bar'), body = document.querySelector('#side-page .side-body'); return { head: row.scrollWidth - row.clientWidth, body: body.scrollWidth - body.clientWidth }; });
        if (over.head > 1 || over.body > 1) cut.push(`${lang} ${look} ${size} ${width} ${name}: ${JSON.stringify(over)}`);
      }
      await page.context().close();
    }
  } finally { await browser.close(); await app.close(); }
  assert.deepEqual(cut, []);
});
