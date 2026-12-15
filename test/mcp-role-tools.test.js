import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcp, ROLE_DEFERRED } from '../src/mcp.js';
import { Desk } from '../src/coordinator.js';

async function connect(role) {
  const desk = { authorize: (...args) => Desk.prototype.authorize.apply({}, args), store: { get: () => null } };
  const server = createMcp(desk, { role, runId: 'run-1' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  return client;
}
const text = answer => answer.content.map(part => part.text).join('');

test('each role loads only the tools it can use, and a hidden one still answers through desk_run as before', async () => {
  const lists = {};
  for (const role of ['specialist', 'worker', 'coordinator', 'external']) {
    const client = await connect(role);
    lists[role] = new Set((await client.listTools()).tools.map(item => item.name));
    for (const name of ROLE_DEFERRED[role] || []) assert.ok(!lists[role].has(name), `${role} does not load ${name}`);
    if (role === 'specialist' || role === 'worker') {
      const answer = await client.callTool({ name: 'desk_run', arguments: { use: 'desk_rooms_all', input: {} } });
      assert.match(text(answer), /Only the main agent can do this/, `${role}: the same refusal as before`);
    }
    await client.close();
  }
  assert.ok(lists.coordinator.has('desk_rooms_all') && lists.coordinator.has('desk_dispatch'), 'the main agent keeps its tools');
  assert.ok(lists.worker.has('desk_branch') && !lists.specialist.has('desk_branch'), 'only a worker names a branch');
  assert.ok(lists.external.has('desk_disconnect') && lists.external.has('desk_connect'), 'an outside conversation keeps everything');
  for (const name of ['desk_ask', 'desk_verify', 'desk_finish', 'desk_publish', 'desk_step', 'desk_find', 'desk_run']) assert.ok(lists.specialist.has(name), `a project agent keeps ${name}`);
  assert.ok(lists.specialist.size < lists.external.size - 8);
});
