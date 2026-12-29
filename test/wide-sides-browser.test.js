import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';
import { pageProgram } from './live-page-world.js';

// The edges of the list and of the side panel (ui/src/classic/edge.tsx), in a real browser.
const SHOTS = process.env.SIDES_SHOTS || '', WAIT = 20_000;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const PANELS = { list: '#rail', side: '#side', chat: '.stage-main' };
const widths = page => page.evaluate(panels => Object.fromEntries(Object.entries(panels).map(([name, at]) => [name, document.querySelector(at).offsetWidth])), PANELS);
const near = async (page, name, wanted, why) => {
  try { await page.waitForFunction(([at, width]) => Math.abs(document.querySelector(at).offsetWidth - width) <= 2, [PANELS[name], wanted], { timeout: WAIT }); }
  catch { assert.fail(`${why}: ${name} should be ${wanted}, it is ${JSON.stringify(await widths(page))}`); }
};
// The buttons that stand over the right end of a panel. Runs in the page.
function cutOff(at) {
  const box = document.querySelector(at), { right } = box.getBoundingClientRect(), shown = [...box.querySelectorAll('button')].filter(one => one.getClientRects().length);
  return shown.filter(one => one.getBoundingClientRect().right > right + 1).map(one => one.textContent);
}
// Holds an edge, passes the points and lets go; look() runs while it is still held.
async function drag(page, edge, by, look) {
  const box = await page.locator(edge).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  for (const one of by) await page.mouse.move(x + one, y, { steps: 6 });
  await look?.(); await page.mouse.up();
}

test('both edges are found at sight, follow the hand over a running page, are kept, and give way in a small window', { timeout: 300_000 }, async () => {
  const app = await activityDesk({ others: 7 }), program = await pageProgram(app.address), browser = await chromium.launch({ args: ['--site-per-process'] });
  try {
    const id = app.desk.livePages.show('app', { address: program.address, title: 'Preview' }).id; app.desk.livePages.allow(id, { yes: true, address: program.address });
    const { page, errors } = await openActivity(browser, app, { tab: '' });
    const scale = await page.locator('#rail').evaluate(node => node.getBoundingClientRect().width / node.offsetWidth);
    const inside = page.frameLocator(`.b[data-block="${id}"] iframe`).frameLocator('iframe'), LIST = '.edge.of-rail', SIDE = '.edge.of-side';
    await inside.locator('#time').waitFor({ timeout: WAIT });
    const first = await widths(page); assert.equal(first.list, 292); await page.mouse.move(700, 300);
    const clock = async () => Number.parseFloat(await inside.locator('#time').textContent()), started = await clock();
    const seen = edge => page.locator(edge).evaluate(node => Number(getComputedStyle(node, '::after').opacity) > 0.2);
    for (const edge of [LIST, SIDE]) await becomes(() => seen(edge), true, `${edge} shows without the mouse on it`);

    // Out over the chat, back deep into the page, and out again: the page never takes the pointer.
    const loads = async () => (await program.asked()).seen.filter(one => one.path === '/').length, before = await loads(), narrow = await inside.locator('body').evaluate(() => innerWidth);
    await drag(page, SIDE, [-200, 150, -200], async () => {
      await near(page, 'side', first.side + 200 / scale, 'it follows the pointer');
      await becomes(() => inside.locator('body').evaluate((_, was) => innerWidth > was + 150, narrow), true, 'the page has the new width while the edge is held');
    });
    await page.mouse.move(1400, 400); await page.mouse.move(900, 400); await near(page, 'side', first.side + 200 / scale, 'let go means let go');
    await becomes(loads, before, 'the page did not start again'); await becomes(async () => await clock() >= started, true, 'its clock ran on');

    await drag(page, LIST, [100]); await near(page, 'list', 292 + 100 / scale, 'the list follows too');
    const kept = await widths(page); await page.reload(); await page.locator(SIDE).waitFor(); await near(page, 'side', kept.side, 'kept'); await near(page, 'list', kept.list, 'kept');

    // As far as it goes: the chat keeps its measure.
    await drag(page, SIDE, [-1200]); await near(page, 'chat', 400, 'the chat keeps its room'); const far = await widths(page); assert.ok(far.side > 560, `wider than before: ${far.side}`);
    await inside.locator('#time').waitFor({ timeout: WAIT }); await page.mouse.move(700, 300); await shot(page, 'both-wide');
    await page.setViewportSize({ width: 1024, height: 640 }); await near(page, 'list', 385, 'a small window: the list gives way'); await near(page, 'side', 312, 'a small window: the panel gives way');
    await becomes(async () => (await widths(page)).chat >= 398, true, 'and the chat keeps its room');
    await page.setViewportSize({ width: 900, height: 640 }); await page.locator(SIDE).waitFor({ state: 'hidden' });
    await becomes(async () => (await widths(page)).chat >= 398, true, 'a narrow window too'); await shot(page, 'window-900');
    await page.setViewportSize({ width: 1536, height: 860 });
    if (await page.evaluate(() => document.documentElement.classList.contains('side-off'))) await page.keyboard.press('Control+.');
    await near(page, 'side', far.side, 'with room again it is back'); await near(page, 'list', far.list, 'with room again it is back');

    // The same keys and the same way back on both.
    for (const [edge, name, wider] of [[SIDE, 'side', 'ArrowLeft'], [LIST, 'list', 'ArrowRight']]) {
      await page.locator(edge).dblclick(); await near(page, name, first[name], 'a double click puts it back');
      await page.locator(edge).focus(); await page.keyboard.press(wider); await near(page, name, first[name] + 16, 'an arrow key');
      await page.keyboard.press('Enter'); await near(page, name, first[name], 'Enter puts it back');
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await program.stop(); await app.close(); }
});

test('each side stops at its smallest and its largest width, also when the hand goes on', { timeout: 180_000 }, async () => {
  const app = await activityDesk({ others: 7 }), program = await pageProgram(app.address), browser = await chromium.launch({ args: ['--site-per-process'] });
  try {
    const id = app.desk.livePages.show('app', { address: program.address, title: 'Preview' }).id; app.desk.livePages.allow(id, { yes: true, address: program.address });
    const { page, errors } = await openActivity(browser, app, { tab: '', width: 1920, height: 1000 });
    const LIST = '.edge.of-rail', SIDE = '.edge.of-side', limits = [[LIST, 'list', 282, 420, 1], [SIDE, 'side', 312, 900, -1]];
    await page.locator('[data-block="' + id + '"] iframe').waitFor({ timeout: WAIT });
    for (const [which, at] of [['smallest', 2], ['largest', 3]]) {
      for (const [edge, name, , , way] of limits) {
        const wanted = limits.find(one => one[1] === name)[at], by = way * (which === 'smallest' ? -1 : 1);
        // To the limit and far past it, held there: it stands still and nothing closes.
        await drag(page, edge, [by * 700, by * 760], () => near(page, name, wanted, `the ${which}, still held`));
        await near(page, name, wanted, `the ${which}`); await page.locator(edge).focus();
        await page.keyboard.press(which === 'smallest' ? 'Home' : 'End'); await near(page, name, wanted, `the ${which} by key`);
        await becomes(() => page.evaluate(cutOff, PANELS[name]), [], 'no button is cut off');
      }
      await page.locator('#draft').focus(); await shot(page, `both-${which}`);
    }
    // A width kept by hand outside the limits is held too.
    await page.evaluate(() => { localStorage.setItem('rex-list-width', '100'); localStorage.setItem('rex-side-width', '3000'); });
    await page.reload(); await page.locator(SIDE).waitFor(); await near(page, 'list', 282, 'kept too small'); await near(page, 'side', 900, 'kept too large');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await program.stop(); await app.close(); }
});

// Words of one row that stand over each other or outside of the row. Runs in the page.
function overlaps(rows) {
  return rows.flatMap(row => {
    const words = [...document.querySelectorAll(`#rail ${row} > button`)].map(one => [...one.querySelectorAll('span')].at(-1) || one).filter(one => one.getClientRects().length);
    const { right } = document.querySelector(`#rail ${row}`).getBoundingClientRect(), box = one => one.getBoundingClientRect();
    return words.filter((one, at) => box(one).right > right || (at && box(one).left < box(words[at - 1]).right)).map(one => one.textContent);
  });
}

test('the smallest list keeps its words apart in three languages', { timeout: 180_000 }, async () => {
  const app = await activityDesk({ others: 7 }), browser = await chromium.launch();
  try {
    // The widest letters: Khmer in Crayon, English in Waterfest.
    for (const [lang, skin] of [['en', 'midnight'], ['en', 'waterfest'], ['km', 'midnight'], ['km', 'crayon'], ['ko', 'midnight']]) {
      const { page, context, errors } = await openActivity(browser, app, { tab: '', lang, skin });
      await page.locator('.edge.of-rail').focus(); await page.keyboard.press('Home'); await near(page, 'list', 282, lang);
      await becomes(() => page.evaluate(overlaps, ['.places', '.rail-tools']), [], `${lang} ${skin}: words apart`); await shot(page, `smallest-${lang}-${skin}`);
      assert.deepEqual(errors, []); await context.close();
    }
  } finally { await browser.close(); await app.close(); }
});
