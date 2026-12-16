// Messages sent from the box that the chat has not shown as saved yet (L661). No imports: the node tests load it as it is.
export type Outgoing = { text: string; at: string; sent: boolean };
type Said = { kind?: string; text?: string; createdAt?: string };

// A saved time without a zone is the server's UTC, never this computer's local time.
const when = (value?: string) => { const text = String(value || ''); return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(text) || !/\d\d:\d\d/.test(text) ? text : `${text.replace(' ', 'T')}Z`); };
export const sameWords = (text?: string) => String(text || '').split(/\n*Attached files \(read them from these paths\):/)[0].replace(/\s*\(Sent by voice: [^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

// One for one, oldest first. A message counts as taken once its saved copy is in the chat: by its words, or, when the server
// changed them on the way (a quote, a long message, a skill call), by being the next message the person saved after it was sent.
// cut: the page holds only the newest part of the chat. A sent message older than its first entry was saved above it, since the
// agent worked on after it (a long run pushes the person's messages off the first page).
export function stillSending(outbox: Outgoing[], events: Said[], cut = false) {
  const first = cut && events.length ? Math.min(...events.map(event => when(event.createdAt)).filter(Number.isFinite)) : NaN;
  const said = events.map((event, index) => ({ index, at: when(event.createdAt), words: sameWords(event.text) })).filter((_, index) => events[index].kind === 'human-message');
  const used = new Set<number>();
  const byWords = outbox.map(item => {
    const mine = sameWords(item.text).slice(0, 120), since = when(item.at) - 300000;
    const found = said.find(event => !used.has(event.index) && event.at > since && mine && (event.words.includes(mine) || mine.includes(event.words.slice(0, 120))));
    if (found) used.add(found.index);
    return Boolean(found);
  });
  return outbox.filter((item, index) => {
    if (byWords[index]) return false;
    if (!item.sent) return true;
    if (first > when(item.at)) return false;
    const found = said.find(event => !used.has(event.index) && event.at >= when(item.at) - 10000);
    if (found) { used.add(found.index); return false; }
    return true;
  });
}
