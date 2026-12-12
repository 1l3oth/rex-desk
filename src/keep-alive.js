// Node closes a kept-alive connection after 5 s of quiet. Agent tool clients (Claude Code's fetch) keep their pooled
// connection longer and can send the next call on a socket the server is closing, so the call fails with ECONNRESET
// and works on retry. This server only listens on this computer, so an idle connection costs nothing: keep it ten minutes.
export const IDLE_MS = 10 * 60 * 1000;
export function holdIdleConnections(server, idle = IDLE_MS) {
  server.keepAliveTimeout = idle;
  return server;
}
