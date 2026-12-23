import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { markdown } from '../ui/src/lib/markdown.ts';

const css = readFileSync(new URL('../public/chat.css', import.meta.url), 'utf8');
const words = 'Remotion, React code that renders to a video, for every place it is shown and some more words';
const tables = {
  small: '| Items | Showed | Right |\n|---|---|---|\n| 1 mug | 9 | 9 |',
  long: `| Part | Text |\n|---|---|\n| Format | ${words} |`,
  noHead: `| | |\n|---|---|\n| Format | ${words} |`,
  wide: `|${' A long column name |'.repeat(12)}\n|${'---|'.repeat(12)}\n|${' value |'.repeat(12)}`,
};

test('a table fills its frame, a wider one scrolls inside it, and an empty header row is not shown', async t => {
  const browser = await chromium.launch(); t.after(() => browser.close());
  for (const width of [390, 1000]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.setContent(`<style>${css}</style>${Object.entries(tables).map(([name, text]) => `<div class="md" id="${name}">${markdown(text)}</div>`).join('')}`);
    const seen = await page.evaluate(names => Object.fromEntries(names.map(name => {
      const frame = document.querySelector(`#${name} .md-table`), table = frame.querySelector('table'), cells = [...table.querySelectorAll('tbody tr:first-child td')];
      return [name, { gap: Math.round(frame.getBoundingClientRect().left + frame.clientLeft + frame.clientWidth - cells.at(-1).getBoundingClientRect().right), scrolls: frame.scrollWidth > frame.clientWidth + 1, head: table.tHead.getBoundingClientRect().height, page: document.documentElement.scrollWidth > innerWidth }];
    })), Object.keys(tables));
    for (const name of ['small', 'long', 'noHead']) assert.ok(seen[name].gap <= 1, `${name} at ${width}: ${seen[name].gap} px empty beside the last column`);
    for (const name of ['small', 'long', 'noHead']) assert.equal(seen[name].scrolls, false, `${name} at ${width}: its text wraps and nothing is cut off`);
    assert.equal(seen.wide.scrolls, true, `a table wider than ${width} scrolls inside its frame`);
    assert.equal(seen.wide.page, false, 'the page itself does not scroll sideways');
    assert.equal(seen.noHead.head, 0, 'a header row with no words is not shown'); assert.ok(seen.small.head > 10, 'a header with words is');
    await page.close();
  }
});
