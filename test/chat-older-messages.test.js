import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { joinNewest, joinOlder, joinRoom, joinRoomOlder, joinSteps, newestOf, pageOf, trimmed } from '../ui/src/lib/chat-log.ts';
import { temporary } from './helpers.js';
import { webkitTurn } from './webkit-turn.js';

// The chat's own reading of its rows (ui/src/lib/chat.ts transcript), loaded without the app around it.
const transcript = (() => {
  const source = readFileSync(new URL('../ui/src/lib/chat.ts', import.meta.url), 'utf8').replace(/\r/g, ''), start = source.indexOf('const at = (event');
  const body = stripTypeScriptTypes(source.slice(start, source.indexOf('\n}', source.indexOf('export function transcript(')) + 2)).replace('export function', 'function');
  return new Function(`const t = (text, ...rest) => Array.isArray(text) ? String.raw(text, ...rest) : text, provider = () => 'Agent', tokenText = () => '', limitWaitText = () => '', spokenText = text => ({ text, voice: false });\n${body}\nreturn transcript;`)();
})();
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));
const TURNS = 40, STEPS = 60;

// An agent that works a lot: hundreds of steps between the messages, and a long turn at the end.
async function busyDesk(t) {
  const app = await createApp({ dataDirectory: temporary('chat-older'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  // The browser goes first: it still reads from the desk.
  const browsers = []; t.after(async () => { for (const browser of browsers) await browser.close(); await app.close(); });
  const launch = async (kind = chromium) => { const browser = await kind.launch(); browsers.push(browser); return browser; };
  const { store } = app; let steps = 0;
  store.saveConfig({ ...store.config(), tourDismissed: true });
  store.put('run', 'busy', { id: 'busy', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'running', createdAt: new Date().toISOString(), taskIds: [] });
  const step = () => { steps += 1; store.event('busy', 'agent-tool', { id: `t${steps}`, tool: 'Bash', input: { command: `echo ${steps}`, description: `Check part ${steps}` } }, true); store.event('busy', 'agent-tool-result', { id: `t${steps}`, text: `part ${steps} is fine` }, true); };
  const human = text => store.event('busy', 'human-message', { text }, true), agent = text => store.event('busy', 'agent-text', { text }, true);
  store.transaction(() => {
    for (let turn = 1; turn <= TURNS; turn++) { human(`Question ${turn} from me`); for (let index = 0; index < STEPS; index++) step(); agent(`Answer ${turn} from the agent`); }
    human('The last thing I asked'); for (let index = 0; index < STEPS * 3; index++) step();
  });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const read = async query => (await fetch(`${base}/api/runs/busy/messages?${query}`, { headers: { 'x-rex-desk': '1' } })).json();
  return { store, base, read, launch, step, human, agent };
}
const said = rows => rows.filter(row => ['human-message', 'agent-text'].includes(row.kind)).map(row => row.text);
const tools = rows => rows.filter(row => row.kind === 'agent-tool').length;
const counted = rows => tools(rows) + rows.filter(row => row.kind === 'steps').reduce((sum, row) => sum + (row.missing ?? row.count), 0);

test('a page of a busy chat is counted in messages, and every page before it follows on without a hole', async t => {
  const { read, step, human, agent, store } = await busyDesk(t);
  const first = await read('limit=60&talk=1');
  assert.equal(said(first).at(-1), 'The last thing I asked'); assert.ok(said(first).length >= 12, 'messages of both sides, not only the last steps');
  assert.ok(JSON.stringify(first).length < 60000, `a small answer for a phone: ${JSON.stringify(first).length}`);
  let list = joinNewest(undefined, first), all = (TURNS + 3) * STEPS;
  while (pageOf(list).more) { const { before } = pageOf(list); list = joinOlder(list, await read(`talk=1&before=${before}`), before); }
  assert.equal(said(list).length, TURNS * 2 + 1); assert.equal(said(list)[0], 'Question 1 from me'); assert.equal(new Set(said(list)).size, TURNS * 2 + 1);
  assert.equal(counted(list), all, 'every step is counted once');

  // The agent works on: the newest page comes again and joins, older pages stay, nothing is lost or doubled.
  for (let round = 0; round < 3; round++) { for (let index = 0; index < 50; index++) step(); agent(`Later ${round}`); all += 50; list = joinNewest(list, await read(`limit=60&talk=1&since=${newestOf(list)}`)); }
  assert.equal(said(list).length, TURNS * 2 + 4); assert.equal(counted(list), all);
  assert.equal(joinNewest(list, await read('limit=60&talk=1')), list, 'nothing new: the same list, so nothing is drawn again');

  // Opening a mark reads its steps, part by part, until none is missing.
  let mark = list.findLast(row => row.kind === 'steps' && row.missing > 100), rounds = 0; const { from } = mark;
  while (mark) { list = joinSteps(list, await read(`from=${from}&to=${mark.read ? mark.read - 1 : mark.to}`), from); mark = list.find(row => row.kind === 'steps' && row.from === from); assert.ok(++rounds < 20, 'it ends'); }
  assert.equal(counted(list), all);

  const mine = human('Sent by mistake'); list = joinNewest(list, await read(`limit=60&talk=1&since=${newestOf(list)}`));
  const { sequence } = list.find(row => row.uid === mine); store.unsendEvent('busy', sequence);
  assert.ok(!said(joinNewest(list, await read('limit=60&talk=1'))).includes('Sent by mistake'), 'a message taken back leaves');

  const short = trimmed(list, 100); assert.ok(short.length < list.length); assert.ok(pageOf(short).more);
  const again = joinOlder(short, await read(`talk=1&before=${pageOf(short).before}`), pageOf(short).before);
  assert.equal(new Set(said(again)).size, said(again).length); assert.ok(said(again).length > said(short).length, 'what was put away comes back');

  // More than a page of steps while a read was on its way: still every one counted, and older pages stay.
  for (let index = 0; index < 400; index++) step(); all += 400;
  const far = joinNewest(list, await read(`limit=60&talk=1&since=${newestOf(list)}`)); assert.equal(counted(far), all); assert.equal(said(far)[0], 'Question 1 from me');
  assert.equal((await read('limit=60')).length, 60, 'a window from before still gets plain rows');
});

test('a long turn does not make the page shorten its list again and again', () => {
  const list = [{ kind: 'page', more: true, before: 1 }, { kind: 'human-message', sequence: 1, text: 'Ask' }, ...Array.from({ length: 900 }, (_, index) => ({ kind: 'agent-tool', sequence: index + 2, id: `t${index}` }))];
  assert.equal(trimmed(list), list, 'nothing to cut: the very same list');
  const longer = [list[0], ...Array.from({ length: 50 }, (_, index) => ({ kind: 'agent-text', sequence: index - 60, text: 'Old' })), ...list.slice(1)], cut = trimmed(longer);
  assert.equal(cut.length, list.length); assert.equal(trimmed(cut), cut);
});

test('a step does not look like it still runs when a message came between it and its result', async t => {
  const { read, store, step, human, agent } = await busyDesk(t), event = (kind, data) => store.event('busy', kind, data, true);
  store.transaction(() => {
    step(); event('agent-tool', { id: 'slow', tool: 'Bash', input: { command: 'sleep 9' } }); human('Are you there?'); event('agent-tool-result', { id: 'slow', text: 'slept' }); agent('Yes');
    step(); event('agent-tool', { id: 'slow2', tool: 'Bash', input: { command: 'sleep 9' } }); human('Still there?'); event('agent-tool-result', { id: 'slow2', text: 'slept' }); for (let index = 0; index < 9; index++) step(); agent('Yes, still');
    for (let index = 0; index < 60; index++) step();
  });
  const list = joinNewest(undefined, await read('limit=40&talk=1')), at = id => list.filter(row => row.id === id).map(row => row.kind);
  assert.deepEqual(at('slow'), ['agent-tool', 'agent-tool-result']); assert.deepEqual(at('slow2'), ['agent-tool', 'agent-tool-result']);
  assert.equal(new Set(list.map(row => row.sequence).filter(Boolean)).size, list.filter(row => row.sequence).length, 'no line twice');
});

test('the newest page is not looked for further back than needed when the page has it already', async t => {
  const { read, store, step } = await busyDesk(t); store.transaction(() => { for (let index = 0; index < 900; index++) step(); });
  const first = joinNewest(undefined, await read('limit=60&talk=1')); assert.ok(said(first).includes('The last thing I asked'), 'a chat that opens looks far enough');
  step(); const answer = await read(`limit=60&talk=1&since=${newestOf(first)}`);
  assert.ok(newestOf(first) - pageOf(answer).before <= 1000); const next = joinNewest(first, answer);
  assert.ok(said(next).includes('The last thing I asked')); assert.equal(counted(next), counted(first) + 1);
});

test('a group chat that starts over after a long time away leaves no hole', () => {
  const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => ({ id: `m${from + index}`, seq: from + index })), page = (before, all) => lines(1, all).filter(line => line.seq < before).slice(-150);
  let list = joinRoom([], lines(251, 400)); list = joinRoomOlder(list, page(251, 400), 251); assert.equal(list.length, 300);
  const late = page(101, 400), over = joinRoom(list, lines(551, 700)); assert.equal(joinRoomOlder(over, late, 101), over, 'an answer for the list from before is dropped');
  list = over; while (list[0].seq > 1) list = joinRoomOlder(list, page(list[0].seq, 700), list[0].seq);
  assert.deepEqual(list.map(line => line.seq), lines(1, 700).map(line => line.seq));
});

test('the last steps come with the newest page even when a long talk followed them', async t => {
  const { read, human, agent, store } = await busyDesk(t);
  store.transaction(() => { for (let index = 0; index < 25; index++) { human(`Ask ${index}`); agent(`Tell ${index}`); } });
  const page = await read('limit=40&talk=1'), steps = page.filter(row => row.kind === 'agent-tool');
  assert.ok(steps.length >= 5, `${steps.length}`); assert.ok(steps.slice(-5).every(row => page.some(item => item.kind === 'agent-tool-result' && item.id === row.id)), 'each with its result');
});

test('a sub-agent stays a card of its own, with its number of steps, however long ago it worked', async t => {
  const { read, store, step, human, agent } = await busyDesk(t), event = (kind, data) => store.event('busy', kind, data, true);
  const inner = (parent, index) => event('agent-tool', { id: `${parent}-${index}`, tool: 'Read', parent, input: { file_path: `${'long/'.repeat(100)}${index}` } });
  store.transaction(() => {
    human('Send a helper'); step(); step(); event('agent-tool', { id: 'sub-1', tool: 'Agent', input: { description: 'Look around', prompt: 'Look' } });
    for (let index = 0; index < 70; index++) inner('sub-1', index); event('subagent-text', { parent: 'sub-1', text: 'Halfway' }); event('subagent-done', { id: 'sub-1', text: 'All looked at' });
    for (let index = 0; index < 90; index++) step(); agent('The helper is back');
  });
  const card = list => { const { items } = transcript(list), at = items.findIndex(item => item.role === 'subagent'), sub = items[at]; return { count: sub.steps.length + (sub.more || 0), rows: sub.steps.length, result: sub.result, above: items.slice(items.findLastIndex((item, index) => index < at && item.role === 'human') + 1, at).length }; };
  const first = joinNewest(undefined, await read('limit=60&talk=1'));
  assert.deepEqual(card(first), { count: 70, rows: 40, result: 'All looked at', above: 2 });
  assert.ok(JSON.stringify(first).length < 80000, `${JSON.stringify(first).length}`);

  // One that works while the page follows along keeps its number too.
  event('agent-tool', { id: 'sub-2', tool: 'Agent', input: { description: 'Second' } }); let list = first;
  for (let round = 0; round < 6; round++) { for (let index = 0; index < 25; index++) inner('sub-2', round * 25 + index); list = joinNewest(list, await read(`limit=60&talk=1&since=${newestOf(list)}`)); }
  const count = rows => { const sub = transcript(rows).items.findLast(item => item.role === 'subagent'); return sub.steps.length + (sub.more || 0); };
  assert.equal(count(list), 150); assert.equal(count(joinNewest(undefined, await read('limit=60&talk=1'))), 150);
});

test('a busy chat opens with the messages of both sides, and scrolling up reaches the first one while the agent works', { skip: !built && 'npm run build:ui first', timeout: 180000 }, async t => {
  let working; t.after(() => clearInterval(working));
  const { base, step, launch } = await busyDesk(t), browser = await launch();
  const page = await browser.newPage({ viewport: { width: 640, height: 900 }, locale: 'en-US' }), sizes = [];
  // Rex's hard disk: every read takes a while, so with a step twice a second one is nearly always on its way.
  await page.route('**/runs/busy/messages*', async route => { await new Promise(done => setTimeout(done, 700)); try { const answer = await route.fetch(), body = await answer.body(); sizes.push(body.length); await route.fulfill({ response: answer, body }); } catch { /* the page closed */ } });
  await page.goto(`${base}/#/chat/busy`);
  await page.getByText('The last thing I asked').waitFor({ timeout: 20000 });
  await page.getByText(`Answer ${TURNS} from the agent`).waitFor({ timeout: 5000 });
  // While the agent works its steps are one line, so the person's last message is right above it.
  assert.equal(await page.locator('li.step').count(), 0, 'nothing reads all its steps by itself'); assert.equal(await page.locator('.wl.live .wl-before').textContent(), `+${STEPS * 3 - 8}`);
  working = setInterval(step, 500);

  await page.mouse.move(300, 400);
  const first = page.getByText('Question 1 from me', { exact: true }), seen = [];
  for (let turn = 0; turn < 200 && !await first.count(); turn++) { await page.mouse.wheel(0, -500); await page.waitForTimeout(120); }
  assert.equal(await first.count(), 1, 'scrolling alone goes back to the first message');
  const order = await page.evaluate(() => [...document.querySelectorAll('.msg .md')].map(row => /(?:Question|Answer) (\d+)/.exec(row.textContent)?.[0]).filter(Boolean));
  assert.deepEqual(order, Array.from({ length: TURNS }, (_, index) => [`Question ${index + 1}`, `Answer ${index + 1}`]).flat(), 'every message once, in order');
  assert.ok(Math.max(...sizes) < 80000, `no huge answer: ${Math.max(...sizes)}`);

  // The line being read stays where it is while more steps come in.
  await page.getByText('Question 20 from me', { exact: true }).evaluate(row => row.scrollIntoView({ block: 'center' }));
  const at = () => page.getByText('Question 20 from me', { exact: true }).evaluate(row => Math.round(row.getBoundingClientRect().top));
  await page.waitForTimeout(600); const place = await at();
  for (let look = 0; look < 6; look++) { await page.waitForTimeout(400); seen.push(await at()); }
  assert.deepEqual([...new Set(seen)], [place]);

  // A folded line opens with its steps; what is not read yet comes when the person gets near it.
  const fold = page.locator('.steps').filter({ has: page.locator('.count', { hasText: /^60 steps$/ }) }).first();
  await fold.locator('.wl').click(); await fold.locator('li.step').nth(1).waitFor({ timeout: 15000 });
  for (let look = 0; look < 40 && await fold.locator('.behind').count(); look++) { await fold.locator('.behind').evaluateAll(rows => rows[0]?.scrollIntoView({ block: 'center' })); await page.waitForTimeout(250); }
  assert.equal(await fold.locator('li.step').count(), 60); assert.equal(await fold.locator('.tstate.run').count(), 0, 'every one with its result');
});

for (const phone of [false, true]) test(`the place being read does not jump when older messages come in above it ${phone ? 'on an iPhone in WebKit, which never holds it itself' : 'on the desktop'}`, { skip: !built && 'npm run build:ui first', timeout: 120000 }, async t => {
  const { base, launch } = await busyDesk(t); if (phone) t.after(await webkitTurn());
  const browser = await launch(phone ? webkit : chromium);
  const page = await browser.newPage({ ...(phone ? { ...devices['iPhone 13'], serviceWorkers: 'block' } : { viewport: { width: 640, height: 900 } }), locale: 'en-US' }); let hold;
  await page.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
  await page.route('**/runs/busy/messages*before=*', async route => { if (hold) await hold; await route.continue(); });
  let release; hold = new Promise(done => { release = done; });
  await page.goto(`${base}/#/chat/busy`); await page.getByText('The last thing I asked').waitFor({ timeout: 20000 });
  // A touch lets go of the newest message, as a finger does.
  for (let turn = 0; turn < 30; turn++) { await page.locator('#feed').evaluate(feed => { feed.dispatchEvent(new Event('touchmove')); feed.scrollTop -= 900; }); await page.waitForTimeout(30); }
  const look = () => page.evaluate(() => { const feed = document.querySelector('#feed'), row = [...document.querySelectorAll('.msg .md')].find(item => item.getBoundingClientRect().top > 120); return { text: row.textContent, top: Math.round(row.getBoundingClientRect().top), feed: feed.scrollTop, rows: document.querySelectorAll('.msg').length }; });
  const before = await look(); assert.ok(before.feed < 5, 'at the very top, where no browser holds the place by itself');
  release(); hold = null;
  await page.waitForFunction(rows => document.querySelectorAll('.msg').length > rows, before.rows, { timeout: 15000 }); await page.waitForTimeout(300);
  const top = await page.evaluate(text => Math.round([...document.querySelectorAll('.msg .md')].find(row => row.textContent === text).getBoundingClientRect().top), before.text);
  assert.ok(Math.abs(top - before.top) <= 2, `${before.text} moved from ${before.top} to ${top}`);
});

test('a group chat goes back past the messages that come with the desk', { skip: !built && 'npm run build:ui first', timeout: 120000 }, async t => {
  const { base, store, launch } = await busyDesk(t), browser = await launch();
  const at = new Date().toISOString();
  store.put('room', 'team', { id: 'team', name: 'Team', members: ['you'], seq: 400, createdAt: at });
  store.putMany(Array.from({ length: 400 }, (_, index) => ({ kind: 'roommsg', id: `m${index + 1}`, value: { id: `m${index + 1}`, roomId: 'team', seq: index + 1, threadId: '', replyTo: '', from: { type: 'human', id: 'you', label: 'You' }, text: `Room line ${index + 1}`, to: [], tasks: [], at } })));
  const page = await browser.newPage({ viewport: { width: 640, height: 900 }, locale: 'en-US' });
  await page.goto(`${base}/#/room/team`); await page.getByText('Room line 400', { exact: true }).waitFor({ timeout: 20000 });
  await page.mouse.move(300, 400);
  for (let turn = 0; turn < 200 && !await page.getByText('Room line 1', { exact: true }).count(); turn++) { await page.mouse.wheel(0, -1500); await page.waitForTimeout(60); }
  assert.equal(await page.locator('.msg.mine').count(), 400);
});
