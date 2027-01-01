import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const SIZES = { desktop: { viewport: { width: 1280, height: 800 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };
const shots = process.env.CHAT_HEAD_SHOTS || '';

async function desk() {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-chat-head-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  // The AI programs and accounts of the computer the test runs on stay out of it.
  const home = path.join(dir, 'home');
  Object.assign(app.desk.agents, { roots: { home, appData: home }, found: () => false, run: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }) });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, method, data) => fetch(`${base}/api${url}`, { method, headers: { 'x-rex-desk': '1', 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
  const projects = path.join(dir, 'projects'); mkdirSync(path.join(projects, 'shop', '.git'), { recursive: true });
  writeFileSync(path.join(projects, 'shop', 'package.json'), JSON.stringify({ name: 'shop', dependencies: { react: '1' } }));
  app.desk.memory.scan({ roots: [projects] });
  const book = await call('/playbook?project=shop&kind=feature', 'GET');
  if (book.steps?.length !== 7) { await app.close?.(); throw new Error(`the feature playbook has ${book.steps?.length} steps`); }
  const at = new Date().toISOString();
  app.store.put('run', 'dev-chat', { id: 'dev-chat', role: 'coordinator', computer: thisComputer(), title: 'Shop Developer', provider: 'claude', state: 'running', createdAt: at, taskIds: [] });
  app.desk.setActivity('dev-chat', 'Writing', 'Edit');
  app.store.put('specialist', 'dev', { id: 'dev', kind: 'project', name: 'Shop Developer', slug: 'shop-developer', projectSlug: 'shop', purpose: 'Builds the shop.', provider: 'claude', runId: 'dev-chat', createdAt: at, updatedAt: at });
  app.store.put('task', 'local:t1', { id: 'local:t1', local: true, active: true, source: 'local', title: 'Checkout page', status: 'in_progress', projectSlug: 'shop', playbook: 'feature', step: book.steps[2].id, stepRound: 1, chatWork: { agentId: 'dev', at }, createdAt: at, updatedAt: at });
  app.store.event('dev-chat', 'message', { role: 'user', text: 'Build the checkout page.' }, true);
  const tools = [['Grep', { pattern: 'cart' }], ['Read', { file_path: 'src/cart.js' }], ['Edit', { file_path: 'src/checkout.js' }], ['Bash', { command: 'npm test', description: 'Run the tests' }], ['Grep', { pattern: 'total' }], ['Edit', { file_path: 'src/total.js' }]];
  for (const [index, [tool, input]] of tools.entries()) app.store.event('dev-chat', 'agent-tool', { id: `tool-${index}`, tool, input }, true);
  for (let index = 0; index < 40; index++) app.store.event('dev-chat', 'agent-text', { text: `Reply ${index}: a long enough line so the feed scrolls well past the height of the window on every size.` }, true);
  return { app, base, dir, memory };
}

test('every chat gets the floating head: activity badge, plan bar with the last steps on hover, Stop while working, only the name pill and "...", and the grouped menu', async () => {
  const { app, base, dir, memory } = await desk();
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch();
  const failed = [];
  try {
    for (const [device, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
      const label = `${device} ${theme}`;
      const context = await browser.newContext({ ...size, serviceWorkers: 'block', locale: 'en-US' });
      await context.addInitScript(theme => { if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1'); localStorage.clear(); localStorage.setItem('rex-desk-theme', theme); }, theme);
      const page = await context.newPage();
      await page.goto(`${base}/#/chat/dev-chat`);
      await page.locator('.chat-head').waitFor({ timeout: 15000 });
      await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Reply 39'), null, { timeout: 15000 });
      await page.locator('.ch-plan-label').waitFor({ timeout: 10000 }).catch(() => {});
      const seen = await page.evaluate(() => {
        const head = document.querySelector('.float-top').getBoundingClientRect(), feed = document.querySelector('#feed').getBoundingClientRect(), more = document.querySelector('.head-more').getBoundingClientRect();
        return { badge: document.querySelector('.ch-badge')?.dataset.kind, plan: document.querySelector('.ch-plan-label')?.textContent, segs: document.querySelectorAll('.ch-segs i').length, done: document.querySelectorAll('.ch-segs i.done').length,
          stop: !!document.querySelector('.ch-stop'), side: !document.querySelector('.chat-head [data-pane], .chat-head .ch-extra') && document.querySelectorAll('.ch-actions > *').length === 1, name: document.querySelector('.ch-name')?.textContent,
          under: feed.top <= head.top + 1, moreIn: more.right <= innerWidth && more.left >= 0, column: document.querySelector('#feed-inner').getBoundingClientRect().width };
      });
      if (seen.badge !== 'edit') failed.push(`${label}: badge is ${seen.badge}, not edit`);
      if (seen.plan !== '3 of 7' || seen.segs !== 7 || seen.done !== 2) failed.push(`${label}: plan bar ${JSON.stringify(seen)}`);
      if (!seen.stop) failed.push(`${label}: no Stop while the agent works`);
      if (!seen.side) failed.push(`${label}: the head shows more than the name pill and "..."`);
      if (seen.name !== 'Shop Developer') failed.push(`${label}: name ${seen.name}`);
      if (!seen.under) failed.push(`${label}: the messages do not scroll under the head`);
      if (!seen.moreIn) failed.push(`${label}: the "..." button is off screen`);
      if (device === 'desktop' && seen.column > 761) failed.push(`${label}: the message column is ${seen.column}px wide, not one centered column`);
      if (shots) await page.screenshot({ path: path.join(shots, `${device}-${theme}-head.png`) });

      if (device === 'desktop') await page.locator('.ch-plan').hover(); else await page.locator('.ch-plan').tap();
      await page.locator('.ch-trail').waitFor({ timeout: 2000 }).catch(() => {});
      const trail = await page.locator('.ch-trail .ch-step').count();
      if (trail !== 5) failed.push(`${label}: the trail shows ${trail} steps, not 5`);
      const now = await page.locator('.ch-trail-text').textContent().catch(() => '');
      if (!/total\.js/.test(now)) failed.push(`${label}: the trail does not name the newest step: ${now}`);
      if (shots) await page.screenshot({ path: path.join(shots, `${device}-${theme}-trail.png`) });

      if (device === 'desktop') { await page.mouse.move(5, 400); await page.locator('.head-more').hover(); await page.waitForTimeout(450); } else { await page.locator('.head-more').tap(); await page.waitForTimeout(250); }
      const menu = await page.evaluate(() => ({ groups: [...document.querySelectorAll('.ch-group-title')].map(item => item.textContent), items: [...document.querySelectorAll('.ch-item span:not(.ch-check)')].map(item => item.textContent) }));
      if (menu.groups.join() !== 'Chat,Window,Voice') failed.push(`${label}: menu groups ${menu.groups}`);
      for (const want of ['Hand off', 'Add someone', 'Side panel', ...(device === 'desktop' ? ['Open in its own window'] : []), 'Read aloud', 'Voice mode']) if (!menu.items.includes(want)) failed.push(`${label}: menu has no ${want} (${menu.items})`);
      if (shots) await page.screenshot({ path: path.join(shots, `${device}-${theme}-menu.png`) });
      if (device === 'desktop') {
        await page.locator('.ch-item[data-item="voice-mode"]').hover(); await page.waitForTimeout(300);
        if (!await page.locator('.ch-menu').isVisible()) failed.push(`${label}: the menu closes while the pointer moves into it`);
        await page.locator('.ch-item[data-item="voice-mode"]').focus(); await page.keyboard.press('Escape');
        if (await page.locator('.ch-menu').count()) failed.push(`${label}: Escape does not close the menu`);
        if (!await page.locator('.head-more:focus').count()) failed.push(`${label}: Escape does not give focus back to the "..." button`);
        await page.evaluate(() => document.activeElement?.blur());
      } else { await page.locator('.head-more').tap(); if (await page.locator('.ch-menu').count()) failed.push(`${label}: a second tap does not close the menu`); }

      await page.mouse.move(640, 400);
      await page.evaluate(() => { const feed = document.querySelector('#feed'); feed.scrollTop = feed.scrollHeight; });
      await page.waitForTimeout(150);
      await page.evaluate(() => { const feed = document.querySelector('#feed'); feed.dispatchEvent(new WheelEvent('wheel', { deltaY: -400 })); feed.scrollTop -= 400; });
      await page.waitForTimeout(300);
      if (!await page.locator('.stage-main.float.head-away').count()) failed.push(`${label}: the head stays while scrolling up`);
      await page.evaluate(() => { const feed = document.querySelector('#feed'); feed.dispatchEvent(new WheelEvent('wheel', { deltaY: 200 })); feed.scrollTop += 200; });
      await page.waitForTimeout(300);
      if (await page.locator('.stage-main.float.head-away').count()) failed.push(`${label}: the head does not come back on the way down`);
      await page.evaluate(() => { const feed = document.querySelector('#feed'); feed.scrollTop = feed.scrollHeight; });
      await page.waitForTimeout(1200);
      await page.evaluate(() => { const feed = document.querySelector('#feed'); feed.scrollTop -= 400; });
      await page.waitForTimeout(300);
      if (await page.locator('.stage-main.float.head-away').count()) failed.push(`${label}: the head hides on a scroll the person did not make (a reload going back to the reading place)`);
      await context.close();
    }
    const own = await browser.newContext({ viewport: { width: 430, height: 780 }, serviceWorkers: 'block', locale: 'en-US' });
    await own.addInitScript(() => { window.__REX_SHELL = 'windows'; window.__asked = []; window.open = url => { window.__asked.push(String(url)); return null; }; });
    const alone = await own.newPage();
    await alone.goto(`${base}/?embed=1&detached=1#/chat/dev-chat`);
    await alone.locator('.chat-head').waitFor({ timeout: 15000 });
    await alone.waitForTimeout(600);
    const bar = await alone.evaluate(() => ({ strip: document.querySelectorAll('.dt-bar, .win-bar').length, heads: document.querySelectorAll('.chat-head').length, stop: !!document.querySelector('.ch-stop'), headTop: document.querySelector('.float-top').getBoundingClientRect().top }));
    if (bar.strip || bar.heads !== 1 || !bar.stop || bar.headTop > 1) failed.push(`own window: a title bar strip, or the head does not float at the top ${JSON.stringify(bar)}`);
    // The empty head and the name drag the window once the mouse moves; a plain press does not (a click opens the profile,
    // a double click zooms the window: a move started on the press takes both away on macOS and Linux).
    const grow = await alone.locator('.ch-grow').boundingBox();
    const dragGrow = async page => { await page.mouse.move(grow.x + grow.width / 2, grow.y + grow.height / 2); await page.mouse.down(); await page.mouse.move(grow.x + grow.width / 2 + 30, grow.y + 20, { steps: 4 }); await page.mouse.up(); };
    await alone.mouse.move(grow.x + grow.width / 2, grow.y + grow.height / 2); await alone.mouse.down(); await alone.mouse.up();
    if (await alone.evaluate(() => window.__asked.some(url => url.endsWith('/drag')))) failed.push('own window: a plain press on the head starts a move, so a double click cannot zoom');
    await alone.mouse.dblclick(grow.x + grow.width / 2, grow.y + grow.height / 2);
    if (!await alone.evaluate(() => window.__asked.some(url => url.endsWith('/maximize')))) failed.push('own window: a double click on the head does not zoom the window');
    await dragGrow(alone);
    const name = await alone.locator('.ch-name').boundingBox();
    await alone.mouse.move(name.x + 4, name.y + name.height / 2); await alone.mouse.down(); await alone.mouse.move(name.x + 40, name.y + 20, { steps: 4 }); await alone.mouse.up();
    const drags = await alone.evaluate(() => window.__asked.filter(url => url.endsWith('/drag')).length);
    if (drags !== 2) failed.push(`own window: dragging the head asked the window to move ${drags} times, not 2`);
    const hidden = await alone.locator('.ch-win').evaluate(element => getComputedStyle(element).opacity);
    if (hidden !== '0') failed.push(`own window: the window buttons show before the mouse comes near (${hidden})`);
    await alone.locator('.head-more').click(); await alone.waitForTimeout(250);
    if (await alone.locator('.ch-item[data-item="window"]').count()) failed.push('own window: the menu still offers Open in its own window');
    if (!await alone.locator('.ch-item[data-item="main-window"]').count()) failed.push('own window: the menu has no Back to main window');
    if (!await alone.locator('.ch-row[data-item="solid"] input[type=range]').count()) failed.push('own window: the see-through slider is not in the menu');

    if (shots) await alone.screenshot({ path: path.join(shots, 'detached-menu.png') });
    if (!await alone.evaluate(() => document.documentElement.classList.contains('side-off'))) failed.push('own window: the side panel is open when the window opens');
    await alone.mouse.move(426, 8); await alone.waitForTimeout(300);
    if (await alone.locator('.ch-win').evaluate(element => getComputedStyle(element).opacity) !== '1') failed.push('own window: the window buttons do not show when the mouse comes to the corner');
    if (shots) await alone.screenshot({ path: path.join(shots, 'detached-corner.png') });
    await alone.locator('.head-more').click(); await alone.waitForTimeout(250);
    // Room on the screen: the window grows to the right for the side panel and shrinks back when it closes.
    await alone.evaluate(() => { window.__room = 3000; Object.defineProperty(screen, 'availWidth', { configurable: true, get: () => window.__room }); window.__asked.length = 0; });
    await alone.locator('.ch-item[data-item="side"]').click(); await alone.setViewportSize({ width: 790, height: 780 }); await alone.waitForTimeout(350);
    const beside = await alone.evaluate(() => ({ asked: window.__asked.filter(url => url.includes('/grow')), beside: document.documentElement.classList.contains('side-beside'), scrim: !!document.querySelector('.dt-scrim'), stage: document.querySelector('.stage-main').getBoundingClientRect().right, side: document.querySelector('#side').getBoundingClientRect().left }));
    if (beside.asked.join() !== 'https://rexdesk.window/grow?w=360' || !beside.beside || beside.stage > beside.side + 1) failed.push(`own window: the side panel does not open beside the chat ${JSON.stringify(beside)}`);
    if (shots) await alone.screenshot({ path: path.join(shots, 'detached-side-beside.png') });
    await alone.keyboard.press('Control+.'); await alone.setViewportSize({ width: 430, height: 780 }); await alone.waitForTimeout(200);
    const shrunk = await alone.evaluate(() => window.__asked.filter(url => url.includes('/grow')));
    if (shrunk.at(-1) !== 'https://rexdesk.window/grow?w=-360') failed.push(`own window: closing the side panel does not shrink the window back ${shrunk}`);
    // Asked to grow but it could not: a sheet, never a squeezed chat.
    await alone.keyboard.press('Control+.'); await alone.waitForTimeout(400);
    const stuck = await alone.evaluate(() => ({ sheet: document.documentElement.classList.contains('side-sheet'), beside: document.documentElement.classList.contains('side-beside'), chat: document.querySelector('.stage-main').getBoundingClientRect().width }));
    if (!stuck.sheet || stuck.beside || stuck.chat < 400) failed.push(`own window: a window that could not grow squeezes the chat ${JSON.stringify(stuck)}`);
    await alone.evaluate(() => { window.__asked.length = 0; }); await alone.keyboard.press('Control+.'); await alone.waitForTimeout(200);
    if (await alone.evaluate(() => window.__asked.some(url => url.includes('/grow')))) failed.push('own window: closing the side panel shrinks a window that never grew');
    // No room: it slides over the chat as a sheet with a dimmed edge, which closes it.
    await alone.evaluate(() => { window.__room = 430; });
    await alone.keyboard.press('Control+.'); await alone.waitForTimeout(300);
    if (!await alone.evaluate(() => document.documentElement.classList.contains('side-sheet') && !!document.querySelector('.dt-scrim'))) failed.push('own window: with no room the side panel is not a sheet over a dimmed chat');
    if (shots) await alone.screenshot({ path: path.join(shots, 'detached-side-sheet.png') });
    await alone.locator('.dt-scrim').click({ position: { x: 20, y: 400 } }); await alone.waitForTimeout(200);
    if (!await alone.evaluate(() => document.documentElement.classList.contains('side-off'))) failed.push('own window: the dimmed edge does not close the side panel');
    // Reading back never hides an own window's head. Its band is clear, no dark strip (only the pills keep their glass),
    // and the messages fade out just under the pills, so no text sits behind the name and buttons.
    await alone.evaluate(() => { const feed = document.querySelector('#feed'); feed.scrollTop = feed.scrollHeight; }); await alone.waitForTimeout(200);
    await alone.mouse.move(200, 400); await alone.evaluate(() => { const feed = document.querySelector('#feed'); feed.dispatchEvent(new WheelEvent('wheel', { deltaY: -400 })); feed.scrollTop -= 400; }); await alone.waitForTimeout(400);
    const gone = await alone.evaluate(() => { window.__asked.length = 0; const top = getComputedStyle(document.querySelector('.float-top')); const alpha = /,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(top.backgroundColor); const mask = getComputedStyle(document.querySelector('#feed')).maskImage || getComputedStyle(document.querySelector('#feed')).webkitMaskImage || ''; return `${top.opacity} ${alpha ? Number(alpha[1] ?? alpha[2]) : top.backgroundColor.startsWith('rgb(') ? 1 : 0} ${top.backdropFilter === 'none' ? 0 : 1} ${/linear-gradient\(.*(transparent|rgba\(0, 0, 0, 0\))/.test(mask) ? 1 : 0}`; });
    await dragGrow(alone);
    const [shown, solid, blurred, fades] = gone.split(' ').map(Number);
    if (shown !== 1 || solid > 0 || blurred || !fades || !await alone.evaluate(() => window.__asked.some(url => url.endsWith('/drag')))) failed.push(`own window: reading back hides the head or puts a band behind it or lets text sit under the pills (opacity ${shown}, band ${solid}, blur ${blurred}, fade ${fades}), or the top does not move the window (${await alone.evaluate(() => JSON.stringify(window.__asked))})`);
    // Rex Agent before its first message has no chat head: its window still has its buttons and moves by its top.
    const start = await own.newPage();
    await start.goto(`${base}/?embed=1&detached=1#/chat`);
    await start.locator('.stage-head').waitFor({ timeout: 15000 });
    const buttons = await start.locator('.own-win .win-btn').count();
    await start.evaluate(() => { window.__asked.length = 0; });
    const title = await start.locator('.stage-head').boundingBox();
    await start.mouse.move(title.x + 60, title.y + title.height / 2); await start.mouse.down(); await start.mouse.move(title.x + 100, title.y + 20, { steps: 4 }); await start.mouse.up();
    if (buttons !== 3 || !await start.evaluate(() => window.__asked.some(url => url.endsWith('/drag')))) failed.push(`own window of Rex Agent's first chat: ${buttons} window buttons, or its top does not move it`);
    if (shots) await start.screenshot({ path: path.join(shots, 'detached-start.png') });
    await own.close();
    // The desktop app that lets the page ask Tauri itself: a drag of the head goes to Tauri, never through the old link.
    const tauri = await browser.newContext({ viewport: { width: 430, height: 780 }, serviceWorkers: 'block', locale: 'en-US' });
    await tauri.addInitScript(() => { window.__REX_SHELL = 'macos'; window.__REX_DRAG = true; window.__asked = []; window.__invoked = []; window.__TAURI_INTERNALS__ = { invoke: command => { window.__invoked.push(command); return Promise.resolve(); } }; window.open = url => { window.__asked.push(String(url)); return null; }; });
    const win = await tauri.newPage();
    await win.goto(`${base}/?embed=1&detached=1#/chat/dev-chat`);
    await win.locator('.chat-head').waitFor({ timeout: 15000 });
    await win.waitForTimeout(400);
    await dragGrow(win);
    const sent = await win.evaluate(() => ({ invoked: window.__invoked, asked: window.__asked.filter(url => url.endsWith('/drag')) }));
    if (sent.invoked.join() !== 'plugin:window|start_dragging' || sent.asked.length) failed.push(`own window in the desktop app: dragging the head did not go to Tauri once ${JSON.stringify(sent)}`);
    await tauri.close();
    app.store.put('run', 'dev-chat', { ...app.store.get('run', 'dev-chat'), state: 'completed', activity: undefined });
    const context = await browser.newContext({ ...SIZES.desktop, serviceWorkers: 'block', locale: 'en-US' });
    const page = await context.newPage();
    await page.goto(`${base}/#/chat/dev-chat`);
    await page.locator('.chat-head').waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    if (await page.locator('.ch-stop').count()) failed.push('Stop shows while the agent is idle');
    if (await page.locator('.ch-badge').count()) failed.push('the activity badge shows while the agent is idle');
    const menuRows = async () => { await page.mouse.move(640, 500); await page.waitForTimeout(450); await page.locator('.head-more').hover(); await page.waitForTimeout(350); return page.locator('.ch-item').evaluateAll(list => list.map(item => item.dataset.item)); };
    let rows = await menuRows();
    if (!rows.includes('app-on') || !rows.includes('phone') || await page.locator('.ch-app').count()) failed.push(`idle chat: no Continue in Claude app or Open on phone in the menu, or a dot (${rows})`);
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop-app-off-menu.png') });
    await page.locator('.ch-item[data-item="phone"]').click(); await page.locator('.dialog').waitFor({ timeout: 2000 }).catch(() => failed.push('Open on phone opens nothing'));
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop-open-on-phone.png') });
    await page.locator('.dialog .btn:not(.primary)').click();
    app.store.put('run', 'dev-chat', { ...app.store.get('run', 'dev-chat'), inApp: { url: 'https://claude.ai/code/demo' } });
    await page.reload(); await page.locator('a.ch-app').waitFor({ timeout: 15000 }).catch(() => failed.push('a chat open in the Claude app has no dot on its name pill'));
    rows = await menuRows();
    if (!rows.includes('app-off') || !rows.includes('app-open') || rows.includes('app-on')) failed.push(`chat in the Claude app: the menu has ${rows}`);
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop-app-on-menu.png') });
    await context.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
  assert.deepEqual(failed, []);
});

test('a group chat gets the same floating head: member pictures, no Stop while nobody works, and its own More menu', async () => {
  const { app, base, dir, memory } = await desk();
  const at = new Date().toISOString();
  app.store.put('specialist', 'ana', { id: 'ana', kind: 'general', name: 'Ana Writer', slug: 'ana-writer', projectSlug: '', purpose: 'Writes.', provider: 'claude', createdAt: at, updatedAt: at });
  const room = app.desk.rooms.create('Launch team', ['dev', 'ana']);
  const browser = await chromium.launch();
  const failed = [];
  try {
    for (const [device, size] of Object.entries(SIZES)) {
      const context = await browser.newContext({ ...size, serviceWorkers: 'block', locale: 'en-US' });
      const page = await context.newPage();
      await page.goto(`${base}/#/room/${room.id}`);
      await page.locator('.chat-head').waitFor({ timeout: 15000 });
      await page.waitForTimeout(800);
      const seen = await page.evaluate(() => ({ name: document.querySelector('.ch-name')?.textContent, faces: document.querySelectorAll('.ch-av .av').length, stop: !!document.querySelector('.ch-stop'), badge: document.querySelector('.ch-badge')?.dataset.kind || '' }));
      if (seen.name !== 'Launch team') failed.push(`${device}: room name ${seen.name}`);
      if (!seen.faces) failed.push(`${device}: no room picture in the head`);
      if (seen.stop || seen.badge) failed.push(`${device}: Stop or a badge shows while nobody in the room works`);
      if (shots) await page.screenshot({ path: path.join(shots, `${device}-room-head.png`) });
      if (device === 'desktop') { await page.locator('.head-more').hover(); await page.waitForTimeout(450); } else { await page.locator('.head-more').tap(); await page.waitForTimeout(250); }
      const items = await page.locator('.ch-item span:not(.ch-check)').allTextContents();
      for (const want of ['Add someone', 'End meeting', 'Away mode', ...(device === 'desktop' ? ['Open in its own window'] : [])]) if (!items.includes(want)) failed.push(`${device}: room menu has no ${want} (${items})`);
      const covered = await page.locator('.ch-item').evaluateAll(list => list.filter(item => { const box = item.getBoundingClientRect(); return box.width && !item.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)); }).map(item => item.textContent));
      if (covered.length) failed.push(`${device}: the member strip covers the room menu (${covered})`);
      if (shots) await page.screenshot({ path: path.join(shots, `${device}-room-menu.png`) });
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
  assert.deepEqual(failed, []);
});

test('the floating pieces share one see-through glass with readable text, and hover popups wait a moment before closing', async () => {
  const { app, base, dir, memory } = await desk();
  const widget = app.desk.widgets.make('dev', { title: 'Hours', page: '<p style="height:240px">It runs</p>', wants: [], does: [] }).id;
  const browser = await chromium.launch();
  const failed = [];
  const look = selector => document.querySelectorAll(selector).length ? (() => {
    // A head pill wears its glass on a layer behind it (::before), so the menus inside it can blur the chat, not only the pill.
    const element = document.querySelector(selector), style = getComputedStyle(element, element.classList.contains('ch-pill') ? '::before' : null);
    const parse = value => { const nums = value.match(/[\d.]+/g).map(Number); const srgb = value.startsWith('color('); const [r, g, b] = nums.slice(0, 3).map(n => srgb ? n * 255 : n); return { r, g, b, a: nums.length > 3 ? nums[3] : 1 }; };
    const lum = ({ r, g, b }) => { const lin = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }; return .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b); };
    const tint = parse(style.backgroundColor), ink = parse(getComputedStyle(element.querySelector('.ch-item, .ch-trail-text, .ch-name, textarea, strong') || element).color);
    const contrast = behind => { const mix = c => tint[c] * tint.a + behind * (1 - tint.a); const a = lum({ r: mix('r'), g: mix('g'), b: mix('b') }), b = lum(ink); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
    return { filter: style.backdropFilter, alpha: tint.a, edge: /inset/.test(getComputedStyle(element).boxShadow), sheen: /gradient/.test(style.backgroundImage), worst: Math.min(contrast(0), contrast(255)) };
  })() : null;
  try {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ ...SIZES.desktop, serviceWorkers: 'block', locale: 'en-US' });
      await context.addInitScript(theme => { if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1'); localStorage.clear(); localStorage.setItem('rex-desk-theme', theme); }, theme);
      const page = await context.newPage();
      await page.goto(`${base}/#/chat/dev-chat`);
      await page.locator('.chat-head').waitFor({ timeout: 15000 });
      await page.locator('.ch-plan-label').waitFor({ timeout: 10000 }).catch(() => {});
      const check = async (selector, name) => {
        const seen = await page.evaluate(look, selector);
        if (!seen) { failed.push(`${theme}: no ${name}`); return; }
        if (!/blur\(24px\)/.test(seen.filter)) failed.push(`${theme}: ${name} has no glass blur (${seen.filter})`);
        if (seen.alpha < .55 || seen.alpha > .9) failed.push(`${theme}: ${name} is not see-through glass (alpha ${seen.alpha})`);
        if (!seen.edge || !seen.sheen) failed.push(`${theme}: ${name} has no edge light or sheen`);
        if (seen.worst < 4.5) failed.push(`${theme}: ${name} text contrast ${seen.worst.toFixed(2)} over busy content`);
      };
      // On a computer the two at the top are glass only while a picture lies behind them: a blur is paid for with every drawn frame.
      const solid = async when => { for (const [selector, name] of [['.ch-left', 'name pill'], ['.ch-actions', 'button pill']]) { const seen = await page.evaluate(look, selector); if (seen?.alpha !== 1 || seen.filter !== 'none') failed.push(`${theme}: ${name} is not solid ${when} (${seen?.filter}, alpha ${seen?.alpha})`); } };
      // What stands beside the head or above it is not behind it: the face and a widget on the right side, and a banner over the chat.
      const atTop = what => page.waitForFunction(wanted => [...document.querySelectorAll(wanted)].some(node => {
        const { top, bottom, width, height } = node.getBoundingClientRect();
        return Math.min(width, height) >= 48 && top < 170 && bottom > 10;
      }), what, { timeout: 15000 });
      const stays = async when => {
        await page.waitForTimeout(400); await solid(when);
        if (await page.evaluate(() => document.documentElement.classList.contains('see-through'))) failed.push(`${theme}: the head turns to glass ${when}`);
      };
      await atTop('#side img'); await stays('beside the face on the right side');
      const frame = `#side .b[data-block="${widget}"] iframe`; await page.locator(frame).waitFor({ timeout: 15000 });
      await page.locator(frame).evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' })); await atTop(frame); await stays('beside a widget');
      await page.evaluate(() => {
        const banner = document.createElement('section'); banner.className = 'bn'; banner.id = 'over';
        banner.style.cssText = 'position:fixed;top:20px;left:400px;width:300px;height:200px';
        banner.innerHTML = '<iframe title="News" style="width:300px;height:200px"></iframe>'; document.body.append(banner);
      });
      await atTop('#over iframe'); await stays('under a banner'); await page.locator('#over').evaluate(node => node.remove());
      await page.waitForFunction(() => !document.documentElement.classList.contains('see-through')); await solid('over text');
      await page.evaluate(() => { const feed = document.querySelector('#feed'), picture = document.createElement('img'); picture.id = 'behind'; picture.style.cssText = `position:absolute;left:0;top:${feed.scrollTop}px;width:100%;height:220px`; picture.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="600" height="220"><rect width="600" height="220" fill="red"/></svg>'; feed.append(picture); });
      await page.waitForFunction(() => document.documentElement.classList.contains('see-through'), null, { timeout: 5000 }).catch(() => failed.push(`${theme}: a picture behind the head is not noticed`));
      await check('.ch-left', 'name pill'); await check('.ch-actions', 'button pill');
      // The message box is glass while the chat is scrolled up, and has no blur to work out at its end (test/light-window.test.js).
      await page.evaluate(() => document.querySelector('#feed').removeAttribute('data-bare')); await check('.composer .box2.float-box', 'message box');
      await page.locator('#behind').evaluate(picture => { picture.style.top = '-900px'; });
      await page.waitForFunction(() => !document.documentElement.classList.contains('see-through'), null, { timeout: 5000 }).catch(() => failed.push(`${theme}: a picture that is gone still counts`)); await solid('once the picture is gone');

      await page.locator('.head-more').hover(); await page.waitForTimeout(160);
      if (!await page.locator('.ch-menu').count()) failed.push(`${theme}: the "..." menu waits too long to open`);
      await check('.ch-menu', '"..." menu');
      const roots = await page.evaluate(() => { const out = []; for (let e = document.querySelector('.ch-menu')?.parentElement; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).backdropFilter !== 'none') out.push(e.className); return out; });
      if (roots.length) failed.push(`${theme}: the "..." menu blurs only its pill, not the chat (${roots.join(', ')})`);
      await page.mouse.move(640, 500); await page.waitForTimeout(100);
      if (!await page.locator('.ch-menu').count()) failed.push(`${theme}: the "..." menu closes the moment the pointer slips off`);
      await page.waitForTimeout(400);
      if (await page.locator('.ch-menu').count()) failed.push(`${theme}: the "..." menu stays after the pointer left`);

      const dots = await page.locator('.head-more').boundingBox(); await page.mouse.move(dots.x + dots.width / 2, dots.y + dots.height / 2); await page.waitForTimeout(80); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(150);
      if (!await page.locator('.ch-menu').count()) failed.push(`${theme}: a click right after the hover opened the menu closes it again`);
      await page.mouse.move(640, 500); await page.waitForTimeout(500);

      await page.locator('.ch-plan').hover(); await page.waitForTimeout(160);
      await check('.ch-trail', 'plan trail');
      const plan = await page.locator('.ch-plan').boundingBox();
      await page.mouse.move(plan.x + plan.width / 2, plan.y + plan.height + 8); await page.waitForTimeout(400);
      if (!await page.locator('.ch-trail').count()) failed.push(`${theme}: the plan trail closes on the way from the bar to it`);
      await page.mouse.move(640, 500); await page.waitForTimeout(100);
      if (!await page.locator('.ch-trail').count()) failed.push(`${theme}: the plan trail closes the moment the pointer slips off`);
      await page.waitForTimeout(400);
      if (await page.locator('.ch-trail').count()) failed.push(`${theme}: the plan trail stays after the pointer left`);

      const delay = await page.evaluate(() => getComputedStyle(document.querySelector('.copy-reply') || document.body).transitionDelay);
      if (!/0\.25s/.test(delay)) failed.push(`${theme}: message buttons vanish at once (delay ${delay})`);

      await page.locator('.set-chip').click(); await page.locator('.set-pop').waitFor({ timeout: 5000 }).catch(() => {});
      await check('.float-pop.set-pop', 'settings popup');
      await page.keyboard.press('Escape'); await page.mouse.click(640, 300);

      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
      await page.evaluate(() => document.documentElement.classList.add('see-through')); const less = await page.evaluate(look, '.ch-left');
      if (less?.alpha !== 1) failed.push(`${theme}: reduce transparency still shows see-through glass (alpha ${less?.alpha})`);
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
  assert.deepEqual(failed, []);
});

test('a feature the account server turns off leaves the chat menu: no Voice group with Voice off, no Open on phone with Phone access off', async () => {
  const { app, base, dir, memory } = await desk();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...SIZES.desktop, serviceWorkers: 'block', locale: 'en-US' });
    const page = await context.newPage();
    let flags = { voice: false, phone: false };
    await page.route('**/api/state', async route => { const headers = { ...route.request().headers() }; delete headers['if-none-match']; const response = await route.fetch({ headers }); route.fulfill({ response, json: { ...(await response.json()), flags } }); });
    const menu = async () => {
      await page.mouse.move(5, 400); await page.locator('.head-more').hover(); await page.waitForTimeout(450);
      const seen = await page.evaluate(() => ({ groups: [...document.querySelectorAll('.ch-group-title')].map(item => item.textContent), items: [...document.querySelectorAll('.ch-item span:not(.ch-check)')].map(item => item.textContent) }));
      await page.mouse.move(5, 400); await page.waitForTimeout(500);
      return seen;
    };
    await page.goto(`${base}/#/chat/dev-chat`);
    await page.locator('.chat-head').waitFor({ timeout: 15000 });
    const off = await menu();
    if (shots) await page.screenshot({ path: path.join(shots, 'flags-off-menu.png') });
    assert.deepEqual(off.groups, ['Chat', 'Window']);
    for (const gone of ['Read aloud', 'Voice mode', 'Open on phone']) assert.ok(!off.items.includes(gone), `${gone} is hidden (${off.items})`);
    assert.equal(await page.locator('#feed-inner button.speak').count(), 0, 'no Listen button under replies with Voice off');
    flags = { voice: true, phone: true };
    await page.reload(); await page.locator('.chat-head').waitFor({ timeout: 15000 });
    const on = await menu();
    for (const back of ['Read aloud', 'Voice mode', 'Open on phone']) assert.ok(on.items.includes(back), `${back} shows again (${on.items})`);
    assert.ok(await page.locator('#feed-inner button.speak').count() > 0, 'Listen buttons are back');
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
});
