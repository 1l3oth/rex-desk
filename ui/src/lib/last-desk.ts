import type { QueryClient } from '@tanstack/react-query';
import type { ChatEvent } from './chat';
import { lately } from './chat-log';
import type { Snapshot } from './types';

// Local first: this browser keeps a small copy of the last desk (the list, the rooms' newest messages) and of the chats opened
// last. A chat opens at once from it, and a window that starts while the desk still opens shows it instead of the start screen.
// It belongs to one account (owner): nothing is handed out before the server named the same one, another account wipes it, and
// signing out clears it. IndexedDB, so neither reading nor writing it holds up the page.
const CHATS = 24, RUNS = 200, ROOMS = 24, ROOM_MESSAGES = 60, LONG = 2000, PICTURE = 60_000;
const FIRST_MS = 1500, ASK_MS = 500, SAVE_MS = 15_000;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Copy = { at: number; events: ChatEvent[] };

const chats = new Map<string, Copy>();
let owner = '', gone = false, savedOwner = '', desk: Snapshot | undefined;

const slim = <T,>(value: T, long = LONG): T => JSON.parse(JSON.stringify(value ?? null, (_key, item) => {
  if (typeof item !== 'string' || item.length <= long) return item;
  return item.startsWith('data:') ? (item.length > PICTURE ? '' : item) : `${item.slice(0, long)}…`;
}));

let opened: Promise<IDBDatabase> | undefined;
const base = () => opened ||= new Promise((resolve, reject) => {
  const ask = indexedDB.open('rex-last-desk', 1);
  ask.onupgradeneeded = () => { ask.result.createObjectStore('kept'); };
  ask.onsuccess = () => resolve(ask.result); ask.onerror = () => reject(ask.error);
});
const change = async (work: (store: IDBObjectStore) => void) => {
  const tx = (await base()).transaction('kept', 'readwrite'); work(tx.objectStore('kept'));
  await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
};
const save = (key: string, value: unknown, drop: string[] = []) => {
  const mine = owner; if (!mine || gone) return;
  void change(store => {
    if (gone || owner !== mine) return;
    const held = store.get('owner');
    held.onsuccess = () => {
      if (held.result !== mine) { store.clear(); store.put(mine, 'owner'); }
      store.put(value, key); for (const old of drop) store.delete(old);
    };
  }).catch(() => { /* storage blocked or full: chats still load from the desk */ });
};

const load = async () => {
  // The copies of 0.0.214 and before had no owner.
  try { for (const key of Object.keys(localStorage)) if (key.startsWith('rex-chat-cop')) localStorage.removeItem(key); } catch { /* private window */ }
  const store = (await base()).transaction('kept').objectStore('kept'), keys = store.getAllKeys(), values = store.getAll();
  await new Promise<void>((resolve, reject) => { values.onsuccess = () => resolve(); values.onerror = () => reject(values.error); });
  if (gone) return;
  const all = new Map(keys.result.map((key, index) => [String(key), values.result[index]]));
  savedOwner = all.get('owner') || ''; if (!savedOwner || (owner && owner !== savedOwner)) return;
  desk = all.get('desk');
  const old = [...all].filter(([key]) => key.startsWith('chat:')).sort((left, right) => left[1].at - right[1].at);
  for (const [key, copy] of old) if (!chats.has(key.slice(5))) chats.set(key.slice(5), copy);
};
const loaded = Promise.race([typeof indexedDB === 'undefined' ? Promise.resolve() : load().catch(() => {}), new Promise<void>(resolve => { setTimeout(resolve, 1000); })]);

// The server named the account this window is signed in to.
function claim(id: string) {
  if (owner === id || gone) return;
  if ((owner || savedOwner) && (owner || savedOwner) !== id) { chats.clear(); desk = undefined; void change(store => { store.clear(); }).catch(() => {}); }
  owner = savedOwner = id;
}

export function readCopy(runId: string): ChatEvent[] | undefined { return owner && !gone ? chats.get(runId)?.events : undefined; }

export function keepCopy(runId: string, events: ChatEvent[]) {
  if (!runId || !events.length || !owner || gone) return;
  const copy = { at: Date.now(), events: slim(lately(events)) };
  chats.delete(runId); chats.set(runId, copy);
  const drop = [...chats.keys()].slice(0, Math.max(0, chats.size - CHATS)); for (const id of drop) chats.delete(id);
  save(`chat:${runId}`, copy, drop.map(id => `chat:${id}`));
}

// What the list, a chat and a room draw. Nothing that was going on then (working, waiting, questions, an update) is kept as if it still were.
const LIVE = ['starting', 'running', 'queued', 'verifying', 'waiting'];
const calm = (agent: Any) => agent && { ...agent, status: { state: agent.status?.state === 'offline' ? 'offline' : 'idle', label: agent.status?.state === 'offline' ? agent.status.label : 'Asleep' } };
function cut(snap: Any): Snapshot {
  const agents = (snap.specialists || []).filter((agent: Any) => !agent.shadowOf);
  const rooms = [...(snap.rooms || [])].slice(0, ROOMS), named = new Set<string>(agents.flatMap((agent: Any) => [agent.runId, ...Object.values(agent.roomRuns || {})]));
  const first = (run: Any) => run.main || run.roomAgent || named.has(run.id) || chats.has(run.id);
  const runs = [...snap.runs.filter(first), ...snap.runs.filter((run: Any) => !first(run))].slice(0, RUNS)
    .map(({ activity: _activity, waitingOn: _waitingOn, prompt: _prompt, instructions: _instructions, followUp: _followUp, ...run }: Any) => ({ ...run, state: LIVE.includes(run.state) ? 'completed' : run.state }));
  const { computer, person, sidebar, config, choices, flags, account, taskCounts, pins, database } = snap;
  return {
    ...slim({ computer, person, sidebar, choices, flags, account, taskCounts, pins, config: { ...config, testAccounts: [], sources: (config?.sources || []).map(({ id, name, type }: Any) => ({ id, name, type })) }, database: database && { account: database.account, space: database.space }, notices: { unread: snap.notices?.unread || 0, byKey: snap.notices?.byKey || {} } }),
    ...slim({ mainAgent: calm(snap.mainAgent), specialists: agents.map(calm), runs, rooms: rooms.map((room: Any) => ({ ...room, members: (room.members || []).map((member: Any) => ({ ...member, writing: false })) })) }, 300),
    messages: slim(rooms.flatMap((room: Any) => (snap.messages || []).filter((message: Any) => message.roomId === room.id).slice(-ROOM_MESSAGES))),
    interactions: [], tasks: [],
  } as Snapshot;
}

// Every whole answer of the desk passes here: the account is known from now on, and a copy is kept now and then.
let newest: Any, timer = 0, saved = false;
export async function sawDesk(snap: Snapshot) {
  await loaded;
  const id = snap.account?.id; if (!id || gone) return;
  claim(id); newest = snap;
  timer ||= window.setTimeout(() => {
    const write = () => { const last = newest; newest = undefined; timer = 0; if (last && last.account?.id === owner) { saved = true; save('desk', cut(last)); } };
    if (window.requestIdleCallback) window.requestIdleCallback(write, { timeout: 5000 }); else write();
  }, saved ? SAVE_MS : FIRST_MS);
}

// Signing out, or a sign-in that ended: nothing stays in this browser, and nothing more is kept until the page loads again.
export async function forgetDesk() {
  gone = true; owner = savedOwner = ''; desk = newest = undefined; chats.clear();
  if (typeof indexedDB === 'undefined') return;
  await Promise.race([change(store => { store.clear(); }).catch(() => {}), new Promise(resolve => { setTimeout(resolve, 2000); })]);
}

// The last desk is cut short (texts, sources, sign-ins), so nothing may be saved from it: lib/api.ts refuses every change while it
// shows, pages with forms wait for the real desk, and open dialogs close when it comes.
let shown: QueryClient | undefined;
export const showsLastDesk = () => Boolean(shown?.getQueryData<Snapshot>(['state'])?.kept);

let placed: () => void;
const arrived = new Promise<void>(resolve => { placed = resolve; });
const wait = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms); });
// /api/boot answers while the desk still opens, with the account it is opening; undefined: not known yet.
const opening = async (): Promise<string | undefined> => { try { return (await (await fetch('/api/boot', { cache: 'no-store', signal: AbortSignal.timeout(5000) })).json()).account; } catch { return undefined; } };

// A window that starts before the desk answers shows the last desk of the same account, and the answer replaces it when it comes.
export async function showLastDesk(client: QueryClient) {
  await loaded; if (!desk) return;
  for (let ms = FIRST_MS; ; ms = ASK_MS) {
    await wait(ms); if (gone || client.getQueryData(['state'])) return;
    const id = await opening(); if (gone || client.getQueryData(['state'])) return;
    if (id === undefined) continue;
    if (!id || id !== savedOwner || !desk) return;
    claim(id); shown = client; client.setQueryData(['state'], { ...desk, kept: true }, { updatedAt: 1 }); desk = undefined; placed(); return;
  }
}

// What a chat page waits for before it draws: the desk's answer, or the last desk while that is still on its way.
export const deskOrLast = (client: QueryClient, answer: Promise<Snapshot>) => Promise.race([answer, arrived.then(() => client.getQueryData<Snapshot>(['state'])!)]);
