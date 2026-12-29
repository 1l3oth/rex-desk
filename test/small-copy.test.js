import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';

// A home of its own, so nothing of the person's Claude Code is read.
const home = temporary('copy-home'); process.env.USERPROFILE = home; process.env.HOME = home; process.env.APPDATA = path.join(home, 'AppData', 'Roaming');
const config = path.join(home, '.claude'), place = path.join(config, 'projects', 'work'); mkdirSync(place, { recursive: true }); process.env.CLAUDE_CONFIG_DIR = config;
const { Store } = await import('../src/store.js');
const { Desk } = await import('../src/coordinator.js');
const { ClaudeRunner } = await import('../src/runners.js');
const { HostRunner } = await import('../src/hosts.js');
const { changed, keyOf } = await import('../src/ready-programs.js');
const { carrySession } = await import('../src/agents.js');
const { whoMap } = await import('../src/ai-usage/job.js');
const { COPY_AGAIN_MS, grown, lastAnswer, mayCopy, talkFile, wholeCopy } = await import('../src/small-copy.js');
const MB = 2 ** 20, id = () => crypto.randomUUID(), recordOf = talk => path.join(place, `${talk}.jsonl`);
const until = async (check, what) => { for (let at = 0; at < 500; at++) { if (await check()) return; await new Promise(done => setTimeout(done, 20)); } throw new Error(`Timed out waiting for ${what}`); };
const line = (message, more = {}) => `${JSON.stringify({ type: 'assistant', message: { id: message, model: 'claude', content: [{ type: 'text', text: 'ok' }] }, ...more })}\n`;

test('a talk is copied when its record is big and has grown well past its last copy', () => {
  assert.equal(grown(39 * MB), false); assert.equal(grown(1200 * MB), true);
  assert.equal(grown(41 * MB, 7 * MB), true); assert.equal(grown(60 * MB, 55 * MB), false, 'pictures that are still in use are not copied at every turn'); assert.equal(grown(230 * MB, 55 * MB), true);
});

test('only an open talk with Claude Code may start as a copy, and a copy that failed waits an hour', () => {
  const run = { provider: 'claude', sessionId: id() }, now = Date.now();
  assert.equal(mayCopy(run), true); assert.equal(mayCopy({ ...run, provider: undefined }), true);
  for (const other of [{ provider: 'codex' }, { provider: 'gemini' }, { provider: 'openrouter' }, { sessionId: '' }, { sessionId: '../x' }, { locked: true }, { sealed: true }, { external: true }, { inApp: { on: true } }, { compactTurn: 'idle' }, { copy: { from: id() } }]) assert.equal(mayCopy({ ...run, ...other }), false, JSON.stringify(other));
  const tried = { ...run, copyTriedAt: new Date(now).toISOString() };
  assert.equal(mayCopy(tried, now + COPY_AGAIN_MS - 1000), false); assert.equal(mayCopy(tried, now + COPY_AGAIN_MS + 1000), true);
});

test('a copy counts as whole only when it holds the last answer of the old record', () => {
  const [old, copy] = [recordOf(id()), recordOf(id())];
  writeFileSync(old, `${line('msg_first')}${line('msg_last')}${JSON.stringify({ type: 'user', message: { content: `ä${'x'.repeat(5000)}` } })}\n${line('msg_helper', { isSidechain: true })}${JSON.stringify({ type: 'assistant', message: { id: 'none', model: '<synthetic>' } })}\n`);
  assert.equal(lastAnswer(old), 'msg_last'); assert.equal(lastAnswer(old, { part: 100 }), 'msg_last', 'also when a line is longer than what is read at once');
  writeFileSync(copy, line('msg_first')); assert.equal(wholeCopy(old, copy), false);
  appendFileSync(copy, line('msg_last')); assert.equal(wholeCopy(old, copy), true);
  assert.equal(wholeCopy(old, recordOf(id())), false); writeFileSync(old, ''); assert.equal(wholeCopy(old, copy), false, 'not sure is not whole');
});

test('Claude Code is asked for a copy only together with the talk it goes on from, also through the program of its own', async () => {
  const setup = async more => (await new ClaudeRunner({ sdk: {}, run: { id: 'r', provider: 'claude' }, cwd: home, agentEnv: { CLAUDE_CONFIG_DIR: config }, token: 't', mcpUrl: 'http://127.0.0.1:9/mcp', ...more }).setup()).options, talk = id();
  const copied = await setup({ run: { id: 'r', provider: 'claude', sessionId: talk }, smallCopy: true });
  assert.equal(copied.resume, talk); assert.equal(copied.forkSession, true);
  assert.equal((await setup({ run: { id: 'r', provider: 'claude', sessionId: talk } })).forkSession, undefined); assert.equal((await setup({ smallCopy: true })).forkSession, undefined);
  assert.equal(new HostRunner({ run: { id: 'r' }, smallCopy: true }, { directory: home }).plain().smallCopy, true);
  const options = { run: { id: 'r', provider: 'claude', sessionId: talk }, cwd: home, agentEnv: { CLAUDE_CONFIG_DIR: config } };
  assert.deepEqual(changed(await keyOf(options), await keyOf({ ...options, smallCopy: true })), ['smallCopy'], 'a ready program with the whole record is not used for a copy');
});

// turn: what a pretend Claude Code does in one turn. It writes its record as the real one does.
async function open(t, { turn = () => ({}) } = {}) {
  const store = new Store(temporary('copy')), turns = [], big = new Set();
  const desk = new Desk(store, { root: temporary('copy-root'), memoryDirectory: temporary('copy-memory'), runnerFactory: options => ({ async start(prompt) {
    const from = options.run.sessionId, talk = options.smallCopy ? id() : from || id(), does = turn(turns.length + 1) || {};
    turns.push({ from, talk, copy: Boolean(options.smallCopy), prompt });
    if (does.before) throw new Error(does.before);
    options.event('session', { sessionId: talk });
    if (does.record !== false) writeFileSync(recordOf(talk), `${options.smallCopy ? does.half ? line('msg_half') : readFileSync(recordOf(from), 'utf8') : existsSync(recordOf(talk)) ? readFileSync(recordOf(talk), 'utf8') : ''}${does.half ? '' : line(`msg_${turns.length}`)}`);
    options.event('agent-text', { text: `answer ${turns.length}` });
    if (does.after) throw new Error(does.after);
    options.event('agent-result', { result: `answer ${turns.length}` });
  }, async interrupt() {}, close() {} }) });
  desk.agents.alternative = async () => null;
  desk.talkFile = talk => { const found = talkFile(talk); return found && big.has(talk) ? { ...found, size: 1200 * MB } : found; };
  t.after(async () => { desk.closed = true; await desk.shutdown?.(); store.close(); });
  const run = await desk.startMain({ prompt: 'Hello' }), now = () => store.get('run', run.id), idle = () => until(() => !desk.live.has(run.id) && !['queued', 'starting', 'running'].includes(now().state), 'the turn to end');
  await until(() => turns.length === 1, 'the first turn'); await idle();
  const send = async text => { const before = turns.length; await desk.say(run.id, text); await until(() => turns.length > before, 'the turn'); await idle(); };
  return { store, desk, run: now, turns, big, send, first: turns[0].talk };
}

test('a big talk goes on in a small copy, once, and the counter knows both ids', async t => {
  const app = await open(t);
  await app.send('small'); assert.deepEqual(app.turns.map(item => item.copy), [false, false]);
  app.big.add(app.first); await app.send('big');
  const copy = app.turns[2].talk; assert.equal(app.turns[2].copy, true); assert.equal(app.turns[2].from, app.first);
  assert.equal(app.run().sessionId, copy); assert.equal(app.run().copy, undefined); assert.equal(app.run().smallCopy.id, copy); assert.ok(existsSync(recordOf(app.first)), 'the old record stays');
  await app.send('next'); assert.deepEqual([app.turns[3].copy, app.turns[3].from], [false, copy]);
  const { chats } = whoMap(app.store); assert.equal(chats[app.first].chat, app.run().id); assert.deepEqual(chats[app.first], chats[copy]);
});

test('without the record of the copy, or with half of it, the talk goes back to its old record and not to a fresh start', async t => {
  for (const broken of [{ record: false, after: 'The agent process ended without finishing its reply.' }, { half: true, after: 'The agent process ended without finishing its reply.' }, { record: false }]) {
    const app = await open(t, { turn: count => count === 2 ? broken : {} });
    app.big.add(app.first); await app.send('big'); assert.equal(app.turns[1].copy, true); assert.equal(app.run().copy.from, app.first, 'the old id is kept');
    await app.send('again'); assert.deepEqual([app.turns[2].from, app.turns[2].copy], [app.first, false], JSON.stringify(broken));
    assert.equal(app.run().sessionId, app.first); assert.equal(app.run().handoffFile, undefined); assert.equal(app.run().copy, undefined);
    assert.ok(whoMap(app.store).chats[app.turns[1].talk], 'what the copy used is still the agent\'s');
  }
});

test('a turn that was cut off in a whole copy goes on in the copy', async t => {
  const app = await open(t, { turn: count => count === 2 ? { after: 'The agent process ended without finishing its reply.' } : {} });
  app.big.add(app.first); await app.send('big'); await app.send('again');
  assert.deepEqual([app.turns[2].from, app.turns[2].copy], [app.turns[1].talk, false]); assert.equal(app.run().copy, undefined, 'and a good turn settles it');
});

test('after a cut-off turn in a whole copy, one that fails before its first word stays there too: no work is forgotten', async t => {
  const app = await open(t, { turn: count => count === 2 ? { after: 'The agent process ended without finishing its reply.' } : count === 3 ? { before: 'API Error: 529 Overloaded' } : {} });
  app.big.add(app.first); await app.send('big WORK'); const copy = app.turns[1].talk;
  await app.send('next'); await app.send('after');
  assert.deepEqual(app.turns.slice(2).map(turn => turn.from === copy && !turn.copy), app.turns.slice(2).map(() => true)); assert.equal(app.run().sessionId, copy);
  assert.ok(readFileSync(recordOf(copy), 'utf8').includes('msg_2'), 'the work of the cut-off turn is in it');
});

test('a copy that does not even start gives the same message to the old talk at once', async t => {
  const app = await open(t, { turn: count => count === 2 ? { before: 'unknown option --fork-session' } : {} });
  app.big.add(app.first); await app.desk.say(app.run().id, 'big'); await until(() => app.turns.length === 3 && app.run().state === 'finished', 'the second try');
  assert.deepEqual([app.turns[1].copy, app.turns[2].copy, app.turns[2].from], [true, false, app.first]); assert.match(app.turns[2].prompt, /big/);
  assert.ok(!app.store.events(app.run().id, { visible: true }).some(event => event.kind === 'error'), 'the person sees no error');
});

test('another account finds the copy, not the old record', () => {
  const [old, copy] = [id(), id()], other = path.join(home, '.claude-two'), cwd = path.join(home, 'work'), name = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
  mkdirSync(path.join(config, 'projects', name), { recursive: true }); mkdirSync(path.join(other, 'projects', name), { recursive: true });
  for (const [talk, text] of [[old, 'old'], [copy, 'copy']]) writeFileSync(path.join(config, 'projects', name, `${talk}.jsonl`), text);
  assert.equal(carrySession(copy, cwd, other, { roots: { home, appData: path.join(home, 'none') } }), true);
  assert.equal(readFileSync(path.join(other, 'projects', name, `${copy}.jsonl`), 'utf8'), 'copy');
  rmSync(path.join(other, 'projects', name, `${copy}.jsonl`)); writeFileSync(path.join(other, 'projects', name, `${copy}.jsonl`), 'newer');
  utimesSync(path.join(other, 'projects', name, `${copy}.jsonl`), new Date(), new Date(Date.now() + 60000));
  assert.equal(talkFile(copy, { roots: { home, appData: path.join(home, 'none') } }).size, 5, 'the one written last counts');
});
