import type { Outside } from './outside';

/** What waits on the computer for a device without its yes: where and how many, never a word of it. */
export type WaitsThere = { name: string; ids: string[]; /** This phone can ask for its yes. */ mayAsk: boolean };

// The person pressed something wider and answers it in that same window, so it never joins the line.
export const OWN = new Set(['door.open', 'door.longer', 'connection.more', 'connection.go-on', 'all.on', 'limits.raise']);

export function waitsThere(data?: Pick<Outside, 'locked' | 'home' | 'waiting' | 'mayAsk'>): WaitsThere | null {
  const ids = data?.locked ? data.waiting.filter(ask => !OWN.has(ask.action)).map(ask => ask.id) : [];
  return ids.length ? { name: data!.home.name, ids, mayAsk: Boolean(data!.mayAsk) } : null;
}

// "Later" on this device: these stay away until something else waits. Ids only, and only here.
const KEY = 'rex-put-away', MOST = 300;
let away: string[] | null = null;
const read = (): string[] => { try { const saved: unknown = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []; } catch { return []; } };
export function putAway(ids: string[]) {
  away = [...new Set([...(away ??= read()), ...ids])].slice(-MOST);
  try { localStorage.setItem(KEY, JSON.stringify(away)); } catch { /* storage blocked: it holds until the page closes */ }
}
export const isNew = (waits: WaitsThere | null) => { away ??= read(); return Boolean(waits?.ids.some(id => !away!.includes(id))); };

/** What the desk's own line gets of it. */
export function besideTheDesk(data?: Outside) {
  const waits = waitsThere(data);
  return { outside: data?.locked ? [] : data?.waiting, waitsThere: isNew(waits) ? waits : null };
}
