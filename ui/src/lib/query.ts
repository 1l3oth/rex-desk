import { QueryClient, queryOptions, useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { t } from './i18n';
import type { ChatEvent } from './chat';
import type { Snapshot } from './types';
import { freshen } from './freshen';
import { staleBuild } from './stale-build';
import { sawDesk } from './last-desk';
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

// The whole desk in one answer (the same /api/state the classic page reads), with an ETag so an unchanged desk costs a 304.
export const stateQuery = queryOptions({
  queryKey: ['state'],
  queryFn: () => api<Snapshot>('/state', { etag: true, timeout: 20_000 }).then(async snap => { staleBuild(snap?.build); whole(snap, Array.isArray(snap?.runs)); await sawDesk(snap); return snap; }),
  ...QUIET,
});

export const useSnapshot = () => useQuery(stateQuery);
// Whether the last desk shows (lib/last-desk.ts). Draws again only when that changes, not on every change of the desk: a page that
// was still loading would start over and lose the open tab.
export const useKept = () => useQuery({ ...stateQuery, select: desk => Boolean(desk?.kept) }).data ?? false;

// A run's newest messages; "Load earlier" asks for a longer page. The last page stays on screen while the next one loads.
export const messagesQuery = (runId: string, limit: number) => queryOptions({
  queryKey: ['messages', runId, limit],
  queryFn: () => api<ChatEvent[]>(`/runs/${encodeURIComponent(runId)}/messages?limit=${limit}`, { timeout: 15_000 }).then(list => whole(list, Array.isArray(list))),
  ...QUIET,
  enabled: Boolean(runId),
  staleTime: 0,
});

// The words of a reply while the agent writes it ("partial" on /api/events), before the saved message lands.
export type LivePart = { runId?: string; text?: string; done?: boolean; tool?: string; eventId?: string; voiceOnly?: boolean };
const partialListeners = new Set<(data: LivePart) => void>();
export function onPartial(listener: (data: LivePart) => void) { partialListeners.add(listener); return () => { partialListeners.delete(listener); }; }

// The server pings "change" on every edit; the cache refreshes at most a few times a second, and at once after a reconnect.
// A refused stream (401 or 503 while the desk is still opening, a relay with no desktop) is closed for good by the browser, so it is opened again here.
// After sleep or a network change the old connection can look open and carry nothing, so it is replaced; the reopen refetches what was missed.
export function listenForChanges(client: QueryClient) {
  if (typeof EventSource === 'undefined') return () => {};
  let stream: EventSource, timer = 0, retry = 0, last = 0, wait = 1000, stopped = false;
  // The chats named since the last refresh; null means every open chat (a change that names none, or a reconnect).
  let chats: Set<string> | null = null, pending = false;
  const refresh = () => {
    last = performance.now();
    const only = chats; chats = null; pending = false;
    void freshen(client, ['state']);
    if (only) for (const runId of only) void freshen(client, ['messages', runId]);
    else void freshen(client, ['messages']);
  };
  const onChange = (event: Event) => {
    let runId = ''; try { runId = String(JSON.parse((event as MessageEvent).data)?.runId || ''); } catch { /* no body */ }
    if (!pending) { chats = runId ? new Set([runId]) : null; pending = true; }
    else if (chats) { if (runId) chats.add(runId); else chats = null; }
    const since = performance.now() - last;
    if (since > 900) return refresh();
    clearTimeout(timer);
    timer = window.setTimeout(refresh, Math.max(120, 900 - since));
  };
  const onPartialEvent = (event: Event) => {
    let data: LivePart; try { data = JSON.parse((event as MessageEvent).data); } catch { return; }
    for (const listener of partialListeners) listener(data);
  };
  const open = () => {
    stream = new EventSource('/api/events');
    stream.addEventListener('change', onChange);
    stream.addEventListener('open', () => { wait = 1000; chats = null; refresh(); });
    stream.addEventListener('partial', onPartialEvent);
    stream.addEventListener('error', () => {
      if (stopped || stream.readyState !== EventSource.CLOSED) return;
      clearTimeout(retry); retry = window.setTimeout(open, wait); wait = Math.min(wait * 2, 15_000);
    });
  };
  const reopen = () => { if (stopped) return; clearTimeout(retry); stream.close(); wait = 1000; open(); };
  let hiddenAt = 0;
  const onVisible = () => { if (document.hidden) { hiddenAt = Date.now(); return; } if (stream.readyState !== EventSource.OPEN || Date.now() - hiddenAt > 30_000) reopen(); };
  open();
  addEventListener('online', reopen); document.addEventListener('visibilitychange', onVisible);
  return () => { stopped = true; clearTimeout(timer); clearTimeout(retry); stream.close(); removeEventListener('online', reopen); document.removeEventListener('visibilitychange', onVisible); };
}
