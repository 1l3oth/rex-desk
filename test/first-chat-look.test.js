import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const css = ['chat.css', 'glass.css', 'themes.css', 'khmer.css'].map(name => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8')).join('\n');
const starter = '<button type="button" class="starter"><span class="starter-icon"><svg width="20" height="20"></svg></span><span class="starter-text"><b>Developer</b><small>Connect my code project and fix a bug</small></span><svg class="starter-go" width="16" height="16"></svg></button>';

test('a new person sees whole starter cards, and light mode has no dark layer behind the chat or the side panel', async t => {
  const browser = await chromium.launch(); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const show = async (theme, inside) => {
    await page.setContent(`<!doctype html><html data-skin="waterfest" data-theme="${theme}" data-size="compact"><style>${css}</style><body><div id="root"><div class="chat-shell"><main class="stage"><div class="stage-main">${inside}</div><aside class="side on"><div class="side-body"></div></aside></main></div></div></body></html>`);
  };
  await show('light', `<div class="welcome"><div class="starters">${starter.repeat(3)}</div></div>`);
  for (const card of await page.locator('.starters .starter').evaluateAll(items => items.map(item => { const box = item.getBoundingClientRect(), parts = [...item.querySelectorAll('small,.starter-icon')].map(part => part.getBoundingClientRect()); return { height: box.height, cut: parts.some(part => part.top < box.top || part.bottom > box.bottom) }; }))) {
    assert.equal(card.cut, false, `the icon and the second line are inside the card (${card.height} px)`);
  }
  await show('light', `<div class="starter-row"><button class="starter">Show my open tasks</button></div>`);
  const small = await page.locator('.starter-row .starter').evaluate(item => item.offsetHeight);
  assert.ok(small <= 40, `the small first-step buttons keep their size (${small} px)`);
  const layers = () => page.evaluate(() => ['.stage-main', '.side', '.side-body'].map(name => { const look = getComputedStyle(document.querySelector(name)); return `${look.backgroundImage} ${look.backgroundColor}`; }));
  for (const layer of await layers()) assert.doesNotMatch(layer, /\(6,? 16,? 29/, 'light mode');
  await show('dark', '');
  for (const layer of await layers()) assert.match(layer, /\(6,? 16,? 29/, 'dark mode keeps its dark layer');
});
