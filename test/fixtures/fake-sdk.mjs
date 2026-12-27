import { existsSync } from 'node:fs';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export function query({ prompt: input, options }) {
  let stop = false;
  async function* run() {
    const prompt = (await input.next()).value.message.content[0].text, release = /release=(\S+)/.exec(prompt)?.[1];
    yield { type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-555555555555' };
    yield { type: 'assistant', message: { content: [{ type: 'text', text: 'step one' }] } };
    if (/show-hooks/.test(prompt)) yield { type: 'assistant', message: { content: [{ type: 'text', text: `hooks ${JSON.stringify(options.settings?.hooks || null)}` }] } };
    if (/please-ask-first/.test(prompt)) { const answer = await options.canUseTool('Bash', { command: 'echo hi' }, {}); yield { type: 'assistant', message: { content: [{ type: 'text', text: `answer was ${answer.behavior}` }] } }; }
    while (release && !existsSync(release) && !stop) await wait(50);
    if (stop) throw new Error('Interrupted');
    yield { type: 'assistant', message: { content: [{ type: 'text', text: 'step two' }] } };
    yield { type: 'result', subtype: 'success', result: 'done', usage: {}, num_turns: 2 };
  }
  const iterator = run();
  iterator.interrupt = async () => { stop = true; };
  iterator.close = () => { stop = true; };
  return iterator;
}
