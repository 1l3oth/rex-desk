// A pretend AI maker on 127.0.0.1: speaks Anthropic Messages (Claude Code) and OpenAI Responses (Codex) and answers what the test says.
import http from 'node:http';
import zlib from 'node:zlib';

let serial = 0;
const id = prefix => `${prefix}_${++serial}`;
const stream = res => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  return (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
};

function anthropic(res, action, model) {
  const send = stream(res), tool = action.tool;
  send('message_start', { message: { id: id('msg'), type: 'message', role: 'assistant', model: model || 'pretend', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  send('content_block_start', { index: 0, content_block: tool ? { type: 'tool_use', id: action.id, name: tool, input: {} } : { type: 'text', text: '' } });
  send('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(action.input || {}) } : { type: 'text_delta', text: action.text } });
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } });
  send('message_stop', {});
  res.end();
}

function responses(res, action, model) {
  const send = stream(res), base = { id: id('resp'), object: 'response', model: model || 'pretend', status: 'in_progress', output: [] };
  send('response.created', { response: base });
  const call = action.tool && { call_id: action.id, name: action.tool, ...(action.namespace ? { namespace: action.namespace } : {}), status: 'completed' };
  const item = action.tool && action.custom !== undefined ? { type: 'custom_tool_call', id: id('ctc'), ...call, input: action.custom }
    : action.tool ? { type: 'function_call', id: id('fc'), ...call, arguments: JSON.stringify(action.input || {}) }
      : { type: 'message', id: id('msg'), role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: action.text, annotations: [] }] };
  send('response.output_item.added', { output_index: 0, item });
  send('response.output_item.done', { output_index: 0, item });
  send('response.completed', { response: { ...base, status: 'completed', output: [item], usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
  res.end();
}

// next(body) is asked for every model request and returns { text } or { tool, input, id }.
export async function pretendModel(next) {
  const requests = [], other = [], signedIn = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      let data = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'zstd') data = zlib.zstdDecompressSync(data);
      if (req.headers['content-encoding'] === 'gzip') data = zlib.gunzipSync(data);
      let body = {}; try { body = JSON.parse(data.toString('utf8')); } catch {}
      const url = req.url.split('?')[0], made = /\/messages$/.test(url) ? anthropic : /\/responses$/.test(url) ? responses : null;
      if (req.method === 'POST' && made) { requests.push(body); signedIn.push(req.headers.authorization || ''); return made(res, next(body) || { text: 'Done.' }, body.model); }
      other.push(req.url);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(url.endsWith('count_tokens') ? '{"input_tokens":1}' : '{}');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, other, signedIn, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}

// An environment with nothing of this computer's AI settings in it.
export const bareEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC|OPENAI|CODEX|REX_|ENABLE_TOOL_SEARCH|MCP_)/i.test(key)));
