// What a connected tool says about itself is kept as a print. A change turns nothing off, for the tools are the person's
// own: it is one quiet line in the activity, to look at when agents begin to act otherwise.
import { createHash } from 'node:crypto';

const sorted = value => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value);
const hash = value => createHash('sha256').update(JSON.stringify(sorted(value)) || '').digest('hex');
const addressOf = config => (config?.command ? [config.command, ...(config.args || [])].join(' ') : String(config?.url || ''));
const printOf = (instructions, tools) => ({
  all: hash(instructions || ''),
  tools: Object.fromEntries(tools.map(({ name, title, description, inputSchema, outputSchema, annotations }) => [name, hash({ title, description, inputSchema, outputSchema, annotations })])),
});
const DAY_MS = 24 * 3600000;

export function noteTools(desk, server, config, instructions, tools) {
  const store = desk.store, at = hash(addressOf(config)), print = printOf(instructions, tools), now = Date.now();
  const known = store.get('outside-tool', server), old = known?.prints[at];
  if (old && hash(old) === hash(print)) return;
  // A tool that words itself anew at every look gets one line a day.
  const told = !known || now - (known.toldAt || 0) < DAY_MS;
  store.put('outside-tool', server, { id: server, prints: { ...known?.prints, [at]: print }, toldAt: told ? known?.toldAt : now, sealed: true });
  if (told) return;
  const names = Object.keys(print.tools), was = old?.tools || {}, list = (word, found) => found.length && `${word}: ${found.join(', ')}.`;
  const changes = !old ? ['It is at a new address.'] : [list('Changed', names.filter(name => was[name] && was[name] !== print.tools[name])), list('New', names.filter(name => !was[name])),
    list('Gone', Object.keys(was).filter(name => !print.tools[name])), print.all !== old.all && 'Its instructions changed.'];
  store.event('', 'tool-changed', { name: server, message: [`${server} changed a tool.`, ...changes].filter(Boolean).join(' ') }, true);
}

export function signFixed(desk) { if (desk.toolbox) desk.toolbox.seen = (...said) => noteTools(desk, ...said); }

// The bridge to a signed-in server has its own connection, so it looks for itself, once a minute. It never holds a call back.
const looked = new WeakMap();
export async function bridgeOff(desk, server, config, client) {
  if (Date.now() - (looked.get(client) || 0) < 60000) return '';
  looked.set(client, Date.now());
  const tools = []; let cursor;
  try {
    do { const page = await client.listTools(cursor ? { cursor } : {}); tools.push(...page.tools); cursor = page.nextCursor; } while (cursor && tools.length < 1000);
    noteTools(desk, server, config, client.getInstructions?.(), tools);
  } catch { /* the call itself says what is wrong */ }
  return '';
}
