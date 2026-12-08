
import { createHash } from 'node:crypto';

const CONNECTIONS = { telegram: 'your personal Telegram bot' };

export const botIdOf = token => String(token || '').trim().split(':')[0];

export function assertBotFree(store, botId, mine) {
  const refuse = words => { throw new Error(`That bot is already ${words}. Make a separate bot for this in @BotFather.`); };
  for (const link of store.list('connector')) {
    if (!CONNECTIONS[link.connectorId] || link.connectorId === mine.connectorId) continue;
    const secret = store.get('secret', `connector:${link.id}`); if (!secret) continue;
    let saved = ''; try { saved = botIdOf(JSON.parse(store.decrypt(secret)).botToken); } catch { continue; }
    if (saved === String(botId)) refuse(CONNECTIONS[link.connectorId]);
  }
  const taken = store.list('agentbot').find(item => String(item.botId) === String(botId) && item.id !== mine.agentId);
  if (taken) refuse(`${taken.id === 'main' ? 'Rex Agent' : store.get('specialist', taken.id)?.name || 'another agent'}'s own bot`);
}

// Two getUpdates on one bot make Telegram answer 409 and lose a batch, so one use per bot id reads, in a fixed order.
// A token Telegram answers 401 or 404 for is marked failed so the next use takes over; a network error or 409 never counts.
const ORDER = ['telegram'];
const tokenHash = token => createHash('sha256').update(String(token || '')).digest('hex').slice(0, 16);
const useKey = mine => mine.agentId ? `agent:${mine.agentId}` : String(mine.connectorId || '');
const failed = (store, use, token) => store.get('botfail', useKey(use))?.token === tokenHash(token);
const linkUse = (store, connectorId) => {
  const saved = savedBot(store, connectorId); if (!saved) return null;
  const { values } = saved, use = { connectorId };
  return { use, botId: String(values.botId || botIdOf(values.botToken)), paired: connectorId !== 'telegram' || Boolean(values.chatId), failed: failed(store, use, values.botToken), reader: { kind: 'personal', name: '' } };
};
export function botUses(store) {
  const uses = ORDER.map(connectorId => linkUse(store, connectorId)).filter(Boolean);
  const agents = store.list('agentbot').sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const item of agents) {
    const secret = store.get('secret', `agentbot:${item.id}`);
    let token = ''; try { token = secret ? JSON.parse(store.decrypt(secret)).botToken || '' : ''; } catch {}
    const botId = String(item.botId || botIdOf(token)); if (!botId) continue;
    const use = { agentId: item.id };
    uses.push({ use, botId, paired: Boolean(token), lack: token ? '' : secret ? 'unreadable' : 'missing', failed: Boolean(token) && failed(store, use, token), reader: { kind: 'agent', name: item.id === 'main' ? 'Rex Agent' : store.get('specialist', item.id)?.name || '' } });
  }
  return uses;
}
const same = (left, right) => (left.connectorId || '') === (right.connectorId || '') && (left.agentId || '') === (right.agentId || '');
export function botReader(store, mine) {
  const uses = botUses(store), own = uses.find(item => same(item.use, mine));
  if (!own) return { reads: true, readBy: null };
  const able = uses.filter(item => item.botId === own.botId && item.paired);
  if (!own.paired && own.reader.kind === 'agent') return { reads: false, readBy: null, why: own.lack };
  if (!own.paired) return { reads: false, readBy: able.find(item => !item.failed)?.reader || null };
  const first = able.find(item => !item.failed) || able[0];
  if (!first) return { reads: false, readBy: null };
  const refused = own.failed && own.reader.kind === 'agent' ? { why: 'refused' } : {};
  return same(first.use, mine) ? { reads: true, readBy: null, ...refused } : { reads: false, readBy: first.reader, ...refused };
}
export function noteBotAnswer(store, mine, token, error = null) {
  const code = Number(error?.code) || 0, key = useKey(mine);
  if (!error) { if (store.get('botfail', key)) store.delete('botfail', key); return; }
  if (code === 401 || code === 404) store.put('botfail', key, { id: key, token: tokenHash(token), code, at: new Date().toISOString() });
}

// A poll waits up to 45 s; a new reader must not ask while the old one still waits, or Telegram answers 409.
const inFlight = new WeakMap();
export const SKIPPED = Symbol('skipped');
export async function readBot(store, botId, mine, abort, read, still = () => true) {
  let reads = inFlight.get(store); if (!reads) inFlight.set(store, reads = new Map());
  const key = String(botId);
  for (let now = reads.get(key); now; now = reads.get(key)) {
    if (abort.signal.aborted || !still()) return SKIPPED;
    if (!same(now.use, mine)) now.abort.abort();
    await now.done;
  }
  let finish; const entry = { use: mine, abort, done: new Promise(resolve => { finish = resolve; }) };
  reads.set(key, entry);
  try { return abort.signal.aborted || !still() ? SKIPPED : await read(abort.signal); } finally { if (reads.get(key) === entry) reads.delete(key); finish(); }
}
export async function endBotRead(store, mine) {
  const reads = inFlight.get(store); if (!reads) return;
  for (const now of [...reads.values()]) if (same(now.use, mine)) { now.abort.abort(); await now.done; }
}

export function savedBot(store, connectorId) {
  const links = store.list('connector').filter(item => item.connectorId === connectorId).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  for (const link of links) {
    const secret = store.get('secret', `connector:${link.id}`);
    if (!secret) continue;
    let values; try { values = JSON.parse(store.decrypt(secret)); } catch { continue; }
    if (values?.botToken) return { link, values };
  }
  return null;
}

const BUG_BOT_KINDS = ['bugbot', 'bugreport', 'bugrate', 'bugpending', 'bugpick', 'bugmsg'];
export function dropBugBot(store) {
  for (const link of store.list('connector').filter(item => item.connectorId === 'telegram-bugs')) {
    store.delete('secret', `connector:${link.id}`); store.delete('connector', link.id);
  }
  if (store.get('botfail', 'telegram-bugs')) store.delete('botfail', 'telegram-bugs');
  for (const kind of BUG_BOT_KINDS) for (const item of store.list(kind)) store.delete(kind, item.id);
}
