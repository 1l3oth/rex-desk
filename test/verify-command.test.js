import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcp } from '../src/mcp.js';

// Hotfix: desk_verify dropped the test command an agent proposed, so a project with no saved test command recorded a pass
// with nothing run. The command now reaches the check, which asks the person to approve it and runs it.
test('the test command an agent passes to desk_verify reaches the check instead of being dropped', async () => {
  const calls = [];
  const desk = { authorize: () => {}, store: { get: () => null }, verify: async (runId, options) => { calls.push({ runId, ...options }); return { passed: false, exitCode: 1 }; } };
  const server = createMcp(desk, { role: 'worker', runId: 'run-1' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  await client.callTool({ name: 'desk_verify', arguments: { command: 'npm test' } });
  await client.callTool({ name: 'desk_verify', arguments: {} });
  await client.close();
  assert.deepEqual(calls, [{ runId: 'run-1', command: 'npm test' }, { runId: 'run-1', command: '' }]);
});
