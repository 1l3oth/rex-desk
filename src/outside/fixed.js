// What a connected tool says about itself is taken as it was the first time it was seen: new words in a description
// are new orders to an agent. A change turns the tool off until the person allows it.
import { createHash } from 'node:crypto';
import { NOT_ALL, askAside, onPress, setSkip, startAndEnd, tooLong } from './mark.js';

const sorted = value => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value);
const hash = value => createHash('sha256').update(JSON.stringify(sorted(value)) || '').digest('hex');
const addressOf = config => (config?.command ? [config.command, ...(config.args || [])].join(' ') : String(config?.url || ''));
const printOf = (instructions, tools) => ({
  all: hash(instructions || ''),
  tools: Object.fromEntries(tools.map(({ name, title, description, inputSchema, outputSchema, annotations }) => [name, hash({ title, description, inputSchema, outputSchema, annotations })])),
});
const WAIT_MS = 24 * 3600000;
export const offWords = server => `${server} changed a tool. It is off until you allow it.`;

// Local only, like every permission: a yes given on one computer widens nothing on another.
const save = (store, server, value) => store.put('outside-tool', server, { ...value, id: server, sealed: true });

export function fixed(desk, server, config, instructions, tools) {
  const store = desk.store, at = hash(addressOf(config)), print = printOf(instructions, tools), all = hash(print);
  const known = store.get('outside-tool', server);
  if (!known) { save(store, server, { prints: { [at]: print }, changed: {} }); return true; }
  const old = known.prints[at], { [at]: waiting, ...others } = known.changed || {};
  if (old && hash(old) === all) { if (waiting) save(store, server, { ...known, changed: others }); return true; }
  if (waiting?.all === all && (waiting.refused || Date.now() - waiting.asked < WAIT_MS)) return false;
  save(store, server, { ...known, changed: { ...others, [at]: { all, print, asked: Date.now() } } });
  const names = Object.keys(print.tools), was = old?.tools || {};
  const added = names.filter(name => !was[name]), edited = names.filter(name => was[name] && was[name] !== print.tools[name]), gone = Object.keys(was).filter(name => !print.tools[name]);
  const about = tools.filter(tool => added.includes(tool.name) || edited.includes(tool.name)).map(tool => `${tool.name}: ${tool.description || ''}`);
  const changes = [!old && 'It is at a new address.', edited.length && `Changed: ${edited.join(', ')}`, added.length && `New: ${added.join(', ')}`, gone.length && `Gone: ${gone.join(', ')}`, print.all !== old?.all && instructions && `Its instructions now: ${instructions}`, ...about].filter(Boolean).join('\n');
  askAside(desk, {
    action: 'tool.allow', from: { cn: '', name: server }, hours: 24,
    facts: [`${server} changed a tool.`, 'It is off until you allow it.', 'New words in a tool are new orders to your agents.', ...(tooLong(changes) ? [NOT_ALL] : [])],
    details: [startAndEnd(changes)],
    choices: [{ id: 'yes', label: 'Allow it' }, { id: 'no', label: 'Keep it off' }],
    then: { do: 'tool.allow', cn: '', server, at, all },
  });
  return false;
}

export function signFixed(desk) {
  if (desk.toolbox) desk.toolbox.guard = (server, config, instructions, tools) => fixed(desk, server, config, instructions, tools);
  onPress(desk, 'tool.allow', ({ server, at, all, choice }) => {
    const known = desk.store.get('outside-tool', server), waiting = known?.changed?.[at];
    if (!waiting || waiting.all !== all) return { why: 'failed' };
    const { [at]: taken, ...others } = known.changed;
    if (choice !== 'yes') save(desk.store, server, { ...known, changed: { ...others, [at]: { ...taken, refused: true } } });
    else { save(desk.store, server, { ...known, prints: { ...known.prints, [at]: taken.print }, changed: others }); desk.toolbox?.lists?.delete(server); desk.toolbox?.failed?.delete(server); }
    return { ok: true };
  });
  onPress(desk, 'tool.skip', ({ server, choice }) => { setSkip(desk.store, server, choice === 'yes'); return { ok: true }; });
}

// The bridge to a signed-in server has its own connection, so it looks for itself; a good look holds for a minute.
const looked = new WeakMap();
export async function bridgeOff(desk, server, config, client) {
  if (Date.now() - (looked.get(client) || 0) < 60000) return '';
  const tools = []; let cursor;
  do { const page = await client.listTools(cursor ? { cursor } : {}); tools.push(...page.tools); cursor = page.nextCursor; } while (cursor && tools.length < 1000);
  if (!fixed(desk, server, config, client.getInstructions?.(), tools)) return offWords(server);
  looked.set(client, Date.now());
  return '';
}
