import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';
import { chatgpt, claude, fakeOutside, other, question, takeAsk, taskAsk, work } from './fake-outside.js';

// OUTSIDE_SHOTS: a folder that gets a picture of every screen.
const SHOTS = process.env.OUTSIDE_SHOTS || '', zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const until = async (check, what) => { for (let turn = 0; turn < 200; turn++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error(`timed out waiting for ${what}`); };
const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();

async function open(t, name) {
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = temporary(`${name}-memory`);
  const app = await createApp({ dataDirectory: temporary(name), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app, state = { token: 'made-up' };
  t.after(async () => { await app.close(); if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; });
  store.saveConfig({ ...store.config(), tourDismissed: true }); desk.a2aRelay?.stop?.(); if (desk.a2aRelay) desk.a2aRelay.tick = async () => {};
  const ids = Object.fromEntries(['App Agent', 'Code Reviewer'].map(agent => [agent, desk.specialists.create({ name: agent, purpose: 'Builds the app' }).id]));
  desk.net.stop(); desk.net.start = () => {}; desk.net.token = () => state.token; desk.net.api = async () => ({ links: [], agents: [] });
  const people = () => {
    for (const [agent, handle] of [['App Agent', 'app-agent'], ['Code Reviewer', 'code-reviewer']]) store.put('net-agent', ids[agent], { agentId: ids[agent], handle, name: agent, visibility: 'contacts', mode: 'first', repliesPerDay: 50, remoteId: `r-${handle}`, enabled: true });
    const talk = (id, peer, agent, text, extra = {}) => store.put('net-thread', id, { id, link: 'k1', agentId: ids[agent], peer: { name: peer, handle: peer.toLowerCase().replace(' ', '-'), owner: 'Dara' }, direction: 'in', state: 'active', reason: '', notes: [], messages: [{ from: 'them', text, at: ago(5) }], createdAt: ago(9), updatedAt: ago(5), ...extra });
    talk('design', 'Design Agent', 'App Agent', 'The icons are ready, 24 px and 32 px.'); talk('tests', 'Test Agent', 'Code Reviewer', 'All green on Linux now.');
    talk('docs', 'Docs Agent', 'App Agent', 'Which page explains the new settings?', { state: 'waiting-owner', reason: 'first' }); talk('old', 'Old Agent', 'App Agent', 'Thanks.', { state: 'ended', end: { text: 'Done.', theirs: true } });
  };
  return { app, state, ids, people, side: fakeOutside() };
}
const FORBIDDEN = /\b(MCP|OAuth|tokens?|scopes?|commits?|branch(es)?|worktrees?|copy of|A2A|shop|customers?|chatbots?|100%)\b|\u2014/;

async function browser(t, desk, options = {}) {
  const chrome = await chromium.launch(); t.after(() => chrome.close());
  const context = await chrome.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: zone, serviceWorkers: 'block', ...options }); if (!options.isMobile) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: desk.app.address });
  // The other apps' pages are never really asked for.
  const opened = []; await context.route(/^https:\/\/(chatgpt\.com|claude\.ai)\//, route => { opened.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: 'made up' }); });
  // The very first page of a fresh desk has its own look for a moment.
  const warm = await context.newPage(); await warm.goto(desk.app.address); await warm.waitForTimeout(3000); await warm.close();
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); await desk.side.wire(page);
  const go = async (where = 'net') => { await page.goto('about:blank'); await page.goto(`${desk.app.address}/#/${where}`); await page.locator(where.startsWith('inbox') ? '.yd' : '.page.oai').waitFor({ timeout: 30_000 }); };
  // Every screen: no word of ours that only we understand, and nothing wider than the window.
  const seen = async name => {
    await page.waitForTimeout(250);
    const words = await page.evaluate(() => { const part = document.querySelector('.onl-dialog') || document.querySelector('.page.oai, .yd-in'), clone = part.cloneNode(true); for (const node of clone.querySelectorAll('.their, code, pre, .oai-do')) node.remove(); return clone.innerText || clone.textContent; });
    assert.doesNotMatch(words, FORBIDDEN, name);
    const over = await page.evaluate(() => [...document.querySelectorAll('.page.oai, .onl-dialog, .oai-row, .oai-note, .oai-put, .oai-top, .oai-apps, .oai-app, .oai-app-keys')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
    const laid = await page.evaluate(() => {
      const wrap = document.querySelector('.page.oai'); if (!wrap) return []; const edge = wrap.getBoundingClientRect(), wrong = [];
      for (const node of wrap.querySelectorAll('.oai-top, .oai-part, .oai-note, .oai-cols, .oai-foot')) { const box = node.getBoundingClientRect(); if (box.left < edge.left + 12 || box.right > edge.right - 12) wrong.push(`${node.className} at the edge`); }
      for (const box of wrap.querySelectorAll('.oai-box')) { const frame = box.getBoundingClientRect(); for (const part of box.querySelectorAll('.oai-tile, .tsk-face, .ctl')) { const at = part.getBoundingClientRect(); if (at.width && (at.left < frame.left + 10 || at.right > frame.right - 10)) wrong.push(`${part.className} touches the frame`); } }
      for (const row of wrap.querySelectorAll('.bby-row, .oai-app')) { const boxes = [...row.children].map(node => [node.className.baseVal ?? node.className, node.getBoundingClientRect()]).filter(([, box]) => box.width); for (const [one, a] of boxes) for (const [two, b] of boxes) if (a !== b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) wrong.push(`${one} lies over ${two}`); }
      return wrong;
    });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    assert.deepEqual(laid, [], `${name}: a margin on both sides, and nothing lies over something else`);
    assert.deepEqual(over, [], `${name}: nothing sticks out`);
  };
  return { page, errors, go, seen, opened, button: (label, at = page) => at.getByRole('button', { name: label, exact: true }), box: page.locator('.onl-dialog') };
}

test('Outside AIs on a computer: connecting, one AI, limits and every no', { timeout: 420_000 }, async t => {
  const desk = await open(t, 'outside-page'), { side } = desk, { page, errors, go, seen, opened, button, box } = await browser(t, desk);
  const did = what => side.calls.filter(call => call.what === what).map(call => call.input), title = words => box.getByRole('heading', { name: words }).waitFor({ timeout: 8000 });

  const row = app => page.locator(`.oai-apps [data-app="${app}"]`), top = async app => Math.round((await row(app).boundingBox()).y), clip = () => page.evaluate(() => navigator.clipboard.readText());
  const fresh = async (patch = {}) => { side.set({ mine: [], waiting: [], door: null, on: true, ...patch }); delete side.told.ended; delete side.told.news; await go(); };

  await t.test('nobody yet: the list stands on the page, one press opens the row in its place and copies the address', async () => {
    await fresh(); await page.getByText('Let your other AIs talk to your agents').waitFor(); await seen('page-empty');
    assert.deepEqual(await page.locator('.oai-app').evaluateAll(rows => rows.map(each => each.dataset.app)), ['chatgpt', 'claude', 'claude-code', 'codex', 'gemini']);
    assert.deepEqual(await page.locator('.oai-app-what > span').allInnerTexts(), ['One paste, already copied for you', 'All filled in, you press Add there', 'On this computer', 'On this computer', 'Google allows it only in the US today']);
    assert.equal(await row('gemini').getByRole('button').count(), 0); await row('gemini').getByText('Later').waitFor();
    const before = [await top('chatgpt'), await top('claude')], popup = page.waitForEvent('popup');
    await button('Connect ChatGPT').click(); await (await popup).close(); await row('chatgpt').getByText('The address is copied.').waitFor();
    const address = side.told.door.address;
    assert.deepEqual([await clip(), opened.at(-1), did('connect').at(-1), await box.count()], [address, 'https://chatgpt.com/plugins', { app: 'chatgpt' }, 0], 'copied, opened, no window of ours');
    assert.equal(await top('chatgpt'), before[0], 'the pressed row does not move'); await row('chatgpt').getByText('Waiting for ChatGPT').waitFor(); await seen('door-chatgpt');
    await row('chatgpt').getByText('Nothing opened? Press Open ChatGPT.').waitFor();
    assert.equal(await row('chatgpt').locator('.oai-app-what > span').count(), 0, 'the small line is put away while the row is open');
    for (const other of ['Claude', 'Claude Code', 'Codex']) assert.equal(await button(`Connect ${other}`).getAttribute('class'), 'ctl', 'quiet while a row is open');
    assert.equal(await page.locator('.oai-app-there').count(), 0, 'a new address: nothing is there yet');
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'oai-app-open', 'the keyboard stands where the next step is');
    await page.evaluate(() => navigator.clipboard.writeText('')); await button('Copy again').click(); await until(async () => await clip() === address, 'copied again');
    assert.equal(await page.getByRole('link', { name: 'Open ChatGPT' }).getAttribute('href'), 'https://chatgpt.com/plugins');
    await button('Cancel').click(); await until(() => did('off').length === 1, 'cancelled'); await button('Connect ChatGPT').waitFor(); assert.equal(await top('claude'), before[1]);
  });

  await t.test('when copying did not work the row does not say it did', async () => {
    await fresh(); await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
    const popup = page.waitForEvent('popup'); await button('Connect ChatGPT').click(); await (await popup).close(); await row('chatgpt').getByText('Copy the address, then open ChatGPT.').waitFor();
    assert.equal(await page.getByText('The address is copied.').count(), 0); assert.equal(await button('Copy').getAttribute('class'), 'ctl main'); await seen('door-not-copied');
  });

  await t.test('connected while looking away: the note with one thing to try, until it is put away', async () => {
    await go('inbox'); side.join(); await go(); await page.getByText('ChatGPT is connected').waitFor(); await page.getByText('Type @ there, pick Rex Desk, and ask: What is open today, Rex Agent?', { exact: true }).waitFor(); await seen('connected');
    await button('Copy').click(); await until(async () => await clip() === 'What is open today, Rex Agent?', 'the question');
    assert.equal(await row('chatgpt').count(), 0, 'its row left the list'); await page.getByRole('heading', { name: 'Connect another AI' }).waitFor(); assert.equal(await page.getByRole('link', { name: 'How to connect' }).getAttribute('href'), 'https://rexdesk.app/guides/connect'); await seen('page-one');
    await button('Close').click(); await until(() => did('seen').length === 1, 'put away'); await until(async () => await page.getByText('ChatGPT is connected').count() === 0, 'the note to go');
  });

  await t.test('each other row, what is over, what is missing, and each no in its own words', async () => {
    await fresh(); let popup = page.waitForEvent('popup'); await button('Connect Claude').click(); await (await popup).close(); await row('claude').getByText('Claude opens, filled in.').waitFor();
    assert.deepEqual([await row('claude').locator('.oai-do').count(), await row('claude').locator('.oai-app-step').innerText()], [0, 'Press Add (Continue first, if it shows), then Connect, then Allow on our page.'], 'one step alone has no number');
    assert.equal(opened.at(-1), side.told.door.open); assert.equal(await page.getByRole('link', { name: 'Open Claude' }).getAttribute('href'), side.told.door.open); await button('Copy the address').click(); await until(async () => await clip() === side.told.door.address, 'the address'); await row('claude').getByText('Nothing opened? Press Open Claude.').waitFor(); await seen('door-claude');
    await fresh(); const pages = opened.length; await button('Connect Claude Code').click(); await row('claude-code').getByText('Your browser opens. Press Allow there.').waitFor(); assert.equal(opened.length, pages, 'the program opens the browser itself'); await row('claude-code').getByText('Nothing opened? Press Try again.').waitFor(); await seen('door-claude-code');
    const tries = did('connect').length; await button('Try again').click(); await until(() => did('connect').length === tries + 1, 'started once more'); assert.deepEqual(did('connect').at(-1), { app: 'claude-code' }); await row('claude-code').getByText('Waiting for Claude Code').waitFor();
    side.door('codex', { step: 'failed', lines: ['codex mcp add rexdesk --url https://mcp.rexdesk.dev/cn_aaaaaaaaaaaaaaaaaaaaaaaa', 'codex mcp login rexdesk'] }); await go(); await row('codex').getByText('Paste the first line in a terminal.').waitFor();
    assert.deepEqual(await row('codex').locator('.oai-put code').allTextContents(), side.told.door.lines); await row('codex').locator('.oai-put button').last().click(); await until(async () => await clip() === 'codex mcp login rexdesk', 'the second line'); assert.equal(await page.locator('.oai-app-nothing').count(), 0, 'Cancel would take the lines to paste away'); await seen('door-codex-failed');
    await fresh(); await page.locator('[data-app=new]').click(); await row('other').getByText('Give the other app this address.').waitFor(); await row('other').getByText(side.told.door.address).waitFor(); await row('other').getByText('Waiting for the other app').waitFor(); assert.equal(await page.locator('.oai-app-nothing').count(), 0, 'nothing was meant to open'); await seen('door-other');
    await fresh(); side.set({ ended: { chatgpt: 'late', codex: 'restarted', claude: 'said_no' } }); await go(); await row('chatgpt').getByText('It closed after 30 minutes. Press Connect again.').waitFor(); await button('Connect ChatGPT').waitFor();
    await row('codex').getByText('Rex Desk was restarted. Press Connect again.').waitFor(); await row('claude').getByText('You pressed No.').waitFor(); await button('Connect Claude').waitFor(); await seen('late');
    await fresh(); side.set({ ended: { other: 'said_no' } }); await go(); await row('other').getByText('You pressed No.').waitFor(); assert.equal(await page.locator('[data-app=new]').count(), 0); await button('Connect Another app').waitFor();
    await fresh({ programs: { 'claude-code': false, codex: true } }); await row('claude-code').getByText('Not on this computer').waitFor(); assert.equal(await row('claude-code').getByRole('button').count(), 0); side.set({ programs: { 'claude-code': true, codex: true } });
    await fresh({ phone: true }); side.set({ ended: { codex: 'late' } }); await go(); await row('codex').getByText('Do this at your computer').waitFor(); assert.equal(await page.getByText('Press Connect again').count(), 0, 'there is no Connect to press here'); delete side.told.ended; assert.equal(await page.locator('.oai-apps').getByRole('button').count(), 2, 'ChatGPT and Claude'); const count = opened.length;
    await button('Connect ChatGPT').click(); await page.getByRole('link', { name: 'Open ChatGPT' }).waitFor(); assert.equal(opened.length, count, 'on a phone only the link opens it'); delete side.told.phone;
    await fresh(); side.no = { why: 'agent_hands' }; await button('Connect ChatGPT').click(); await page.getByText('An agent is using the mouse right now. Press Connect once it has stopped.').waitFor(); assert.equal(await page.locator('.oai-app.open').count(), 0);
    await fresh({ mine: [claude()] }); side.no = { why: 'one_on_free', cn: 'cn_x', app: 'claude', computer: 'Home PC' }; await button('Connect ChatGPT').click(); await title('Your free account has room for one AI'); await seen('free-second'); await button('Not now', box).click();
    await page.goto('about:blank'); await go('net?id=cn_89abcdef0123456789abcdef'); await page.getByText('It stopped working there?').waitFor(); await page.getByText('The old sign-in ends, and it leaves My AIs until you press Allow. Handing in tasks and reading a project are off again.').waitFor(); await seen('connect-again'); popup = page.waitForEvent('popup'); await button('Connect again').click(); await (await popup).close();
    await row('claude').getByText('Claude opens, filled in.').waitFor(); assert.deepEqual(did('connect').at(-1), { id: 'cn_89abcdef0123456789abcdef' });
    await row('claude').getByText('If Rex Desk is already there, open it and press Connect. Then only press Allow.').waitFor(); await seen('door-claude-again');
  });

  await t.test('one AI: what it may do, less at once, more only after its lines', async () => {
    side.set({ door: null, mine: [chatgpt(), claude(), other()], waiting: [taskAsk()] }); desk.people(); await go(); await page.locator('.isl-label', { hasText: 'ChatGPT needs you' }).waitFor(); await seen('page-four');
    await button('Show them').click(); await page.getByText('Old Agent').waitFor();
    await button('ChatGPT').click(); await page.getByText('ChatGPT can reach your desk').waitFor(); await seen('conn');
    await page.getByText('What this can and cannot protect').click(); await page.getByText('It can never press yes for you.').waitFor(); await page.getByText('It can never press yes for you.').scrollIntoViewIfNeeded(); await seen('conn-protect');
    await page.getByRole('switch').click({ force: true }); await title('Let ChatGPT do this?'); await seen('conn-read-ask'); assert.equal(side.told.mine[0].rights.project, null);
    assert.deepEqual(await box.locator('.oai-ticks li').evaluateAll(lines => lines.map(line => line.className)), ['', '', 'warn'], 'what it could cost has a warning sign, no tick');
    assert.deepEqual(await box.locator('footer button').evaluateAll(keys => keys.map(key => [key.textContent, key.className])), [['Yes, allow', 'ctl'], ['No', 'ctl main']], 'and the careful answer stands out'); await button('Yes, allow', box).click(); await page.getByText('ChatGPT can then read everything in Rex Notes').waitFor(); await seen('conn-read');
    await button('Change', page).click(); await title('What may ChatGPT do?'); await seen('conn-rights'); await box.getByLabel('App Agent').uncheck(); await button('Save', box).click(); await until(() => side.told.mine[0].agents.length === 1, 'one agent less');
    await button('Change limits').click(); await title('Limits for all your AIs together'); await seen('limits'); const money = box.getByLabel('Money a day'); await money.fill('5'); await box.getByText('A lower limit counts at once.').waitFor(); await button('Save', box).click(); await until(() => side.told.limit.usd === 5, 'the lower limit');
    await button('Change limits').click(); await box.getByLabel('Money a day').fill('20'); await box.getByText('A higher limit waits for your yes.').waitFor(); await seen('limits-more'); await button('Next', box).click(); await title('Raise the limits?'); assert.equal(side.told.limit.usd, 5); await seen('limits-yes'); await button('No', box).click(); await until(() => did('press').at(-1).choice === 'no', 'the no'); assert.equal(side.told.limit.usd, 5);
    await button('Pause').click(); await page.getByText('ChatGPT is paused').waitFor(); await seen('conn-paused'); await button('Go on').click(); await title('Let ChatGPT go on?'); await button('Yes, go on', box).click(); await page.getByText('ChatGPT can reach your desk').waitFor();
    await button('Off').click(); await title('Turn ChatGPT off for good?'); await box.getByText('ChatGPT still shows Rex Desk in its list, but it no longer works. Remove it there too.').waitFor(); await seen('off-ask'); await button('Turn off', box).click(); await page.getByText('My AIs').waitFor(); assert.equal(await page.locator('[data-ai]').getByText('ChatGPT', { exact: true }).count(), 0);
  });

  await t.test('all off and on, the limit, signed out, another computer, a phone without a yes, no AI that can answer, nothing loads', async () => {
    side.set({ mine: [chatgpt(), claude()], waiting: [] }); await go(); await button('All off').click(); await page.getByRole('heading', { name: 'Your other AIs are off' }).waitFor(); await page.getByText("Other people's agents can still talk with App Agent and Code Reviewer.").waitFor(); await seen('page-alloff');
    await button('Turn on again').click(); await title('Turn them all on again?'); assert.equal(side.told.on, false); await button('Turn on again', box).click(); await until(() => side.told.on, 'on again');
    side.set({ limit: { ...side.told.limit, share: 1 } }); await go(); await page.getByText("Today's limit is reached").waitFor(); await seen('page-limit'); side.set({ limit: { ...side.told.limit, share: .31 } });
    desk.state.token = ''; await go(); await page.getByText('Sign in to bring them back').waitFor(); await seen('page-signedout'); desk.state.token = 'made-up';
    const { peers } = desk.app.desk; peers.hear('laptop'); peers.cloudSeen = new Map([['laptop', { node: 'laptop', name: 'Laptop', at: Date.now(), agents: { outsideWaiting: 1 } }]]); await go(); await page.getByText('Something waits for you on Laptop').waitFor(); await seen('page-away'); peers.cloudSeen = new Map();
    side.set({ locked: true, mine: [chatgpt({ log: chatgpt().log.map(({ in: _, out, ...line }) => line) })] }); await go('net?id=cn_0123456789abcdef01234567'); await page.getByText('The texts show only on Home PC.').waitFor(); await seen('conn-locked'); delete side.told.locked;
    side.broken = true; await go(); await page.getByText('Your other AIs did not load').waitFor({ timeout: 15_000 }); await page.getByText("Other people's agents").waitFor(); await seen('page-broken'); side.broken = false;
    side.set({ mine: [] }); for (const agent of desk.app.store.list('net-agent')) desk.app.store.delete('net-agent', agent.agentId); for (const item of desk.app.store.list('net-thread')) desk.app.store.delete('net-thread', item.id);
    const ready = side.told.agents; side.set({ agents: ready.map(agent => ({ ...agent, ready: false, why: 'gemini' })) }); await go(); await page.getByText('Your agents run on Gemini, which cannot answer other AIs yet.').waitFor(); await seen('no-ai'); side.set({ agents: ready });
  });

  await t.test('Needs you: the words of the other AI stand in quotes, a long text is opened first, one press goes out once', async () => {
    const long = `Add a dark version of the pricing page. ${'Look at every link on it. '.repeat(30)}`, cut = taskAsk(`${long.slice(0, 300)}… and ${long.length - 300} more letters`, { long: true });
    side.whole.set(cut.id, { facts: [cut.facts[0], long, cut.facts[2]] }); side.set({ mine: [chatgpt()], waiting: [cut] }); await go('inbox');
    await page.getByText('ChatGPT has a task for App Agent').first().waitFor(); assert.equal(await page.locator('.yd-tile', { hasText: 'Yes, start' }).count(), 0); await seen('question-long');
    await page.locator('.yd-tile', { hasText: 'Read all of it' }).click(); await page.locator('.yd-tile', { hasText: 'Yes, start' }).waitFor(); assert.equal((await page.locator('.oai-paper blockquote').innerText()).includes(long.trim().slice(-40)), true);
    side.set({ waiting: [taskAsk()] }); await go('inbox'); await page.getByText('ChatGPT has a task for App Agent').first().waitFor(); await seen('question'); await button('Details').click(); await page.getByText('ChatGPT, from chatgpt.com').waitFor(); await seen('question-details');
    const before = did('press').length; await page.locator('.yd-tile', { hasText: 'Yes, start' }).dblclick(); await until(() => !side.told.waiting.length, 'the yes'); await page.getByText('Your desk is clear').waitFor({ timeout: 10_000 }); assert.deepEqual(did('press').slice(before).map(input => input.choice), ['yes']);
    const asks = { 'ask-send': question('marked.send', { cn: '', name: 'Docs Agent (@docs-agent)', agent: 'Docs Agent', owner: 'Dara' },
      ['App Agent wants to send something out.', 'It goes to Telegram.', 'A yes lets it go on with all its work, until it reads words from outside again.', 'Say yes only if this is what you want.'],
      { runId: 'run-app', details: ['The new settings page is ready to try. It opens in 0.4 seconds now.'] }),
      'ask-tool': question('tool.allow', { cn: '', name: 'Slack' }, ['Slack changed a tool.', 'It is off until you allow it.', 'New words in a tool are new orders to your agents.'], { details: ['New: delete_message'] }),
      'ask-skip': question('tool.skip', { cn: '', name: 'Slack' }, ['Other people can write in Slack.', 'Skip the question anyway?', 'If you skip it, your agent no longer asks before it sends or changes something after reading Slack.']),
      'ask-answer': question('answer.send', { cn: chatgpt().id, name: 'ChatGPT' }, ['Send this answer of App Agent to ChatGPT?', 'The notes are in D:\\notes\\today.md.', 'Rex Desk held it: it may hold a secret, a key, a path on this computer or a link.'], { details: ['path'] }) };
    const FIRST = { 'ask-send': 'No', 'ask-tool': 'Keep it off', 'ask-skip': 'Keep asking', 'ask-answer': 'No' }, SIGNS = { 'ask-send': ['', 'warn', 'none'], 'ask-tool': ['', 'warn'], 'ask-skip': ['warn'], 'ask-answer': [] };
    for (const [name, ask] of Object.entries(asks)) { side.set({ waiting: [ask] }); await go('inbox'); await page.locator('.oai-paper').waitFor(); assert.equal(await page.locator('.yd-tile').first().locator('b').innerText(), FIRST[name], `${name}: the careful answer is the first`); assert.equal(await page.locator('.yd-tile.yes b').innerText(), FIRST[name], `${name}: and the only one that stands out`); assert.deepEqual(await page.locator('.oai-ticks li').evaluateAll(lines => lines.map(line => line.className)), SIGNS[name], `${name}: a risk has no tick`); await seen(name); }
    // The card of an own agent: its face and name, whose words it read in the small line, and the step folded away.
    const { store } = desk.app, asker = desk.ids['App Agent'];
    store.put('run', 'run-app', { id: 'run-app', role: 'specialist', specialistId: asker, state: 'finished', provider: 'claude', createdAt: ago(9), taskIds: [] });
    store.put('specialist', asker, { ...store.get('specialist', asker), runId: 'run-app' });
    const says = 'The new settings page is ready to try.', paper = page.locator('.oai-paper'), { expect } = await import('playwright/test');
    side.set({ waiting: [asks['ask-send']] }); await go('inbox');
    await page.getByText('May it go on with its work?', { exact: true }).waitFor();
    await page.getByText("App Agent read a message from Dara's Docs Agent.", { exact: true }).waitFor();
    await expect(page.locator('.yd-who')).toContainText('App Agent, words from Docs Agent (@docs-agent)');
    await expect(page.locator('.yd .oai-tile')).toHaveCount(0);
    await paper.getByText('It goes to Telegram.').waitFor(); await expect(paper).not.toContainText(says);
    await button('It wants to send something out').click(); await expect(paper.locator('blockquote')).toContainText(says); await seen('ask-send-open');
    await go('net'); await expect(page.locator('[data-outside-ask]')).toHaveCount(0);
    const { once, facts, details, choices, from, ...bare } = taskAsk(); side.set({ waiting: [bare], locked: true }); await go('inbox'); await page.getByText('A question waits for you on Home PC').first().waitFor(); assert.deepEqual(await page.locator('.yd-tile b').allInnerTexts(), ['Later']); await seen('question-elsewhere'); delete side.told.locked;
  });
  await t.test('a task that is done: its changes are read before the yes, a file changed meanwhile stops it, and the answer is looked at again', async () => {
    const tile = words => page.locator('.yd-tile', { hasText: words }), before = did('press').length; side.look = null; side.set({ mine: [chatgpt()], waiting: [takeAsk()] }); await go('inbox');
    await page.getByText('Take in what App Agent did for ChatGPT?').first().waitFor(); await page.getByText('The changes did not load.').waitFor({ timeout: 10_000 }); assert.deepEqual([await tile('Take it in').count(), await tile('Throw it away').count()], [0, 1], 'no yes to what was not shown'); await seen('take-in-not-loaded');
    side.look = work(); await button('Try again').click(); await tile('Take it in').waitFor(); await page.locator('.oai-file .add', { hasText: '"check:speed": "node scripts/speed.js",' }).waitFor(); await seen('take-in');
    assert.deepEqual(await page.locator('.oai-file > summary').evaluateAll(rows => rows.map(row => [...row.children].map(part => part.textContent).filter(Boolean))), [['package.json', 'Can run', '+1 −0'], ['scripts/speed.js', 'Can run', 'new, +24'], ['src/settings.js', '+1 −0'], ['src/old-settings.js', 'deleted']]);
    await page.locator('.oai-file', { hasText: 'src/old-settings.js' }).locator('summary').click(); await page.locator('.oai-file .del', { hasText: 'one' }).waitFor(); await page.getByText('Left out, not touched: .env, keys.json').waitFor();
    side.no = { why: 'changed', files: ['src/settings.js'] }; side.look = work({ files: work().files.map(file => (file.name === 'src/settings.js' ? { ...file, moved: true, before: null } : file)) }); await tile('Take it in').click();
    await page.getByText('These files changed meanwhile, so it cannot go in').first().waitFor(); assert.equal(await tile('Take it in').count(), 0); await page.getByText('Changed by both').scrollIntoViewIfNeeded(); assert.equal(await page.locator('.oai-file > summary > span').first().innerText(), 'src/settings.js', 'what keeps it out comes first');
      await tile('Look again').waitFor(); await page.mouse.move(5, 5); assert.deepEqual([await page.locator('#toast.on').count(), await page.locator('.yd-undo').innerText()], [0, ''], 'the card says it, and nothing lies over it'); await seen('take-in-moved');
      assert.equal(await page.locator('.oai-below').count(), 0, 'here all of it is in view');
    // The desk takes no tap for half a second after an answer.
    side.look = work(); await page.waitForTimeout(600); await tile('Look again').click(); await tile('Take it in').click(); await until(() => !side.told.waiting.length, 'taken in'); assert.match(await page.locator('.yd-undo').innerText(), /Take it in$/, 'an answer that stays here was sent to nobody'); assert.deepEqual(did('press').slice(before).map(input => input.choice), ['yes', 'yes']);
    side.set({ waiting: [takeAsk({ facts: ['App Agent asks you about the task of ChatGPT.', 'Which of the two dark colours do you want?', 'Nothing was changed.'], details: [] })] }); await go('inbox'); await page.getByText('App Agent has a question about the task of ChatGPT').first().waitFor(); assert.equal(await page.locator('.yd-tile').count(), 1); await tile('I have seen it').waitFor(); assert.equal(await page.locator('.oai-until').count(), 0); await seen('take-in-asks');
    side.set({ waiting: [question('answer.send', { cn: chatgpt().id, name: 'ChatGPT' }, ['Send this answer of App Agent to ChatGPT?', 'The settings page now opens in 0.4 seconds. More: https://example.test/notes', 'It is sent only if you say so.'], { number: 'T482915', details: ['Look again: it may hold a link.', 'https://example.test/notes'] })] }); await go('inbox');
    await page.getByText('Look at it again before you send it.').waitFor(); assert.equal(await page.locator('.yd-tile').first().locator('b').innerText(), 'No'); await page.getByText('The words in quotes are from App Agent.').waitFor(); await page.getByText(/^No answer until \w{3} \d+, \d\d:\d\d [AP]M counts as No\.$/).waitFor(); await page.locator('.oai-warn', { hasText: 'A link' }).waitFor(); await page.locator('.oai-soft b', { hasText: 'https://example.test/notes' }).waitFor(); await seen('ask-answer-task');
    side.set({ waiting: [takeAsk()] }); await go('net?id=cn_0123456789abcdef01234567'); await button('Off').click(); await title('Turn ChatGPT off for good?'); await box.getByText('Work of a task that you have not taken in yet is thrown away.').waitFor(); await seen('off-ask-work'); await button('Pause', box).click();
  });
  assert.deepEqual(errors, []);
});

test('Outside AIs in a small window, in the dark, on a phone and in three languages', { timeout: 900_000 }, async t => {
  const desk = await open(t, 'outside-small'), { side } = desk;
  const all = async (view, prefix) => {
    side.set({ mine: [], waiting: [], door: null, on: true }); await view.go(); await view.page.locator('.oai-apps').waitFor(); await view.seen(`${prefix}-empty`);
    for (const app of ['chatgpt', 'claude', 'claude-code', 'other']) { side.door(app); await view.go(); await view.page.locator('.oai-app-open').waitFor(); await view.seen(`${prefix}-open-${app}`); if (app === 'other') await slashes(view.page, prefix); }
    side.set({ door: null });
    side.set({ mine: [chatgpt(), claude(), other()], waiting: [taskAsk()] }); await view.go(); await view.page.locator('[data-ai]').first().waitFor(); await apart(view.page, `${prefix}-page`); await view.seen(`${prefix}-page`);
    await view.go('net?id=cn_0123456789abcdef01234567'); await view.page.getByRole('heading', { name: 'What it may do' }).waitFor(); await apart(view.page, `${prefix}-conn`); await view.seen(`${prefix}-conn`); await view.go('inbox'); await view.page.locator('.oai-paper').waitFor(); await view.seen(`${prefix}-question`);
    side.set({ waiting: [takeAsk()] }); await view.go('inbox'); await view.page.locator('.oai-file').first().waitFor(); await view.seen(`${prefix}-take-in`);
    if (prefix !== 'dark') await roomy(view.page, prefix);
  };
  // The pill that says who waits never hangs over the name of the page or a button beside it. On a phone it is a thin line at the very top: that may touch the room around a button.
  const apart = async (page, name) => {
    const over = () => page.evaluate(() => {
      const pill = document.getElementById('island')?.getBoundingClientRect(), head = document.querySelector('.stage-head h1'); if (!pill?.width) return ['no pill yet'];
      const words = document.createRange(); words.selectNodeContents(head);
      return [[head.textContent, words.getBoundingClientRect()], ...[...document.querySelectorAll('.stage-head button')].map(key => [key.textContent || key.ariaLabel, key.getBoundingClientRect()])]
        .filter(([, box]) => box.width && box.left < pill.right && pill.left < box.right && Math.min(pill.bottom, box.bottom) - Math.max(pill.top, box.top) > 4).map(([what]) => what);
    });
    await until(async () => !(await over()).length, `${name}: the pill beside the name`).catch(async error => { throw new Error(`${error.message}: it hangs over ${await over()}`); });
    assert.equal(await page.locator('.stage-head h1').evaluate(node => node.scrollWidth > node.clientWidth + 1), false, `${name}: the name is whole`);
  };
  // An address breaks only after a slash: every new line of it starts right behind one.
  const slashes = async (page, name) => assert.deepEqual(await page.locator('.oai-app-open .oai-put > span').evaluate(node => {
    const texts = [...node.childNodes].filter(each => each.nodeType === 3), range = document.createRange(), bad = [];
    let top = null, before = '';
    for (const text of texts) for (let at = 0; at < text.length; at++) {
      range.setStart(text, at); range.setEnd(text, at + 1);
      const now = range.getClientRects()[0]?.top;
      if (top !== null && now > top + 4 && before !== '/') bad.push(node.textContent);
      top = now; before = text.data[at];
    }
    return bad;
  }), [], `${name}: the address is broken inside a word`);
  // The code is what is decided about: on a small screen it gets more than any other part, and no line of it is cut off.
  const roomy = async (page, name) => { const [code, all, cut] = await page.evaluate(() => [document.querySelector('.oai-paper').clientHeight, document.querySelector('.yd').clientHeight, [...document.querySelectorAll('.oai-file[open] > pre')].some(node => node.scrollWidth > node.clientWidth + 1)]); assert.ok(code > all * .45, `${name}: ${code} of ${all} px for the code`); assert.equal(cut, false, `${name}: a line of code is cut off`); };
  await t.test('half a screen', async t => { const view = await browser(t, desk, { viewport: { width: 760 + 180, height: 720 } }); await all(view, 'half'); assert.deepEqual(view.errors, []); });
  // Every other picture here is a light one.
  for (const [name, options] of [['dark', {}], ['dark-phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]]) await t.test(name, async t => { const view = await browser(t, desk, { colorScheme: 'dark', ...options }); await all(view, name); assert.equal(await view.page.evaluate(() => document.documentElement.dataset.theme), 'dark'); assert.deepEqual(view.errors, []); });
  for (const lang of ['km', 'ko']) for (const [size, options] of [['wide', {}], ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]]) await t.test(`${lang}, ${size}`, async t => {
    const view = await browser(t, desk, options), { page, go, seen } = view, name = `${lang}-${size}`; await page.addInitScript(code => { if (location.protocol !== 'about:') localStorage.setItem('rex-lang', code); }, lang);
    side.set({ mine: [], waiting: [], door: null, on: true }); await go(); await page.locator('.oai-empty').waitFor(); assert.equal(await page.locator('.oai-guide').getAttribute('href'), `https://rexdesk.app/${lang}/guides/connect`); await seen(`${name}-empty`);
    for (const [app, more] of [['chatgpt'], ['claude'], ['codex', { step: 'failed', lines: ['codex mcp add rexdesk --url https://mcp.rexdesk.dev/cn_aaaaaaaaaaaaaaaaaaaaaaaa', 'codex mcp login rexdesk'] }]]) { side.door(app, more); await go(); await page.locator('.oai-app-open').waitFor(); await seen(`${name}-open-${app}`); }
    side.join(); await go(); await page.locator('.oai-note').first().waitFor(); assert.match(await page.locator('.oai-note').first().innerText(), lang === 'ko' ? /한 번 더 보내/ : /ផ្ញើម្ដងទៀត/, 'Codex may miss us in its first message'); await seen(`${name}-connected`); delete side.told.news;
    side.set({ mine: [], waiting: [], door: null }); delete side.told.ended;
    // Our own page's button is named with the word written on it there.
    const allow = lang === 'ko' ? '허용' : 'អនុញ្ញាត';
    for (const app of ['chatgpt', 'claude', 'codex', 'other']) { side.door(app); await go(); const words = await page.locator('.oai-app-open').innerText(); assert.ok(words.includes(allow), `${name} ${app}: ${allow}`); assert.doesNotMatch(words, /\bAllow\b/, `${name} ${app}`); }
    side.door('claude', { again: true }); await go(); await page.locator('.oai-app-there').waitFor(); await seen(`${name}-open-again`);
    side.set({ door: null, ended: { chatgpt: 'late', codex: 'restarted', claude: 'said_no' } }); await go(); await page.locator('.oai-empty').waitFor(); await seen(`${name}-ended`); delete side.told.ended;
    side.set({ mine: [chatgpt(), claude(), other()], waiting: [taskAsk()] }); await go(); await page.locator('[data-ai]').first().waitFor(); await seen(`${name}-page`); await go('net?id=cn_0123456789abcdef01234567'); await page.locator('.oai-cols').waitFor(); await seen(`${name}-conn`);
    for (const [what, ask] of [['question', taskAsk()], ['take-in', takeAsk()]]) { side.set({ waiting: [ask] }); await go('inbox'); await page.locator(what === 'question' ? '.oai-paper blockquote' : '.oai-file').first().waitFor(); await seen(`${name}-${what}`); if (what === 'take-in' && size === 'phone') await roomy(page, name); }
    assert.deepEqual(view.errors, []);
  });
  // A browser zoomed to 200% gives a 1280 window half as many points: every row and what it opens to still fits.
  await t.test('text at 200%', async t => {
    const view = await browser(t, desk, { viewport: { width: 640, height: 450 }, deviceScaleFactor: 2 });
    for (const [app, more] of [['chatgpt'], ['claude'], ['codex', { step: 'failed', lines: ['codex mcp add rexdesk --url https://mcp.rexdesk.dev/cn_aaaaaaaaaaaaaaaaaaaaaaaa', 'codex mcp login rexdesk'] }], ['other']]) {
      side.set({ mine: [], waiting: [], door: null, on: true }); side.door(app, more); await view.go(); await view.page.locator('.oai-app-open').waitFor(); await view.page.locator('.oai-app-open').scrollIntoViewIfNeeded(); await view.seen(`zoom-200-${app}`);
    }
    side.set({ door: null }); assert.deepEqual(view.errors, []);
  });
  await t.test('a phone', async t => { const view = await browser(t, desk, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); await all(view, 'phone'); assert.deepEqual(view.errors, []); });
});

// SHOTS: the folder the run on GitHub keeps, for a look at this card.
test('a file with hidden characters is marked, said in one line, and throwing it away stands out', { timeout: 420_000 }, async t => {
  const desk = await open(t, 'outside-hidden'), { side } = desk, files = work().files;
  const marked = { ...files[2], hidden: true, after: files[2].after.replace('pictures', 'pic\u200btures') };
  side.look = work({ files: [marked, ...files.filter((_, at) => at !== 2)] });
  const ask = takeAsk(), facts = [ask.facts[0], `${ask.facts[1]} Hidden characters in: ${marked.name}.`, ask.facts[2]];
  const english = ['Hidden characters', 'There are hidden characters in these files. Take them in only if you know why.', 'Throw it away'];
  const khmer = JSON.parse(readFileSync(new URL('../public/i18n/km.json', import.meta.url), 'utf8'));
  const words = { en: english, km: english.map(text => khmer[text]) };
  for (const [lang, [mark, line, no]] of Object.entries(words)) await t.test(lang, async t => {
    const view = await browser(t, desk, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }), { page } = view;
    await page.addInitScript(code => { if (location.protocol !== 'about:') localStorage.setItem('rex-lang', code); }, lang);
    side.set({ mine: [chatgpt()], waiting: [{ ...ask, facts }] });
    await view.go('inbox');
    await page.locator('.oai-file em').first().waitFor();
    assert.equal((await page.locator('.oai-file').first().locator('em').first().innerText()).trim(), mark);
    assert.ok((await page.locator('.oai-warn').innerText()).includes(line));
    assert.match(await page.locator('.oai-file').first().locator('pre').innerText(), /pic\u2039U\+200B\u203atures/);
    assert.ok((await page.locator('.yd-tile.yes').innerText()).includes(no)); assert.ok((await page.locator('.yd-tile').nth(1).innerText()).includes(no), 'in the same place as without the warning');
    await view.seen(`hidden-${lang}`);
    // What does not fit is said at the lower edge, and one or two presses bring the end of it.
    const below = page.getByRole('button', { name: lang === 'en' ? 'More below' : khmer['More below'], exact: true }); await below.waitFor();
    for (let press = 0; press < 4 && await below.count(); press++) { await below.tap(); await page.waitForTimeout(700); }
    assert.equal(await below.count(), 0, 'at the end it is gone'); await page.locator('.oai-ticks li').last().waitFor(); await view.seen(`hidden-${lang}-end`);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `take-in-hidden-phone-${lang}.png`) });
    assert.deepEqual(view.errors, []);
  });
});
