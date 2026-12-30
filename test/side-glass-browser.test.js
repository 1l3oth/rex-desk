import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// The right side of a chat is made of the left side's glass (public/sidebar.css, public/side-glass.css).
const SHOTS = process.env.GLASS_SHOTS || '';
const LOOKS = [['angkor', 'dark'], ['angkor', 'light'], ['midnight', 'dark'], ['waterfest', 'dark'], ['tonle', 'dark'], ['forest', 'dark'], ['lacquer', 'dark']];
const GLASS = ['--sheet', '--sheet-edge', '--drop', '--drop-edge', '--well', '--well-edge', '--board', '--pane', '--pane-glare', '--pane-edge', '--pane-body', '--under'];

const glassOf = page => page.evaluate(names => ['rail', 'side'].map(id => {
  const style = getComputedStyle(document.getElementById(id));
  return Object.fromEntries([...names.map(name => [name, style.getPropertyValue(name).trim()]), ['ground', `${style.backgroundColor} ${style.backgroundImage}`]]);
}), GLASS);
const paneOf = page => page.locator('.b.t-about').evaluate(node => { const { backgroundImage, boxShadow } = getComputedStyle(node); return `${backgroundImage} ${boxShadow}`; });
// What moves for ever and is not transform or opacity, or sits on a drawing: the page would draw itself again at every picture.
const drawnAgain = page => page.evaluate(() => document.getAnimations().filter(one => one.effect.getTiming().iterations === Infinity).flatMap(one => {
  const moved = one.effect.getKeyframes().flatMap(Object.keys).filter(key => !['offset', 'easing', 'composite', 'computedOffset', 'transform', 'opacity'].includes(key));
  const drawing = one.effect.target.namespaceURI.endsWith('svg') ? one.effect.target.tagName : '', why = moved[0] || drawing;
  return why ? [`${one.animationName}: ${why}`] : [];
}));
const wear = (page, [skin, look], calm) => page.evaluate(([one, other, on]) => { window.rexSkin.set(one); window.rexTheme.set(other); window.rexCalm.set(on); }, [skin, look, calm]);

test('both sides are the same glass on the same ground in every look, and a choice slides', { timeout: 180_000 }, async () => {
  const app = await activityDesk(), browser = await chromium.launch();
  try {
    await app.card(); app.work(); app.now();
    const { page, errors } = await openActivity(browser, app, { tab: '', skin: 'angkor' });
    await page.locator('.b.t-about').waitFor();
    for (const look of LOOKS) {
      const panes = [];
      for (const calm of [false, true]) {
        await wear(page, look, calm);
        const name = `${look.join(' ')}${calm ? ' calm' : ''}`, [left, right] = await glassOf(page);
        assert.ok(left['--sheet'] && left['--pane-body'], `${name}: the left side has its glass`); assert.deepEqual(right, left, name);
        panes.push(await paneOf(page));
        if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOTS, `${name.replaceAll(' ', '-')}.png`) }); }
      }
      assert.match(panes[0], /gradient/, `${look}: a pane of glass`); assert.doesNotMatch(panes[1], /gradient/, `${look}: a flat block in Calm`);
    }
    await wear(page, LOOKS[0], false); await page.locator('.island .pbt-step.current').first().waitFor();
    assert.deepEqual(await drawnAgain(page), [], 'what moves for ever runs on the graphics card');
    const track = page.locator('.b.t-gallery .b-choice'), under = () => track.evaluate(node => {
      const drop = node.querySelector('.drop').getBoundingClientRect(), button = node.querySelector('[aria-pressed=true]').getBoundingClientRect();
      return Math.abs(drop.left - button.left) < 2 && Math.abs(drop.width - button.width) < 2;
    });
    for (const tab of ['links', 'pinned', 'media']) { await track.locator(`[data-gallery=${tab}]`).click(); await becomes(under, true, `the glass drop stands under ${tab}`); }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});
