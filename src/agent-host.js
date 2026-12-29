import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const specPath = process.argv[2];
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
try { unlinkSync(specPath); } catch {}

let seq = 0;
const write = entry => appendFileSync(spec.journal, `${JSON.stringify({ seq: ++seq, at: Date.now(), ...entry })}\n`);
const APP = fileURLToPath(new URL('..', import.meta.url));
// missing: a file of Rex Desk itself is gone, a part of the program or one that it reads.
const failure = error => ({ type: 'error', message: String(error?.message || error), ...(/^(ERR_)?MODULE_NOT_FOUND$/.test(error?.code) || (error?.code === 'ENOENT' && String(error.path || '').startsWith(APP)) ? { missing: true } : {}) });
const asks = new Map(), inbox = [], given = [], letters = new Set(), controller = new AbortController();
let finished = false;
// An error nobody caught ends this program: the chat is told why.
process.on('uncaughtExceptionMonitor', error => { if (!finished) try { handBack(); write(failure(error)); } catch { /* nothing left to write to */ } });
const keyOk = value => { const a = Buffer.from(String(value || '')), b = Buffer.from(spec.key); return a.length === b.length && timingSafeEqual(a, b); };
const body = request => new Promise(resolve => { let text = ''; request.setEncoding('utf8'); request.on('data', chunk => { text += chunk; }); request.on('end', () => { try { resolve(JSON.parse(text || '{}')); } catch { resolve({}); } }); });
let runner = null, go = null;
// The message is also in a file beside this program. Whoever takes the file away begins with it, so it is worked on once.
const takeFile = () => { try { const input = JSON.parse(readFileSync(spec.message, 'utf8')); unlinkSync(spec.message); return input; } catch { return null; } };
// A program made ready before its message: waits for /go, once.
let begin = () => {}; const begun = new Promise(resolve => { begin = resolve; });

const server = http.createServer(async (request, response) => {
  const send = (code, data) => { response.writeHead(code, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(data)); };
  if (!keyOk(request.headers['x-host-key'])) return send(401, { error: 'Wrong key.' });
  const url = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'GET' && url.pathname === '/ping') return send(200, { pid: process.pid, seq });
  if (request.method !== 'POST') return send(404, { error: 'Not found.' });
  const input = await body(request);
  if (url.pathname === '/answer') { const waiter = asks.get(input.id); if (!waiter) return send(404, { error: 'No such question.' }); asks.delete(input.id); waiter(input.answer || { action: 'cancel' }); return send(200, { ok: true }); }
  if (url.pathname === '/inbox') {
    // The same message again: its first "ok" did not arrive.
    if (letters.has(input.id)) return send(200, { ok: true });
    if (finished) return send(409, { error: 'The reply is over.' });
    if (input.id) { try { write({ type: 'taken', id: input.id }); } catch (error) { return send(500, { error: error.message }); } letters.add(input.id); }
    if (input.text) inbox.push({ ...(input.id ? { id: input.id } : {}), text: String(input.text), handover: input.handover ?? null });
    return send(200, { ok: true });
  }
  if (url.pathname === '/go') {
    if (!spec.ready || finished || controller.signal.aborted || (go && go !== input.id)) return send(409, { error: 'This program is not free.' });
    if (!go) { go = input.id; takeFile(); begin(input); }
    return send(200, { ok: true });
  }
  if (url.pathname === '/stop' && spec.ready && !go) { finished = true; begin(null); return send(200, { ok: true }); }
  if (url.pathname === '/stop') { controller.abort(); void runner?.interrupt?.().catch(() => {}); return send(200, { ok: true }); }
  return send(404, { error: 'Not found.' });
});

async function waitForTurn(tell) {
  const { limitMs, serverPid } = spec.ready, until = Date.now() + limitMs; let last = Date.now();
  const gone = () => { try { process.kill(serverPid, 0); return false; } catch (error) { return error.code !== 'EPERM'; } };
  const watch = setInterval(() => { const slept = Date.now() - last > 60000; last = Date.now(); const input = go || finished ? null : takeFile(); if (input) { go = input.id; begin(input); } if (!go && (slept || Date.now() > until || gone())) { finished = true; begin(null); } }, 2000);
  const warming = runner.prepare().then(() => { if (!go && !finished) tell({ ready: Date.now() }); }, () => { if (!go) { finished = true; begin(null); } });
  const turn = await begun; clearInterval(watch);
  // A message that came during the start waits for it: it is ahead of any new start.
  if (turn) await warming;
  return turn;
}
// Nobody wrote: ends with everything it started, and leaves nothing in the chat or on the disk.
async function leave() {
  const { endProcessTree } = await import('./runners.js');
  if (runner.childPid) await endProcessTree(runner.childPid);
  try { runner.warm?.query.close(); } catch { /* it has ended */ }
  controller.abort();
  for (const file of [spec.journal, spec.stateFile]) { try { unlinkSync(file); } catch { /* gone already */ } }
}
const note = (type, items) => { const ids = items.map(item => item.id).filter(Boolean); if (ids.length) write({ type, ids }); };
// Codex says which message it took. Claude reads all it was given with its next words, and what a result ends stands in its own record.
function noteRead(kind, data) {
  const hands = [].concat(data?.handover ?? []); if (!given.length || !(kind === 'prompt-accepted' || ['agent-result', 'signin-ended'].includes(kind))) return;
  const read = given.filter(item => hands.length ? hands.includes(item.hand) : !item.named);
  for (const item of read) given.splice(given.indexOf(item), 1);
  note('read', read);
}
// What came for this program and the AI never read goes back to the chat, also when a part of it is missing. After a stop only what was not given yet.
const handBack = () => {
  finished = true; const items = [...given.splice(0).filter(() => !controller.signal.aborted), ...inbox.splice(0)].map(({ id, text, handover }) => ({ ...(id ? { id } : {}), text, handover }));
  if (items.length) write({ type: 'unread', text: items.map(item => item.text).join('\n\n'), items });
};
async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const tell = more => writeFileSync(spec.stateFile, JSON.stringify({ pid: process.pid, port: server.address().port, ...more }), { mode: 0o600 });
  tell();
  const { ClaudeRunner } = await import('./runners.js');
  const { CodexRunner } = await import('./codex.js');
  const { AntigravityRunner } = await import('./antigravity.js');
  const Runner = spec.options.run.provider === 'codex' ? CodexRunner : spec.options.run.provider === 'gemini' ? AntigravityRunner : ClaudeRunner;
  const sdk = spec.sdkModule ? await import(pathToFileURL(spec.sdkModule).href) : undefined;
  runner = new Runner({ ...spec.options, ...(sdk ? { sdk } : {}), controller, signal: controller.signal,
    event: (kind, data) => { write({ type: 'event', kind, data }); noteRead(kind, data); },
    ask: request => new Promise(resolve => { const id = randomUUID(); asks.set(id, resolve); write({ type: 'ask', id, request }); }),
    inbox: ({ withId = false } = {}) => {
      const items = inbox.splice(0).map(item => ({ ...item, named: withId, hand: item.handover ?? { entries: [item.text], tickets: [] } })), text = items.map(item => item.text).join('\n\n');
      given.push(...items); note('given', items);
      return withId ? { text, handover: items.length ? items.map(item => item.hand) : null } : text;
    },
    requeue: (text, handover = null) => {
      const hands = [].concat(handover ?? []), back = given.filter(item => hands.includes(item.hand));
      for (const item of back) given.splice(given.indexOf(item), 1);
      if (back.length) inbox.push(...back); else if (String(text || '').trim()) inbox.push({ text: String(text), handover });
    } });
  let prompt = spec.prompt;
  if (spec.ready) {
    const turn = await waitForTurn(tell);
    if (!turn) return leave();
    prompt = turn.prompt; runner.run = turn.options.run;
  }
  try { await runner.start(prompt); handBack(); write({ type: 'done' }); }
  catch (error) { handBack(); write({ ...failure(error), aborted: controller.signal.aborted }); }
}
main().catch(error => { try { handBack(); write(failure(error)); } catch {} })
  .finally(() => { server.close(); setTimeout(() => process.exit(0), 200).unref(); });
