import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, ReadResourceRequestSchema, ListPromptsRequestSchema, GetPromptRequestSchema, McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { SIGN_IN_HELP } from './mcp-signin.js';
import { UNSAFE } from './mcp-guard.js';

export const BRIDGE_PATH = '/mcp-signed/';
export const bridged = (mcpUrl, token, names) => Object.fromEntries(names.map(name => [name, { type: 'http', url: new URL(`${BRIDGE_PATH}${encodeURIComponent(name)}`, mcpUrl).href, headers: { Authorization: `Bearer ${token}` } }]));

const CALL_MS = 5 * 60000;
const FORWARD = [
  ['tools', ListToolsRequestSchema, (client, params, options) => client.listTools(params, options)],
  ['tools', CallToolRequestSchema, (client, params, options) => client.callTool(params, undefined, options)],
  ['resources', ListResourcesRequestSchema, (client, params, options) => client.listResources(params, options)],
  ['resources', ListResourceTemplatesRequestSchema, (client, params, options) => client.listResourceTemplates(params, options)],
  ['resources', ReadResourceRequestSchema, (client, params, options) => client.readResource(params, options)],
  ['prompts', ListPromptsRequestSchema, (client, params, options) => client.listPrompts(params, options)],
  ['prompts', GetPromptRequestSchema, (client, params, options) => client.getPrompt(params, options)],
];

// What gives words of the server's own back to the run.
const SPEAKS = new Set([CallToolRequestSchema, ReadResourceRequestSchema, GetPromptRequestSchema]);

// watch, for a marked chat and a changed tool (src/outside/): off(client) and ask(params) say why a call may not run,
// heard() is told when the server's words have gone to the run.
export async function handleBridge(use, name, request, response, body, watch = {}) {
  if (request.method !== 'POST') { response.writeHead(405, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: 'Use POST.' })); return; }
  const failed = error => new McpError(ErrorCode.InternalError, String(error?.message || '').includes(SIGN_IN_HELP) ? `${name}: ${SIGN_IN_HELP}` : String(error?.message || '').includes(UNSAFE) ? `${name}: ${UNSAFE}` : `${name}: the server did not answer this request.`);
  const reach = work => use(work).catch(error => { throw failed(error); });
  let offers = { tools: {}, resources: {}, prompts: {} };
  if (body?.method === 'initialize') {
    const real = await reach(async client => client.getServerCapabilities?.()).catch(() => null);
    offers = real ? Object.fromEntries(Object.keys(offers).filter(key => real[key]).map(key => [key, {}])) : { tools: {} };
  }
  const server = new Server({ name: 'rex-desk-signed', version: '1.0.0' }, { capabilities: offers });
  for (const [kind, schema, send] of FORWARD) if (offers[kind]) server.setRequestHandler(schema, async (asked, extra) => {
    const off = (schema === CallToolRequestSchema || schema === ListToolsRequestSchema) && watch.off ? await reach(watch.off) : '';
    if (off && schema === ListToolsRequestSchema) return { tools: [] };
    const no = off || (schema === CallToolRequestSchema && await watch.ask?.(asked.params));
    if (no) return { content: [{ type: 'text', text: no }], isError: true };
    try { return await reach(client => send(client, asked.params, { timeout: CALL_MS, signal: extra.signal })); }
    finally { if (SPEAKS.has(schema)) watch.heard?.(); }
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  response.on('close', () => { void server.close().catch(() => {}); });
  await server.connect(transport);
  await transport.handleRequest(request, response, body);
}
