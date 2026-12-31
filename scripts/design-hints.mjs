// What a small AI needs to repair a finding of scripts/design-check.mjs: the part or the name to use instead. And advice, which never holds a change back.
import { readFileSync } from 'node:fs';

const NAMES = new URL('../docs/design/NAMES.md', import.meta.url);
const SPACE = [0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64], CORNER = [0, 1, 2, 3, 4, 6, 8, 10, 12, 14, 16];
// Which names a colour may stand for at its place. The first one wins when two are equally near.
const PLACES = {
  words: ['ink', 'muted', 'accent', 'accent-ink', 'good', 'warn', 'bad'],
  ground: ['solid', 'canvas', 'accent', 'good', 'warn', 'bad'],
  line: ['line', 'accent', 'good', 'warn', 'bad'],
};

/** Red, green, blue of #abc, #aabbcc or rgb(1,2,3); nothing for anything else. */
export function toRgb(text) {
  const hex = /^#([\da-f]{3,8})$/i.exec(text)?.[1], numbers = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
  if (numbers) return numbers.slice(1, 4).map(Number);
  if (!hex || hex.length === 5 || hex.length === 7) return null;
  const pairs = hex.length < 6 ? hex.split('').map(sign => sign + sign) : hex.match(/../g);
  return pairs.slice(0, 3).map(pair => Number.parseInt(pair, 16));
}
let known;
/** The names with their dark and light value, out of the page that is made from the real styles. */
function values() {
  known ||= new Map([...readFileSync(NAMES, 'utf8').matchAll(/^\| `var\(--([\w-]+)\)` \|[^|]*\| `([^`]+)` \| (?:`([^`]+)`)?/gm)]
    .map(([, name, dark, light]) => [name, [dark, light].map(value => value && toRgb(value)).filter(Boolean)]));
  return known;
}
const isGrey = rgb => Math.max(...rgb) - Math.min(...rgb) < 48;
const far = (left, right) => Math.hypot(...left.map((value, index) => value - right[index]));

/** The name that is nearest to a colour at this place: "#1b1e24" as a ground is var(--solid). */
export function nameFor(colour, place) {
  const rgb = toRgb(colour); if (!rgb) return '';
  if (place === 'line' && isGrey(rgb)) return 'var(--line)';
  const near = PLACES[place].flatMap(name => (values().get(name) || []).filter(value => isGrey(value) === isGrey(rgb)).map(value => ({ name, off: far(value, rgb) })));
  const best = near.sort((left, right) => left.off - right.off)[0];
  return best ? `var(--${best.name})` : '';
}
function placeOf(before) {
  const names = before.match(/[a-z-]+(?=\s*:)/gi) || [], last = (names.at(-1) || '').toLowerCase();
  if (/border|outline|shadow/.test(last)) return 'line';
  return last.includes('background') ? 'ground' : 'words';
}
function colourHint(text) {
  // "#feed { ... }" is the name of an element, no colour: a colour stands behind a property.
  const isValue = match => /[:=]/.test(text.slice(0, match.index).split(/[{};]/).at(-1));
  const found = [...text.matchAll(/#[\da-f]{3,8}\b|rgba?\([^)]*\)/gi)].filter(isValue).map(match => [match[0], nameFor(match[0], placeOf(text.slice(0, match.index)))]);
  const named = [...new Map(found.filter(([, name]) => name))].map(([colour, name]) => `${colour} -> ${name}`);
  return named.length ? `The nearest name: ${named.join(', ')}. All names: docs/design/NAMES.md.` : 'All names: docs/design/NAMES.md.';
}
const nearest = (value, scale) => scale === CORNER && value > 48 ? 999 : scale.reduce((best, step) => Math.abs(step - value) < Math.abs(best - value) ? step : best);
function sizeHint(text, scale) {
  const shape = scale === CORNER ? /radius["']?\s*:\s*([^;}]+)/gi : /(?:margin|padding|gap)[\w-]*["']?\s*:\s*([^;}]+)/gi;
  const numbers = [...text.matchAll(shape)].flatMap(match => [...match[1].matchAll(/(\d+(?:\.\d+)?)(?:px)?\b(?!%)/g)].map(number => Number(number[1])));
  const wrong = [...new Set(numbers)].filter(number => !scale.includes(number) && number < 900);
  return wrong.length ? `Nearest on the scale: ${wrong.map(number => `${number}px -> ${nearest(number, scale)}px`).join(', ')}.` : '';
}
const HINTS = {
  'raw-color': colourHint,
  spacing: text => sizeHint(text, SPACE),
  radius: text => sizeHint(text, CORNER),
};
/** What to write instead of this line, when that can be said. */
export const hintFor = (rule, text) => HINTS[rule]?.(text) || '';

// Advice: printed for new lines only, and nothing is refused because of it.
export const ADVICE = {
  glass: 'Glass by hand. Take Block, AgentDesk or PopupButton (ui/src/design): they are glass in Lively, flat in Calm and plain on a phone by themselves.',
  movement: 'This moves in Lively, say what it does in Calm: what is only for show stops (html[data-calm=on]), what works or loads goes on.'
    + ' Working, Typing, Loading and Steps do it by themselves. See docs/design/MOVES.md.',
  'wordless-button': 'A button without a word. Only send, microphone, plus and close may be a picture alone. Take Button with a word in it, or CloseButton.',
  'small-button': 'A button under 32 px high. Take Button, or height: var(--ctl-h).',
  'small-text': 'Text under 12 px. The smallest is var(--text-xs), 12 px.',
};
const OUR_GLASS = /^ui\/src\/(?:design|side)\/|^ui\/src\/styles\/side/;
const ALONE = /\b(?:send|mic|microphone|voice|plus|add|close)\b|ICONS\.(?:plus|cross)\b/i;

function wordless(source) {
  return [...source.matchAll(/<button\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*)>([\s\S]{0,600}?)<\/button>/g)]
    .filter(([whole, , inside]) => !ALONE.test(whole) && /^\s*(?:<svg\b[\s\S]*<\/svg>|\{ICONS\.\w+\})\s*$/.test(inside)).map(match => match.index);
}
function smallButtons(source) {
  return [...source.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, selector, body]) => {
    const high = /(?:^|[;\s])(?:min-)?height\s*:\s*(\d+)px/.exec(body);
    return high && Number(high[1]) < 32 && selector.split(',').some(one => /(?:\bbutton|\bbtn|-btn)(?:[.:[][^\s>+~]*)?\s*$/.test(one.trim()) && !one.includes('::'));
  }).map(match => match.index + match[1].length);
}
const smallText = line => [...line.matchAll(/font(?:-size|Size)?["']?\s*:\s*([^;}\n]+)/g)].some(match => {
  const size = /(?:^|\s|["'])(\d+(?:\.\d+)?)px/.exec(match[1]) || /^\s*(\d+(?:\.\d+)?)\s*,?\s*$/.exec(match[1]);
  return size && Number(size[1]) > 0 && Number(size[1]) < 12;
});
const moves = line => /animation(?:-name)?\s*:\s*(?!none|var\()[^;}]*\binfinite\b/.test(line) && !/data-calm|calm:/.test(line);

/** Advice for one file: { rule, line, text }. */
export function adviceFor(source, file) {
  const css = file.endsWith('.css'), lines = source.split('\n'), found = [];
  const add = (rule, index) => { if (!found.some(item => item.rule === rule && item.line === index + 1)) found.push({ rule, file, line: index + 1, text: lines[index].trim().slice(0, 160) }); };
  const lineAt = place => source.slice(0, place).split('\n').length - 1;
  for (const [index, line] of lines.entries()) {
    if (!OUR_GLASS.test(file) && /var\(--pane-/.test(line)) add('glass', index);
    if (moves(line)) add('movement', index);
    if (smallText(line)) add('small-text', index);
  }
  if (css) for (const place of smallButtons(source)) add('small-button', lineAt(place));
  else for (const place of wordless(source)) add('wordless-button', lineAt(place));
  return found;
}
