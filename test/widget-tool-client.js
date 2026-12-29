import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcp } from '../src/mcp.js';

/** desk_widget as an agent uses it, from a chat of its own. use gives the answer, or the words of the error. */
export async function widgetToolOf(desk, agentId) {
  desk.store.put('run', 'run-1', { id: 'run-1', role: 'specialist', specialistId: agentId, state: 'running', createdAt: new Date().toISOString() });
  const server = createMcp(desk, { role: 'specialist', runId: 'run-1' }), client = new Client({ name: 'test', version: '1' }), [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  const use = async input => {
    const given = await client.callTool({ name: 'desk_widget', arguments: input }), text = given.content.map(part => part.text).join('');
    return given.isError ? text : JSON.parse(text);
  };
  return { use, close: () => client.close() };
}
