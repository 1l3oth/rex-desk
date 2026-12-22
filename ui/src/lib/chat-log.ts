// One chat as the page holds it: the newest page the desk sent, every older page the person scrolled to, and the steps they
// opened, as one list in order. Only types are imported: the node tests load it as it is.
import type { ChatEvent } from './chat';

// First in the list: whether older messages are left, and the cursor that brings them (src/chat-page.js).
export type PageMark = ChatEvent & { kind: 'page'; more: boolean; before: number };
// Steps the desk did not send, only their number. missing: those not in the list yet. read: they are read down to this one.
// parent: they are a sub-agent's.
export type StepsMark = ChatEvent & { kind: 'steps'; from: number; to: number; count: number; missing: number; read?: number };

const isMark = (event: ChatEvent): event is StepsMark => event.kind === 'steps';
export const pageOf = (events?: ChatEvent[]) => events?.[0]?.kind === 'page' ? events[0] as PageMark : undefined;
const place = (event: ChatEvent) => isMark(event) ? event.from : event.sequence || 0;
const STEP_KINDS = new Set(['agent-tool', 'agent-tool-result', 'subagent-text', 'subagent-done', 'command-output', 'dev-output']);

function build(page: PageMark, rows: Map<number, ChatEvent>, marks: StepsMark[]): ChatEvent[] {
  const list = [...rows.values()].sort((left, right) => left.sequence! - right.sequence!), tools = list.filter(event => event.kind === 'agent-tool' && (event.parent || event.tool !== 'Agent'));
  const open = marks.map(mark => ({ ...mark, missing: mark.count - tools.filter(event => (event.parent || '') === (mark.parent || '') && event.sequence! >= mark.from && event.sequence! <= mark.to).length })).filter(mark => mark.missing > 0);
  return [page, ...[...open, ...list].sort((left, right) => place(left) - place(right) || Number(isMark(right)) - Number(isMark(left)))];
}
const split = (events: ChatEvent[]) => ({ rows: new Map(events.filter(event => event.sequence).map(event => [event.sequence!, event])), marks: events.filter(isMark) });

// The newest line here, sent along when the newest page is asked again: the desk lets no mark go across it.
export const newestOf = (held?: ChatEvent[]) => pageOf(held) ? Math.max(0, ...held!.map(event => event.sequence || 0)) : 0;
// The newest page came in: it is right about every message from its cursor on. Steps up to the newest line here are known
// already, so only what comes after it is new, and the list goes as far back as it did.
export function joinNewest(held: ChatEvent[] | undefined, answer: ChatEvent[]): ChatEvent[] {
  const page = pageOf(answer), had = pageOf(held);
  if (!page) return answer;
  const next = split(answer);
  if (!had) return build(page, next.rows, next.marks);
  const old = split(held!), newest = newestOf(held);
  // Away for a long time: what came in between is not known, so older pages start over from this one.
  if (page.more && newest < page.before) return build(page, next.rows, next.marks);
  for (const [at, event] of old.rows) if (at >= page.before && !next.rows.has(at) && !STEP_KINDS.has(event.kind)) old.rows.delete(at);
  // A saved line never changes, so the one already drawn is kept as it is.
  for (const [at, event] of next.rows) if (at >= had.before && !old.rows.has(at)) old.rows.set(at, event);
  const joined = build(had, old.rows, [...old.marks, ...next.marks.filter(mark => mark.from > newest)]);
  return joined.length === held!.length && joined.every((event, index) => event === held![index] || JSON.stringify(event) === JSON.stringify(held![index])) ? held! : joined;
}

// The page before the cursor. An answer for a list that started over since is dropped.
export function joinOlder(held: ChatEvent[] | undefined, answer: ChatEvent[], before: number): ChatEvent[] | undefined {
  const page = pageOf(answer); if (!page || !held || pageOf(held)?.before !== before) return held;
  const old = split(held), next = split(answer);
  return build(page, new Map([...next.rows, ...old.rows]), [...next.marks, ...old.marks]);
}

// Steps behind a mark. Once the desk has sent its last part, what is still missing is gone for good (taken back, tidied away).
export function joinSteps(held: ChatEvent[] | undefined, answer: ChatEvent[], from: number): ChatEvent[] | undefined {
  const page = pageOf(answer), had = pageOf(held); if (!page || !held || !had) return held;
  const old = split(held), next = split(answer);
  return build(had, new Map([...old.rows, ...next.rows]), old.marks.flatMap(mark => mark.from !== from || mark.parent ? [mark] : page.more ? [{ ...mark, read: page.before }] : []));
}

// A message taken back leaves at once, also from the older pages, which are not read again.
export const without = (held: ChatEvent[] | undefined, sequence: number) => held?.filter(event => event.sequence !== sequence);

// At the newest message with a long list behind: the older part goes, and scrolling up brings it again.
export function trimmed(held: ChatEvent[], keep = 400): ChatEvent[] {
  const page = pageOf(held); if (!page || held.length <= keep * 2) return held;
  const message = (event: ChatEvent) => event.kind !== 'page' && !isMark(event) && !STEP_KINDS.has(event.kind), late = held.length - keep;
  let from = held.findIndex((event, index) => index >= late && message(event)); if (from < 0) from = held.findLastIndex(message);
  // Nothing to cut: the same list, or the page would shorten it again without end.
  return from <= 1 ? held : [{ ...page, more: true, before: held[from].sequence! }, ...held.slice(from)];
}

// A group chat: the desk sends its newest messages with every change, older ones are read while scrolling up. What the newest part
// does not have any more was taken back; what it has moved past stays.
type RoomLine = { id: string; seq: number };
export function joinRoom<Line extends RoomLine>(held: Line[], newest: Line[]): Line[] {
  if (!newest.length) return [];
  const from = Math.min(...newest.map(line => line.seq)), before = held.filter(line => line.seq < from), last = Math.max(0, ...held.map(line => line.seq));
  // Away for so long that messages in between are not known: older ones are read again from here.
  if (held.length && last < from - 1 && !newest.some(line => line.seq <= last)) return newest;
  return before.length ? [...before, ...newest] : newest;
}

// The lines before `before`. An answer for a list that started over since is dropped, or what lies between would never be read.
export const joinRoomOlder = <Line extends RoomLine>(held: Line[], older: Line[], before: number): Line[] => held[0]?.seq === before ? [...older.filter(line => line.seq < before), ...held] : held;

// What a reload shows before the desk answers: the messages, and the steps of the last moments.
export function lately(events: ChatEvent[], rows = 40, messages = 40): ChatEvent[] {
  const kept: ChatEvent[] = [];
  for (let index = events.length - 1, said = 0; index >= 0 && (kept.length < rows || said < messages); index -= 1) {
    const event = events[index]; if (event.kind === 'page' || isMark(event)) continue;
    const step = STEP_KINDS.has(event.kind); if (step && kept.length >= rows) continue;
    if (!step) said += 1; kept.push(event);
  }
  return kept.reverse();
}
