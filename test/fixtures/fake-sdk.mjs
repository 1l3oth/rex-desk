import { existsSync, readFileSync } from 'node:fs';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export function query({ prompt: input, options }) {
  let stop = false;
  async function* run() {
    const prompt = (await input.next()).value.message.content[0].text, release = /release=(\S+)/.exec(prompt)?.[1], hand = `${release}-hand`; let handed = false;
    yield { type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-555555555555' };
    yield { type: 'assistant', message: { content: [{ type: 'text', text: 'step one' }] } };
    if (/show-hooks/.test(prompt)) yield { type: 'assistant', message: { content: [{ type: 'text', text: `hooks ${JSON.stringify(options.settings?.hooks || null)}` }] } };
    if (/please-ask-first/.test(prompt)) { const answer = await options.canUseTool('Bash', { command: 'echo hi' }, {}); yield { type: 'assistant', message: { content: [{ type: 'text', text: `answer was ${answer.behavior}` }] } }; }
    while (release && !existsSync(release) && !stop) {
      await wait(50);
      // A step ends: what came meanwhile is given to the AI. It reads that only when the file says so, or its program dies first.
      if (handed || !existsSync(hand)) continue;
      const how = readFileSync(hand, 'utf8'); if (!how) continue;
      handed = true; await options.hooks.PostToolUse[0].hooks[0]({});
      if (how === 'crash') throw new Error('Claude Code process exited with code 1');
      if (how === 'read') yield { type: 'assistant', message: { model: 'pretend', content: [{ type: 'text', text: 'read it' }] } };
    }
    if (stop) throw new Error('Interrupted');
    yield { type: 'assistant', message: { content: [{ type: 'text', text: 'step two' }] } };
    yield { type: 'result', subtype: 'success', result: 'done', usage: {}, num_turns: 2 };
  }
  const iterator = run();
  iterator.interrupt = async () => { stop = true; };
  iterator.close = () => { stop = true; };
  return iterator;
}
