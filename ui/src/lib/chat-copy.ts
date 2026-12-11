import type { ChatEvent } from './chat';

// Local first: the last messages of each chat this computer opened stay in this browser, so a chat opens at once from that copy
// and the server's newest messages stream in over it. Long texts are cut and only the newest chats are kept, to stay small.
const KEY = 'rex-chat-copy:', LIST = 'rex-chat-copies', KEEP = 60, CHATS = 24, LONG = 2000;
const short = (_key: string, value: unknown) => typeof value === 'string' && value.length > LONG ? `${value.slice(0, LONG)}…` : value;

export function readCopy(runId: string): ChatEvent[] | undefined {
  try { const raw = localStorage.getItem(KEY + runId); const events = raw ? JSON.parse(raw) : null; return Array.isArray(events) && events.length ? events : undefined; } catch { return undefined; }
}

export function keepCopy(runId: string, events: ChatEvent[]) {
  if (!runId || !events.length) return;
  const text = JSON.stringify(events.slice(-KEEP), short);
  let list: string[] = [];
  try { list = JSON.parse(localStorage.getItem(LIST) || '[]'); } catch { list = []; }
  list = [runId, ...list.filter(id => id !== runId)];
  for (let tries = 0; tries < 3; tries++) {
    try {
      for (const old of list.slice(CHATS)) localStorage.removeItem(KEY + old);
      list = list.slice(0, CHATS);
      localStorage.setItem(KEY + runId, text); localStorage.setItem(LIST, JSON.stringify(list));
      return;
    } catch {
      // Storage full: drop the older half of the kept chats and try again.
      const keep = Math.max(1, Math.floor(list.length / 2));
      for (const old of list.slice(keep)) { try { localStorage.removeItem(KEY + old); } catch { /* storage blocked */ } }
      list = list.slice(0, keep);
    }
  }
}
