// The one way the HTML of a banner is cleaned, for the server, the preview and the app. What comes out is built anew from the short
// lists below, piece by piece: nothing gets through because it looked harmless. No script, no form, no picture and no link but the
// ones we know. What was left out is told in plain words (gone) to the one who saved it.
const TAGS = new Set('div section article header footer p span b strong i em small h1 h2 h3 ul ol li br hr img a button table tr td th figure figcaption style'.split(' '));
const EMPTY = new Set(['br', 'hr', 'img']);
// These go with everything inside them. The first ones are read as plain text up to their own end tag, as a browser does.
const AS_TEXT = new Set('script iframe noscript noembed noframes xmp textarea title'.split(' '));
const WHOLE = new Set('template svg math object select audio video canvas'.split(' '));
// Left out without a word: they belong to a whole page, or do nothing here anyway.
const QUIET_TAGS = new Set('html head body meta title tbody thead tfoot'.split(' '));
const QUIET_NAMES = new Set('target rel type loading decoding'.split(' '));
const SIZED = new Set(['img', 'table', 'td', 'th']);
const DEEP = 60, GONE_MAX = 12, LINK_MAX = 500;
const MARKS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

const escapeValue = text => text.replace(/[&<>"]/g, mark => MARKS[mark]);
// Words keep the marks that were written for them (&nbsp; and the like). Every other sign is only a sign.
const escapeWords = text => text.replace(/&(?!(?:[a-z][a-z0-9]{1,31}|#\d{1,7}|#x[0-9a-f]{1,6});)|[<>]/gi, mark => MARKS[mark[0]]);
// Without control characters and the marks that turn the reading direction around.
const tidy = text => text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').replace(/[\p{Cs}\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '');
const letterOf = code => (code < 32 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '' : String.fromCodePoint(code));
const unmark = text => tidy(text.replace(/&(?:#(\d{1,7});?|#x([0-9a-f]{1,6});?|(amp|lt|gt|quot|apos|nbsp);)/gi,
  (_, ten, hex, name) => (name ? NAMED[name.toLowerCase()] : letterOf(Number.parseInt(ten || hex, ten ? 10 : 16)))));
const short = text => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

// ---------- addresses ----------
const escapeRule = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const PICTURE_NAME = String.raw`[a-z0-9-]{8,64}\.(?:png|jpg|webp|gif)`;
const isPicture = (value, pictures) => value.startsWith(pictures) && new RegExp(`^${PICTURE_NAME}$`).test(value.slice(pictures.length));
// An address of the list: a name, or a name with the beginning of a path. www. in front is the same place.
export function linkOf(value, links) {
  let url;
  try { url = new URL(value.trim()); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > LINK_MAX) return '';
  const host = url.hostname.replace(/^www\./, '');
  const known = links.some(each => {
    const slash = each.indexOf('/'), name = slash < 0 ? each : each.slice(0, slash), path = slash < 0 ? '' : each.slice(slash);
    return host === name && (!path || url.pathname === path || url.pathname.startsWith(`${path}/`));
  });
  return known ? url.href : '';
}
const placeOf = value => { try { return new URL(value.trim()).hostname || short(value); } catch { return short(value); } };

// ---------- styles ----------
const FUNCTIONS = new Set(`rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark var env calc min max clamp round abs sign
  linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient
  translate translatex translatey translatez translate3d scale scalex scaley scalez scale3d rotate rotatex rotatey rotatez rotate3d
  skew skewx skewy matrix matrix3d perspective cubic-bezier steps linear blur brightness contrast drop-shadow grayscale hue-rotate
  invert opacity saturate sepia circle ellipse inset polygon minmax repeat fit-content counter counters`.split(/\s+/));
const withoutStrings = text => text.replace(/"[^"]*"|'[^']*'/g, '""');

// One sign that was written with a backslash. Letters and signs of other languages are that letter; everything else is nothing.
function unescapeAt(css, at) {
  const hex = /^[0-9a-f]{1,6}/i.exec(css.slice(at + 1, at + 7))?.[0];
  if (!hex) return { text: '', after: at + 2 };
  const letter = tidy(letterOf(Number.parseInt(hex, 16))), after = at + 1 + hex.length;
  return { text: /^[\w-]$/.test(letter) || letter > '\u009f' ? letter : '', after: /\s/.test(css[after] || '') ? after + 1 : after };
}
function stringAt(css, from) {
  const mark = css[from];
  let text = mark, at = from + 1;
  while (at < css.length && css[at] !== mark && css[at] !== '\n') {
    if (css[at] === '\\') { const letter = unescapeAt(css, at); text += letter.text; at = letter.after; }
    else { if (css[at] !== '<') text += css[at]; at += 1; }
  }
  return css[at] === mark ? { text: text + mark, after: at + 1, bad: false } : { text: '', after: at, bad: true };
}
// The pieces of a style sheet, each with the sign that ends it: { } or ;. Comments are gone, and so is every "<" and backslash.
function piecesOf(css) {
  const pieces = [];
  let text = '', bad = false, inside = 0, at = 0;
  const end = sign => { pieces.push({ text: text.trim(), end: sign, bad: bad || inside > 0 }); text = ''; bad = false; inside = 0; };
  while (at < css.length) {
    const sign = css[at];
    if (sign === '/' && css[at + 1] === '*') { const close = css.indexOf('*/', at + 2); at = close < 0 ? css.length : close + 2; text += ' '; continue; }
    if (sign === '"' || sign === "'") { const string = stringAt(css, at); text += string.text; bad ||= string.bad; at = string.after; continue; }
    if (sign === '\\') { const letter = unescapeAt(css, at); text += letter.text; at = letter.after; continue; }
    if (sign === '(') inside += 1;
    if (sign === ')') { bad ||= inside === 0; inside -= 1; }
    if (sign === '{' || sign === '}' || (sign === ';' && inside <= 0)) end(sign);
    else if (sign !== '<') text += sign;
    at += 1;
  }
  end('');
  return pieces;
}

const PROPERTY = /^(?:--[\w-]{1,40}|-?[a-z][a-z-]{1,40})$/i, NO_PROPERTY = new Set(['behavior', '-moz-binding']);
const VALUE = /^[\w\s.,:%#()[\]+*/!"\u00a0-\u{10ffff}-]+$/u;
// "color: red", or nothing. A function that is not on the list goes, and so does every address but the one of a picture of ours.
function declaration({ text, bad }, state) {
  if (!text && !bad) return '';
  const colon = text.indexOf(':'), name = text.slice(0, Math.max(0, colon)).trim();
  const raw = text.slice(colon + 1).trim().replace(/\s+/g, ' ');
  const address = /(?<![\w-])url\(\s*(["']?)([^"'()\s]*)\1\s*\)/gi;
  let strange = '';
  const value = raw.replace(address, (all, _, to) => { if (isPicture(to, state.pictures)) return `url("${to}")`; strange ||= to; return all; });
  const ours = new RegExp(`(?<![\\w-])url\\("${escapeRule(state.pictures)}${PICTURE_NAME}"\\)`, 'g');
  const bare = withoutStrings(value.replace(ours, ' ')), called = [...bare.matchAll(/(?<![\w-])([\w-]*)\(/g)].map(found => found[1].toLowerCase());
  const known = called.every(each => !each || FUNCTIONS.has(each));
  if (!bad && PROPERTY.test(name) && !NO_PROPERTY.has(name.toLowerCase()) && known && value && (VALUE.test(bare) || !bare.trim())) {
    return `${name.startsWith('--') ? name : name.toLowerCase()}: ${value}`;
  }
  if (strange || called.includes('url')) state.tell(`The picture in "${short(name)}" (${placeOf(strange || 'an address')}) was taken out. Only pictures that were added here are shown.`);
  else state.tell(`The style "${short(text || 'with a text that never ends')}" was taken out.`);
  return '';
}
const inlineStyle = (css, state) => {
  const pieces = piecesOf(css), end = pieces.findIndex(each => each.end === '{' || each.end === '}');
  if (end >= 0) state.tell(`"${short(pieces[end].text)}" was taken out: a style="" has no { or }.`);
  return (end < 0 ? pieces : pieces.slice(0, end)).map(each => declaration(each, state)).filter(Boolean).join('; ');
};

const SELECTOR = /^[\w\s.,:>+~*()[\]="'|^$%#-]+$/, GROUP = /^@(?:media|supports)\b[\w\s:(),.>=/%-]*$/i, MOVES = /^@(?:-webkit-)?keyframes\s+[\w-]+$/i;
// Reads on from line.at. Rules may stand in @media, @supports and @keyframes, one inside the other three deep, and nowhere else.
function rulesFrom(line, state, deep) {
  const rules = [];
  while (line.at < line.pieces.length) {
    const { text, end, bad } = line.pieces[line.at++];
    if (end === '}') { if (deep) break; continue; }
    if (end !== '{') { if (text) state.tell(`"${short(text)}" was taken out of the styles.`); continue; }
    if (!bad && deep < 3 && (GROUP.test(text) || MOVES.test(text))) {
      const inner = rulesFrom(line, state, deep + 1);
      if (inner.length) rules.push(`${text.replace(/\s+/g, ' ')} {`, ...inner.map(each => `  ${each}`), '}');
    } else if (!bad && SELECTOR.test(text)) {
      const inner = declarationsFrom(line, state);
      if (inner.length) rules.push(`${text.replace(/\s+/g, ' ')} {`, ...inner.map(each => `  ${each};`), '}');
    } else { skipBlock(line); state.tell(`"${short(text)}" was taken out of the styles.`); }
  }
  return rules;
}
function declarationsFrom(line, state) {
  const found = [];
  while (line.at < line.pieces.length) {
    const piece = line.pieces[line.at++];
    if (piece.end === '{') { skipBlock(line); state.tell(`"${short(piece.text)}" was taken out: a style cannot stand inside another one.`); continue; }
    const one = declaration(piece, state);
    if (one) found.push(one);
    if (piece.end === '}') break;
  }
  return found;
}
function skipBlock(line) {
  for (let open = 1; open > 0 && line.at < line.pieces.length; line.at++) {
    const { end } = line.pieces[line.at];
    if (end === '{') open += 1; else if (end === '}') open -= 1;
  }
}

// ---------- tags ----------
const skip = (source, at, signs) => { let next = at; while (next < source.length && signs.includes(source[next])) next += 1; return next; };
const SPACE = ' \n\t\f';
// What stands behind a name: = and a value, in quotes or not. Null when the source ends in the middle of it.
function valueAt(source, from) {
  const is = skip(source, from, SPACE);
  if (source[is] !== '=') return { text: '', after: from };
  const at = skip(source, is + 1, SPACE), quote = source[at];
  if (quote === '"' || quote === "'") { const close = source.indexOf(quote, at + 1); return close < 0 ? null : { text: source.slice(at + 1, close), after: close + 1 }; }
  let after = at;
  while (after < source.length && source[after] !== '>' && !SPACE.includes(source[after])) after += 1;
  return { text: source.slice(at, after), after };
}
// The tag that begins at "<", or null when it never ends. A second attribute of the same name does not count, as in a browser.
function tagAt(source, from) {
  const closing = source[from + 1] === '/', name = /^[^\s/>]*/.exec(source.slice(from + (closing ? 2 : 1), from + 42))[0], given = new Map();
  let at = from + (closing ? 2 : 1) + name.length;
  for (;;) {
    at = skip(source, at, `${SPACE}/`);
    if (at >= source.length) return null;
    if (source[at] === '>') return { name: name.toLowerCase(), closing, given, after: at + 1 };
    let end = at + 1;
    while (end < source.length && !`${SPACE}/>=`.includes(source[end])) end += 1;
    const key = source.slice(at, end).toLowerCase(), value = valueAt(source, end);
    if (!value) return null;
    if (!given.has(key)) given.set(key, unmark(value.text));
    at = value.after;
  }
}
// Where the text of a script and its kind ends: behind its own end tag, or at the end of everything.
function endOfText(source, from, name) {
  const close = new RegExp(`</${name}(?=[\\s/>])`, 'gi'); close.lastIndex = from;
  const found = close.exec(source);
  if (!found) return { text: source.slice(from), after: source.length };
  const end = source.indexOf('>', close.lastIndex);
  return { text: source.slice(from, found.index), after: end < 0 ? source.length : end + 1 };
}
function endOfWhole(source, from, name) {
  const tag = new RegExp(`<(/?)${name}(?=[\\s/>])`, 'gi'); tag.lastIndex = from;
  for (let open = 1, found = tag.exec(source); found; found = tag.exec(source)) {
    open += found[1] ? -1 : 1;
    if (!open) { const end = source.indexOf('>', tag.lastIndex); return end < 0 ? source.length : end + 1; }
  }
  return source.length;
}

const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/;
// The value as it may stay, '' when it goes. Asked for the names each tag may have.
const VALUES = {
  class: value => value.replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200),
  style: (value, state) => inlineStyle(value, state),
  alt: value => value.replace(/\s+/g, ' ').trim().slice(0, 200),
  width: value => /^\d{1,4}%?$/.exec(value.trim())?.[0] || '', height: value => /^\d{1,4}%?$/.exec(value.trim())?.[0] || '',
  'data-copy': value => CODE.exec(value.trim())?.[0] || '', 'data-code': value => CODE.exec(value.trim())?.[0] || '',
  href: (value, state) => linkOf(value, state.links), src: (value, state) => (isPicture(value.trim(), state.pictures) ? value.trim() : ''),
};
const MAY = { a: ['href'], img: ['src', 'alt', 'width', 'height'], button: ['data-copy', 'data-code'] };
const mayHave = (tag, name) => name === 'class' || name === 'style' || Boolean(MAY[tag]?.includes(name)) || (SIZED.has(tag) && (name === 'width' || name === 'height'));
function attributes({ name: tag, given }, state) {
  const kept = [];
  for (const [name, value] of given) {
    if (!mayHave(tag, name)) { if (!QUIET_NAMES.has(name)) state.tell(`"${short(name)}" on <${tag}> was taken out.`); continue; }
    const clean = VALUES[name](value, state);
    if (clean || name === 'alt') kept.push(`${name}="${escapeValue(clean)}"`);
  }
  return kept;
}
// Tags that are nothing without what they point at. Why it goes, or ''.
function useless(tag, state) {
  const has = name => tag.given.has(name) && Boolean(VALUES[name](tag.given.get(name), state));
  if (tag.name === 'a' && !has('href')) return tag.given.get('href')
    ? `The link to ${placeOf(tag.given.get('href'))} is not on the list of addresses, so only its words stay.` : 'A link without an address became plain words.';
  if (tag.name === 'img' && !has('src')) return `The picture from ${placeOf(tag.given.get('src') || 'nowhere')} was taken out. Only pictures that were added here are shown.`;
  if (tag.name === 'button' && !has('data-copy') && !has('data-code'))
    return 'A button without data-copy or data-code does nothing, so only its words stay. A code has 2 to 40 letters, numbers, - or _.';
  return '';
}

function opened(tag, state) {
  const why = useless(tag, state);
  if (why || state.open.length >= DEEP) { state.tell(why || 'Some tags stood too deep inside each other and were taken out.'); return; }
  // A new paragraph, point or cell ends the one before it, as in a browser.
  if (state.open.at(-1) === tag.name && ['p', 'li', 'td', 'th', 'tr'].includes(tag.name)) state.out.push(`</${state.open.pop()}>`);
  state.out.push(`<${[tag.name, ...attributes(tag, state)].join(' ')}>`);
  if (!EMPTY.has(tag.name)) state.open.push(tag.name);
}
function closed(name, state) {
  if (!state.open.includes(name)) return;
  for (let last = ''; last !== name;) { last = state.open.pop(); state.out.push(`</${last}>`); }
}
// One tag and what goes with it. Gives back where to read on.
function takeTag(source, tag, state) {
  const { name, closing, after } = tag;
  if (name === 'style' && !closing) {
    const sheet = endOfText(source, after, name), rules = rulesFrom({ pieces: piecesOf(sheet.text), at: 0 }, state, 0);
    if (rules.length) state.out.push(`<style>\n${rules.join('\n')}\n</style>`);
    return sheet.after;
  }
  if (TAGS.has(name)) { if (closing) closed(name, state); else opened(tag, state); return after; }
  if (!closing && !QUIET_TAGS.has(name)) state.tell(`<${short(name)}> was taken out.`);
  if (closing || !(AS_TEXT.has(name) || WHOLE.has(name))) return after;
  return AS_TEXT.has(name) ? endOfText(source, after, name).after : endOfWhole(source, after, name);
}
function endOfNote(source, at) {
  const long = source.startsWith('<!--', at), close = source.indexOf(long ? '-->' : '>', at + 2);
  return close < 0 ? source.length : close + (long ? 3 : 1);
}
// links: the addresses a link may go to, like "rexdesk.app" or "github.com/1l3oth". pictures: what every picture's address begins with.
export function cleanBanner(given, { links = [], pictures = '' } = {}) {
  const source = tidy(String(given ?? '')), gone = new Set(), state = { links, pictures, out: [], open: [], tell: words => { if (gone.size < GONE_MAX) gone.add(words); } };
  let at = 0;
  while (at < source.length) {
    const next = source.indexOf('<', at);
    state.out.push(escapeWords(source.slice(at, next < 0 ? source.length : next)));
    if (next < 0) break;
    if (/^<\/?[a-z]/i.test(source.slice(next, next + 3))) {
      const tag = tagAt(source, next);
      if (!tag) { state.tell('The last tag never ends, so it was taken out.'); break; }
      at = takeTag(source, tag, state);
    } else if (/^<[!?/]/.test(source.slice(next, next + 2))) at = endOfNote(source, next);
    else { state.out.push('&lt;'); at = next + 1; }
  }
  while (state.open.length) state.out.push(`</${state.open.pop()}>`);
  return { html: state.out.join('').trim(), gone: [...gone] };
}

// There is something to see in it: a word or a picture. html: only what cleanBanner gave.
export const showsSomething = (html = '') => /\S/.test(html.replace(/<style>[^]*?<\/style>/g, '').replace(/<img [^>]*>/g, 'x').replace(/<[^>]*>/g, ''));

// ---------- the page a banner stands in ----------
// The names a banner may use for its colours. The app gives the ones of the person's theme, the preview these.
export const BANNER_COLOURS = {
  dark: { ink: '#e8ecf2', muted: '#9aa5b5', accent: '#5aa2ff', 'accent-ink': '#04152d', good: '#62d29b', warn: '#f0b03c', bad: '#f0786c', line: 'rgba(255,255,255,.12)', ground: '#171a20' },
  light: { ink: '#1b1f26', muted: '#59636f', accent: '#1763d8', 'accent-ink': '#ffffff', good: '#17752f', warn: '#8a5a00', bad: '#c4271d', line: 'rgba(20,30,50,.14)', ground: '#ffffff' },
};
// What stands before every banner, so it looks the same here and in the app. It is little: a banner brings its own look. One without any
// (only words, a picture, a link) gets some room around it, so a few plain lines are a banner too.
export const BANNER_BASE = `*,*::before,*::after{box-sizing:border-box}html,body{margin:0;background:var(--ground)}
body{display:flow-root;overflow-wrap:anywhere;color:var(--ink);font:15px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Noto Sans Khmer","Khmer UI",sans-serif}
h1,h2,h3,p,ul,ol,figure{margin:0}h1,h2,h3{line-height:1.2;text-wrap:balance}img{max-width:100%;height:auto;vertical-align:middle}a{color:var(--accent)}
body:not(:has(style,[style])){padding:28px 60px 28px 28px}body:not(:has(style,[style]))>*+*{margin-top:12px}
button{border:1px solid var(--line);border-radius:10px;padding:8px 16px;background:transparent;color:var(--ink);font:inherit;font-weight:600;cursor:pointer}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}`;
// The whole page for a frame. html: only what cleanBanner gave. The page itself says that no script runs and where pictures come from.
// The frame needs sandbox="allow-same-origin allow-scripts": without the second word Safari does not tell the page around it about a press,
// so links and codes would do nothing on an iPhone.
export function bannerPage(html, { dark = true, lang = 'en', colours = {}, pictures = 'https://api.rexdesk.dev/news/pic/' } = {}) {
  const named = Object.entries({ ...BANNER_COLOURS[dark ? 'dark' : 'light'], ...colours }).map(([name, value]) => `--${name}:${value}`).join(';');
  const only = `default-src 'none'; style-src 'unsafe-inline'; img-src ${pictures}`;
  const rules = `<meta http-equiv="Content-Security-Policy" content="${only}"><meta name="viewport" content="width=device-width"><base target="_blank">`;
  const head = `<meta charset="utf-8">${rules}<style>:root{color-scheme:${dark ? 'dark' : 'light'};${named}}${BANNER_BASE}</style>`;
  return `<!doctype html><html lang="${lang}"><head>${head}</head><body>${html}</body></html>`;
}
