import type { QueryClient } from '@tanstack/react-query';

// Fetch a query again without throwing away the answer already on its way. Through the relay an answer takes about a second while
// a working agent sends a change several times a second: cancelling each time threw every answer away, so a sent message stayed
// "Not picked up yet" while the desk had it. A change that lands while a fetch runs asks for one more fetch once it is back.
const again = new Map<string, boolean>();
export function freshen(client: QueryClient, queryKey: readonly unknown[]) {
  const id = JSON.stringify(queryKey);
  if (again.has(id)) { again.set(id, true); return Promise.resolve(); }
  again.set(id, client.isFetching({ queryKey }) > 0);
  return client.invalidateQueries({ queryKey }, { cancelRefetch: false }).finally(() => {
    const more = again.get(id); again.delete(id);
    if (more) void freshen(client, queryKey);
  });
}
