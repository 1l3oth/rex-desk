import { QueryClient, queryOptions, useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { t } from './i18n';
import { FIRST_PAGE, type ChatEvent } from './chat';
import { joinNewest, joinOlder, joinSteps, newestOf, pageOf, without, type StepsMark } from './chat-log';
import type { Snapshot } from './types';
import { freshen } from './freshen';
import { staleBuild } from './stale-build';
import { sawDesk } from './last-desk';
import { outsideQuery, watchOutside } from './outside';
import { besideTheDesk } from './waits-there';
export { freshen };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: 2, retryDelay: tries => Math.min(1000 * 2 ** tries, 8000), refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

// An answer without its list is a broken read (a relay cut off mid-answer, an empty reply), never an empty desk or chat:
// failing keeps the last one on screen with the "Cannot reach your computer" line, and the read is tried again.
const whole = <T,>(value: T, ok: boolean): T => { if (!ok) throw new ApiError(t('The answer from your computer was cut off. Trying again.'), 0, true); return value; };
// The desk's line to the relay drops now and then and dials back in about 2 s: the desk and chat reads try again quietly for
// about 11 s (1, 2, 4 and 4 s apart) before the page calls the computer unreachable, so a short drop is never seen.
const QUIET = { retry: 4, retryDelay: (tries: number) => Math.min(1000 * 2 ** tries, 4000) };

// How long the last answer with the whole desk took.
let deskTook = 0;
// The whole desk in one answer (the same /api/state the classic page reads), with an ETag so an unchanged desk costs a 304.
export const stateQuery = queryOptions({
  queryKey: ['state'],
  queryFn: async () => {
    const asked = performance.now(), snap = await api<Snapshot>('/state', { etag: true, timeout: 20_000 }); deskTook = performance.now() - asked;
    staleBuild(snap?.build); whole(snap, Array.isArray(snap?.runs)); await sawDesk(snap); return { ...snap, ...besideTheDesk(queryClient.getQueryData(outsideQuery.queryKey)) };
  },
  ...QUIET,
});

export const useSnapshot = () => useQuery(stateQuery);
// Whether the last desk shows (lib/last-desk.ts). Draws again only when that changes, not on every change of the desk: a page that
// was still loading would start over and lose the open tab.
export const useKept = () => useQuery({ ...stateQuery, select: desk => Boolean(desk?.kept) }).data ?? false;

// A run's newest lines of any kind, for the side panel of a group chat.
export const messagesQuery = (runId: string, limit: number) => queryOptions({
  queryKey: ['messages', runId, limit],
  queryFn: () => api<ChatEvent[]>(`/runs/${encodeURIComponent(runId)}/messages?limit=${limit}`, { timeout: 15_000 }).then(list => whole(list, Array.isArray(list))),
  ...QUIET,
  enabled: Boolean(runId),
  staleTime: 0,
});

// A chat: its newest page, joined with every older page read so far (lib/chat-log.ts). A change reads only the newest page again.
// A computer on an older version answers with plain rows: there a longer page is asked for, as before (longer).
const longer = new Map<string, number>();
const chatKey = (runId: string) => ['messages', runId, 'chat'];
const rowsOf = (runId: string, query: string) => api<ChatEvent[]>(`/runs/${encodeURIComponent(runId)}/messages?${query}`, { timeout: 15_000 }).then(list => whole(list, Array.isArray(list)));
export const chatQuery = (runId: string) => queryOptions({
  queryKey: chatKey(runId),
  queryFn: async () => { const since = newestOf(queryClient.getQueryData<ChatEvent[]>(chatKey(runId))), answer = await rowsOf(runId, `limit=${longer.get(runId) || FIRST_PAGE}&talk=1${since ? `&since=${since}` : ''}`); return joinNewest(queryClient.getQueryData<ChatEvent[]>(chatKey(runId)), answer); },
  ...QUIET,
  enabled: Boolean(runId),
  staleTime: 0,
  structuralSharing: false,
});
export const olderLeft = (runId: string, events: ChatEvent[]) => pageOf(events)?.more ?? (events.length > 0 && events.length >= (longer.get(runId) || FIRST_PAGE));

const put = (runId: string, work: (held?: ChatEvent[]) => ChatEvent[] | undefined) => queryClient.setQueryData<ChatEvent[]>(chatKey(runId), work);
// before: called when the answer is there, right before it goes on screen, to hold the place the person reads.
export async function loadOlder(runId: string, before: () => void) {
  const page = pageOf(queryClient.getQueryData<ChatEvent[]>(chatKey(runId)));
  if (!page) { longer.set(runId, (longer.get(runId) || FIRST_PAGE) + 200); before(); await queryClient.refetchQueries({ queryKey: chatKey(runId) }, { throwOnError: true }); return; }
  const answer = await rowsOf(runId, `talk=1&before=${page.before}`);
  before(); put(runId, held => joinOlder(held, answer, page.before));
}
export async function loadSteps(runId: string, mark: Pick<StepsMark, 'from' | 'to' | 'read'>, before: () => void) {
  const answer = await rowsOf(runId, `from=${mark.from}&to=${mark.read ? mark.read - 1 : mark.to}`);
  before(); put(runId, held => joinSteps(held, answer, mark.from));
}
export const dropMessage = (runId: string, sequence: number) => put(runId, held => without(held, sequence));
export const shortenChat = (runId: string, work: (held: ChatEvent[]) => ChatEvent[]) => put(runId, held => held && work(held));

// The words of a reply while the agent writes it ("partial" on /api/events), before the saved message lands.
export type LivePart = { runId?: string; text?: string; done?: boolean; tool?: string; eventId?: string; voiceOnly?: boolean };
const partialListeners = new Set<(data: LivePart) => void>();
export function onPartial(listener: (data: LivePart) => void) { partialListeners.add(listener); return () => { partialListeners.delete(listener); }; }

// Voice mode is on screen somewhere (its body writes this every two seconds): no pop-ups, no sounds, and no slow pace, for the person hears it without seeing it.
export const voiceOnScreen = () => { try { return Date.now() - Number(localStorage.getItem('rex-voice-live') || 0) < 5000; } catch { return false; } };
// Nobody sees this window: a hidden tab, or a desktop window that is minimized, in the tray or behind others (that one still calls itself visible, see lib/rest.ts).
export const unseen = () => (document.hidden || Boolean((globalThis as { __rexOutOfSight?: boolean }).__rexOutOfSight)) && !voiceOnScreen();

// The server pings "change" on every edit; the cache refreshes at most about once a second, and at once after a reconnect.
// The whole desk is one big answer that the server works out anew each time, so it comes at most a quarter of the time: four times as far apart
// as the last one took, up to 3 s. The open chats' messages are small and keep the quick pace. While nobody sees the window all of it comes
// every 10 s, which is enough for the notice sounds, and at once when the window is back.
// A refused stream (401 or 503 while the desk is still opening, a relay with no desktop) is closed for good by the browser, so it is opened again here.
// After sleep or a network change the old connection can look open and carry nothing, so it is replaced; the reopen refetches what was missed.
export function listenForChanges(client: QueryClient) {
  if (typeof EventSource === 'undefined') return () => {};
  let stream: EventSource, timer = 0, retry = 0, last = 0, wait = 1000, stopped = false;
  // The chats named since the last refresh; null means every open chat (a change that names none, or a reconnect).
  let chats: Set<string> | null = null, pending = false;
  let desk = 0, deskAt = -Infinity;
  const readDesk = () => { clearTimeout(desk); desk = 0; deskAt = performance.now(); void freshen(client, ['state']); };
  const refresh = (atOnce = false) => {
    clearTimeout(timer); last = performance.now();
    const only = chats; chats = null; pending = false;
    const rest = atOnce ? 0 : deskAt + Math.min(3000, 4 * deskTook) - last;
    if (rest <= 0) readDesk(); else desk ||= window.setTimeout(readDesk, rest);
    if (!only) void freshen(client, ['outside']);
    if (only) for (const runId of only) void freshen(client, ['messages', runId]);
    else void freshen(client, ['messages']);
  };
  const onChange = (event: Event) => {
    // What an agent is doing now ("activity") shows in the desk only: no chat is read for it.
    let runId = '', doing = false; try { const data = JSON.parse((event as MessageEvent).data); runId = String(data?.runId || ''); doing = Boolean(data?.activity); if (data?.babysit) void freshen(client, ['babysit']); } catch { /* no body */ }
    if (!pending) { chats = runId ? new Set([runId]) : doing ? new Set() : null; pending = true; }
    else if (chats) { if (runId) chats.add(runId); else if (!doing) chats = null; }
    const since = performance.now() - last, gap = unseen() ? 10_000 : 900;
    if (since > gap) return refresh();
    clearTimeout(timer);
    timer = window.setTimeout(refresh, Math.max(120, gap - since));
  };
  const onPartialEvent = (event: Event) => {
    let data: LivePart; try { data = JSON.parse((event as MessageEvent).data); } catch { return; }
    for (const listener of partialListeners) listener(data);
  };
  const open = () => {
    stream = new EventSource('/api/events');
    stream.addEventListener('change', onChange);
    stream.addEventListener('open', () => { wait = 1000; chats = null; refresh(true); void freshen(client, ['babysit']); });
    stream.addEventListener('partial', onPartialEvent);
    stream.addEventListener('error', () => {
      if (stopped || stream.readyState !== EventSource.CLOSED) return;
      clearTimeout(retry); retry = window.setTimeout(open, wait); wait = Math.min(wait * 2, 15_000);
    });
  };
  const reopen = () => { if (stopped) return; clearTimeout(retry); stream.close(); wait = 1000; open(); };
  let hiddenAt = 0;
  const unwatch = watchOutside(client);
  const onSight = () => { if (pending && !unseen()) refresh(true); };
  const onVisible = () => { if (document.hidden) { hiddenAt = Date.now(); return; } if (stream.readyState !== EventSource.OPEN || Date.now() - hiddenAt > 30_000) reopen(); else onSight(); };
  open();
  addEventListener('online', reopen); addEventListener('rex-sight', onSight); document.addEventListener('visibilitychange', onVisible);
  return () => { stopped = true; unwatch(); clearTimeout(timer); clearTimeout(desk); clearTimeout(retry); stream.close(); removeEventListener('online', reopen); removeEventListener('rex-sight', onSight); document.removeEventListener('visibilitychange', onVisible); };
}
