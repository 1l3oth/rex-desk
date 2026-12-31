// Writes docs/design/NAMES.md out of the real styles: every name a new screen may use, what it is for, and what it is in dark and in light.
//   node scripts/design/names.mjs
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, bundle, publicStyles } from './build.mjs';
import { chrome } from './look.mjs';

const GROUPS = [
  ['Colours', 'Everywhere. They follow the theme and the light at once.', {
    ink: 'words', muted: 'quiet words, a time, a hint', accent: 'the one main button, what is picked, what works', 'accent-ink': 'words on the accent', good: 'done, in order',
    warn: 'look here, it waits for you', bad: 'wrong, or takes something away', line: 'a hair line', canvas: 'behind the whole window', panel: 'the ground of a page or a side',
    raised: 'something that stands on a panel', solid: 'a closed ground, for what stands over words', mine: 'what the person wrote' }],
  ['Glass', 'Only on the left side, the right side, in `Blocks` and in popups. In Calm the first six turn flat by themselves; for the rest take the parts.', {
    sheet: 'a button on glass', 'sheet-edge': 'its edge', drop: 'what is picked, or under the pointer', 'drop-edge': 'its edge',
    well: 'something sunk in: a field, the track of a choice', 'well-edge': 'its edge',
    board: 'the ground under the desks', 'pane-body': 'a pane of glass', 'pane-shine': 'the light at its top', 'pane-edge': 'its edge when it floats',
    'pane-low': 'its edge and shadow when it lies', busy: 'the words of what works', ask: 'the words of what waits for the person',
    ball: 'a round place that is taken', 'ball-glow': 'the light around it' }],
  ['Small controls', 'Buttons, fields and lists; the parts use them.', { 'ctl-fill': 'a plain button', 'ctl-over': 'the same under the pointer',
    'ctl-hair': 'the line between two rows', 'ctl-h': 'how high a button is' }],
  ['Letters', '', { 'text-xs': 'the smallest there is', 'text-sm': 'a second line', 'text-md': 'text', 'text-lg': 'a title', 'text-xl': 'the title of an empty page',
    sans: 'all words', mono: 'code and paths' }],
  ['Space', 'Between things and around them.', { 'space-1': 'inside one thing', 'space-2': 'between things that belong together', 'space-3': 'inside a block',
    'space-4': 'between blocks', 'space-5': 'a page at its top', 'space-6': 'between groups', 'space-8': 'around something that stands alone' }],
  ['Corners', '', { 'radius-sm': 'a row in a menu', radius: 'a button', 'radius-lg': 'a block', 'radius-full': 'a pill or a point' }],
  ['Movement', 'See [MOVES.md](MOVES.md).', { fast: 'under the pointer', normal: 'something opens', slow: 'something slides', ease: 'how it runs', spring: 'a drop that arrives' }],
];

const styles = `${publicStyles()}\n${(await bundle('ui/src/design/look/scene.tsx', path.join(ROOT, 'ui/src/design/templates/page.template.tsx'))).style}`;
const browser = await chrome(), page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
await page.setContent(`<html data-skin="midnight" data-theme="dark" data-calm="off"><style>${styles}</style><div class="side info wk"><button class="ctl"></button></div></html>`);
const wanted = GROUPS.flatMap(([, , names]) => Object.keys(names));
const read = theme => page.evaluate(([light, names]) => {
  document.documentElement.dataset.theme = light; const at = getComputedStyle(document.querySelector('.ctl'));
  return Object.fromEntries(names.map(name => [name, at.getPropertyValue(`--${name}`).trim().replaceAll(/\s+/g, ' ')]));
}, [theme, wanted]);
const dark = await read('dark'), light = await read('light'); await browser.close();

const gone = wanted.filter(name => !dark[name]), short = words => words.length > 60 ? 'made of several' : `\`${words}\``;
if (gone.length) { console.error(`These names are gone from the styles: ${gone.join(', ')}. Take them out of scripts/design/names.mjs.`); process.exit(1); }
const table = ([title, says, names]) => [`## ${title}`, '', ...(says ? [says, ''] : []), '| Name | For | Dark | Light |', '|---|---|---|---|',
  ...Object.entries(names).map(([name, use]) => `| \`var(--${name})\` | ${use} | ${short(dark[name])} | ${dark[name] === light[name] ? 'the same' : short(light[name])} |`), ''];
const out = path.join(ROOT, 'docs/design/NAMES.md');
const HEAD = ['# The names', '', 'Made by `node scripts/design/names.mjs` out of the real styles; do not write in it by hand.',
  'The values are those of the theme Midnight; other themes have their own, so write the name, never the value.', '',
  'The parts wear all of this already. You need a name only for something that is no part.', ''];
writeFileSync(out, [...HEAD, ...GROUPS.flatMap(table)].join('\n'));
console.log(out);
