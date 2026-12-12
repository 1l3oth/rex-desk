// Node closes a kept-alive connection after 5 s of quiet. Agent tool clients keep their pooled connection and may send the next
// call on it, so the local server keeps idle connections ten minutes. It costs nothing on this computer. Not proven to be the
// cause of the agents' ECONNRESET (L698: 0 drops in tests with and without it); cut-log.js logs every cut connection to find it.
export const IDLE_MS = 10 * 60 * 1000;
export function holdIdleConnections(server, idle = IDLE_MS) {
  server.keepAliveTimeout = idle;
  return server;
}
