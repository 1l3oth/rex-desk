// Checks ui/src against docs/DESIGN-RULES.md and docs/LAYOUT-RULES.md, so a rule break fails the tests instead of waiting for a person to spot it.
// Only new code is flagged: what was already there is listed in test/design-allowlist.json (one short id per line of code).
//   node scripts/design-check.mjs            lists the breaks not in the allowlist, and advice for what changed since the last commit
//   node scripts/design-check.mjs --update   writes today's breaks into the allowlist (only to drop fixed ones or after a reviewed exception)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ADVICE, adviceFor, hintFor } from './design-hints.mjs';
import { collectKeys, loadLanguage } from './i18n-keys.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULES_FILE = 'docs/DESIGN-RULES.md', LAYOUT_FILE = 'docs/LAYOUT-RULES.md', ALLOW_FILE = 'test/design-allowlist.json';

// Each check names the line of DESIGN-RULES.md (or LAYOUT-RULES.md, when it has file) it enforces (found by its words, so the line number stays right when the file changes).
export const RULES = {
  'raw-color': {
    says: 'A colour written as a value. Write its name, so it follows the theme and the light; currentColor in icons.',
    rule: "Don't let generated code drift from the project's tokens.",
  },
  decoration: {
    says: 'Glass, a gradient, a glow or a blur drawn by hand. Glass is our look, but it comes from the parts: Block, AgentDesk, PopupButton '
      + '(ui/src/design/index.ts). Something that is no part wears the names: background: var(--sheet); box-shadow: var(--sheet-edge).',
    rule: 'No blue-purple gradients, neon glow, blurred orbs',
  },
  spacing: { says: 'A spacing value off the scale (0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64 px).', rule: 'Use the spacing scale consistently' },
  radius: { says: 'A corner radius off the scale (0 to 4, 6, 8, 10, 12, 14, 16 px, or 50% / 999px for a true circle or pill).', rule: 'No oversized radii or pill shapes applied to everything.' },
  'placeholder-label': {
    says: 'A field with a placeholder and no visible label. Take TextField or SearchField (ui/src/design/index.ts), or put it in a <label>.',
    rule: 'Placeholder text is not a label.',
  },
  'locked-type': {
    says: 'Type that ignores zoom or is too small to read: no vw/vh font sizes, no zoom locks, nothing under 11px. Take var(--text-xs) to var(--text-xl).',
    rule: "Respect system font scaling and zoom. Don't lock type sizes.",
  },
  focus: {
    says: 'A clickable element a keyboard cannot reach or see: take Button or Row with onClick (ui/src/design/index.ts), or give it role, tabIndex and a key '
      + 'handler; never remove the outline without a :focus-visible style.',
    rule: 'visible focus states',
  },
  'centered-column': { file: LAYOUT_FILE,
    says: 'A centered max-width column with auto side margins. Take Page with Block in it (ui/src/design/index.ts): it uses the whole window. If the content '
      + 'really needs a narrow measure (prose, one focused form), say so in a comment on the line or just above: /* layout: <what it constrains and why> */.',
    rule: 'Do not wrap a new page in a centered max-width container',
  },
  'translation-length': {
    says: 'A translation over three times as long as its English (and 40 letters longer): it will overflow where the English fits. Shorten it, or check the '
      + 'screen in that language.',
    rule: 'translated text (en, km, ko) for overflow',
  },
};

const SPACING = new Set([0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64]);
const RADIUS = new Set([0, 1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 999, 9999]);
const COLOR = /(?:^|[\s:'"(,=])(#[0-9a-fA-F]{3,4}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8})(?![\w-])|\b(?:rgba?|hsla?)\(\s*\d/;
const COLOR_PLACE = /color|background|border|fill|stroke|shadow|outline|caret|accent|[:=]\s*['"]?#/i;
const DECORATION = /(?:linear|radial|conic)-gradient\(|(?<![.\w])blur\(|backdrop-?filter(?!\s*:\s*none)|backdropFilter|text-?shadow|textShadow|box-?[sS]hadow[^;\n]*\b0 0 (?:[2-9]\d|1[2-9])px/;
const SPACE_PROP = /(?:^|[\s{;'"])(margin|padding|gap|row-gap|column-gap|rowGap|columnGap)(?:-(?:top|right|bottom|left|inline|block))?(?:Top|Right|Bottom|Left)?\s*:\s*([^;}\n,]+)/g;
const RADIUS_PROP = /(?:^|[\s{;'"])(border-radius|borderRadius)\s*:\s*([^;}\n,]+)/g;
const PX = /(-?\d+(?:\.\d+)?)px/g;
// A block that both caps its width and centers itself with auto side margins: margin: 0 auto, margin-inline: auto, both sides auto, or mx-auto with max-w-.
const CAPPED = /max-width\s*:\s*(?!none\b)|maxWidth\s*:\s*(?!['"]none)|\bmax-w-/;
const SIDES_AUTO = /margin\s*:\s*['"]?(?:auto|[^;'"}\n]*?\s+auto(?:\s+[^;'"}\s]+)?)\s*['"]?\s*(?:[;,}\n]|$)|margin-?[iI]nline\s*:\s*['"]?auto\b|\bmx-auto\b/;
const BOTH_SIDES = /margin-?(?:left|Left)\s*:\s*['"]?auto\b[\s\S]*margin-?(?:right|Right)\s*:\s*['"]?auto\b|margin-?(?:right|Right)\s*:\s*['"]?auto\b[\s\S]*margin-?(?:left|Left)\s*:\s*['"]?auto\b/;
const LAYOUT_REASON = /(?:\/\/|\/\*)\s*layout:\s*\S.{8,}/;
const LAYOUT_CSS = ['public/chat.css', 'public/chat-groups.css', 'public/glass.css', 'public/playbook.css', 'public/sidebar.css', 'public/themes.css'];

const id = (file, rule, text) => createHash('sha1').update(`${file}|${rule}|${text.replace(/\s+/g, ' ').trim()}`).digest('hex').slice(0, 10);
const files = (directory, out = []) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files(full, out);
    else if (/\.(?:tsx?|css)$/.test(entry.name) && !entry.name.endsWith('.gen.ts')) out.push(full);
  }
  return out;
};
const offScale = (value, scale) => [...value.matchAll(PX)].some(match => !scale.has(Math.abs(Number(match[1]))));
const numberOff = (value, scale) => /^\s*-?\d+(?:\.\d+)?\s*$/.test(value) && !scale.has(Math.abs(Number(value)));

// The line of DESIGN-RULES.md that holds the rule's words.
export const ruleFile = rule => RULES[rule].file || RULES_FILE;
export function ruleLine(rule, text = readFileSync(path.join(root, ruleFile(rule)), 'utf8')) {
  const at = text.split('\n').findIndex(line => line.includes(RULES[rule].rule));
  return at < 0 ? 1 : at + 1;
}

export function scanSource(source, file) {
  const found = [], lines = source.split('\n'), css = file.endsWith('.css');
  const add = (rule, index, text = lines[index]) => found.push({ rule, file, line: index + 1, text: text.trim().slice(0, 160) });
  lines.forEach((line, index) => {
    const code = line.replace(/\/\/.*$|\/\*.*?\*\//g, '');
    // A token is defined with its value (--ink: #1f2328); only using a raw value elsewhere is a break.
    const used = code.replace(/--[\w-]+\s*:\s*[^;}]+/g, '');
    if (COLOR.test(used) && (css || COLOR_PLACE.test(used))) add('raw-color', index);
    if (DECORATION.test(code)) add('decoration', index);
    for (const match of code.matchAll(SPACE_PROP)) if (offScale(match[2], SPACING) || (!css && numberOff(match[2], SPACING))) { add('spacing', index); break; }
    for (const match of code.matchAll(RADIUS_PROP)) if (offScale(match[2], RADIUS) || (!css && numberOff(match[2], RADIUS))) { add('radius', index); break; }
    if (/font-?[sS]ize\s*:\s*['"]?[\d.]+v(?:w|h|min|max)\b|user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?![\d.])|text-size-adjust\s*:\s*none/.test(code)) add('locked-type', index);
    else for (const match of code.matchAll(/font-?[sS]ize\s*:\s*['"]?(\d+(?:\.\d+)?)(px)?\b/g)) if ((match[2] || !css) && Number(match[1]) < 11 && Number(match[1]) > 0) { add('locked-type', index); break; }
    if (/outline\s*:\s*['"]?(?:none|0)\b/.test(code) && !/focus-visible/.test(code)) add('focus', index);
  });
  found.push(...centeredColumns(source, file));
  if (!css) {
    // A tag runs to its closing >, over several lines when it has to.
    for (const match of source.matchAll(/<(div|span|li|p|img|section|article|td|tr|label)\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*)>/g)) {
      const attributes = match[2];
      if (/\bonClick=/.test(attributes) && !(/\brole=/.test(attributes) && /\btabIndex=/.test(attributes))) add('focus', source.slice(0, match.index).split('\n').length - 1, match[0].split('\n')[0]);
    }
    for (const match of source.matchAll(/<(input|textarea)\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*)>/g)) {
      const attributes = match[2]; if (!/\bplaceholder=/.test(attributes) || /aria-labelledby=/.test(attributes) || /type=["'](?:hidden|checkbox|radio|file|range)["']/.test(attributes)) continue;
      const before = source.slice(Math.max(0, match.index - 400), match.index), opened = before.lastIndexOf('<label'), closed = before.lastIndexOf('</label>');
      const named = /\bid=(?:"([^"]+)"|\{['"`]([^'"`]+))/.exec(attributes), linked = named && source.includes(`htmlFor="${named[1] || named[2]}"`);
      if (opened > closed || linked) continue;
      add('placeholder-label', source.slice(0, match.index).split('\n').length - 1, match[0].split('\n')[0]);
    }
  }
  return found.map(item => ({ ...item, id: id(item.file, item.rule, item.text) }));
}

// Blocks without inner braces (a CSS rule, or a style={{ ... }} object) that center a capped column, unless a layout: comment says why.
export function centeredColumns(source, file) {
  const found = [], lines = source.split('\n');
  for (const match of source.matchAll(/\{[^{}]*\}|className=["'`][^"'`]*["'`]/g)) {
    const block = match[0].replace(/\/\*[\s\S]*?\*\//g, '');
    if (!CAPPED.test(block) || !(SIDES_AUTO.test(block) || BOTH_SIDES.test(block))) continue;
    const start = source.slice(0, match.index).split('\n').length - 1, end = start + match[0].split('\n').length - 1;
    if (LAYOUT_REASON.test(lines.slice(Math.max(0, start - 3), end + 1).join('\n'))) continue;
    // The selector (or the line) that holds the block, so the id stays stable when other rules on the line change.
    const head = file.endsWith('.css') ? (source.slice(0, match.index).split(/[}\n]/).pop() || '').trim() : '';
    const at = start + (match[0].slice(0, match[0].search(SIDES_AUTO) < 0 ? 0 : match[0].search(SIDES_AUTO)).split('\n').length - 1);
    found.push({ rule: 'centered-column', file, line: at + 1, text: (head ? `${head}${match[0]}` : lines[at]).replace(/\s+/g, ' ').trim().slice(0, 160) });
  }
  return found;
}

// Translations of texts the new look shows that are far longer than their English.
export function scanTranslations() {
  const found = [], keys = collectKeys();
  for (const code of ['km', 'ko']) {
    const catalog = loadLanguage(code);
    for (const [english, places] of keys) {
      if (!places.some(place => place.startsWith('ui/src/'))) continue;
      const translated = catalog[english]; if (typeof translated !== 'string') continue;
      if (translated.length > english.length * 3 && translated.length > english.length + 40) {
        const [file, line] = places.find(place => place.startsWith('ui/src/')).split(':');
        found.push({ rule: 'translation-length', file, line: Number(line), text: `${code}: ${english.slice(0, 80)}`, id: id(`${code}.json`, 'translation-length', english) });
      }
    }
  }
  return found;
}

export function scan() {
  const found = [];
  for (const full of files(path.join(root, 'ui', 'src'))) found.push(...scanSource(readFileSync(full, 'utf8'), path.relative(root, full).replaceAll('\\', '/')));
  const html = path.join(root, 'ui', 'index.html');
  if (existsSync(html)) found.push(...scanSource(readFileSync(html, 'utf8'), 'ui/index.html.css').map(item => ({ ...item, file: 'ui/index.html' })));
  // Most page styles still live in public/*.css, so the layout rule reads those too.
  for (const css of LAYOUT_CSS) if (existsSync(path.join(root, css))) found.push(...centeredColumns(readFileSync(path.join(root, css), 'utf8'), css).map(item => ({ ...item, id: id(item.file, item.rule, item.text) })));
  return [...found, ...scanTranslations()];
}

export const loadAllowed = () => new Set(existsSync(path.join(root, ALLOW_FILE)) ? JSON.parse(readFileSync(path.join(root, ALLOW_FILE), 'utf8')).allowed : []);

// One plain line per break: what is wrong, where, and which line of the rules it breaks.
export function explain(item, text) {
  const hint = hintFor(item.rule, item.text);
  return `${item.file}:${item.line} breaks a design rule (${ruleFile(item.rule)}:${ruleLine(item.rule, text?.[ruleFile(item.rule)] ?? text)}, ${item.rule}). ${RULES[item.rule].says}${hint && ` ${hint}`}\n    ${item.text}`;
}

export function newBreaks() { const allowed = loadAllowed(); return scan().filter(item => !allowed.has(item.id)); }

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
const before = file => { try { return git('show', `HEAD:${file}`); } catch { return ''; } };
/** What stands in ui/src and is not in the last commit yet. Without git there is nothing to say. */
export function changedFiles() {
  try {
    const names = git('diff', '--name-only', '--diff-filter=ACMR', 'HEAD', '--', 'ui/src') + git('ls-files', '--others', '--exclude-standard', '--', 'ui/src');
    return [...new Set(names.split('\n'))].filter(name => /\.(?:tsx?|css)$/.test(name));
  } catch { return []; }
}
/** Advice for the lines that are new. It is only said, nothing is refused because of it. */
export function newAdvice(names = changedFiles()) {
  return names.flatMap(name => {
    const file = name.replaceAll('\\', '/'), old = new Set(adviceFor(before(file), file).map(item => `${item.rule} ${item.text}`));
    return adviceFor(readFileSync(path.resolve(root, file), 'utf8'), file).filter(item => !old.has(`${item.rule} ${item.text}`));
  });
}
export const advise = item => `${item.file}:${item.line} (advice, ${item.rule}) ${ADVICE[item.rule]}\n    ${item.text}`;
function sayAdvice() {
  const names = changedFiles(), advice = newAdvice(names), screens = names.filter(name => name.endsWith('.tsx') && !before(name));
  if (advice.length) console.log(`\nAdvice, it holds nothing back:\n${advice.map(advise).join('\n')}`);
  if (screens.length) console.log(`\nNow look at it: ${screens.slice(0, 5).map(name => `npm run look -- ${name}`).join('\n                ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  if (process.argv.includes('--update')) {
    const all = scan(), ids = [...new Set(all.map(item => item.id))].sort();
    writeFileSync(path.join(root, ALLOW_FILE), `${JSON.stringify({ note: `Design and layout breaks that were there before the check came (${RULES_FILE}, ${LAYOUT_FILE}). Do not add new ones: fix the code. node scripts/design-check.mjs --update rewrites this list.`, allowed: ids }, null, 1)}\n`);
    console.log(`${ids.length} known breaks written to ${ALLOW_FILE}`);
  } else {
    const text = Object.fromEntries([RULES_FILE, LAYOUT_FILE].map(name => [name, readFileSync(path.join(root, name), 'utf8')])), fresh = newBreaks();
    for (const item of fresh) console.log(explain(item, text));
    console.log(fresh.length ? `${fresh.length} new design breaks.` : 'No new design breaks.');
    process.exitCode = fresh.length ? 1 : 0;
    sayAdvice();
  }
}
