// Stands in for the Claude Code program: it speaks the same lines over stdin and stdout, and asks before every step.
// FAKE_CLAUDE is a JSON object: { notice, empty, refuse, steps, log } and
// { status: ms between status lines, statuses: how many, helper: reply first and carry on when a helper is done, slow: ms a step takes,
//   approve: ask for permission before each step, deaf: never end by itself, limit: say the usage limit was reached }.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { notice = false, empty = false, refuse = false, steps = 2, status = 0, statuses = 1, helper = false, slow = 0, approve = false, deaf = false, limit = false, log } = JSON.parse(process.env.FAKE_CLAUDE || '{}');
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
  await answer;
  if (approve) {
    const asked = crypto.randomUUID(), allowed = new Promise(resolve => waiting.set(asked, resolve));
    say({ type: 'control_request', request_id: asked, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: `step ${number}` }, tool_use_id: id } });
    await allowed;
  }
  await pause(slow); appendFileSync(log, `ran step ${number}\n`); result('ok', false);
}
async function answer(text) {
  appendFileSync(log, `asked ${JSON.stringify(text)}\n`);
  say({ type: 'system', subtype: 'init', apiKeySource: 'none', cwd: process.cwd(), tools: [], mcp_servers: [], model: 'claude' });
  const end = (result, turns) => say({ type: 'result', subtype: 'success', is_error: false, result, num_turns: turns, duration_ms: 5, usage: {}, modelUsage: {} });
  if (notice || empty) end('', 0);
  if (status) for (let count = 0; count < statuses; count++) { await pause(status); say({ type: 'system', subtype: 'status', status: null }); }
  if (empty) return;
  if (helper) {
    const words = content => say({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', model: 'claude', content } });
    words([{ type: 'tool_use', id: 'toolu_h', name: 'Agent', input: { description: 'look', prompt: 'go', run_in_background: true } }]);
    say({ type: 'system', subtype: 'task_started', task_id: 'h', tool_use_id: 'toolu_h', task_type: 'local_agent', description: 'look' });
    say({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_h', content: 'Async agent launched successfully.' }] } });
    words([{ type: 'text', text: 'Helper is on it.' }]); end('Helper is on it.', 1);
    await pause(100);
    say({ type: 'system', subtype: 'task_notification', task_id: 'h', tool_use_id: 'toolu_h', status: 'completed', output_file: '', summary: 'done' });
  }
  await pause(300);
  for (let number = 1; number <= steps; number++) await step(number);
  if (limit) return end('Claude AI usage limit reached|1790000000', 1);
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
}).on('close', () => { closed = true; void Promise.resolve(turn).then(() => deaf ? setInterval(() => {}, 1000) : process.exit(0)); });
