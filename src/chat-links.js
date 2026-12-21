// Every web link a chat ever shared, for the chat info Links list (L767). The page only holds the last messages, and the
// chat copy on another computer only the last 160, so the list comes from the whole chat and rides with the copy. The found
// links are kept (src/chat-reads.js): a new message reads only itself, never the chat again.
// Same rules as the page's own list (ui/src/components/files/shared.tsx): links to this desk's own files are left out.
import { LINK_KINDS, urlsIn } from './chat-reads.js';

export const LINKS_KEEP = 300;

// The oldest place each link was shared, newest LINKS_KEEP links kept, oldest first.
export function linksOf(events) {
  const found = new Map();
  for (const event of events || []) {
    if (!LINK_KINDS.includes(event?.kind)) continue;
    const you = event.kind === 'human-message' || event.kind === 'app-message';
    for (const url of urlsIn(event.text || event.message)) if (!found.has(url)) found.set(url, { url, at: String(event.createdAt || ''), you });
  }
  return [...found.values()].slice(-LINKS_KEEP);
}
const listed = places => [...places].map(([url, [[sequence, at, you, index]]]) => ({ url, at, you, sequence, index }))
  .sort((left, right) => left.sequence - right.sequence || left.index - right.index).slice(-LINKS_KEEP).map(({ url, at, you }) => ({ url, at, you }));

// null while a long chat is read for the first time; `ready` is called when the list is there.
export function chatLinks(store, runId, ready) { const places = store.chats.places(runId, ready); return places && listed(places); }
export async function allChatLinks(store, runId) { return listed(await store.chats.whenLinks(runId)); }

// A chat from another computer: the messages synced here, if any, and the list its copy carries, each link once.
export async function copiedLinks(store, copy) {
  const found = new Map();
  for (const link of [...(store.syncedChat(copy.id) ? await allChatLinks(store, copy.id) : []), ...(copy.links || linksOf(copy.events))]) {
    const seen = found.get(link.url);
    if (!seen || (link.at && link.at < seen.at)) found.set(link.url, link);
  }
  return [...found.values()].sort((left, right) => left.at.localeCompare(right.at)).slice(-LINKS_KEEP);
}
