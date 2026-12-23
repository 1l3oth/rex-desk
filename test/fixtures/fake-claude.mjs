// Stands in for the Claude Code program: it speaks the same lines over stdin and stdout, and asks before every step.
// FAKE_CLAUDE is a JSON object: { notice, empty, refuse, steps, log }.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { notice = false, empty = false, refuse = false, steps = 2, log } = JSON.parse(process.env.FAKE_CLAUDE || '{}');
const session = '11111111-2222-3333-4444-555555555555', waiting = new Map();
const say = value => process.stdout.write(`${JSON.stringify({ session_id: session, uuid: crypto.randomUUID(), ...value })}\n`);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let closed = false, hook = '', turn = null;

async function step(number) {
  const id = `toolu_${number}`;
  say({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', model: 'claude', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `step ${number}` } }] } });
  const result = (content, failed) => say({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: failed }] } });
  if (closed || refuse) return result('The app that runs this session closed its connection, so its PreToolUse hook could not check this call. The tool call was not executed; other configured hooks may not have completed.', true);
  const request = crypto.randomUUID(), answer = new Promise(resolve => waiting.set(request, resolve));
  say({ type: 'control_request', request_id: request, request: { subtype: 'hook_callback', callback_id: hook, input: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `step ${number}` } }, tool_use_id: id } });
  await answer; appendFileSync(log, `ran step ${number}\n`); result('ok', false);
}
async function answer(text) {
  appendFileSync(log, `asked ${JSON.stringify(text)}\n`);
  say({ type: 'system', subtype: 'init', apiKeySource: 'none', cwd: process.cwd(), tools: [], mcp_servers: [], model: 'claude' });
  const end = (result, turns) => say({ type: 'result', subtype: 'success', is_error: false, result, num_turns: turns, duration_ms: 5, usage: {}, modelUsage: {} });
  if (notice || empty) end('', 0);
  if (empty) return;
  await pause(300);
  for (let number = 1; number <= steps; number++) await step(number);
  say({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', model: 'claude', content: [{ type: 'text', text: 'All done.' }] } });
  end('All done.', 1);
}
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.type === 'control_request') {
    hook = message.request.hooks?.PreToolUse?.[0]?.hookCallbackIds?.[0] || hook;
    return say({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { commands: [], models: [], account: {} } } });
  }
  if (message.type === 'control_response') return waiting.get(message.response.request_id)?.();
  const content = message.message?.content;
  if (message.type === 'user') turn = answer(typeof content === 'string' ? content : content.map(block => block.text || '').join('')).catch(() => {});
}).on('close', () => { closed = true; void Promise.resolve(turn).then(() => process.exit(0)); });
