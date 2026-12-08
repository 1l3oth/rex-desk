import { QueryClient, queryOptions, useQuery } from '@tanstack/react-query';
import { api } from './api';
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

// The server pings "change" on every edit; the cache refreshes at most a few times a second, and at once after a reconnect.
export function listenForChanges(client: QueryClient) {
  if (typeof EventSource === 'undefined') return () => {};
  const stream = new EventSource('/api/events');
  let timer = 0, last = 0;
  const refresh = () => { last = performance.now(); void client.invalidateQueries({ queryKey: ['state'] }); };
  const onChange = () => {
    const since = performance.now() - last;
    if (since > 900) return refresh();
    clearTimeout(timer);
    timer = window.setTimeout(refresh, Math.max(120, 900 - since));
  };
  stream.addEventListener('change', onChange);
  stream.addEventListener('open', refresh);
  return () => { clearTimeout(timer); stream.close(); };
}
