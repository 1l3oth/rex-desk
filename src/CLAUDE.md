# src: the server

- Node 24 ES modules, no build step. `server.js` starts everything; `coordinator.js` (`Desk`) joins the parts.
- Start programs with the helpers in `processes.js` and `headless.js`, so no console window pops up on Windows.
- Save through `store.js`. Local work never waits for the cloud.
- Agent prompts stay in English. Do not pass them through `t()`.
- Never log or return a token. MCP secrets go through `mcp-guard.js`.
