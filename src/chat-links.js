// Every web link a chat ever shared, for the chat info Links list (L767). The page only holds the last messages, and the
// chat copy on another computer only the last 160, so the list is read from the whole chat here and rides with the copy.
// Same rules as the page's own list (ui/src/components/files/shared.tsx): links to this desk's own files are left out.
export const LINKS_KEEP = 300;
const KINDS = ['human-message', 'app-message', 'message', 'agent-text'];
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()"'`\]]+[^\s<>()"'`\].,;:!?]/g;
const local = url => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/(api|artifacts)\//.test(url);

// The oldest place each link was shared, newest LINKS_KEEP links kept, oldest first.
export function linksOf(events) {
  const found = new Map();
  for (const event of events || []) {
    if (!KINDS.includes(event?.kind)) continue;
    const you = event.kind === 'human-message' || event.kind === 'app-message';
    for (const match of String(event.text || event.message || '').matchAll(URL_PATTERN)) {
      const url = match[0];
      if (!local(url) && !found.has(url)) found.set(url, { url, at: String(event.createdAt || ''), you });
    }
  }
  return [...found.values()].slice(-LINKS_KEEP);
}

// Only the message rows that hold a link are read, so a long chat is not parsed whole.
export function chatLinks(store, runId) {
  const rows = store.db.prepare(`SELECT kind, value, created_at FROM events WHERE run_id=? AND visible=1 AND kind IN (${KINDS.map(() => '?').join(',')}) AND value LIKE '%http%' ORDER BY sequence`).all(runId, ...KINDS);
  return linksOf(rows.map(row => { try { return { ...JSON.parse(row.value), kind: row.kind, createdAt: row.created_at }; } catch { return null; } }).filter(Boolean));
}

// A chat from another computer: the messages synced here, if any, and the list its copy carries, each link once.
export function copiedLinks(store, copy) {
  const found = new Map();
  for (const link of [...(store.syncedChat(copy.id) ? chatLinks(store, copy.id) : []), ...(copy.links || linksOf(copy.events))]) {
    const seen = found.get(link.url);
    if (!seen || (link.at && link.at < seen.at)) found.set(link.url, link);
  }
  return [...found.values()].sort((left, right) => left.at.localeCompare(right.at)).slice(-LINKS_KEEP);
}
