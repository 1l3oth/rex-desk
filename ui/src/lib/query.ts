import { QueryClient, queryOptions, useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { ChatEvent } from './chat';
import type { Snapshot } from './types';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: 2, retryDelay: tries => Math.min(1000 * 2 ** tries, 8000), refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

// The whole desk in one answer (the same /api/state the classic page reads), with an ETag so an unchanged desk costs a 304.
export const stateQuery = queryOptions({
  queryKey: ['state'],
  queryFn: () => api<Snapshot>('/state', { etag: true, timeout: 20_000 }),
});

export const useSnapshot = () => useQuery(stateQuery);

// A run's newest messages; "Load earlier" asks for a longer page. The last page stays on screen while the next one loads.
export const messagesQuery = (runId: string, limit: number) => queryOptions({
  queryKey: ['messages', runId, limit],
  queryFn: () => api<ChatEvent[]>(`/runs/${encodeURIComponent(runId)}/messages?limit=${limit}`, { timeout: 15_000 }),
  enabled: Boolean(runId),
  staleTime: 0,
});

// The words of a reply while the agent writes it ("partial" on /api/events), before the saved message lands.
export type LivePart = { runId?: string; text?: string; done?: boolean; tool?: string; eventId?: string; voiceOnly?: boolean };
const partialListeners = new Set<(data: LivePart) => void>();
export function onPartial(listener: (data: LivePart) => void) { partialListeners.add(listener); return () => { partialListeners.delete(listener); }; }

// The server pings "change" on every edit; the cache refreshes at most a few times a second, and at once after a reconnect.
export function listenForChanges(client: QueryClient) {
  if (typeof EventSource === 'undefined') return () => {};
  const stream = new EventSource('/api/events');
  let timer = 0, last = 0;
  const refresh = () => { last = performance.now(); void client.invalidateQueries({ queryKey: ['state'] }); void client.invalidateQueries({ queryKey: ['messages'] }); };
  const onChange = () => {
    const since = performance.now() - last;
    if (since > 900) return refresh();
    clearTimeout(timer);
    timer = window.setTimeout(refresh, Math.max(120, 900 - since));
  };
  stream.addEventListener('change', onChange);
  stream.addEventListener('open', refresh);
  stream.addEventListener('partial', event => {
    let data: LivePart; try { data = JSON.parse((event as MessageEvent).data); } catch { return; }
    for (const listener of partialListeners) listener(data);
  });
  return () => { clearTimeout(timer); stream.close(); };
}
