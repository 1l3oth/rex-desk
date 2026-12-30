// Colours an agent wrote into a widget by hand. They stay as they are when the person changes the theme, so the tool names them once,
// as a hint. The names that follow the theme come from ui/src/side/made-wire.ts.
const OURS = 'ink|muted|accent|good|warn|bad|line|fill|ground', SHOWN = 6;
const NAMES = 'white|black|gray|grey|silver|red|darkred|crimson|firebrick|tomato|coral|salmon|orange|darkorange|gold|yellow|khaki|green|darkgreen|lime|limegreen|seagreen|olive|teal|'
  + 'turquoise|cyan|aqua|blue|darkblue|navy|royalblue|dodgerblue|skyblue|steelblue|slateblue|indigo|purple|violet|magenta|fuchsia|pink|hotpink|orchid|lavender|beige|ivory|'
  + 'brown|chocolate|sienna|tan|maroon|lightgray|lightgrey|darkgray|darkgrey|dimgray|dimgrey|slategray|slategrey|whitesmoke|gainsboro|snow';
const WRITTEN = [/(?<![&.\w])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])/gi, /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.][^)]*\)/gi];
const PLACE = /(?:color|background|fill|stroke|border(?:-[a-z]+)*|shadow|outline|(?:fill|stroke)style)["']?\s*[:=,]\s*["'`]?([^;"'`{}<>]*)/gi;
const NAMED = new RegExp(`(?<![\\w-])(?:${NAMES})(?![\\w-])`, 'gi');

/** Styles, scripts and tags of the page, without the words the person reads. */
const workings = page => [...page.matchAll(/<(style|script)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(found => found[2])
  .concat(page.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '').match(/<[a-z][^>]*>/gi) || []).join('\n');

export function writtenColours(page) {
  const ids = new Set([...page.matchAll(/\bid\s*=\s*["']?([\w-]+)/gi)].map(found => `#${found[1]}`));
  // A start value of one of our names is fine: the real one takes its place.
  const text = workings(page).replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(new RegExp(`--(?:${OURS})\\s*:[^;}]*`, 'g'), '')
    .replace(new RegExp(`var\\(\\s*--(?:${OURS})\\s*,[^()]*(?:\\([^()]*\\))?[^()]*\\)`, 'g'), '');
  const written = WRITTEN.flatMap(shape => text.match(shape) || []).filter(one => !ids.has(one));
  const named = [...text.matchAll(PLACE)].flatMap(found => found[1].match(NAMED) || []);
  return [...new Set([...written, ...named].map(one => one.replace(/\s+/g, ' ').toLowerCase()))];
}
/** One line for the agent, or nothing. */
export function colourHint(page) {
  const all = writtenColours(page), more = all.length - SHOWN;
  if (!all.length) return [];
  return [`These colours are written by hand and do not follow the person's theme: ${all.slice(0, SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}. `
    + 'Use var(--ink) for text, var(--muted) for quiet text, var(--accent) for the one thing that counts, '
    + 'var(--good), var(--warn) or var(--bad) for a state, var(--line) for lines, var(--fill) for areas.'];
}
