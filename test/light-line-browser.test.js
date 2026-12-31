import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { stepOf } from '../src/doing-line.js';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// While an agent works its steps are one light line at the end of the chat; when the turn ends they stand in front of "6 steps".
const DOES = [
  ['Read', { file_path: '/work/clock.ts' }, 'read'], ['WebSearch', { query: 'odd time zones' }, 'web'], ['Edit', { file_path: '/work/clock.test.ts' }, 'write'],
  ['Bash', { command: 'npm test', description: 'Runs the clock in 12 countries' }, 'run'], ['desk_team_task', { agent: 'Code Reviewer' }, 'talk'], ['Read', { file_path: '/work/phone.png' }, 'look'],
];
const CHANGE = { change: { file: '/work/clock.test.ts', created: false, added: 24, removed: 3, diff: ['+test("Nepal")'], more: 0, hidden: false } };
async function run(work, options) {
  const app = await activityDesk(), browser = await chromium.launch();
  const ask = () => {
    app.event('app', 1.2, 'human-message', { text: 'Is it right in every country?' });
    app.run({ state: 'running', turnStartedAt: new Date(Date.now() - 67000).toISOString() });
  };
  const does = (at, { failed = false, out = 'all 12 are right' } = {}) => {
    const [tool, input] = DOES[at]; app.desk.setActivity('run-app', stepOf(tool, input).verb, tool, { call: { tool, input } });
    app.step('app', 0, tool, input, { ...(tool === 'Edit' ? CHANGE : {}), ...(tool === 'Bash' ? { out, failed } : {}) });
  };
  const ends = () => {
    app.event('app', 0, 'agent-text', { text: 'Yes. All 12 countries turn at their own midnight.' }); app.event('app', 0, 'agent-result', {});
    app.desk.activity.delete('run-app'); app.run({ state: 'finished' });
  };
  try {
    ask(); const { page, errors } = await openActivity(browser, app, options);
    await work({ app, page, does, ends, errors }); assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
}
const kindsIn = (page, where) => page.locator(`.feed ${where} .wl-sm`).evaluateAll(list => list.map(one => one.dataset.kind).join(' '));

test('a turn: the steps gather in one line, and when it ends they come home in front of the count', () => run(async ({ page, does, ends }) => {
  const live = page.locator('.feed .wl.live'), done = page.locator('.feed .wl.did');
  await becomes(() => live.locator('.wl-w').innerText(), /Thinking/); await becomes(() => live.locator('time').innerText(), /^1 min \d+ s$/);
  for (let at = 0; at < 6; at++) { does(at); await becomes(() => live.locator('.wl-i .wi').last().getAttribute('class'), `wi wi-${DOES[at][2]}`, `step ${at + 1} has its picture`); }
  await becomes(() => kindsIn(page, '.wl.live'), 'read web write run talk', 'what is done stands at the right, what it does now stands in front');
  await becomes(() => live.locator('.wl-w > span').count(), 1, 'the words before are gone'); assert.equal(await page.locator('.feed li.step').count(), 0);

  // Every picture is on its way for a moment, and nothing of the movement is left behind.
  await page.evaluate(() => {
    window.moved = 0; const { animate } = Element.prototype;
    Element.prototype.animate = function (...given) { if (this.matches('.wl.did .wl-sm') && given[1].duration > 1000) window.moved += 1; return animate.apply(this, given); };
  });
  ends(); await page.locator('.feed').getByText('All 12 countries turn at their own midnight').waitFor({ timeout: 15000 });
  await becomes(() => done.locator('.count').innerText(), '6 steps'); await becomes(() => kindsIn(page, '.wl.did'), 'read web write run talk look');
  assert.equal(await page.evaluate(() => window.moved), 6); await becomes(() => live.count(), 0, 'the line that worked is gone'); await becomes(() => page.locator('.wl-gone').count(), 0);
  const atEnd = () => page.locator('.feed').evaluate(feed => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 2 && !feed.firstElementChild.style.overflow);
  await becomes(atEnd, true, 'at the end of the chat');

  // Pressed, everything that stood there before is there: the time of day, the change, the output and the way to the terminal.
  await done.click(); await becomes(() => page.locator('.feed li.step').count(), 6); await becomes(() => page.locator('.feed li.step .wl-chg').innerText(), /\+24\s*−3/);
  const ran = page.locator('.feed li.step', { hasText: 'Runs the clock' }); await ran.getByRole('button').first().click();
  await becomes(() => ran.locator('.wl-open').innerText(), /\d\d:\d\d[\s\S]*\$ npm test\s+all 12 are right/); await ran.getByRole('button', { name: 'view' }).click();
  await page.locator('#side-page .tl').first().waitFor({ timeout: 10000 });
  await done.click(); await becomes(() => page.locator('.feed li.step').count(), 0);
}));

test('a step that failed is red and says so, also in the folded line; an open line stays open when the turn ends', () => run(async ({ page, does, ends }) => {
  does(0); does(3, { failed: true, out: 'Nepal is wrong' }); does(1); const live = page.locator('.feed .wl.live'); await becomes(() => kindsIn(page, '.wl.live'), 'read run');
  await live.click(); await becomes(() => page.locator('.feed li.step').count(), 2); assert.match(await page.locator('.feed li.step.bad').innerText(), /Runs the clock[\s\S]*failed/);
  ends(); await becomes(() => page.locator('.feed .wl.did .count').innerText(), '3 steps, 1 failed'); await becomes(() => page.locator('.feed li.step').count(), 3, 'still open');
  await becomes(() => page.locator('.feed .wl.did .wl-sm.bad').getAttribute('data-kind'), 'run');
}));

test('with less motion the pictures stand still and the words change', () => run(async ({ page, does }) => {
  does(0); const live = page.locator('.feed .wl.live'); await becomes(() => live.locator('.wl-w').innerText(), /Reads clock\.ts/); does(1);
  await becomes(() => live.locator('.wl-w').innerText(), /odd time zones/); await becomes(() => kindsIn(page, '.wl.live'), 'read');
  assert.equal(await live.evaluate(line => line.getAnimations({ subtree: true }).length), 0);
}, { still: true }));

test('a group chat shows what an agent does for the room, not the task it works on meanwhile', () => run(async ({ app, page }) => {
  const { store, desk } = app, room = desk.rooms.create('Clock team', ['app', 'review']), agent = store.get('specialist', 'app'), began = new Date(Date.now() - 67000).toISOString();
  store.put('run', 'room-app', { ...store.get('run', 'run-app'), id: 'room-app', roomAgent: 'app', roomOf: room.id, state: 'running', turnStartedAt: began });
  store.put('specialist', 'app', { ...agent, roomRuns: { [room.id]: 'room-app' } });
  const task = await desk.localTasks.create({ title: 'Its own task', assignee: 'app' });
  store.put('run', 'task-app', { ...store.get('run', 'run-app'), id: 'task-app', role: 'worker', taskId: task.id, taskIds: [task.id], state: 'running', turnStartedAt: new Date().toISOString() });
  store.event('room-app', 'agent-tool', { id: 'r1', tool: 'Grep', input: { pattern: 'midnight' } }, true);
  desk.setActivity('room-app', stepOf('WebSearch', { query: 'odd time zones' }).verb, 'WebSearch', { call: { tool: 'WebSearch', input: { query: 'odd time zones' } } });
  desk.setActivity('task-app', stepOf('Read', { file_path: '/work/own.ts' }).verb, 'Read', { call: { tool: 'Read', input: { file_path: '/work/own.ts' } } });
  await page.goto(`${app.address}/#/room/${room.id}`); const line = page.locator('.wl.live');
  await becomes(() => line.locator('.wl-w').innerText(), /^App Agent: .*odd time zones/); await becomes(() => line.locator('time').innerText(), /^1 min/);
  await becomes(() => line.locator('.wl-d .wl-sm').count(), 1); assert.equal(await line.count(), 1);
}));
