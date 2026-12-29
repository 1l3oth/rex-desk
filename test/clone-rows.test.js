import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { now, thisComputer } from '../src/store.js';

// Shop Agent just finished (its warm countdown runs) while one clone works, Docs Agent rests while two do, Menu Agent works itself next to its clone,
// Stock Agent asked the person something while its clone works, Video Agent's clone rests too. Rex Agent works as well: 7 at work.
const PEOPLE = [['Shop Agent', 'finished', ['running']], ['Docs Agent', 'finished', ['running', 'running']], ['Menu Agent', 'running', ['running']], ['Stock Agent', 'finished', ['running']], ['Video Agent', 'finished', ['finished']]];
const AT_WORK = 7, CLONES = 6;
const WORDS = {
  en: { one: '1 clone working', two: '2 clones working', asleep: 'Asleep', needs: 'Needs you', ask: 'Stop 6 clones?', of: 'Stop 2 clones of Docs Agent?', kept: 'Their tasks and files are kept. Their chats are removed.', stop: 'Stop all clones' },
  km: { one: 'ក្លូន 1 កំពុងធ្វើការ', two: 'ក្លូន 2 កំពុងធ្វើការ', asleep: 'កំពុងដេក', needs: 'ត្រូវការអ្នក', ask: 'បញ្ឈប់ក្លូន 6 ឬ?', of: 'បញ្ឈប់ក្លូន 2 របស់ Docs Agent ឬ?', kept: 'កិច្ចការ និងឯកសាររបស់ពួកវានៅរក្សាទុក។ ការជជែករបស់ពួកវានឹងត្រូវលុប។', stop: 'បញ្ឈប់ក្លូនទាំងអស់' },
  ko: { one: '분신 1개 작업 중', two: '분신 2개 작업 중', asleep: '잠자는 중', needs: '확인 필요', ask: '분신 6개를 중지할까요?', of: 'Docs Agent의 분신 2개를 중지할까요?', kept: '작업과 파일은 그대로 남아요. 분신들의 채팅은 삭제돼요.', stop: '모든 분신 중지' },
};

async function withDesk(job) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-clone-rows-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  let browser;
  try {
    const { store, desk } = app;
    store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Rex' });
    store.put('task', 'open-task', { id: 'open-task', taskNumber: 4812, title: 'Winter sale', status: 'in_progress', source: 'local', active: true, createdAt: now() }); // a resting clone with no open task is swept away
    const add = (name, state, extra = {}) => {
      const agent = desk.specialists.create({ name, purpose: `${name} for the shop` }), runId = `chat-${agent.id}`;
      store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state, title: name, provider: 'claude', createdAt: now(), updatedAt: now() });
      store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, ...extra }); return agent.id;
    };
    for (const [name, state, clones] of PEOPLE) { const id = add(name, state); clones.forEach((cloneState, i) => add(`${name} ${i + 2}`, cloneState, { shadowOf: id, shadowTask: 'open-task' })); }
    const chat = name => store.list('specialist').find(agent => agent.name === name).runId;
    store.put('run', chat('Shop Agent'), { ...store.get('run', chat('Shop Agent')), lastTokens: { cacheTtl: 3600, at: now() } });
    store.put('interaction', 'stock-ask', { id: 'stock-ask', runId: chat('Stock Agent'), kind: 'question', title: 'Order more?', state: 'pending', createdAt: now() });
    store.put('run', 'main-run', { id: 'main-run', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'running', createdAt: now(), taskIds: [] });
    browser = await chromium.launch();
    const open = async (lang, phone, view = '', saved = {}) => {
      const context = await browser.newContext({ ...(phone ? devices['Pixel 7'] : { viewport: { width: 1280, height: 900 } }), locale: 'en-US', serviceWorkers: 'block' });
      await context.addInitScript(({ lang, phone, saved }) => { for (const [key, value] of Object.entries({ 'rex-desk-open': '["team-none"]', ...saved })) localStorage.setItem(key, value); localStorage.setItem('rex-lang', lang); localStorage.setItem('rex-install-guide-seen', '1'); if (!phone) window.__REX_SHELL = 'windows'; }, { lang, phone, saved });
      const page = await context.newPage(); await page.goto(`http://127.0.0.1:${app.server.address().port}/?lang=${lang}#/chat${view && `/${chat(view)}`}`);
      await page.locator(phone ? '.m-row' : '.rail .item').filter({ hasText: 'Shop Agent' }).first().waitFor({ timeout: 30000 });
      return page;
    };
    await job({ store, desk, open });
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  }
}
const line = (page, phone, name) => page.locator(phone ? '.m-row' : '.rail .item').filter({ hasText: name }).first().locator(phone ? '.m-sub' : '.sub').innerText();

const clonesLeft = store => store.list('specialist').filter(agent => agent.shadowOf).length;

test('a resting agent\'s row says only how many of its clones work; one that waits for the person says that first', { timeout: 240000 }, () => withDesk(async ({ open }) => {
  for (const [lang, words] of Object.entries(WORDS)) for (const phone of [false, true]) {
    const page = await open(lang, phone), where = `${lang} ${phone ? 'phone' : 'computer'}`;
    await page.waitForTimeout(1500); // the warm countdown writes over a row once a second
    const shop = await line(page, phone, 'Shop Agent'), docs = await line(page, phone, 'Docs Agent'), stock = await line(page, phone, 'Stock Agent'), video = await line(page, phone, 'Video Agent');
    assert.ok(shop.startsWith(words.one), `${where}: one clone, just finished: ${shop}`);
    assert.ok(docs.startsWith(words.two), `${where}: two clones: ${docs}`);
    assert.ok(!`${shop}${docs}`.includes(words.asleep), `${where}: not asleep as well`);
    assert.ok(stock.startsWith(words.needs) && stock.includes(words.one), `${where}: needs the person first: ${stock}`);
    assert.ok(!(await line(page, phone, 'Menu Agent')).includes(words.one), `${where}: an agent at work says its own work`);
    assert.ok(video.startsWith(words.asleep) && !video.includes(words.one), `${where}: a clone at rest is not counted: ${video}`);
    await page.context().close();
  }
}));

test('the Working filter counts what the top of the window counts, and shows an agent whose clone works', { timeout: 240000 }, () => withDesk(async ({ open }) => {
  for (const lang of Object.keys(WORDS)) for (const phone of [false, true]) {
    const page = await open(lang, phone), where = `${lang} ${phone ? 'phone' : 'computer'}`, rows = page.locator(phone ? '.m-row' : '.rail .drag-row');
    if (!phone) { assert.match(await page.locator('.win-working').innerText(), new RegExp(`(^|\\D)${AT_WORK}(\\D|$)`), `${where}: the top`); await page.locator('.rail-round').first().click(); }
    const chip = page.locator(phone ? '.m-head .state-chip' : '.rail-top .state-chip').first();
    assert.equal(await chip.locator('span').innerText(), String(AT_WORK), `${where}: the filter`);
    await chip.click();
    const names = []; for (const name of [...PEOPLE.map(([name]) => name), ...(phone ? ['Rex Agent'] : [])]) if (await rows.filter({ hasText: name }).first().isVisible()) names.push(name);
    assert.deepEqual(names, ['Shop Agent', 'Docs Agent', 'Menu Agent', 'Stock Agent', ...(phone ? ['Rex Agent'] : [])], where);
    const faces = page.locator(phone ? '.m-chats .mini' : '.rail .drag-row .mini'); let shown = 0; for (const face of await faces.all()) if (await face.isVisible()) shown++;
    assert.equal(shown, 5, `${where}: no clone face is left without its agent`);
    await page.context().close();
  }
}));

// The list on a computer counts down with Undo instead of asking (sidebar-desks.test.js).
const PLACES = {
  'the phone list': { phone: true, bar: '.m-chats .cl-stopall', left: 0 },
  'an agent\'s chat': { view: 'Docs Agent', bar: '.sc-panel', left: CLONES - 2 },
};
for (const [place, { phone = false, view = '', bar, left }] of Object.entries(PLACES)) test(`Stop all clones asks first in ${place}, and a double press does not get through`, { timeout: 240000 }, () => withDesk(async ({ store, open }) => {
  for (const [lang, words] of Object.entries(WORDS)) {
    const page = await open(lang, phone, view), button = page.locator(bar).getByRole('button', { name: words.stop, exact: true }), box = page.locator('.dialog.confirm'), yes = box.locator('[data-confirm="yes"]');
    await button.waitFor(); await page.waitForTimeout(1000);
    if (phone) { const at = await button.boundingBox(), x = at.x + at.width / 2, y = at.y + at.height / 2; await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y); } else await button.dblclick();
    await page.waitForTimeout(300);
    assert.equal(await box.locator('.confirm-text').innerText(), view ? words.of : words.ask, `${lang}: the question is open`);
    assert.equal(await box.locator('.confirm-more').innerText(), words.kept, lang); assert.equal(await yes.innerText(), words.stop, lang);
    assert.equal(clonesLeft(store), CLONES, `${lang}: a double press stops nothing`);
    await page.waitForTimeout(700);
    if (phone) await box.locator('[data-confirm="no"]').tap(); else await page.keyboard.press('Escape');
    await box.waitFor({ state: 'detached' }); assert.equal(clonesLeft(store), CLONES, `${lang}: Cancel keeps them`);
    // The same with fast presses that land on Yes, and with a double Enter.
    await button.evaluate(node => { node.click(); document.querySelector('.confirm [data-confirm="yes"]').click(); });
    await page.waitForTimeout(800); assert.ok(await box.isVisible(), `${lang}: a fast press on Yes does not count`);
    await page.keyboard.press('Escape'); await button.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await page.waitForTimeout(800); assert.ok(await box.isVisible(), `${lang}: a double Enter does not count`); assert.equal(clonesLeft(store), CLONES, lang);
    if (lang !== 'ko') { await page.context().close(); continue; }
    if (phone) await yes.tap(); else await page.keyboard.press('Enter');
    await page.locator(bar).waitFor({ state: 'detached', timeout: 20000 });
    assert.equal(clonesLeft(store), left, 'the second press stops them');
    assert.equal(store.list('specialist').filter(agent => PEOPLE.some(([name]) => name === agent.name)).length, PEOPLE.length, 'the agents stay');
    assert.ok((await line(page, phone, 'Docs Agent')).startsWith(words.asleep), 'the row is asleep again');
  }
}));

test('when no clone works the line with Stop all clones is gone, and a resting clone is closed in its agent\'s chat or in its own', { timeout: 240000 }, () => withDesk(async ({ store, desk, open }) => {
  const rest = () => { for (const clone of store.list('specialist').filter(agent => agent.shadowOf)) desk.patchRun(clone.runId, { state: 'finished' }); }, bar = phone => phone ? '.m-chats .cl-stopall' : '.rail-clones';
  for (const phone of [false, true]) { const page = await open('en', phone), where = phone ? 'phone' : 'computer'; await page.locator(bar(phone)).getByRole('button', { name: 'Stop all clones' }).waitFor(); const loud = await page.locator(bar(phone)).evaluate(node => node.querySelector('button').className.includes('danger')); assert.equal(loud, false, `${where}: a quiet button`); await page.context().close(); }
  rest(); let left = CLONES;
  const closed = async (page, where) => { left--; for (const until = Date.now() + 20000; clonesLeft(store) > left && Date.now() < until;) await page.waitForTimeout(100); assert.equal(clonesLeft(store), left, `${where}: ${await page.evaluate(() => document.querySelector('.toast, [role=status]')?.innerText || '')}`); };
  for (const phone of [false, true]) {
    const where = phone ? 'phone' : 'computer', list = await open('en', phone); await list.locator(bar(phone)).waitFor({ state: 'detached', timeout: 20000 }); assert.equal(clonesLeft(store), left, `${where}: they are still there`); await list.context().close();
    const press = one => phone ? one.tap() : one.click(), page = await open('en', phone, phone ? '' : 'Docs Agent'); if (phone) await page.locator('.m-row').filter({ hasText: 'Stock Agent' }).first().tap();
    await press(page.locator('.sc-panel .sc-row').first().getByRole('button', { name: 'Kill' })); await closed(page, `${where}: closed above its agent's chat`); await page.context().close();
    const own = await open('en', phone, phone ? '' : 'Menu Agent 2'); if (phone) await tree(own, true, 'Shop Agent').locator('.cl-line').first().tap(); await press(own.locator('.head-more')); await press(own.getByText('Kill clone', { exact: true })); await own.waitForTimeout(900); await press(own.locator('.dialog.confirm [data-confirm="yes"]'));
    await closed(own, `${where}: closed in its own chat`); await own.context().close(); rest();
  }
}));

// Docs Agent's two clones: one works on a task with a long name, the other waits for the person. Video Agent's clone has no task, Shop Agent's was stopped.
const LONG = 'Check every link on the help pages and write down the ones that no longer open anywhere';
const LINE_WORDS = { en: ['Clone', 'Needs you'], km: ['ក្លូន', 'ត្រូវការអ្នក'], ko: ['분신', '확인 필요'] };
function setLines(store) {
  store.put('task', 'long-task', { ...store.get('task', 'open-task'), id: 'long-task', taskNumber: 4813, title: LONG });
  const change = (name, extra) => { const clone = store.list('specialist').find(agent => agent.name === name); store.put('specialist', clone.id, { ...clone, ...extra }); return clone.runId; };
  change('Docs Agent 2', { shadowTask: 'long-task' });
  store.put('interaction', 'clone-ask', { id: 'clone-ask', runId: change('Docs Agent 3', {}), kind: 'question', title: 'Which one?', state: 'pending', createdAt: now() });
  const stoppedRun = change('Shop Agent 2', {}); store.put('run', stoppedRun, { ...store.get('run', stoppedRun), state: 'interrupted', stuckStopped: true });
}
const tree = (page, phone, name) => page.locator(phone ? '.m-chats .cl-tree' : '.rail .drag-row .cl-tree').filter({ hasText: name });

test('each clone has one line with its task and state, and a press opens that clone', { timeout: 240000 }, () => withDesk(async ({ store, open }) => {
  setLines(store);
  for (const [lang, [clone, needs]] of Object.entries(LINE_WORDS)) for (const phone of [false, true]) {
    const page = await open(lang, phone), where = `${lang} ${phone ? 'phone' : 'computer'}`, docs = tree(page, phone, 'Docs Agent').locator('.cl-line');
    assert.equal(await docs.count(), 2, `${where}: a line per clone`);
    const works = docs.filter({ hasText: LONG }), waits = docs.filter({ hasText: 'Winter sale' });
    assert.deepEqual((await works.innerText()).split(/\s*\n\s*/), phone ? [clone, LONG] : [LONG], where);
    assert.deepEqual((await waits.innerText()).split(/\s*\n\s*/), phone ? [clone, 'Winter sale', needs] : ['Winter sale', needs], where);
    assert.equal(await works.locator('.mini.on').count(), 1, `${where}: the ring turns while it works`);
    assert.equal(await waits.locator('.mini.on').count(), 0, `${where}: no turning ring while it waits`);
    const box = await works.boundingBox(), cut = await works.locator('.cl-task').evaluate(node => ({ cut: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1, dots: getComputedStyle(node).textOverflow }));
    assert.ok(phone ? box.height >= 44 && box.height < 50 : box.height < 44, `${where}: one line, two at most on a computer, ${box.height} px high`); assert.deepEqual(cut, { cut: true, dots: 'ellipsis' }, where);
    const list = await page.locator(phone ? '.m-chats' : '.rail').boundingBox(); assert.ok(box.x + box.width <= list.x + list.width + 1, `${where}: inside the list`);
    const stoppedLine = tree(page, phone, 'Shop Agent').locator('.cl-line');
    assert.equal(await stoppedLine.locator('.mini.on, .mini.ask').count(), 0, `${where}: a stopped clone does not turn`);
    if (lang === 'en') {
      await (phone ? works.tap() : works.click());
      const id = store.list('specialist').find(agent => agent.name === 'Docs Agent 2').runId;
      await page.waitForFunction(id => location.hash.includes(id), id); await page.locator('#prompt, .composer textarea').first().waitFor({ state: 'visible' });
      if (!phone) assert.equal(await docs.filter({ hasText: LONG }).getAttribute('aria-current'), 'page', 'the open clone is marked');
    }
    await page.context().close();
  }
}));

test('an agent whose clone works is awake, one without a working clone sleeps', { timeout: 120000 }, () => withDesk(async ({ open }) => {
  for (const phone of [false, true]) {
    const page = await open('en', phone), row = name => tree(page, phone, name).locator(phone ? '.m-row' : '.item'), where = phone ? 'phone' : 'computer';
    for (const name of ['Shop Agent', 'Docs Agent']) { assert.equal(await row(name).locator('.sdot').count(), 0, `${where}: ${name} has no dot`); assert.equal(await row(name).evaluate(node => node.classList.contains('is-asleep')), false, `${where}: ${name} is awake`); }
    assert.equal(await row('Video Agent').locator('.sdot').count(), 1, where); if (!phone) assert.ok(await row('Video Agent').evaluate(node => node.classList.contains('is-asleep')), 'its clone rests, so it sleeps');
    await page.context().close();
  }
}));

test('the filter buttons sit under the filter icon, above Stop all clones', { timeout: 120000 }, () => withDesk(async ({ open }) => {
  const page = await open('en', false), filter = page.locator('.rail-round').first(); await filter.click();
  const top = async selector => (await page.locator(selector).boundingBox()).y;
  assert.ok(await top('.rail-top .rail-states') < await top('.rail-clones')); assert.ok(await top('.rail-top .rail-states') > (await filter.boundingBox()).y);
}));

test('Needs you counts a clone that waits and shows its agent', { timeout: 120000 }, () => withDesk(async ({ store, open }) => {
  setLines(store);
  for (const phone of [false, true]) {
    const page = await open('en', phone), where = phone ? 'phone' : 'computer'; if (!phone) await page.locator('.rail-round').first().click();
    const chip = page.locator(phone ? '.m-head .state-chip' : '.rail-top .state-chip').nth(1);
    assert.equal(await chip.locator('span').innerText(), '2', `${where}: Stock Agent and Docs Agent's clone`); await chip.click();
    const names = []; for (const [name] of PEOPLE) if (await page.locator(phone ? '.m-row' : '.rail .drag-row').filter({ hasText: name }).first().isVisible()) names.push(name);
    assert.deepEqual(names, ['Docs Agent', 'Stock Agent'], where);
    await page.context().close();
  }
}));

test('the last Stop all clones button is red in the Water Festival look too', { timeout: 120000 }, () => withDesk(async ({ open }) => {
  for (const theme of ['dark', 'light']) {
    const page = await open('en', false, 'Docs Agent', { 'rex-desk-skin': 'waterfest', 'rex-desk-theme': theme, 'rex-theme': theme });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.skin), 'waterfest');
    await page.locator('.sc-panel').getByRole('button', { name: 'Stop all clones', exact: true }).click();
    const look = await page.locator('.confirm [data-confirm="yes"]').evaluate(node => { const style = getComputedStyle(node); return [style.backgroundColor, style.backgroundImage, style.color]; });
    assert.deepEqual(look, ['rgb(207, 34, 46)', 'none', 'rgb(255, 255, 255)'], theme);
    await page.context().close();
  }
}));

// Seven clones, one per state the list can show. Docs Agent and Menu Agent rest, Shop Agent works, Video Agent was stopped itself.
const STATE_WORDS = { en: { waiting: 'Needs you', stopped: 'Stopped', done: 'Done', rest: 'Asleep', away: 'Offline', none: 'No task', box: '7 clones', works: 'Clones at work', ask: 'Stop 7 clones?' }, km: { waiting: 'ត្រូវការអ្នក', stopped: 'បានបញ្ឈប់', done: 'រួចរាល់', rest: 'កំពុងដេក', away: 'ក្រៅបណ្ដាញ', none: 'គ្មានកិច្ចការ', box: 'ក្លូន 7', works: 'ក្លូនកំពុងធ្វើការ', ask: 'បញ្ឈប់ក្លូន 7 ឬ?' }, ko: { waiting: '확인 필요', stopped: '중지됨', done: '완료', rest: '잠자는 중', away: '오프라인', none: '작업 없음', box: '분신 7개', works: '분신 작업 중', ask: '분신 7개를 중지할까요?' } };
function setStates(store, desk) {
  desk.shadow.sweepNow = async () => ({}); // a clone that kept work stays after its task is done; here every done one does
  for (const agent of store.list('specialist')) if (agent.shadowOf || ['Menu Agent 2', 'Stock Agent'].includes(agent.name)) { store.delete('run', agent.runId); store.delete('specialist', agent.id); }
  const agentId = name => store.list('specialist').find(agent => agent.name === name && !agent.shadowOf).id; // a clone has the name of its agent
  const run = (name, extra) => { const { runId } = store.get('specialist', agentId(name)); store.put('run', runId, { ...store.get('run', runId), ...extra }); return runId; };
  store.put('run', 'main-run', { ...store.get('run', 'main-run'), state: 'finished' });
  run('Shop Agent', { state: 'running' }); run('Menu Agent', { state: 'finished' }); run('Video Agent', { state: 'interrupted', stuckStopped: true });
  let n = 0;
  const clone = (parent, title, runState, { task = {}, more = {}, ask = false, node = '' } = {}) => {
    const id = `clone-${++n}`, runId = `run-${id}`; if (title) store.put('task', `task-${n}`, { ...store.get('task', 'open-task'), id: `task-${n}`, taskNumber: 5000 + n, title, ...task });
    store.put('run', runId, { id: runId, role: 'specialist', specialistId: id, state: runState, title: parent, provider: 'claude', createdAt: now(), updatedAt: now(), ...more });
    store.put('specialist', id, { ...store.get('specialist', agentId(parent)), id, slug: id, shadowOf: agentId(parent), shadowTask: title ? `task-${n}` : '', runId, ...(node ? { node } : {}) });
    if (ask) store.put('interaction', `ask-${id}`, { id: `ask-${id}`, runId, kind: 'question', title: 'Which one?', state: 'pending', createdAt: now() });
  };
  clone('Docs Agent', 'Works', 'running'); clone('Docs Agent', 'Waits', 'finished', { ask: true }); clone('Docs Agent', 'Is done', 'finished', { task: { status: 'done' } });
  clone('Docs Agent', 'Was stopped', 'interrupted', { more: { stuckStopped: true } }); clone('Docs Agent', '', 'running');
  clone('Shop Agent', 'Rests', 'finished'); clone('Shop Agent', 'Is elsewhere', 'finished', { node: 'another-computer' });
}
const shownLines = (page, phone) => page.evaluate(phone => [...document.querySelectorAll(phone ? '.m-chats .cl-line' : '.rail .drag-row .cl-line')].filter(line => line.getClientRects().length).map(line => [line.querySelector('.cl-task').textContent, line.querySelector('.cl-needs, .cl-rest')?.textContent || '', line.querySelector('.mini.on') ? 'ring' : '']), phone);

test('every clone line says its state, the phone box and the question count every line, and the computer has no second number', { timeout: 240000 }, () => withDesk(async ({ store, desk, open }) => {
  setStates(store, desk);
  for (const [lang, words] of Object.entries(STATE_WORDS)) for (const phone of [false, true]) {
    const page = await open(lang, phone), where = `${lang} ${phone ? 'phone' : 'computer'}`, lines = await shownLines(page, phone);
    assert.deepEqual(Object.fromEntries(lines.map(([task, ...state]) => [task, state])), { Works: ['', 'ring'], Waits: [words.waiting, ''], 'Is done': [words.done, ''], 'Was stopped': [words.stopped, ''], [words.none]: ['', 'ring'], Rests: [words.rest, ''], 'Is elsewhere': [words.away, ''] }, where);
    const bar = page.locator(phone ? '.m-chats .cl-stopall' : '.rail-clones'), says = await bar.locator('span').first().innerText();
    if (phone) { assert.equal(says, words.box, where); await bar.getByRole('button').click(); assert.equal(await page.locator('.confirm-text').innerText(), words.ask, where); } else assert.equal(says, words.works, `${where}: no number, the desks say how many`);
    await page.context().close();
  }
  await desk.shadow.stopAll(); const asked = store.list('peercmd').filter(item => item.input?.op === 'stopAll').length;
  assert.equal(7 - clonesLeft(store) + asked, 7, 'six stop here and the other computer is asked for its one');
}));

test('a state filter shows only the rows in that state, as many as its number', { timeout: 240000 }, () => withDesk(async ({ store, desk, open }) => {
  setStates(store, desk);
  const WANT = [['working', 3, { 'Docs Agent': ['Works', 'No task'], 'Shop Agent': [] }, ['Shop Agent']], ['waiting', 1, { 'Docs Agent': ['Waits'] }, []], ['stopped', 2, { 'Docs Agent': ['Was stopped'], 'Video Agent': [] }, ['Video Agent']]];
  for (const phone of [false, true]) {
    const page = await open('en', phone); if (!phone) await page.locator('.rail-round').first().click();
    const chips = page.locator(phone ? '.m-head .state-chip' : '.rail-top .state-chip:not(:nth-child(3))'); // the third one of a computer is Asleep
    for (const [i, [state, count, rows, own]] of WANT.entries()) {
      const where = `${phone ? 'phone' : 'computer'} ${state}`; await chips.nth(i).click();
      const shown = await page.evaluate(phone => Object.fromEntries([...document.querySelectorAll(phone ? '.m-row[data-open=specialist]' : '.rail .drag-row[data-drag-kind=agents] .item')].filter(row => row.getClientRects().length).map(row => [(row.querySelector('.m-top b')?.textContent || row.querySelector('.name').firstChild.textContent), [...(row.closest('.cl-tree')?.querySelectorAll('.cl-line .cl-task') || [])].map(task => task.textContent)])), phone);
      assert.deepEqual(shown, rows, where);
      assert.equal(await chips.nth(i).locator('span').innerText(), String(count), where);
      assert.equal(Object.values(shown).flat().length + own.length, count, `${where}: the number is the rows that match`);
      await chips.nth(i).click();
    }
    await page.context().close();
  }
}));

test('the pin never covers the end of a long agent name', { timeout: 120000 }, () => withDesk(async ({ store, open }) => {
  const docs = store.list('specialist').find(agent => agent.name === 'Docs Agent'); store.put('specialist', docs.id, { ...docs, name: 'Docs Agent for the help pages of both' });
  const page = await open('en', false), row = page.locator('.drag-row').filter({ hasText: 'Docs Agent for' }); await row.locator('.item').hover();
  const [name, pin] = [await row.locator('.item .name').boundingBox(), await row.locator('.pin-btn').boundingBox()];
  assert.ok(name.x + name.width <= pin.x + 1, `name ends at ${name.x + name.width}, pin starts at ${pin.x}`);
}));
