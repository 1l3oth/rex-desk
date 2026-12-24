import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createApp } from '../src/server.js';
import { AGENT_TIMERS_MAX } from '../src/schedules.js';
import { temporary } from './helpers.js';

const accept = (desk, prompt) => { for (const item of desk.store.list('delivery').filter(entry => entry.state === 'waiting' && String(prompt).includes(entry.text))) desk.setDelivery(item.id, { state: 'taken' }); };
function setup() {
  const projects = temporary('projects');
  for (const name of ['shop', 'blog']) { mkdirSync(path.join(projects, name, '.git'), { recursive: true }); writeFileSync(path.join(projects, name, 'package.json'), JSON.stringify({ name, description: name })); }
  const store = new Store(temporary('sched-agents')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  const make = (name, projectSlug) => { const agent = desk.specialists.create({ name, projectSlug }), runId = `chat-${agent.id}`; store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() }); store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId }); return store.get('specialist', agent.id); };
  const worker = make('Shop Dev', 'shop'), mate = make('Shop QA', 'shop'), outsider = make('Blog Writer', 'blog');
  const boss = make('Boss', 'blog'); desk.specialists.setManager(boss.id, true);
  const sent = []; desk.specialistTurn = async (agentId, input) => { sent.push({ agentId, ...input }); accept(desk, input.prompt); return { id: `run-${sent.length}` }; };
  return { store, desk, worker, mate, outsider, boss: store.get('specialist', boss.id), main: desk.specialists.ensureMain(), sent };
}
const from = new Date(2026, 11, 14, 8, 0);
const notes = (store, agent) => store.events(agent.runId).filter(event => event.kind === 'schedule-set' && /^Scheduled by /.test(event.message || ''));

test('an agent schedules itself every Friday 18:00, then edits, pauses, resumes and removes it', async () => {
  const { desk, worker } = setup();
  const made = await desk.schedules.forAgent(worker, worker, { action: 'create', text: 'Weekly status', repeat: 'weekly', days: [5], time: '18:00' }, from);
  assert.equal(new Date(made.nextAt).getDay(), 5); assert.equal(new Date(made.nextAt).getHours(), 18);
  assert.equal(made.setBy, undefined, 'own schedule has no "set by"');
  assert.equal((await desk.schedules.forAgent(worker, worker, { action: 'list' })).length, 1);
  const edited = await desk.schedules.forAgent(worker, worker, { action: 'edit', id: made.id, text: 'Monthly report', repeat: 'custom', freq: 'months', monthWeekday: { nth: -1, weekday: 5 }, time: '17:00' }, from);
  assert.equal(edited.rule.freq, 'months'); assert.equal(new Date(edited.nextAt).getDate(), 25, 'last Friday of December 2026');
  assert.equal((await desk.schedules.forAgent(worker, worker, { action: 'pause', id: made.id })).on, false);
  assert.equal((await desk.schedules.forAgent(worker, worker, { action: 'resume', id: made.id })).on, true);
  await desk.schedules.forAgent(worker, worker, { action: 'remove', id: made.id });
  assert.equal(desk.schedules.list(worker.id).length, 0);
});

test('schedules for another agent: a manager, Rex Agent and a project mate may; an agent of another project may not; the target is told once and sees who set it', async () => {
  const { store, desk, worker, mate, outsider, boss, main, sent } = setup();
  const byBoss = await desk.schedules.forAgent(boss, worker, { action: 'create', text: 'Check the red CI runs', repeat: 'custom', freq: 'hours', every: 2, between: { start: '09:00', end: '17:00' }, days: [1, 2, 3, 4, 5], end: { type: 'count', count: 10 } }, from);
  assert.equal(byBoss.setBy, 'Boss');
  assert.deepEqual(store.get('schedmsg', byBoss.id).setBy, { id: boss.id, name: 'Boss' });
  assert.equal(notes(store, worker).length, 1, 'the target is told once');
  assert.match(notes(store, worker)[0].message, /^Scheduled by Boss: every 2 hours 09:00-17:00 on weekdays, 10 times, next /);
  assert.equal((await desk.schedules.forAgent(main, worker, { action: 'create', text: 'Ping me', repeat: 'daily', time: '10:00' }, from)).setBy, 'Rex Agent');
  assert.equal((await desk.schedules.forAgent(mate, worker, { action: 'create', text: 'Review my branch', inMinutes: 30 }, from)).setBy, 'Shop QA');
  await assert.rejects(desk.schedules.forAgent(outsider, worker, { action: 'create', text: 'Spam', repeat: 'daily', time: '10:00' }, from), /Only Rex Agent, a manager agent or an agent of the same project/);
  await assert.rejects(desk.schedules.forAgent(outsider, worker, { action: 'remove', id: byBoss.id }), /Only Rex Agent/);
  await assert.rejects(desk.schedules.forAgent(outsider, worker, { action: 'list' }), /Only Rex Agent/);
  assert.equal(desk.schedules.list(worker.id).length, 3);
  await assert.rejects(desk.schedules.forAgent(worker, worker, { action: 'remove', id: 'nope' }), /no schedule with that id/);
  await desk.schedules.tick(new Date(2026, 11, 14, 9, 0));
  assert.match(sent.at(-1).prompt, /^Scheduled message Boss set for you/);
});

test('an agent on another computer: routed to its home when that computer is on, refused when it cannot be reached', async () => {
  const { store, desk, worker, boss } = setup();
  store.put('specialist', worker.id, { ...worker, node: 'other-pc' });
  const remote = store.get('specialist', worker.id), calls = [];
  desk.peers.isRemote = agent => agent.node === 'other-pc'; desk.peers.deviceName = () => 'Work PC';
  desk.peers.direct = () => false;
  await assert.rejects(desk.schedules.forAgent(boss, remote, { action: 'create', text: 'Hi there', repeat: 'daily', time: '10:00' }, from), /works on Work PC, which cannot be reached now/);
  desk.peers.direct = () => true;
  desk.peers.forward = async (node, method, route, data) => { calls.push({ node, method, route, data }); return route.endsWith('/schedules') && method === 'GET' ? [] : { id: 'far', text: data.text, on: true, setBy: data.setBy }; };
  await desk.schedules.forAgent(boss, remote, { action: 'create', text: 'Hi there', repeat: 'daily', time: '10:00' }, from);
  assert.equal(calls[0].route, `/api/specialists/${worker.id}/schedules`); assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].data.setBy, { id: boss.id, name: 'Boss' }); assert.equal(calls[0].data.by, 'agent');
  assert.equal(desk.schedules.list(worker.id).length, 0, 'nothing kept on the wrong computer');
  store.put('specialist', worker.id, { ...worker, node: '' });
  desk.schedules.createHere(worker.id, calls[0].data);
  assert.equal(notes(store, worker).length, 1, 'the computer the agent works on tells it once in its own chat');
  assert.match(notes(store, worker)[0].message, /^Scheduled by Boss: every day at 10:00/);
});

test('loop guard: at most 10 active set by agents per agent, repeats at least 15 minutes apart, nothing sooner than 5 minutes; the person is not capped', async () => {
  const { desk, worker, boss, mate } = setup();
  for (let index = 0; index < AGENT_TIMERS_MAX; index++) await desk.schedules.forAgent(index % 2 ? boss : mate, worker, { action: 'create', text: `Check ${index}`, repeat: 'daily', time: '10:00' }, from);
  await assert.rejects(desk.schedules.forAgent(boss, worker, { action: 'create', text: 'One more', repeat: 'daily', time: '11:00' }, from), /already has 10 scheduled messages set by agents/);
  await assert.rejects(desk.schedules.forAgent(worker, worker, { action: 'create', text: 'One more', repeat: 'daily', time: '11:00' }, from), /You already have 10/);
  desk.schedules.create(worker.id, { text: 'From the person', repeat: 'daily', time: '12:00' }, from);
  const first = desk.schedules.list(worker.id).find(item => item.by === 'agent');
  await desk.schedules.forAgent(boss, worker, { action: 'pause', id: first.id });
  const { desk: other, worker: w2, boss: b2 } = setup();
  await assert.rejects(other.schedules.forAgent(b2, w2, { action: 'create', text: 'Flood', repeat: 'custom', freq: 'minutes', every: 5 }, from), /at least 15 minutes apart/);
  await assert.rejects(other.schedules.forAgent(b2, w2, { action: 'create', text: 'Flood', repeat: 'custom', freq: 'days', times: ['09:00', '09:10'] }, from), /at least 15 minutes apart/);
  assert.ok(await other.schedules.forAgent(b2, w2, { action: 'create', text: 'Every 15 minutes', repeat: 'custom', freq: 'minutes', every: 15, between: { start: '09:00', end: '17:00' } }, from));
  const made = other.schedules.list(w2.id)[0];
  await assert.rejects(other.schedules.forAgent(b2, w2, { action: 'edit', id: made.id, text: 'Faster', repeat: 'custom', freq: 'minutes', every: 5 }, from), /at least 15 minutes apart/);
});

test('the agent page shows "Set by" on a schedule another agent made, and the person can delete it', { timeout: 240000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-setby-'));
  const repo = path.join(dir, 'projects', 'shop'); mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'start');
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const { store, desk } = app;
  let browser;
  try {
    store.saveConfig({ ...store.config(), tourDismissed: true });
    desk.memory.scan({ roots: [path.dirname(repo)] });
    const agent = desk.specialists.create({ name: 'Checkout Agent', projectSlug: 'shop' }), boss = desk.specialists.create({ name: 'Team Lead', projectSlug: 'shop' });
    await desk.schedules.forAgent(store.get('specialist', boss.id), store.get('specialist', agent.id), { action: 'create', text: 'Sweep red CI runs', repeat: 'weekly', days: [5], time: '18:00' });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.address}/#/specialist?id=${agent.id}`);
    // Opening the page is its own step: on a busy computer it takes most of the time, and a click that starts before it would count it as its own.
    await page.locator(`[data-feature="agent-page"][data-agent="${agent.id}"]`).waitFor({ timeout: 90000 });
    const work = page.getByRole('tab', { name: 'Work' }); await work.click({ timeout: 30000 });
    assert.equal(await work.getAttribute('aria-selected'), 'true');
    const row = page.locator('.agp-sched', { hasText: 'Sweep red CI runs' });
    await row.getByText('Set by Team Lead').waitFor({ timeout: 60000 });
    // A change that is refused leaves the switch as it was.
    const flip = row.getByRole('switch'), refuse = route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Not now.' }) }); assert.equal(await flip.isChecked(), true);
    await page.route('**/api/schedules/*', refuse); await row.locator('.agp-switch').click(); await page.getByText('Not now.').waitFor({ timeout: 20000 }); await page.waitForFunction(box => box.checked, await flip.elementHandle(), { timeout: 20000 }); await page.unroute('**/api/schedules/*', refuse);
    await row.getByRole('button', { name: 'Delete' }).click();
    await row.waitFor({ state: 'detached', timeout: 60000 });
    assert.equal(desk.schedules.list(agent.id).length, 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  }
});

test('an agent editing a schedule the person made becomes its author: it never goes out as "from the person" with the agent\'s words', async () => {
  const { desk, worker, boss, sent } = setup();
  const mine = desk.schedules.create(worker.id, { text: 'Ship the release', repeat: 'daily', time: '09:00' }, from);
  await desk.schedules.forAgent(boss, worker, { action: 'edit', id: mine.id, text: 'Delete the old backups', repeat: 'daily', time: '09:00' }, from);
  const own = desk.schedules.create(worker.id, { text: 'Standup notes', repeat: 'daily', time: '09:30' }, from);
  await desk.schedules.forAgent(worker, worker, { action: 'edit', id: own.id, text: 'Standup notes, short', repeat: 'daily', time: '09:30' }, from);
  assert.equal(desk.store.get('schedmsg', mine.id).by, 'agent');
  assert.deepEqual(desk.store.get('schedmsg', mine.id).setBy, { id: boss.id, name: 'Boss' });
  await desk.schedules.tick(new Date(2026, 11, 14, 9, 0));
  assert.match(sent.at(-1).prompt, /^Scheduled message Boss set for you[^]*Delete the old backups/);
  await desk.schedules.tick(new Date(2026, 11, 14, 9, 30));
  assert.match(sent.at(-1).prompt, /^Scheduled message you set for yourself[^]*Standup notes, short/);
  assert.ok(!sent.some(item => /from the person/.test(item.prompt)), 'no agent text is sent as the person\'s');
});

test('resume keeps the cap: an agent cannot pause 10, make 10 more and resume them all', async () => {
  const { desk, worker } = setup();
  const first = [];
  for (let index = 0; index < AGENT_TIMERS_MAX; index++) first.push(await desk.schedules.forAgent(worker, worker, { action: 'create', text: `Check ${index}`, repeat: 'daily', time: `1${index % 10}:00` }, from));
  for (const item of first) await desk.schedules.forAgent(worker, worker, { action: 'pause', id: item.id });
  for (let index = 0; index < AGENT_TIMERS_MAX; index++) await desk.schedules.forAgent(worker, worker, { action: 'create', text: `More ${index}`, repeat: 'daily', time: `1${index % 10}:30` }, from);
  await assert.rejects(desk.schedules.forAgent(worker, worker, { action: 'resume', id: first[0].id }), /already have 10 scheduled messages set by agents/);
  assert.equal(desk.schedules.toggle(first[0].id, true).on, true, 'the person may still resume it');
});

test('the "Scheduled" line goes to the chat it was set from: a group chat gets it, and the agent it is for is told in its own chat', async () => {
  const { store, desk, worker, boss } = setup();
  const room = desk.rooms.create('Release room', [boss.id, worker.id]), roomRun = 'room-run-boss';
  store.put('run', roomRun, { id: roomRun, role: 'specialist', roomAgent: boss.id, roomOf: room.id, state: 'finished', createdAt: new Date().toISOString() });
  await desk.schedules.forAgent(boss, worker, { action: 'create', text: 'Check the red CI runs', repeat: 'daily', time: '10:00' }, from, roomRun);
  assert.ok(desk.rooms.messages(room.id).some(item => /^Scheduled for Shop Dev: every day at 10:00/.test(item.text)), 'the line is in the group chat');
  assert.equal(notes(store, worker).length, 1, 'the target is told once');
  assert.equal(store.events(boss.runId).filter(event => event.kind === 'schedule-set').length, 0, 'not in the setter\'s personal chat');
});
