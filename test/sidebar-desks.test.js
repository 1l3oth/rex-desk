import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { now, thisComputer } from '../src/store.js';
import { becomes, stands } from './becomes.js';
import { needsPage, quietRunner, testFolder } from './test-desk.js';

// Two teams and one agent that was stopped. App Agent works and so does one of its two clones; Release Agent waits for the person; the rest sleep.
const PEOPLE = [['app', 'App Agent', 'rex-desk', 'running'], ['review', 'Code Reviewer', 'rex-desk', 'finished'], ['release', 'Release Agent', 'rex-desk', 'finished'], ['docs', 'Docs Agent', 'rex-desk', 'finished'],
  ['sync', 'Notes Sync', 'notes-app', 'finished'], ['editor', 'Notes Editor', 'notes-app', 'finished'], ['tester', 'Notes Tester', 'notes-app', 'finished'], ['search', 'Notes Search', 'notes-app', 'finished'], ['blog', 'Blog Writer', 'blog', 'interrupted']];
const CLONES = [['c1', 'Closed groups stay closed', 'running'], ['c2', 'Read the plan', 'finished']];

function fill({ store, desk }) {
  const run = (id, more) => store.put('run', id, { id, role: 'specialist', computer: thisComputer(), provider: 'claude', state: 'finished', createdAt: now(), updatedAt: now(), taskIds: [], ...more });
  const agent = (id, name, state, more) => { run(`run-${id}`, { specialistId: id, title: name, state, ...(state === 'interrupted' ? { stuckStopped: true } : {}) }); store.put('specialist', id, { id, slug: id, name, purpose: name, runId: `run-${id}`, createdAt: now(), ...more }); };
  store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Sam' });
  run('main-run', { role: 'coordinator', main: true, title: 'Rex Agent', state: 'completed' });
  for (const [id, name, projectSlug, state] of PEOPLE) agent(id, name, state, { projectSlug });
  for (const [id, title, state] of CLONES) { store.put('task', `task-${id}`, { id: `task-${id}`, title, status: 'in_progress', source: 'local', active: true, createdAt: now() }); agent(id, `App Agent ${id}`, state, { projectSlug: 'rex-desk', shadowOf: 'app', shadowTask: `task-${id}` }); }
  store.put('interaction', 'ask', { id: 'ask', runId: 'run-release', kind: 'question', title: 'Which day?', state: 'pending', createdAt: now() });
  const rooms = Object.fromEntries([['plan', 'Sidebar plan', ['app', 'review', 'docs']], ['check', 'Release check', ['release', 'review']], ['old', 'Old plan', ['app']]].map(([key, name, members]) => [key, desk.rooms.create(name, members)]));
  store.put('room', rooms.old.id, { ...store.get('room', rooms.old.id), endedAt: now() });
  store.put('roommsg', 'said', { id: 'said', roomId: rooms.check.id, seq: 1, at: now(), text: 'All tests are green.', from: { type: 'agent', id: 'release', label: 'Release Agent' }, to: [] });
  run('writes', { role: 'room', roomAgent: 'app', roomOf: rooms.plan.id, state: 'running' });
  for (const [id, key] of [['n1', 'run:run-docs'], ['n2', 'run:run-docs']]) store.put('notice', id, { id, key, kind: 'reply', title: 'New', body: '', at: now(), read: false });
  return rooms;
}

async function withDesk(t, label, job) {
  const { dir, remove } = testFolder(label), app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner }), browser = await chromium.launch(), wrong = [];
  t.after(async () => { await browser.close(); await app.close(); remove(); });
  const rooms = fill(app);
  const open = async (options = {}, saved = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'no-preference', ...options });
    await context.addInitScript(saved => { for (const [key, value] of Object.entries(saved)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value); }, { 'rex-install-guide-seen': '1', ...saved });
    const page = await context.newPage(); page.on('pageerror', error => wrong.push(error.message));
    await page.goto(`${app.address}/#/chat`, { waitUntil: 'commit' }); await page.locator('#rail .desk').first().waitFor({ timeout: 60_000 }); return page;
  };
  await job({ app, rooms, open }); assert.deepEqual(wrong, []);
}
const desk = (page, name) => page.locator('#rail .desk', { has: page.locator('.plate b', { hasText: new RegExp(`^${name}$`) }) });
// What is cut, lies on something else or stands under the row of tools.
const crowded = page => page.evaluate(() => {
  const all = name => [...document.querySelectorAll(`#rail ${name}`)], wrong = [], list = document.querySelector('.rail-scroll').getBoundingClientRect(), tools = document.querySelector('.rail-tools').getBoundingClientRect();
  for (const name of all(':is(.names i, .under, .plate b, .tool .word)')) if (name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight + 3) wrong.push(`cut: ${name.textContent}`);
  for (const desk of all('.desk')) {
    const seats = [...desk.querySelectorAll('.seat')], heads = seats.map(seat => seat.querySelector('.avwrap').getBoundingClientRect()), copies = seats.map(seat => [...seat.querySelectorAll('.echo')].map(copy => copy.getBoundingClientRect()));
    // A ring stands 4 px outside its face, on a page drawn at nine tenths.
    heads.forEach((head, at) => heads.forEach((other, to) => { if (to > at && head.top < other.bottom && other.top < head.bottom && head.right + 7 > other.left && other.right + 7 > head.left) wrong.push(`rings touch: ${seats[at].ariaLabel} and ${seats[to].ariaLabel}`); }));
    copies.forEach((list, at) => list.forEach(copy => heads.forEach((head, to) => { if (to !== at && copy.right > head.left && copy.left < head.right && copy.bottom > head.top && copy.top < head.bottom) wrong.push(`a clone of ${seats[at].ariaLabel} over ${seats[to].ariaLabel}`); })));
  }
  // The tools fill their row from edge to edge, and what is left is shared equally: a button is as wide as its word, and never too narrow to hit.
  const row = all('.tool').map(tool => ({ name: tool.innerText, box: tool.getBoundingClientRect(), word: tool.querySelector('.word').getBoundingClientRect().width })), room = row.map(({ box, word }) => box.width - Math.max(word + 9, 32.4));
  row.forEach(({ name, box }, at) => { if (Math.abs(box.left - (at ? row[at - 1].box.right : tools.left)) > 1.5) wrong.push(`a gap before ${name}`); }); if (Math.abs(row.at(-1).box.right - tools.right) > 1.5) wrong.push('the tools end before their row');
  if (Math.max(...room) - Math.min(...room) > 2) wrong.push(`the tools are spread unevenly: ${room.map(Math.round)}`);
  if (list.bottom > tools.top - 4) wrong.push('the list runs under the tools');
  return wrong;
});
// How far a piece of moving glass stands off its button, left and right, once it has arrived.
const offBy = (page, glass, button) => page.evaluate(async ([glass, button]) => {
  const drop = document.querySelector(glass); await Promise.all(drop.getAnimations().map(one => one.finished.catch(() => {})));
  const lies = drop.getBoundingClientRect(), under = document.querySelector(button).getBoundingClientRect(); return Math.max(Math.abs(lies.left - under.left), Math.abs(lies.right - under.right));
}, [glass, button]);
const face = (page, name) => page.locator(`#rail .seat[aria-label^="${name}"]`);
const at = (page, id) => page.waitForFunction(id => location.hash.includes(id), id);

test('the sidebar on a computer', { skip: needsPage, timeout: 300_000 }, t => withDesk(t, 'desks', async ({ app, rooms, open }) => {
  const page = await open(), names = () => page.locator('#rail .plate b').allInnerTexts();

  await t.test('every team is one desk: its faces say who it is and how they are, its front counts them', async () => {
    assert.deepEqual((await names()).sort(), ['Blog', 'Notes App', 'Rex Desk']);
    assert.equal(await page.locator('#rail .desk .item').count(), 0, 'closed desks have no rows');
    assert.match(await face(page, 'App Agent').getAttribute('aria-label'), /^App Agent, Replying/);
    assert.equal(await face(page, 'Code Reviewer').getAttribute('aria-label'), 'Code Reviewer, Asleep');
    assert.equal(await face(page, 'Release Agent').getAttribute('aria-label'), 'Release Agent, Needs you');
    assert.equal(await face(page, 'Docs Agent').getAttribute('aria-label'), 'Docs Agent, Asleep, 2 unread');
    assert.equal(await face(page, 'Blog Writer').getAttribute('aria-label'), 'Blog Writer, Stopped');
    assert.match(await desk(page, 'Rex Desk').locator('small').innerText(), /1 needs you.*2 working/, 'a clone counts as work');
    assert.equal(await desk(page, 'Notes App').locator('small').innerText(), 'Asleep'); assert.equal(await desk(page, 'Blog').locator('small').innerText(), '1 stopped');
    assert.equal(await face(page, 'App Agent').locator('.echo').count(), 2, 'one small copy per clone');
  });

  await t.test('every face has its name in whole words, and room of its own', async () => {
    assert.deepEqual(await desk(page, 'Rex Desk').locator('.names i').allInnerTexts(), ['App', 'Reviewer', 'Docs', 'Release']);
    assert.deepEqual(await crowded(page), []);
    await page.setViewportSize({ width: 1024, height: 600 }); await page.waitForFunction(() => document.querySelector('.rail-scroll').clientHeight < 400); assert.deepEqual(await crowded(page), [], 'also in a small window');
    assert.equal(await page.locator('#rail .names i').count(), PEOPLE.length); await page.setViewportSize({ width: 1280, height: 900 });
  });

  await t.test('a small window says how much is below, and one press brings the last desk into full view above the tools', async () => {
    await page.setViewportSize({ width: 1024, height: 560 }); const more = page.locator('.rail-more button'), end = () => page.evaluate(() => { const last = [...document.querySelectorAll('#rail .desk')].at(-1).getBoundingClientRect(), list = document.querySelector('.rail-scroll'); return last.bottom <= list.getBoundingClientRect().bottom && !list.classList.contains('more-below') && last.bottom < document.querySelector('.rail-tools').getBoundingClientRect().top; });
    await more.waitFor(); assert.match(await more.innerText(), /^[12] more below$/); assert.equal(await end(), false);
    for (let press = 0; press < 4 && await more.count(); press++) { await more.click(); await page.waitForTimeout(700); }
    assert.equal(await end(), true); assert.equal(await more.count(), 0, 'nothing is below any more'); await page.setViewportSize({ width: 1280, height: 900 }); await more.waitFor({ state: 'detached' });
  });

  await t.test('the label of a face stands beside the left side, at the height of the face, and covers no desk', async () => {
    // The window just became big again: a list that still scrolls takes the label away.
    await stands(face(page, 'Blog Writer'));
    for (const name of PEOPLE.map(([, name]) => name)) {
      await face(page, name).hover();
      await becomes(() => page.evaluate(name => { const node = document.querySelector('.desk-tag'); if (node?.querySelector('b').textContent !== name) return 'no label of this name'; const tag = node.getBoundingClientRect(), head = document.querySelector(`#rail .seat[aria-label^="${name}"] .face`).getBoundingClientRect(), rail = document.getElementById('rail').getBoundingClientRect(); return { beside: tag.left >= rail.right && tag.left < rail.right + 14, level: tag.top + tag.height / 2 > head.top && tag.top + tag.height / 2 < head.bottom, inside: tag.right <= innerWidth && tag.top > 0 && tag.bottom < innerHeight, solid: !/rgba|\/|transparent/.test(getComputedStyle(node).backgroundColor), seen: getComputedStyle(node).opacity === '1' }; }, name), { beside: true, level: true, inside: true, solid: true, seen: true }, name);
    }
  });

  await t.test('a press on a face opens the chat, one on a small copy the chat of that clone, and pointing shows a label', async () => {
    await face(page, 'Code Reviewer').hover(); assert.equal((await page.locator('.desk-tag').innerText()).replace(/\s+/g, ' '), 'Code Reviewer Asleep');
    await face(page, 'Code Reviewer').click(); await at(page, 'run-review'); assert.equal(await face(page, 'Code Reviewer').getAttribute('aria-current'), 'page');
    const copy = page.locator('.echo[data-clone=c1]'); await copy.hover(); assert.match(await page.locator('.desk-tag').innerText(), /Clone\s+Closed groups stay closed/);
    await copy.click(); await at(page, 'run-c1');
  });

  await t.test('a press on a desk opens it into rows, moving nothing but transform and opacity, and it stays open after a reload', async () => {
    const plate = desk(page, 'Rex Desk').locator('.plate');
    const moved = await plate.evaluate(async node => { node.click(); await new Promise(requestAnimationFrame); const list = document.querySelector('#rail').getAnimations({ subtree: true }); return { count: list.length, props: [...new Set(list.flatMap(one => one.effect.getKeyframes().flatMap(Object.keys)))] }; });
    assert.ok(moved.count > 4, 'the faces walk to their rows');
    assert.deepEqual(moved.props.filter(name => !['transform', 'opacity', 'color', 'backgroundColor', 'offset', 'computedOffset', 'easing', 'composite', 'transformOrigin', 'zIndex'].includes(name)), []);
    const rows = desk(page, 'Rex Desk').locator('.item'); assert.equal(await rows.count(), 4); assert.equal(await plate.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await desk(page, 'Rex Desk').locator('.cl-task').allInnerTexts(), CLONES.map(([, title]) => title));
    assert.match(await rows.filter({ hasText: 'Release Agent' }).innerText(), /Needs you/);
    await page.reload(); await rows.nth(3).waitFor({ timeout: 60_000 }); await rows.filter({ hasText: 'App Agent' }).click(); await at(page, 'run-app');
    await plate.click(); await face(page, 'App Agent').waitFor(); assert.equal(await rows.count(), 0);
  });

  await t.test('the filter opens the desks where somebody matches, with only the agents and clones that match', async () => {
    const filter = page.getByRole('button', { name: 'Show agents' }), chip = name => page.locator('.rail-top .state-chip', { hasText: name }), rows = async () => (await page.locator('#rail .desk .item:visible .name').evaluateAll(list => list.map(name => name.firstChild.textContent)));
    await filter.click(); assert.deepEqual((await page.locator('.rail-top .state-chip').allInnerTexts()).map(text => text.replace(/\s+/g, ' ')), ['Working 2', 'Needs you 1', 'Asleep 7', 'Stopped 1']);
    await chip('Needs you').click(); assert.deepEqual(await rows(), ['Release Agent']); assert.deepEqual(await names(), ['Rex Desk']);
    await chip('Working').click(); assert.deepEqual(await rows(), ['App Agent']); assert.deepEqual(await page.locator('#rail .desk .cl-task').allInnerTexts(), ['Closed groups stay closed'], 'only the clones that match');
    assert.equal(await desk(page, 'Rex Desk').locator('.plate').getAttribute('aria-disabled'), 'true', 'what the filter holds open is no button'); await desk(page, 'Rex Desk').locator('.plate').click({ force: true });
    await chip('Working').click(); assert.equal((await names()).length, 3, 'a second press brings everybody back'); assert.equal(await desk(page, 'Rex Desk').locator('.item').count(), 0, 'and nothing was opened behind it'); await filter.click(); assert.equal(await chip('Working').count(), 0);
  });

  await t.test('Meetings has its own tab with a dot for news: one round table where somebody writes, rows, and the ended ones folded', async () => {
    const [agents, meetings] = ['agents', 'rooms'].map(name => page.locator(`#rail-tab-${name}`));
    assert.equal(await meetings.getAttribute('aria-label'), 'Meetings, Unread'); await meetings.click(); assert.equal(await agents.getAttribute('aria-label'), 'Agents, Needs you', 'the other tab says somebody waits');
    assert.match(await page.locator('.meet-now').innerText(), /Sidebar plan\s+App Agent is writing/);
    const check = page.locator('.meetings .drag-row', { hasText: 'Release check' }); assert.match(await check.innerText(), /Release Agent: All tests are green\.\s+1/);
    const old = page.locator('.meetings').getByText('Old plan'); assert.equal(await old.count(), 0); await page.getByRole('button', { name: /^Ended/ }).click(); assert.ok(await old.isVisible());
    await check.locator('.item').click(); await at(page, rooms.check.id); assert.equal(await check.locator('.item').getAttribute('aria-current'), 'page');
    assert.equal(await page.getByRole('button', { name: 'Show agents' }).count(), 0, 'there is nothing to filter here'); assert.ok(await page.getByRole('button', { name: 'New meeting' }).isVisible());
    await page.evaluate(() => { location.hash = '#/chat/run-app'; }); await face(page, 'App Agent').waitFor(); assert.equal(await agents.getAttribute('aria-selected'), 'true', 'the tab follows the chat');
  });

  await t.test('the + makes an agent or a group, and a group is a desk with its own menu, also when nobody sits there', async () => {
    const add = page.locator('[data-spot=add]'), menu = page.getByRole('menu', { name: 'New' }); await add.click(); await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' }); assert.ok(await add.evaluate(node => node === document.activeElement));
    await add.click(); await menu.getByRole('menuitem', { name: 'New group' }).click(); const box = page.locator('.group-dialog'); await box.locator('input[name=name]').fill('Later'); await box.locator('[data-gd-go]').click(); await box.waitFor({ state: 'detached' });
    await desk(page, 'Later').hover(); assert.equal(await desk(page, 'Later').locator('small').textContent(), 'Empty'); await page.getByRole('button', { name: 'Options for the group Later' }).click(); await page.locator('.group-menu', { hasText: 'Edit group' }).waitFor(); await page.keyboard.press('Escape');
    await add.click(); await menu.getByRole('menuitem', { name: 'New agent' }).click(); await page.getByRole('dialog', { name: /^Who do you need/ }).waitFor({ timeout: 60_000 }); await page.keyboard.press('Escape');
  });

  await t.test('everything works from the keyboard alone', async () => {
    await page.evaluate(() => { location.hash = '#/tasks'; }); const here = () => page.evaluate(() => (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent).trim());
    await page.locator('#rail-tab-agents').focus(); await page.keyboard.press('ArrowRight'); assert.match(await here(), /^Meetings/); await page.locator('.meetings').waitFor(); await page.keyboard.press('ArrowLeft'); assert.match(await here(), /^Agents/);
    await face(page, 'Code Reviewer').waitFor(); const seats = page.locator('#rail .desk', { has: page.locator('.seat[aria-label^="App Agent"]') }).locator('.seat'); await seats.first().focus();
    const first = await here(); await page.keyboard.press('ArrowRight'); const second = await here(); assert.notEqual(second, first); assert.ok(await page.locator('.desk-tag').isVisible(), 'the face with the focus shows its label too');
    await page.keyboard.press('Escape'); assert.equal(await page.locator('.desk-tag').count(), 0); await page.keyboard.press('Enter'); await at(page, `run-${PEOPLE.find(([, name]) => second.startsWith(name))[0]}`);
    const plate = desk(page, 'Rex Desk').locator('.plate'); await plate.focus(); await page.keyboard.press('Enter'); await desk(page, 'Rex Desk').locator('.item').first().waitFor();
    await page.keyboard.press('ArrowDown'); assert.ok(await page.evaluate(() => document.activeElement.matches('.desk.open .item')), 'Down goes into the rows');
    await page.keyboard.press('Escape'); await face(page, 'App Agent').waitFor(); assert.equal(await plate.evaluate(node => node === document.activeElement), true, 'Escape closes the desk and stays on it');
    assert.equal(await page.locator('.rail-tools [tabindex="0"]').count(), 1, 'the tools are one stop'); await page.locator('.rail-tools .tool').first().focus(); await page.keyboard.press('End'); assert.equal(await here(), 'Labs');
  });

  await t.test('the glass under the tools is as wide as the one you point at, and as the open page when nobody points', async () => {
    const tools = await page.locator('.rail-tools .tool').evaluateAll(all => all.map(one => one.dataset.open)), rest = () => page.mouse.move(900, 450), under = async name => Math.round(await offBy(page, '.rail-tools .drop', `.tool[data-open=${name}]`) * 10) / 10, wrong = [];
    assert.equal(tools.length, 6);
    for (const name of tools) { await page.locator(`.tool[data-open=${name}]`).hover(); await page.locator(`.tool.up[data-open=${name}]`).waitFor(); if (await under(name) > 2) wrong.push(`pointing at ${name}: ${await under(name)} px off`); }
    for (const name of tools) { await page.evaluate(name => { location.hash = `#/${name}`; }, name); await rest(); await page.locator(`.tool.up[aria-current=page][data-open=${name}]`).waitFor(); if (await under(name) > 2) wrong.push(`resting on ${name}: ${await under(name)} px off`); }
    assert.deepEqual(wrong, []); await page.evaluate(() => { location.hash = '#/chat'; }); await page.locator('.tool[aria-current=page]').waitFor({ state: 'detached' });
    await page.locator('.tool[data-open=market]').hover(); await rest(); await page.locator('.tool.up').waitFor({ state: 'detached' }); assert.ok(await under('market') <= 2, 'with no open page here it fades where it was, and does not run to the first one');
    const jump = await page.evaluate(async () => {
      const drop = document.querySelector('.rail-tools .drop'), all = document.querySelectorAll('.rail-tools .tool'), runs = () => drop.getAnimations().filter(one => one.effect.getKeyframes().length > 2), middle = () => { const box = drop.getBoundingClientRect(); return (box.left + box.right) / 2; };
      all[0].focus(); await new Promise(done => setTimeout(done, 600)); all[5].focus(); while (!runs().some(one => one.currentTime > 90)) await new Promise(requestAnimationFrame);
      const was = middle(); all[1].focus(); await new Promise(done => queueMicrotask(() => queueMicrotask(done))); return document.querySelectorAll('.tool')[1].classList.contains('up') ? Math.abs(middle() - was) : 'it did not turn round';
    });
    assert.ok(jump < 3, `sent somewhere else on its way it goes on from where it is: ${jump}`); await page.evaluate(() => { document.activeElement.blur(); location.hash = '#/tasks'; });
  });

  await t.test('every button of the sidebar is big enough to hit', async () => {
    await desk(page, 'Notes App').locator('.plate').click();
    await page.getByRole('button', { name: 'Show agents' }).click();
    const small = await page.evaluate(() => [...document.querySelectorAll('#rail .rail-desk button')].filter(button => button.getClientRects().length && !button.matches('.pin-btn,.cl-line')).flatMap(button => {
      const box = button.getBoundingClientRect(), more = getComputedStyle(button, '::after'), grow = more.content !== 'none' && more.position === 'absolute' ? Math.max(0, -parseFloat(more.top) || 0) * 2 : 0, scale = box.width / button.offsetWidth;
      return box.width < 32 || box.height + grow * scale < 32 ? [`${button.className} ${Math.round(box.width)}x${Math.round(box.height)}`] : [];
    }));
    assert.deepEqual(small, []); await page.getByRole('button', { name: 'Show agents' }).click(); await desk(page, 'Notes App').locator('.plate').click();
  });

  await t.test('when the last one that matches is done, the filter says so and offers Clear', async () => {
    await page.getByRole('button', { name: 'Show agents' }).click(); await page.locator('.rail-top .state-chip', { hasText: 'Needs you' }).click();
    app.store.put('interaction', 'ask', { ...app.store.get('interaction', 'ask'), state: 'answered' }); await page.getByText('No agents match.').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Clear' }).click(); assert.equal((await names()).length, 4); assert.equal(await page.locator('.rail-top .state-chip').count(), 0);
  });

  await t.test('Stop all clones counts down first: Undo keeps them, and without it they stop after five seconds', async () => {
    const line = page.locator('.rail-clones'), left = () => app.store.list('specialist').filter(one => one.shadowOf).length; assert.match(await line.innerText(), /^Clones at work\s+Stop all clones$/, 'no number: the desks say how many work');
    await line.getByRole('button', { name: 'Stop all clones' }).click(); assert.match(await line.innerText(), /Stopping all clones in [54]/); // Pressed inside the page: on a busy computer two presses from here can take longer than the count.
    await page.evaluate(async () => { document.querySelector('#rail-tab-rooms').click(); while (!document.querySelector('.meetings') || !document.querySelector('.rail-clones.going button')) await new Promise(requestAnimationFrame); document.querySelector('.rail-clones.going button').click(); });
    await line.waitFor({ state: 'detached', timeout: 3000 }); assert.equal(left(), 2, 'Undo is on Meetings too, and the line goes with the count'); await page.getByRole('tab', { name: 'Agents' }).click();
    await page.waitForTimeout(6000); assert.equal(left(), 2, 'Undo keeps them'); assert.match(await line.innerText(), /^Clones at work/);
    await line.getByRole('button', { name: 'Stop all clones' }).click(); await page.waitForTimeout(2500); assert.equal(left(), 2, 'nothing stops while it counts');
    await line.waitFor({ state: 'detached', timeout: 30_000 }); assert.equal(left(), 0); assert.equal(await page.locator('.echo').count(), 0);
  });
}));

test('less motion: nobody walks, waves or turns, and the desks still open', { skip: needsPage, timeout: 120_000 }, t => withDesk(t, 'desks-still', async ({ open }) => {
  const page = await open({ reducedMotion: 'reduce' }); await desk(page, 'Rex Desk').locator('.plate').click();
  assert.deepEqual(await page.evaluate(() => document.querySelector('#rail').getAnimations({ subtree: true }).filter(one => one.playState === 'running' && !['opacity', 'background-color', 'wait-breathe'].includes(one.transitionProperty || one.animationName)).map(one => `${one.animationName || one.transitionProperty || 'walk'} ${one.effect.target.className}`)), [], 'only soft glows and colours change');
  assert.equal(await desk(page, 'Rex Desk').locator('.item').count(), 4);
  assert.ok(await page.locator('#rail .seat').count(), 'the desks stay: only the person turns on Calm');
}));

test('Calm, picked in Settings: plain lists, a still background, and who works keeps turning', { skip: needsPage, timeout: 240_000 }, t => withDesk(t, 'desks-calm', async ({ rooms, open }) => {
  const page = await open(), pick = async name => {
    await page.evaluate(() => { location.hash = '#/settings?tab=general'; });
    const choice = page.getByRole('radiogroup', { name: 'Lively or calm' }).getByRole('radio', { name, exact: true }); await choice.click({ timeout: 60_000 });
    assert.equal(await choice.getAttribute('aria-checked'), 'true'); await page.evaluate(() => { location.hash = '#/chat'; });
  };
  const own = await page.context().newPage();
  const ownMoves = () => own.evaluate(() => {
    const endless = document.getAnimations().filter(one => one.playState === 'running' && one.effect.getTiming().iterations === Infinity);
    return [document.documentElement.dataset.calm, endless.length > 0];
  });
  await own.addInitScript(() => localStorage.setItem('rex-desk-skin', 'sakura')); await own.goto(new URL('/?embed=1&detached=1#/chat/run-app', page.url()).href, { waitUntil: 'commit' }); await own.locator('.skin-fx i').first().waitFor({ state: 'attached', timeout: 60_000 }); assert.equal((await ownMoves())[0], 'off');
  await pick('Calm'); await desk(page, 'Rex Desk').locator('.item').first().waitFor();
  await own.waitForFunction(() => document.documentElement.dataset.calm === 'on'); await own.waitForTimeout(1800);
  assert.deepEqual(await ownMoves(), ['on', true], 'an own window that was open already turns calm without a reload, and who works keeps moving there');
  await page.evaluate(() => window.rexCalm.set(false)); await own.waitForFunction(() => document.documentElement.dataset.calm === 'off');
  assert.deepEqual(await ownMoves(), ['off', true], 'and Lively comes back there'); await own.close(); await page.evaluate(() => { window.rexSkin.set('midnight'); window.rexCalm.set(true); });
  assert.equal(await page.locator('#rail :is(.seat, .board, .ghost, .echo)').count(), 0, 'no desk and nobody behind it');
  assert.equal(await page.locator('#rail .desk .item').count(), PEOPLE.length, 'everybody has a row'); assert.deepEqual((await crowded(page)).filter(one => one.startsWith('cut')), []); assert.deepEqual(await desk(page, 'Rex Desk').locator('.cl-task').allInnerTexts(), CLONES.map(([, title]) => title));
  assert.match(await desk(page, 'Rex Desk').locator('small').innerText(), /1 needs you.*2 working/);
  await desk(page, 'Notes App').locator('.plate').click(); assert.equal(await desk(page, 'Notes App').locator('.item').count(), 0, 'a list folds away');
  const rings = await page.evaluate(() => {
    const running = document.querySelector('#rail').getAnimations({ subtree: true }).filter(one => one.playState === 'running');
    return [...new Set(running.map(one => one.transitionProperty || one.animationName || 'moved'))].sort((a, b) => a.localeCompare(b));
  });
  assert.deepEqual(rings, ['halo-turn', 'mini-ring', 'wait-breathe'], 'only the rings: who works, also a clone, and who needs you (Rex: "I said calm not freeze")');
  await desk(page, 'Rex Desk').locator('.item', { hasText: 'Code Reviewer' }).click(); await at(page, 'run-review');

  const moves = () => page.evaluate(() => document.getAnimations().filter(one => one.playState === 'running' && one.effect.getTiming().iterations === Infinity).map(one => `${one.animationName} ${one.effect.target.className}`));
  for (const skin of ['sakura', 'gojo', 'cyberpunk', 'tonle']) {
    await page.evaluate(skin => window.rexSkin.set(skin), skin); await page.waitForTimeout(1800);
    const all = await moves();
    assert.deepEqual(all.filter(one => /^(petal|cp-|gojo-|tonle-|xm-|rc-|ais-|hand-up)/.test(one)), [], `${skin}: the background stands still`);
    assert.ok(all.some(one => /^(halo-turn|cyber-blue)/.test(one)), `${skin}: who works still shows it`);
    assert.equal(await page.locator('.skin-fx i').count(), 0, 'no petals');
  }
  await page.evaluate(() => { window.rexCalm.set(false); window.rexSkin.set('sakura'); }); await page.locator('.skin-fx i').first().waitFor({ state: 'attached' }); assert.ok((await moves()).length > 10, 'Lively brings them back'); await page.evaluate(() => { window.rexSkin.set('midnight'); window.rexCalm.set(true); });

  await page.reload({ waitUntil: 'commit' }); await desk(page, 'Rex Desk').locator('.item').first().waitFor({ timeout: 60_000 }); assert.equal(await desk(page, 'Notes App').locator('.item').count(), 0, 'it stays Calm and folded');
  await desk(page, 'Rex Desk').locator('.item').first().focus(); await page.keyboard.press('Escape'); assert.equal(await desk(page, 'Rex Desk').locator('.item').count(), 4, 'Escape folds nothing here');
  await page.getByRole('tab', { name: 'Meetings' }).click(); assert.equal(await page.locator('.meet-now').count(), 0, 'no big table'); assert.equal(await page.locator('.meetings .item').count(), 2); await page.locator('.meetings .item', { hasText: 'Sidebar plan' }).click(); await at(page, rooms.plan.id);

  await pick('Lively'); await page.getByRole('tab', { name: 'Agents' }).click(); await face(page, 'Code Reviewer').waitFor(); assert.equal(await page.locator('#rail .desk .item').count(), 0, 'the desks are back, closed as they were');
}));

test('a desk with nobody yet has one free seat that makes the first agent', { skip: needsPage, timeout: 120_000 }, async t => {
  const { dir, remove } = testFolder('desks-none'), app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner }), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); remove(); }); app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await page.goto(`${app.address}/#/chat`, { waitUntil: 'commit' });
  await page.locator('#rail .seat.is-free').click({ timeout: 60_000 }); await page.getByRole('dialog', { name: /^Who do you need/ }).waitFor({ timeout: 60_000 });
  assert.equal(await page.getByRole('button', { name: 'Show agents' }).count(), 0, 'nobody to filter');
});
