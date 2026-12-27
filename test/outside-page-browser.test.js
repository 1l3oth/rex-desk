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
  // The very first page of a fresh desk has its own look for a moment.
  const warm = await context.newPage(); await warm.goto(desk.app.address); await warm.waitForTimeout(3000); await warm.close();
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); await desk.side.wire(page);
  const go = async (where = 'net') => { await page.goto('about:blank'); await page.goto(`${desk.app.address}/#/${where}`); await page.locator(where.startsWith('inbox') ? '.yd' : '.page.oai').waitFor({ timeout: 30_000 }); };
  // Every screen: no word of ours that only we understand, and nothing wider than the window.
  const seen = async name => {
    await page.waitForTimeout(250);
    const words = await page.evaluate(() => { const part = document.querySelector('.onl-dialog') || document.querySelector('.page.oai, .yd-in'), clone = part.cloneNode(true); for (const node of clone.querySelectorAll('.their, code, pre, .oai-do')) node.remove(); return clone.innerText || clone.textContent; });
    assert.doesNotMatch(words, FORBIDDEN, name);
    const over = await page.evaluate(() => [...document.querySelectorAll('.page.oai, .onl-dialog, .oai-row, .oai-note, .oai-put, .oai-top')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
    const laid = await page.evaluate(() => {
      const wrap = document.querySelector('.page.oai'); if (!wrap) return []; const edge = wrap.getBoundingClientRect(), wrong = [];
      for (const node of wrap.querySelectorAll('.oai-top, .oai-part, .oai-note, .oai-cols, .oai-foot')) { const box = node.getBoundingClientRect(); if (box.left < edge.left + 12 || box.right > edge.right - 12) wrong.push(`${node.className} at the edge`); }
      for (const box of wrap.querySelectorAll('.oai-box')) { const frame = box.getBoundingClientRect(); for (const part of box.querySelectorAll('.oai-tile, .tsk-face, .ctl')) { const at = part.getBoundingClientRect(); if (at.width && (at.left < frame.left + 10 || at.right > frame.right - 10)) wrong.push(`${part.className} touches the frame`); } }
      for (const row of wrap.querySelectorAll('.bby-row')) { const boxes = [...row.children].map(node => [node.className.baseVal ?? node.className, node.getBoundingClientRect()]).filter(([, box]) => box.width); for (const [one, a] of boxes) for (const [two, b] of boxes) if (a !== b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) wrong.push(`${one} lies over ${two}`); }
      return wrong;
    });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    assert.deepEqual(laid, [], `${name}: a margin on both sides, and nothing lies over something else`);
    assert.deepEqual(over, [], `${name}: nothing sticks out`);
  };
  return { page, errors, go, seen, button: (label, at = page) => at.getByRole('button', { name: label, exact: true }), box: page.locator('.onl-dialog') };
}

test('Outside AIs on a computer: connecting, one AI, limits and every no', { timeout: 420_000 }, async t => {
  const desk = await open(t, 'outside-page'), { side } = desk, { page, errors, go, seen, button, box } = await browser(t, desk);
  const did = what => side.calls.filter(call => call.what === what).map(call => call.input), title = words => box.getByRole('heading', { name: words }).waitFor({ timeout: 8000 });

  await t.test('nobody yet: pick the app, say who and what, and the door opens only after its lines were shown', async () => {
    await go(); await page.getByText('Let your other AIs talk to your agents').waitFor(); await seen('page-empty');
    await button('Connect an AI').click(); await title('Which app do you use?'); await seen('pick');
    await box.locator('[data-app=chatgpt]').click(); await title('What may ChatGPT do?');
    await box.getByLabel('App Agent').check(); await box.getByRole('radio', { name: /^Also hand in tasks/ }).check(); await box.getByText('Only questions for Rex Agent.').waitFor(); await seen('rights');
    await box.getByText('2 more agents cannot answer yet').click(); await seen('rights-not-ready');
    await button('Next', box).click(); await title('Open the door for ChatGPT?'); await box.getByText('ChatGPT may talk to Rex Agent, App Agent.').waitFor(); await seen('door-yes');
    assert.equal(did('press').length, 0); assert.deepEqual(did('open')[0], { app: 'chatgpt', agents: ['main', 'a1'], rights: { ask: true, task: true, project: null } });
    await button('Back', box).click(); await until(() => did('press').some(input => input.choice === 'no'), 'the no of going back');
    await button('Next', box).click(); await button('Yes, open', box).click(); await title('Paste this address in ChatGPT'); await seen('door-chatgpt');
    await button('Copy', box).first().click(); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://mcp.rexdesk.dev');
  });

  await t.test('it knocks, the code comes only after Let it in, and then it is connected', async () => {
    side.knock(); await title('ChatGPT wants to come in'); await box.getByText('chatgpt.com, the real address of ChatGPT').waitFor(); assert.equal(await box.getByText('482 915').count(), 0); assert.equal(await box.locator('.ctl.main').count(), 0, 'No and Let it in look the same'); await seen('knock');
    await button('Let it in', box).click(); await title('Type this in ChatGPT'); await box.getByText('482 915').waitFor(); await seen('code');
    side.told.door.wrong = 2; await box.getByText('That was not the code. 3 tries are left.').waitFor({ timeout: 8000 });
    side.join(); await title('ChatGPT is connected'); await seen('connected'); await button('Done', box).click(); await page.locator('[data-ai]').getByText('ChatGPT', { exact: true }).waitFor(); await seen('page-one');
  });

  await t.test('the other ways in, and each no in its own words', async () => {
    const door = (app, more = {}) => side.set({ mine: [], waiting: [], door: { id: 'cn_aaaaaaaaaaaaaaaaaaaaaaaa', app, state: 'door', until: new Date(Date.now() + 480_000).toISOString(), address: 'https://mcp.rexdesk.dev', ...more } });
    for (const [app, words] of [['claude', 'Paste this address in Claude'], ['codex', 'Paste this address in Codex'], ['claude-code', 'Paste this in a terminal'], ['other', 'Paste this address in Another app']]) { door(app); await go(); await seen(`page-door-${app}`); await button('Go on').click(); await title(words); await seen(`door-${app}`); }
    const lines = async app => { door(app); await go(); await button('Go on').click(); return box.locator('.oai-put code').allTextContents(); };
    assert.deepEqual((await lines('claude-code')).slice(0, 2), ['claude mcp add --scope user --transport http rex-desk https://mcp.rexdesk.dev', 'claude mcp login rex-desk']);
    door('other'); side.knock(false); await go(); await button('Go on').click(); await title('An unknown app is asking'); await box.getByText('“Notes Helper”. We cannot check that.').waitFor(); await seen('knock-unknown');
    side.set({ waiting: [], door: { ...side.told.door, state: 'off', why: 'five_wrong' } }); await title('The door is closed'); await box.getByText('There were five wrong codes.').waitFor(); await seen('too-many');
    for (const [name, no, words] of [['free-second', { why: 'one_on_free', app: 'claude', computer: 'Home PC' }, 'Your free account has room for one AI'], ['no-second-door', { why: 'door_open', cn: 'cn_x', app: 'codex', computer: 'Laptop' }, 'Another door is open'], ['no-line', { why: 'no_line' }, 'The door did not open']]) {
      side.set({ door: null, waiting: [], mine: [claude()] }); await go(); await button('Connect an AI').click(); await box.locator('[data-app=chatgpt]').click(); await button('Next', box).click(); side.no = no; await button('Yes, open', box).click(); await title(words); await seen(name);
    }
  });

  await t.test('one AI: what it may do, less at once, more only after its lines', async () => {
    side.set({ door: null, mine: [chatgpt(), claude(), other()], waiting: [taskAsk()] }); desk.people(); await go(); await page.locator('.isl-label', { hasText: 'ChatGPT needs you' }).waitFor(); await seen('page-four');
    await button('Show them').click(); await page.getByText('Old Agent').waitFor();
    await button('ChatGPT').click(); await page.getByText('ChatGPT can reach your desk').waitFor(); await seen('conn');
    await page.getByText('What this can and cannot protect').click(); await page.getByText('It can never press yes for you.').waitFor(); await page.getByText('It can never press yes for you.').scrollIntoViewIfNeeded(); await seen('conn-protect');
    await page.getByRole('switch').click({ force: true }); await title('Let ChatGPT do this?'); await seen('conn-read-ask'); assert.equal(side.told.mine[0].rights.project, null); await button('Yes, allow', box).click(); await page.getByText('ChatGPT can then read everything in Rex Notes').waitFor(); await seen('conn-read');
    await button('Change', page).click(); await title('What may ChatGPT do?'); await seen('conn-rights'); await box.getByLabel('App Agent').uncheck(); await button('Save', box).click(); await until(() => side.told.mine[0].agents.length === 1, 'one agent less');
    await button('Change limits').click(); await title('Limits for all your AIs together'); await seen('limits'); const money = box.getByLabel('Money a day'); await money.fill('5'); await box.getByText('A lower limit counts at once.').waitFor(); await button('Save', box).click(); await until(() => side.told.limit.usd === 5, 'the lower limit');
    await button('Change limits').click(); await box.getByLabel('Money a day').fill('20'); await box.getByText('A higher limit waits for your yes.').waitFor(); await seen('limits-more'); await button('Next', box).click(); await title('Raise the limits?'); assert.equal(side.told.limit.usd, 5); await seen('limits-yes'); await button('No', box).click(); await until(() => did('press').at(-1).choice === 'no', 'the no'); assert.equal(side.told.limit.usd, 5);
    await button('Pause').click(); await page.getByText('ChatGPT is paused').waitFor(); await seen('conn-paused'); await button('Go on').click(); await title('Let ChatGPT go on?'); await button('Yes, go on', box).click(); await page.getByText('ChatGPT can reach your desk').waitFor();
    await button('Off').click(); await title('Turn ChatGPT off for good?'); await seen('off-ask'); await button('Turn off', box).click(); await page.getByText('My AIs').waitFor(); assert.equal(await page.locator('[data-ai]').getByText('ChatGPT', { exact: true }).count(), 0);
  });

  await t.test('all off and on, the limit, signed out, another computer, a phone without a yes, no AI that can answer, nothing loads', async () => {
    side.set({ mine: [chatgpt(), claude()], waiting: [] }); await go(); await button('All off').click(); await page.getByRole('heading', { name: 'Your other AIs are off' }).waitFor(); await page.getByText('Only your other AIs are off').waitFor(); await page.getByText("Other people's agents can still talk with App Agent and Code Reviewer.").waitFor(); await seen('page-alloff');
    await button('Turn on again').click(); await title('Turn them all on again?'); assert.equal(side.told.on, false); await button('Turn on again', box).click(); await until(() => side.told.on, 'on again');
    side.set({ limit: { ...side.told.limit, share: 1 } }); await go(); await page.getByText("Today's limit is reached").waitFor(); await seen('page-limit'); side.set({ limit: { ...side.told.limit, share: .31 } });
    desk.state.token = ''; await go(); await page.getByText('Sign in to bring them back').waitFor(); await seen('page-signedout'); desk.state.token = 'made-up';
    const { peers } = desk.app.desk; peers.hear('laptop'); peers.cloudSeen = new Map([['laptop', { node: 'laptop', name: 'Laptop', at: Date.now(), agents: { outsideWaiting: 1 } }]]); await go(); await page.getByText('Something waits for you on Laptop').waitFor(); await seen('page-away'); peers.cloudSeen = new Map();
    side.set({ locked: true, mine: [chatgpt({ log: chatgpt().log.map(({ in: _, out, ...line }) => line) })] }); await go('net?id=cn_0123456789abcdef01234567'); await page.getByText('The texts show only on Home PC.').waitFor(); await seen('conn-locked'); delete side.told.locked;
    side.broken = true; await go(); await page.getByText('Your other AIs did not load').waitFor({ timeout: 15_000 }); await page.getByText("Other people's agents").waitFor(); await seen('page-broken'); side.broken = false;
    side.set({ mine: [] }); for (const agent of desk.app.store.list('net-agent')) desk.app.store.delete('net-agent', agent.agentId); for (const item of desk.app.store.list('net-thread')) desk.app.store.delete('net-thread', item.id);
    const ready = side.told.agents; side.set({ agents: ready.map(agent => ({ ...agent, ready: false, why: 'gemini' })) }); await go(); await page.getByText('You have Gemini.').waitFor(); await seen('no-ai'); side.set({ agents: ready });
  });

  await t.test('Needs you: the words of the other AI stand in quotes, a long text is opened first, one press goes out once', async () => {
    const long = `Add a dark version of the pricing page. ${'Look at every link on it. '.repeat(30)}`, cut = taskAsk(`${long.slice(0, 300)}… and ${long.length - 300} more letters`, { long: true });
    side.whole.set(cut.id, { facts: [cut.facts[0], long, cut.facts[2]] }); side.set({ mine: [chatgpt()], waiting: [cut] }); await go('inbox');
    await page.getByText('ChatGPT has a task for App Agent').first().waitFor(); assert.equal(await page.locator('.yd-tile', { hasText: 'Yes, start' }).count(), 0); await seen('question-long');
    await page.locator('.yd-tile', { hasText: 'Read all of it' }).click(); await page.locator('.yd-tile', { hasText: 'Yes, start' }).waitFor(); assert.equal((await page.locator('.oai-paper blockquote').innerText()).includes(long.trim().slice(-40)), true);
    side.set({ waiting: [taskAsk()] }); await go('inbox'); await page.getByText('ChatGPT has a task for App Agent').first().waitFor(); await seen('question'); await button('Details').click(); await page.getByText('ChatGPT, from chatgpt.com').waitFor(); await seen('question-details');
    const before = did('press').length; await page.locator('.yd-tile', { hasText: 'Yes, start' }).dblclick(); await until(() => !side.told.waiting.length, 'the yes'); await page.getByText('Your desk is clear').waitFor({ timeout: 10_000 }); assert.deepEqual(did('press').slice(before).map(input => input.choice), ['yes']);
    const asks = { 'ask-send': question('marked.send', { cn: '', name: 'Slack' }, ['App Agent wants to send something out.', 'It goes to Telegram.', 'Its chat has read words from Slack.', 'Say yes only if this is what you want.'], { details: ['The new settings page is ready to try. It opens in 0.4 seconds now.'] }),
      'ask-tool': question('tool.allow', { cn: '', name: 'Slack' }, ['Slack changed a tool.', 'It is off until you allow it.', 'New words in a tool are new orders to your agents.'], { details: ['New: delete_message'] }),
      'ask-skip': question('tool.skip', { cn: '', name: 'Slack' }, ['Other people can write in Slack.', 'Skip the question anyway?', 'If you skip it, your agent no longer asks before it sends or changes something after reading Slack.']),
      'ask-answer': question('answer.send', { cn: chatgpt().id, name: 'ChatGPT' }, ['Send this answer of App Agent to ChatGPT?', 'The notes are in D:\\notes\\today.md.', 'Rex Desk held it: it may hold a secret, a key, a path on this computer or a link.'], { details: ['path'] }) };
    const FIRST = { 'ask-send': 'Yes, do it', 'ask-tool': 'Keep it off', 'ask-skip': 'Keep asking', 'ask-answer': 'Yes, send it' };
    for (const [name, ask] of Object.entries(asks)) { side.set({ waiting: [ask] }); await go('inbox'); await page.locator('.oai-paper').waitFor(); assert.equal(await page.locator('.yd-tile').first().locator('b').innerText(), FIRST[name], `${name}: the careful answer is the first`); assert.equal(await page.locator('.yd-tile.yes b').innerText(), FIRST[name], `${name}: and the only one that stands out`); await seen(name); }
    side.set({ waiting: [asks['ask-send']] }); await go('inbox'); await page.getByText('May App Agent send something out?').first().waitFor(); await page.getByText('It goes to Telegram.').waitFor(); assert.match(await page.locator('.oai-paper blockquote').innerText(), /The new settings page is ready to try/); assert.equal(await page.locator('.oai-paper pre').count(), 0);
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
    // The desk takes no tap for half a second after an answer.
    side.look = work(); await page.waitForTimeout(600); await tile('Look again').click(); await tile('Take it in').click(); await until(() => !side.told.waiting.length, 'taken in'); assert.match(await page.locator('.yd-undo').innerText(), /Take it in$/, 'an answer that stays here was sent to nobody'); assert.deepEqual(did('press').slice(before).map(input => input.choice), ['yes', 'yes']);
    side.set({ waiting: [takeAsk({ facts: ['App Agent asks you about the task of ChatGPT.', 'Which of the two dark colours do you want?', 'Nothing was changed.'], details: [] })] }); await go('inbox'); await page.getByText('App Agent has a question about the task of ChatGPT').first().waitFor(); assert.equal(await page.locator('.yd-tile').count(), 1); await tile('I have seen it').waitFor(); assert.equal(await page.locator('.oai-until').count(), 0); await seen('take-in-asks');
    side.set({ waiting: [question('answer.send', { cn: chatgpt().id, name: 'ChatGPT' }, ['Send this answer of App Agent to ChatGPT?', 'The settings page now opens in 0.4 seconds. More: https://example.test/notes', 'It is sent only if you say so.'], { number: 'T482915', details: ['Look again: it may hold a link.', 'https://example.test/notes'] })] }); await go('inbox');
    await page.getByText('Look at it again before you send it.').waitFor(); await page.getByText('The words in quotes are from App Agent.').waitFor(); await page.getByText(/^No answer until \w{3} \d+, \d\d:\d\d [AP]M counts as No\.$/).waitFor(); await page.locator('.oai-warn', { hasText: 'A link' }).waitFor(); await page.locator('.oai-soft b', { hasText: 'https://example.test/notes' }).waitFor(); await seen('ask-answer-task');
    side.set({ waiting: [takeAsk()] }); await go('net?id=cn_0123456789abcdef01234567'); await button('Off').click(); await title('Turn ChatGPT off for good?'); await box.getByText('Work of a task that you have not taken in yet is thrown away.').waitFor(); await seen('off-ask-work'); await button('Pause', box).click();
  });
  assert.deepEqual(errors, []);
});

test('Outside AIs in a small window, in the dark, on a phone and in three languages', { timeout: 900_000 }, async t => {
  const desk = await open(t, 'outside-small'), { side } = desk;
  const all = async (view, prefix) => {
    side.set({ mine: [], waiting: [], door: null, on: true }); await view.go(); await view.page.getByText('Connect an AI').first().waitFor(); await view.seen(`${prefix}-empty`); await view.button('Connect an AI').first().click(); await view.seen(`${prefix}-pick`); await view.box.locator('[data-app=chatgpt]').click(); await view.seen(`${prefix}-rights`);
    side.set({ mine: [chatgpt(), claude(), other()], waiting: [taskAsk()] }); await view.go(); await view.page.locator('[data-ai]').first().waitFor(); await view.seen(`${prefix}-page`);
    await view.go('net?id=cn_0123456789abcdef01234567'); await view.page.getByRole('heading', { name: 'What it may do' }).waitFor(); await view.seen(`${prefix}-conn`); await view.go('inbox'); await view.page.locator('.oai-paper').waitFor(); await view.seen(`${prefix}-question`);
    side.set({ waiting: [takeAsk()] }); await view.go('inbox'); await view.page.locator('.oai-file').first().waitFor(); await view.seen(`${prefix}-take-in`);
    if (prefix !== 'dark') await roomy(view.page, prefix);
  };
  // The code is what is decided about: on a small screen it gets more than any other part, and no line of it is cut off.
  const roomy = async (page, name) => { const [code, all, cut] = await page.evaluate(() => [document.querySelector('.oai-paper').clientHeight, document.querySelector('.yd').clientHeight, [...document.querySelectorAll('.oai-file[open] > pre')].some(node => node.scrollWidth > node.clientWidth + 1)]); assert.ok(code > all * .45, `${name}: ${code} of ${all} px for the code`); assert.equal(cut, false, `${name}: a line of code is cut off`); };
  await t.test('half a screen', async t => { const view = await browser(t, desk, { viewport: { width: 760 + 180, height: 720 } }); await all(view, 'half'); assert.deepEqual(view.errors, []); });
  // Every other picture here is a light one.
  for (const [name, options] of [['dark', {}], ['dark-phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]]) await t.test(name, async t => { const view = await browser(t, desk, { colorScheme: 'dark', ...options }); await all(view, name); assert.equal(await view.page.evaluate(() => document.documentElement.dataset.theme), 'dark'); assert.deepEqual(view.errors, []); });
  for (const lang of ['km', 'ko']) for (const [size, options] of [['wide', {}], ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]]) await t.test(`${lang}, ${size}`, async t => {
    const view = await browser(t, desk, options), { page, go, seen, box } = view, name = `${lang}-${size}`; await page.addInitScript(code => { if (location.protocol !== 'about:') localStorage.setItem('rex-lang', code); }, lang);
    side.set({ mine: [], waiting: [], door: null, on: true }); await go(); await page.locator('.oai-empty').waitFor(); await seen(`${name}-empty`); await page.locator('.oai-empty .ctl.main').click(); await box.locator('[data-app=chatgpt]').click(); await box.locator('.oai-may label').last().click(); await seen(`${name}-rights`);
    side.set({ mine: [chatgpt(), claude(), other()], waiting: [taskAsk()] }); await go(); await page.locator('[data-ai]').first().waitFor(); await seen(`${name}-page`); await go('net?id=cn_0123456789abcdef01234567'); await page.locator('.oai-cols').waitFor(); await seen(`${name}-conn`);
    for (const [what, ask] of [['question', taskAsk()], ['take-in', takeAsk()]]) { side.set({ waiting: [ask] }); await go('inbox'); await page.locator(what === 'question' ? '.oai-paper blockquote' : '.oai-file').first().waitFor(); await seen(`${name}-${what}`); if (what === 'take-in' && size === 'phone') await roomy(page, name); }
    assert.deepEqual(view.errors, []);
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
    assert.ok((await page.locator('.yd-tile.yes').innerText()).includes(no));
    await view.seen(`hidden-${lang}`);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `take-in-hidden-phone-${lang}.png`) });
    assert.deepEqual(view.errors, []);
  });
});
