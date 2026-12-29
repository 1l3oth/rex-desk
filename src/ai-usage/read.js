import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

// What is taken out of an AI's own log: numbers, the model, ids and where it worked. Never a word anybody wrote.
const count = value => (Number(value) > 0 ? Math.round(Number(value)) : 0);
const text = value => (typeof value === 'string' ? value : '');
// 48 bits: a plain number in JavaScript and in SQLite.
export const keyOf = value => parseInt(createHash('sha1').update(value).digest('hex').slice(0, 12), 16);
export const accountId = value => (value ? createHash('sha256').update(`ai-account ${value}`).digest('hex').slice(0, 12) : '');
export const promptSize = ({ in: input, read, w5, w1 }) => input + read + w5 + w1;
export const allTokens = used => promptSize(used) + used.out;

const has = words => { const marks = words.map(word => Buffer.from(word)); return line => marks.some(mark => line.includes(mark)); };

// Claude Code writes now and then what it used in all since it started, for each model. That holds calls it writes no answer for: titles,
// summaries, shortening a chat. What the answers from one such line to the next do not explain is counted at the end (Counter.settle).
function claudeSum(row, state) {
  const start = Number(row.startTime) > 0 ? new Date(Number(row.startTime)).toISOString() : '', used = {}, more = {};
  for (const [model, sum] of Object.entries(row.modelUsage || {})) {
    const write = count(sum.cacheCreationInputTokens), hour = Math.min(write, count(sum.cacheCreationEphemeral1hInputTokens));
    used[model] = { in: count(sum.inputTokens), out: count(sum.outputTokens), read: count(sum.cacheReadInputTokens), w5: write - hour, w1: hour };
    const before = state.sum?.start === start ? state.sum.used[model] : null; more[model] = Object.fromEntries(Object.entries(used[model]).map(([key, value]) => [key, Math.max(0, value - (before?.[key] || 0))]));
  }
  if (!start || !Object.values(more).some(allTokens)) return null;
  const first = state.sum?.start !== start;
  // The part before ends right after the last answer; "~" sorts behind the time itself.
  const ends = state.open ? `${state.last}~` : '';
  Object.assign(state, { sum: { start, used }, open: true, ...(ends ? { from: ends } : {}) });
  const from = [state.from || '', start].sort().at(-1);
  return { sum: more, all: { start, used, first }, ends, from, key: keyOf(`claude sum ${start} ${JSON.stringify(used)}`), at: [state.last || '', start].sort().at(-1), session: text(row.sessionId), cwd: state.cwd || '', branch: state.branch || '' };
}

export const claudeLog = {
  wants: has(['"type":"assistant"', '"type":"session-owner"', '"type":"api-request-route"', '"type":"cost-state"']),
  read(row, state) {
    if (row.type === 'cost-state') return claudeSum(row, state);
    if (row.type === 'session-owner') { state.account = accountId(row.accountUuid || row.organizationUuid); return null; }
    if (row.type === 'api-request-route') { state.key = Boolean(row.credential) && row.credential !== 'login'; return null; }
    const { message } = row, used = message?.usage;
    if (row.type !== 'assistant' || !used || !row.timestamp) return null;
    const write = count(used.cache_creation_input_tokens), hour = Math.min(write, count(used.cache_creation?.ephemeral_1h_input_tokens));
    // An answer is written once for each of its parts, and again in every log that goes on from a copy of this one.
    const name = message.id ? `${message.id}:${text(row.requestId)}` : text(row.uuid), ends = state.open ? row.timestamp : '';
    Object.assign(state, { last: row.timestamp, cwd: text(row.cwd), branch: text(row.gitBranch), open: false, ...(ends ? { from: ends } : {}) });
    return name && { ends, key: keyOf(`claude ${name}`), at: row.timestamp, session: text(row.sessionId), model: text(message.model), fast: used.speed === 'fast', cwd: text(row.cwd), branch: text(row.gitBranch),
      in: count(used.input_tokens), out: count(used.output_tokens), read: count(used.cache_read_input_tokens), w5: write - hour, w1: hour };
  },
};

const codexTokens = used => {
  const input = count(used.input_tokens), read = Math.min(input, count(used.cached_input_tokens)), write = Math.min(input - read, count(used.cache_write_input_tokens));
  return { in: input - read - write, out: count(used.output_tokens), read, w5: write, w1: 0 };
};
export const codexLog = {
  wants: has(['"type":"session_meta"', '"type":"turn_context"', '"type":"thread_settings_applied"', '"type":"token_usage_record"', '"type":"token_count"']),
  read(row, state) {
    const { type, payload = {} } = row;
    if (type === 'session_meta') Object.assign(state, { session: text(payload.id), cwd: text(payload.cwd), account: accountId(payload.creator_account_id) || state.account });
    else if (type === 'turn_context') Object.assign(state, { turn: text(payload.turn_id), model: text(payload.model) || state.model, cwd: text(payload.cwd) || state.cwd });
    else if (payload.type === 'thread_settings_applied') state.fast = ['fast', 'priority'].includes(payload.thread_settings?.service_tier);
    if (!row.timestamp) return null;
    const answer = (name, used) => ({ key: keyOf(`codex ${name}`), at: row.timestamp, session: state.session || '', model: state.model || '', fast: Boolean(state.fast), cwd: state.cwd || '', branch: '', ...codexTokens(used) });
    if (type === 'token_usage_record' && payload.usage) {
      state.named = payload.turn_id;
      return answer(payload.response_id || `${payload.turn_id} ${JSON.stringify(payload.thread_token_usage)}`, payload.usage);
    }
    const info = payload.type === 'token_count' && payload.info;
    // Older versions write only this line. It is written again when nothing new was used, and the sum so far then stands still.
    if (!info?.last_token_usage || (state.named && state.named === state.turn)) return null;
    const sum = JSON.stringify(info.total_token_usage || row.timestamp);
    if (sum === state.sum) return null;
    state.sum = sum;
    return answer(`${state.turn || ''} ${sum}`, info.last_token_usage);
  },
};

// What Rex Desk notes itself (notes.js): answers of the AIs that keep no log, and whose chat a session is.
export const ownLog = {
  wants: line => line.length > 1,
  read(row) { return row.used ? { ...row, key: keyOf(`own ${row.id}`) } : row.turn ? row : null; },
};

const PIECE = 256 * 1024;
// Reads a log on from where it was left, about `most` bytes. rest(ms) is told how long the disk needed for each piece, so a busy one is left alone.
// A line that is not finished yet stays for the next time. Returns how far it got and whether that was the end.
export async function readOn(file, log, { at = 0, state = {}, answer, rest = async () => {}, most = Infinity, piece = PIECE }) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(piece); let place = at, held = [], done = at;
    const line = whole => {
      if (!log.wants(whole)) return;
      let row; try { row = JSON.parse(whole.toString('utf8')); } catch { return; }
      const found = row && typeof row === 'object' && log.read(row, state); if (found) answer(found, state);
    };
    while (place - at < most || done === at) {
      const from = performance.now(), { bytesRead } = await handle.read(buffer, 0, piece, place), took = performance.now() - from;
      if (!bytesRead) return { at: done, end: true };
      const read = buffer.subarray(0, bytesRead); let start = 0, end;
      while ((end = read.indexOf(10, start)) >= 0) {
        const part = read.subarray(start, end); line(held.length ? Buffer.concat([...held, part]) : part);
        held = []; start = end + 1; done = place + start;
      }
      if (start < bytesRead) held.push(Buffer.from(read.subarray(start)));
      place += bytesRead;
      await rest(took);
    }
    return { at: done, end: false };
  } finally { await handle.close(); }
}
