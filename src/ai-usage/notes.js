import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs';
import path from 'node:path';

const whole = value => (Number(value) > 0 ? Math.round(Number(value)) : 0);

// What only the desk knows, a line each in one small file the counter reads like any other log: whose chat a session is, and the
// tokens of AIs that keep no log. Numbers, names of models and ids; never a word of a chat.
export class Notes {
  constructor(directory) { this.file = path.join(directory, 'ai-usage.jsonl'); this.last = new Map(); }
  // A full disk costs a line of the report, never a turn.
  write(row) { appendFile(this.file, `${JSON.stringify(row)}\n`, () => {}); }
  // Whose turn begins. Written again only when something changed, like the task.
  turn(session, turn) {
    const text = JSON.stringify(turn); if (!session || this.last.get(session) === text) return;
    this.last.set(session, text); this.write({ turn: session, at: new Date().toISOString(), ...turn });
  }
  // of: what a turn note holds, and the model.
  used(of, tokens) {
    const row = { in: whole(tokens?.input), out: whole(tokens?.output), read: whole(tokens?.cacheRead), w5: whole(tokens?.cacheWrite), w1: 0 };
    if (row.in + row.out + row.read + row.w5) this.write({ used: 1, id: randomUUID(), at: new Date().toISOString(), ...of, ...row });
  }
}

// The same fetch, and what an answer of OpenRouter used is noted. The caller reads the answer as before.
export const noted = (fetcher, notes) => async (url, options) => {
  const response = await fetcher(url, options);
  if (response.ok && String(url).startsWith('https://openrouter.ai/') && typeof response.clone === 'function') {
    void response.clone().json().then(({ model, usage }) => {
      const read = whole(usage?.prompt_tokens_details?.cached_tokens ?? usage?.cache_read_input_tokens), all = whole(usage?.prompt_tokens ?? usage?.input_tokens);
      if (usage) notes.used({ chat: '', agent: '', task: '', project: '', ai: 'openrouter', model: String(model || JSON.parse(options.body).model), pay: 'key' }, { input: Math.max(0, all - read), output: usage.completion_tokens ?? usage.output_tokens, cacheRead: read });
    }).catch(() => {});
  }
  return response;
};
