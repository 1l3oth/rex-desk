import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';
import { pageProgram } from './live-page-world.js';
import { webkitTurn } from './webkit-turn.js';

// A widget and running pages on one board take over the look at once (ui/src/side/page-look.ts, made-frame.tsx), without starting again.
const SHOTS = process.env.LOOK_SHOTS || '', WAIT = 20_000;
const LOOKS = [['midnight', 'dark'], ['angkor', 'dark'], ['midnight', 'light']];
const WIDGET = `<div class="row apart"><p class="big" id="n">78%</p><p class="mute">3 hr 12 min left</p></div><p style="margin:10px 0"><span class="bar"><i style="--at:78"></i></span></p>
<div class="row"><b class="good">Good</b><b class="warn">Close</b><b class="bad">Wrong</b></div><script>rex.on((data, info) => { document.body.dataset.calm = info.calm; });</script>`;
const NAMES = { ink: '--ink', muted: '--muted', accent: '--accent', good: '--good', ground: '--solid' };

/** What the block itself has at this moment. */
const ours = block => block.evaluate((node, names) => {
  const drop = node.appendChild(document.createElement('i')), all = Object.entries(names).map(([name, from]) => { drop.style.color = `var(${from})`; return [name, getComputedStyle(drop).color]; });
  drop.remove(); return Object.fromEntries(all);
}, NAMES);
/** What the page in the frame has under the same names, and whether it is still the one that was loaded. */
const theirs = (body, names) => body.evaluate((node, list) => {
  const drop = document.documentElement.appendChild(document.createElement('i')), all = list.map(name => { drop.style.color = `var(--${name})`; return [name, getComputedStyle(drop).color]; });
  drop.remove(); const root = document.documentElement;
  return { ...Object.fromEntries(all), first: window.first === true, scheme: getComputedStyle(root).colorScheme, calm: root.hasAttribute('data-calm') };
}, names);

for (const [name, engine] of [['Chromium', chromium], ['the Mac\'s browser', webkit]]) {
  test(`${name}: every theme, light and Calm reach a widget and a page at once, and a page that does not listen stays as it is`, { timeout: 180_000 }, async () => {
    const release = engine === webkit ? await webkitTurn() : null, app = await activityDesk(), program = await pageProgram(app.address);
    const browser = await engine.launch(engine === chromium ? { args: ['--site-per-process'] } : {});
    try {
      const show = (way, title) => {
        const address = `${program.address}${way}`, { id } = app.desk.livePages.show('app', { address, title });
        app.desk.livePages.allow(id, { yes: true, address }); return id;
      };
      const deaf = show('', 'Player'), wears = show('wears', 'Tests today'), made = app.desk.widgets.make('app', { title: 'Battery', page: WIDGET, wants: [], does: [] }).id;
      const { page, errors } = await openActivity(browser, app, { tab: '', height: 1500, system: null });
      const block = id => page.locator(`.b[data-block="${id}"]`);
      const outer = id => page.frameLocator(`.b[data-block="${id}"] iframe`), body = id => outer(id).frameLocator('iframe').locator('body');
      await body(made).getByText('78%').waitFor({ timeout: WAIT }); await body(wears).getByText('Good').waitFor({ timeout: WAIT });
      await body(deaf).locator('#time').waitFor({ timeout: WAIT });
      for (const id of [made, wears, deaf]) await body(id).evaluate(() => { window.first = true; });
      const deafLook = () => body(deaf).evaluate(node => [
        getComputedStyle(node).color, getComputedStyle(node).backgroundColor, document.documentElement.getAttribute('style'), window.first]);
      const before = await deafLook();
      const wearsNow = async (look, calm) => {
        const { ground, ...rest } = await ours(block(made)), state = { first: true, scheme: look, calm };
        await becomes(() => theirs(body(made), Object.keys(rest)), { ...rest, ...state }, `widget ${look}`);
        await becomes(() => theirs(body(wears), Object.keys(NAMES)), { ...rest, ground, ...state }, `page ${look}`);
        // Where the empty page around it differs, a white or black sheet stands behind the widget.
        for (const id of [made, wears]) await becomes(() => outer(id).locator('html').evaluate(node => getComputedStyle(node.querySelector('iframe')).colorScheme), look, 'the page around it');
        if (engine === chromium) await becomes(() => body(wears).evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), look === 'dark', 'the page asks the browser');
      };
      const seen = new Set();
      for (const [skin, look] of LOOKS) {
        await page.evaluate(([wear, theme]) => { window.rexSkin.set(wear); window.rexTheme.set(theme); }, [skin, look]);
        await wearsNow(look, false); seen.add(JSON.stringify(await ours(block(wears))));
        if (SHOTS) { await page.waitForTimeout(500); await page.locator('#side').screenshot({ path: path.join(SHOTS, `${engine.name()}-${skin}-${look}.png`) }); }
      }
      assert.equal(seen.size, LOOKS.length, 'three different looks');
      await page.evaluate(() => window.rexCalm.set(true)); await wearsNow('light', true);
      assert.deepEqual(await deafLook(), before, 'a page that does not listen');
      // It hears the look and nothing else, and the lines of the guide make its own reload come back dressed.
      const heard = await body(wears).evaluate(() => window.heard); assert.ok(heard.length >= 4);
      for (const [from, said] of heard) { assert.equal(from, app.address); assert.deepEqual(Object.keys(said).sort(), ['calm', 'dark', 'lang', 'look', 'rex', 'size']); }
      await body(wears).evaluate(() => { setTimeout(() => location.reload(), 0); }); await becomes(() => theirs(body(wears), ['ink']).then(now => now.first), false, 'it loaded itself again');
      const { ink } = await ours(block(wears)); await becomes(() => theirs(body(wears), ['ink']), { ink, first: false, scheme: 'light', calm: true }, 'dressed again');
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await program.stop(); await app.close(); release?.(); }
  });
}
