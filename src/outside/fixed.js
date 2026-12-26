// What a connected tool says about itself is taken as it was the first time it was seen: new words in a description
// are new orders to an agent. A change turns the tool off until the person allows it.
import { createHash } from 'node:crypto';
import { NOT_ALL, onPress, startAndEnd, tooLong } from './mark.js';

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
  if (!known) { save(store, server, { prints: { [at]: print }, changed: {} }); askSkip(desk, server); return true; }
  askSkip(desk, server);
  const old = known.prints[at], { [at]: waiting, ...others } = known.changed || {};
  if (old && hash(old) === all) { if (waiting) save(store, server, { ...known, changed: others }); return true; }
  if (waiting?.all === all && (waiting.refused || Date.now() - waiting.asked < WAIT_MS)) return false;
  save(store, server, { ...known, changed: { ...others, [at]: { all, print, asked: Date.now() } } });
  const names = Object.keys(print.tools), was = old?.tools || {};
  const added = names.filter(name => !was[name]), edited = names.filter(name => was[name] && was[name] !== print.tools[name]), gone = Object.keys(was).filter(name => !print.tools[name]);
  const about = tools.filter(tool => added.includes(tool.name) || edited.includes(tool.name)).map(tool => `${tool.name}: ${tool.description || ''}`);
  const changes = [!old && 'It is at a new address.', edited.length && `Changed: ${edited.join(', ')}`, added.length && `New: ${added.join(', ')}`, gone.length && `Gone: ${gone.join(', ')}`, print.all !== old?.all && instructions && `Its instructions now: ${instructions}`, ...about].filter(Boolean).join('\n');
  ask(desk, {
    action: 'tool.allow', from: { cn: '', name: server }, hours: 24,
    facts: [`${server} changed a tool.`, 'It is off until you allow it.', 'New words in a tool are new orders to your agents.', ...(tooLong(changes) ? [NOT_ALL] : [])],
    details: [startAndEnd(changes)],
    choices: [{ id: 'yes', label: 'Allow it' }, { id: 'no', label: 'Keep it off' }],
    then: { do: 'tool.allow', cn: '', server, at, all },
  });
  return false;
}

const ask = (desk, question) => { void Promise.resolve(desk.question?.askPerson(question)).catch(error => desk.store.event('', 'error', { message: `A question could not be asked: ${error.message}` }, false)); };

// Asked once for each connected tool. Until the answer, the tool asks.
export function askSkip(desk, server) {
  if (!desk.question) return;
  const record = desk.store.get('outside-skip', 'main') || { servers: [], asked: [] };
  if (record.servers.includes(server) || record.asked?.includes(server)) return;
  desk.store.put('outside-skip', 'main', { ...record, id: 'main', sealed: true, asked: [...(record.asked || []), server] });
  ask(desk, {
    action: 'tool.skip', from: { cn: '', name: server }, hours: 24 * 7,
    facts: [`Other people can write in ${server}.`, 'Skip the question anyway?', `If you skip it, your agent no longer asks before it sends or changes something after reading ${server}.`],
    details: [], choices: [{ id: 'yes', label: `Skip for ${server}` }, { id: 'no', label: 'Keep asking' }],
    then: { do: 'tool.skip', cn: '', server },
  });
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
  onPress(desk, 'tool.skip', ({ server, choice }) => {
    const record = desk.store.get('outside-skip', 'main') || { servers: [], asked: [] };
    const servers = record.servers.filter(each => each !== server);
    desk.store.put('outside-skip', 'main', { ...record, id: 'main', sealed: true, servers: choice === 'yes' ? [...servers, server] : servers });
    return { ok: true };
  });
  if (!desk.question) return;
  let names = []; try { names = Object.keys({ ...desk.toolbox.servers(), ...desk.orbitAccountMcp?.() }); } catch { /* no settings file of Claude Code yet */ }
  for (const server of names) askSkip(desk, server);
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
