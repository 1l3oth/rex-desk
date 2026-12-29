import { create } from 'zustand';

// Which widgets run in this window, and which one must not start by itself. A browser runs all widgets in one place, so an endless
// loop in one stops them all, and on a Mac the whole window. For as long as a widget runs a note stands in this browser: one that is
// still there after its window is gone, and that never got ready or ran only for a moment twice in a row, was the one that hung.
const KEY = 'rex-widgets-run', BEAT = 5000, SILENT = 10000, LOST = 15000, SHORT = 60000, FLOOD = 2000;
type Note = { at: number; since: number; made: string; ready?: boolean; short?: boolean; gone?: boolean; off?: boolean };
type Notes = Record<string, Note>;
const read = (): Notes => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const write = (notes: Notes) => { try { localStorage.setItem(KEY, JSON.stringify(notes)); } catch { /* private window: then a hanging one starts again */ } };
const note = (id: string, next: Note | null) => { const notes = read(); if (next) notes[id] = next; else delete notes[id]; write(notes); };

/** Of those that can have hung: the ones that never got ready, or else the one that was made or changed last. */
function blamed<Item extends { ready?: boolean; made: string }>(list: Item[]) {
  const never = list.filter(item => !item.ready);
  return never.length ? never : list.toSorted((left, right) => right.made.localeCompare(left.made)).slice(0, 1);
}
function whatWasLeft(): Record<string, number> {
  const notes = read(), now = Date.now(), lost = Object.entries(notes).map(([id, one]) => ({ id, ...one })).filter(one => !one.off && !one.gone && now - one.at > LOST);
  for (const { id, ...one } of lost) { if (one.at - one.since < SHORT) notes[id] = { ...one, short: true, gone: true }; else delete notes[id]; }
  for (const { id, ...one } of blamed(lost.filter(item => !item.ready || (item.short && item.at - item.since < SHORT)))) notes[id] = { ...one, off: true };
  if (lost.length) write(notes);
  return Object.fromEntries(Object.entries(notes).filter(([, one]) => one.off).map(([id, one]) => [id, one.at]));
}

/** off: these stopped answering (and when). stuck: no widget runs in this window any more until it is loaded again. */
export const useRuns = create<{ off: Record<string, number>; stuck: boolean }>(() => ({ off: whatWasLeft(), stuck: false }));

// The same widget can run twice in one window (on the board and on its page): each frame is one entry.
type Running = Note & { id: string; heard: number; many: number; ping: () => void };
const running = new Set<Running>();
const noteOf = ({ at, since, made, ready, short }: Running): Note => ({ at, since, made, ready, ...(short && at - since < SHORT ? { short } : {}) });
let timer = 0, ticked = 0;
function stopped(silent: Running[]) {
  const off = { ...useRuns.getState().off }, bad = blamed(silent);
  for (const one of running) note(one.id, null);
  for (const one of bad) { one.at = Date.now(); off[one.id] = one.at; note(one.id, { ...noteOf(one), off: true }); }
  running.clear(); useRuns.setState({ off, stuck: true });
}
function beat() {
  const now = Date.now(), late = now - ticked > 2 * BEAT; ticked = now;
  // After a sleep, or in a window that is not on the screen, a late answer means nothing.
  if (late || document.hidden) { for (const one of running) one.heard = one.heard && now; return; }
  const silent = [...running].filter(one => one.heard && now - one.heard > SILENT);
  if (silent.length) { stopped(silent); return; }
  for (const one of running) { one.at = now; one.many = 0; note(one.id, noteOf(one)); one.ping(); }
}

/** One frame starts; it tells here when it says something, when it is ready and when it goes. */
export function starts(id: string, made: string, ping: () => void) {
  const now = Date.now(), one: Running = { id, made, at: now, since: now, short: read()[id]?.short, heard: 0, many: 0, ping };
  running.add(one); note(id, noteOf(one));
  if (!timer) { ticked = now; timer = window.setInterval(beat, BEAT); }
  return {
    /** False: it says so much that Rex Desk would stand still. */
    heard() { one.heard = Date.now(); one.many += 1; if (one.many === FLOOD) stopped([one]); return one.many < FLOOD; },
    ready() { one.ready = true; one.at = Date.now(); note(id, noteOf(one)); },
    ended() {
      running.delete(one);
      if (![...running].some(other => other.id === id) && !useRuns.getState().off[id]) note(id, null);
      if (!running.size) { clearInterval(timer); timer = 0; }
    },
  };
}
/** The person tries it again. A window that is stuck is loaded anew for it. */
export function tryAgain(id = '') {
  const { stuck, off } = useRuns.getState(), left = Object.fromEntries(Object.entries(off).filter(([one]) => one !== id));
  if (id) note(id, null);
  if (stuck) location.reload(); else useRuns.setState({ off: left });
}
/** Whether it waits for the person: no longer once its agent changed it. */
export const isOff = (off: Record<string, number>, id: string, changedAt: string) => Boolean(off[id]) && Date.parse(changedAt) < off[id];

// A window that closes in the normal way leaves nothing behind.
if (typeof window !== 'undefined') addEventListener('pagehide', () => { for (const one of running) note(one.id, null); });
