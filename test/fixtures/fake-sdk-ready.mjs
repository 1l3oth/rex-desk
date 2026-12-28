// Claude Code as the ready program needs it: startup() begins without a message, every start and message is written down in FAKE_STARTS, and the talk is kept in the session log.
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
const SESSION = '11111111-2222-3333-4444-555555555555', wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const note = (options, entry) => appendFileSync(options.env.FAKE_STARTS, `${JSON.stringify({ ...entry, pid: process.pid, token: options.env.REX_DESK_TOKEN, model: options.model || '', mode: options.permissionMode, cwd: options.cwd })}\n`);
function talk(input, options, how) {
  let stop = false;
  async function* run() {
    const prompt = (await input.next()).value.message.content[0].text, release = /release=(\S+)/.exec(prompt)?.[1];
    note(options, { kind: 'message', how, prompt });
    const folder = path.join(options.env.CLAUDE_CONFIG_DIR, 'projects', path.resolve(options.cwd).replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true }); appendFileSync(path.join(folder, `${SESSION}.jsonl`), '{"made":"up"}\n');
    yield { type: 'system', subtype: 'init', session_id: SESSION };
    yield { type: 'assistant', message: { content: [{ type: 'text', text: `reply from ${how}` }] } };
    while (release && !existsSync(release) && !stop) await wait(50);
    if (stop) throw new Error('Interrupted');
    yield { type: 'result', subtype: 'success', result: 'done', usage: {}, num_turns: 1 };
  }
  const iterator = run();
  iterator.interrupt = async () => { stop = true; }; iterator.close = () => { stop = true; };
  return iterator;
}
export const query = ({ prompt, options }) => { note(options, { kind: 'start', how: 'new' }); return talk(prompt, options, 'new'); };
export async function startup({ options }) {
  note(options, { kind: 'start', how: 'ready' });
  await wait(Number(options.env.FAKE_WARM_MS) || 0);
  return { query: prompt => talk(prompt, options, 'ready'), close() {} };
}
