import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { ClaudeRunner, lockedDenial } from '../src/runners.js';
import { lockedTurn } from '../src/outside/talk.js';
import { Outside } from '../src/outside/connections.js';
import { TASK_LIMITS, Tasks, canRun } from '../src/outside/task.js';
import { Question } from '../src/outside/question.js';
import { openrouterPrice } from '../src/openrouter.js';
import { outsideDesk, until } from './pretend-line.js';
import { pretendQuestion } from './pretend-question.js';
import { temporary } from './helpers.js';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { windowsHide: true }).toString().trim();
const write = (root, name, content) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), content); };
const read = (root, name) => readFileSync(path.join(root, name), 'utf8');
const files = (root, at = '') => readdirSync(path.join(root, at), { withFileTypes: true })
  .flatMap(entry => { const name = at ? `${at}/${entry.name}` : entry.name; return name === '.git' ? [] : entry.isDirectory() ? files(root, name) : [name]; }).sort();
const all = root => Object.fromEntries(files(root).map(name => [name, read(root, name)]));
const KEY = `gh${'p_'}abcdefghijklmnopqrstuvwxyz0123456789`;
const PROJECT = { 'README.md': '# Site\n', 'src/page.js': 'one\ntwo\nthree\n', 'src/old.js': 'old\n', '.husky/pre-commit': 'echo ok\n', '.env': `TOKEN=${KEY}\n`, 'src/config.js': `const key = '${KEY}';\n` };
const WAIT = 30_000;

function repository(content) {
  const root = temporary('task-project');
  git(root, 'init', '-q');
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(root, 'config', key, value);
  for (const [name, text] of Object.entries(content)) write(root, name, text);
  git(root, 'add', '-A', '-f');
  git(root, 'commit', '-q', '-m', 'start');
  return root;
}

function taskDesk(t, options) {
  const made = outsideDesk(t, options), project = repository(PROJECT), { desk, store, outside, server } = made;
  store.put('specialist', 'app', { ...store.get('specialist', 'app'), projectPath: project });
  desk.specialists = { folder: agent => agent.projectPath };
  const tasks = new Tasks(outside), runs = [];
  // The pretend AI: what a test says it does in its copy.
  made.does = () => {};
  made.says = { end: 'done', text: 'Done.' };
  desk.turn = async given => { runs.push(given); await made.does(given.folder, given); return { ...made.says, used: { usd: 0.4 } }; };
  const handIn = async (task = 'Add a dark page.') => {
    const cn = await made.connect(), reply = await server.call(cn, 'hand_in_task', { agent: 'App Agent', task });
    const item = () => outside.calls.item(cn, reply.number);
    return { cn, number: reply.number, reply, item, result: () => server.call(cn, 'get_result', { number: reply.number }) };
  };
  // Says yes to the start and waits until the person has something to look at, or the task is over.
  const startAndWait = async one => { assert.deepEqual(await made.question.yes('task.start'), { ok: true }); await tasks.queue; return one; };
  return Object.assign(made, { project, tasks, runs, handIn, startAndWait });
}

test('a task works on a copy, and nothing reaches the project or the other AI before the person says so', async t => {
  const d = taskDesk(t), { project, question, tasks } = d;
  // As Git leaves it on Windows.
  write(project, 'src/page.js', 'one\r\ntwo\r\nthree\r\n');
  const before = all(project);
  let inCopy;
  d.does = folder => {
    inCopy = files(folder);
    write(folder, 'src/page.js', 'one\ndark\nthree\n');
    write(folder, 'src/dark.css', 'body{}\n');
    write(folder, '.claude/settings.json', '{"hooks":{}}\n');
    write(folder, '.husky/pre-commit', 'echo changed\n');
    rmSync(path.join(folder, 'src/old.js'));
    for (const name of ['.env', '.git/hooks/pre-commit', 'src/Config.js', 'node_modules/x/run.js']) write(folder, name, 'mine\n');
  };
  d.says = { end: 'done', text: `Done, with ${KEY}. See https://example.test/dark` };
  const one = await d.handIn();
  assert.equal(one.reply.state, 'waiting_yes');
  assert.equal(d.runs.length, 0, 'nothing runs before the yes');
  await d.startAndWait(one);
  assert.deepEqual(inCopy, ['.husky/pre-commit', 'README.md', 'src/old.js', 'src/page.js']);
  assert.deepEqual([d.runs[0].task, d.runs[0].limit], [true, TASK_LIMITS]);
  assert.deepEqual(all(project), before);
  const waiting = await one.result();
  assert.deepEqual([waiting.state, waiting.answer], ['waiting_yes', undefined]);

  const takeIn = question.of('task.take-in'), send = question.of('answer.send');
  assert.match(takeIn.facts[1], /^4 files change|^5 files change/);
  assert.match(takeIn.facts[1], /Can run or give orders: \.claude\/settings\.json, \.husky\/pre-commit\./);
  assert.ok(takeIn.details.includes('changed: .husky/pre-commit (can run or give orders)'));
  for (const name of ['.env', '.git/hooks/pre-commit', 'src/Config.js', 'node_modules/x/run.js']) assert.ok(takeIn.details.some(line => line.startsWith('Never taken in: ') && line.includes(name)), name);
  assert.equal(send.facts[1], d.says.text);
  assert.deepEqual(send.details, ['Look again: it may hold a key.', 'Look again: it may hold a link.', 'https://example.test/dark']);

  const { look } = await d.page('look', { id: one.cn, number: one.number });
  const page = look.files.find(file => file.name === 'src/page.js');
  assert.deepEqual([page.before, page.after, page.moved], ['one\r\ntwo\r\nthree\r\n', 'one\ndark\nthree\n', undefined]);
  assert.match((await d.page('look', { id: one.cn, number: one.number }, null)).refused, /Answer this/);

  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  const now = all(project);
  assert.deepEqual(files(project), ['.claude/settings.json', '.env', '.husky/pre-commit', 'README.md', 'src/config.js', 'src/dark.css', 'src/page.js']);
  assert.equal(now['src/page.js'], 'one\r\ndark\r\nthree\r\n');
  assert.equal(now['.husky/pre-commit'], 'echo changed\n');
  assert.deepEqual([now['.env'], now['src/config.js']], [before['.env'], before['src/config.js']]);
  assert.equal(existsSync(path.join(project, '.git/hooks/pre-commit')), false);
  assert.equal((await one.result()).answer, undefined, 'taking it in sends nothing');

  assert.deepEqual(await question.yes('answer.send'), { ok: true });
  const done = await one.result();
  assert.deepEqual([done.state, done.answer], ['done', d.says.text]);
  assert.equal(existsSync(tasks.folderOf(one.item())), false, 'its copy is gone');
});

test('a No runs nothing, and a thrown away task leaves the project as it was', async t => {
  const d = taskDesk(t), { project, question, tasks } = d, before = all(project);
  const no = await d.handIn('Delete everything.');
  await question.yes('task.start', 'no');
  await tasks.queue;
  assert.deepEqual([d.runs.length, no.item().state], [0, 'stopped']);

  d.does = folder => write(folder, 'src/page.js', 'other\n');
  const thrown = await d.startAndWait(await d.handIn());
  assert.deepEqual(await question.yes('task.take-in', 'no'), { ok: true });
  assert.equal(thrown.item().state, 'waiting_yes', 'the answer is still to be decided');
  assert.deepEqual(await question.yes('answer.send', 'no'), { ok: true });
  const result = await thrown.result();
  assert.deepEqual([result.state, result.answer], ['stopped', undefined]);
  assert.deepEqual(all(project), before);
  assert.equal(existsSync(tasks.folderOf(thrown.item())), false);
});

test('one file changed meanwhile, or a link on the way, and nothing goes in', async t => {
  const d = taskDesk(t), { project, question } = d;
  d.does = folder => { write(folder, 'src/page.js', 'dark\n'); write(folder, 'docs/new.md', 'new\n'); };
  const one = await d.startAndWait(await d.handIn());
  write(project, 'src/page.js', 'someone else\n');
  const away = temporary('task-away');
  symlinkSync(away, path.join(project, 'docs'), 'junction');
  assert.deepEqual(await question.yes('task.take-in'), { why: 'changed', files: ['docs/new.md', 'src/page.js'] });
  assert.deepEqual([read(project, 'src/page.js'), readdirSync(away)], ['someone else\n', []]);
  assert.equal(question.asked.filter(each => each.action === 'task.take-in').length, 2, 'asked again, so it is not lost');
  const { look } = await d.page('look', { id: one.cn, number: one.number });
  assert.deepEqual(look.files.map(file => [file.name, file.moved, file.before]), [['docs/new.md', true, null], ['src/page.js', true, null]], 'the page can say which');
  rmSync(path.join(project, 'docs'));
  write(project, 'src/page.js', PROJECT['src/page.js']);
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.deepEqual([read(project, 'src/page.js'), read(project, 'docs/new.md')], ['dark\n', 'new\n']);
  assert.equal(one.item().look.got.take, true);
});

test('a write that fails puts back what was already written', async t => {
  const d = taskDesk(t), { project, question } = d, before = all(project);
  d.does = folder => { rmSync(path.join(folder, 'src/old.js')); write(folder, 'docs/new.md', 'new\n'); write(folder, 'src/page.js', 'dark\n'); };
  const one = await d.startAndWait(await d.handIn());
  chmodSync(path.join(project, 'src/page.js'), 0o444);
  assert.deepEqual(await question.yes('task.take-in'), { why: 'failed' });
  assert.deepEqual(all(project), before);
  chmodSync(path.join(project, 'src/page.js'), 0o666);
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.deepEqual([read(project, 'src/page.js'), read(project, 'docs/new.md'), existsSync(path.join(project, 'src/old.js'))], ['dark\n', 'new\n', false]);
  assert.equal(one.item().look.got.take, true);
});

test('a yes counts only for the files the person was asked about, and a task never gets more than the day has left', async t => {
  const d = taskDesk(t), { project, question, outside, tasks } = d, before = all(project);
  let copy;
  d.does = folder => { copy = folder; write(folder, 'src/page.js', 'dark\n'); };
  outside.set({ limits: { usd: 1, questions: 60, tasks: 5 } });
  const one = await d.startAndWait(await d.handIn());
  assert.equal(d.runs[0].limit.usd, 1);
  write(copy, 'src/page.js', 'something else\n');
  assert.deepEqual(await question.yes('task.take-in'), { why: 'failed' });
  assert.deepEqual(all(project), before);
  await question.yes('answer.send', 'no');
  assert.deepEqual([one.item().state, existsSync(tasks.folderOf(one.item()))], ['stopped', false]);

  const next = await d.handIn('Once more.');
  outside.spend(one.cn, { usd: 2 });
  const late = await d.startAndWait(next);
  assert.deepEqual([d.runs.length, late.item().state], [1, 'failed']);
});

test('a task can read and edit inside its copy, and nothing else', async t => {
  const root = temporary('task-tools'), copy = path.join(root, 'copy'), data = path.join(root, 'data');
  write(copy, 'src/a.js', 'a\n'); write(data, 'desk.sqlite', 'x');
  symlinkSync(data, path.join(copy, 'link'), 'junction');
  const no = [['Read', { file_path: '.env' }], ['Read', { file_path: '~/.ssh/id_rsa' }], ['Read', { file_path: 'link/desk.sqlite' }], ['Read', { file_path: path.join(data, 'desk.sqlite') }],
    ['Write', { file_path: '.env.local' }], ['Write', { file_path: '.git/hooks/pre-commit' }], ['Write', { file_path: 'deploy.pem' }], ['Edit', { file_path: '../data/desk.sqlite' }],
    ['Bash', { command: 'dir' }], ['PowerShell', { command: 'dir' }], ['WebFetch', { url: 'https://x.test' }], ['WebSearch', { query: 'x' }], ['Agent', {}], ['mcp__orbit__create_task', {}], ['NotebookEdit', {}]];
  for (const [name, input] of no) assert.ok(lockedDenial(name, input, copy, true), `${name} ${JSON.stringify(input)}`);
  for (const [name, input] of [['Read', { file_path: 'src/a.js' }], ['Edit', { file_path: path.join(copy, 'src/a.js') }], ['Write', { file_path: 'new/file.js' }], ['Glob', { pattern: '**/*.js' }], ['Grep', { pattern: 'a', path: '.' }]])
    assert.equal(lockedDenial(name, input, copy, true), '', name);
  assert.ok(lockedDenial('Write', { file_path: 'src/a.js' }, copy), 'a question still cannot write');

  let options;
  const sdk = { query: given => { options = given.options; return (async function* () { yield { type: 'result', subtype: 'success', result: 'Done.', usage: {}, num_turns: 1 }; })(); } };
  await new ClaudeRunner({ sdk, agentEnv: {}, run: { locked: true, task: true, sealed: true, maxSteps: 200, permissionMode: 'default' }, cwd: copy, token: '', mcpUrl: '', ask: async () => ({ action: 'accept' }), event: () => {} }).start('Do it.');
  assert.deepEqual(options.tools, ['Read', 'Glob', 'Grep', 'Edit', 'Write']);
  assert.deepEqual([options.mcpServers, options.settingSources, options.strictMcpConfig, options.persistSession, options.permissionMode], [{}, [], true, false, 'default']);
  assert.ok(['Bash', 'WebFetch', 'WebSearch', 'Agent'].every(name => options.disallowedTools.includes(name)));
  assert.equal((await options.canUseTool('Write', { file_path: path.join(data, 'x') }, {})).behavior, 'deny');
  assert.equal((await options.canUseTool('Write', { file_path: 'new.js' }, {})).behavior, 'allow');
});

test('a task stops at its money limit, and only Claude Code or OpenRouter run one', async () => {
  const store = { directory: temporary('task-store'), get: (kind, id) => ({ name: 'App Agent', provider: id === 'on-codex' ? 'codex' : 'claude' }), config: () => ({}) };
  let made, prompt;
  const desk = { store, agents: { environment: () => ({}) }, runnerFactory: given => { made = given; return { start: words => { prompt = words; given.event('spent', { in: 2_000_000, stored: 0, out: 0 }); return new Promise(() => {}); }, close() {} }; } };
  const result = await lockedTurn(desk, { agentId: 'app', talk: { from: 'ChatGPT' }, text: 'Add a page.', folder: temporary('task-copy'), task: true, limit: TASK_LIMITS });
  assert.deepEqual([result.end, result.used.usd], ['limit', 4]);
  assert.deepEqual([made.run.task, made.run.locked, made.run.sealed, made.run.permissionMode, made.run.maxSteps], [true, true, true, 'default', TASK_LIMITS.steps]);
  assert.match(prompt, /your own copy of the project/);
  assert.match(prompt, /Outside task from another AI called "ChatGPT"/);
  const codex = await lockedTurn(desk, { agentId: 'on-codex', text: 'x', folder: temporary('task-copy'), task: true });
  assert.deepEqual([codex.end, codex.needs], ['needs', 'other-ai']);
});

test('stop, Off and a day without an answer end a task and its copy', async t => {
  let clock = Date.now();
  const d = taskDesk(t, { now: () => clock }), { question, tasks, outside, server, project } = d, before = all(project);
  let signal;
  d.does = (folder, given) => new Promise(resolve => { signal = given.signal; signal.addEventListener('abort', resolve); });
  const running = await d.handIn();
  await question.yes('task.start');
  await until(() => signal, 'the run', WAIT);
  assert.equal((await server.call(running.cn, 'stop_task', { number: running.number })).state, 'stopped');
  await tasks.queue;
  assert.deepEqual([signal.aborted, running.item().state, existsSync(tasks.folderOf(running.item()))], [true, 'stopped', false]);

  d.does = folder => write(folder, 'src/page.js', 'dark\n');
  const off = await d.startAndWait(await d.handIn('Second.'));
  outside.off(off.cn);
  assert.deepEqual([off.item().state, existsSync(tasks.folderOf(off.item()))], ['stopped', false]);
  assert.ok(question.closed.some(([cn]) => cn === off.cn));
  assert.deepEqual(await question.yes('task.take-in'), { why: 'failed' });

  const late = await d.startAndWait(await d.handIn('Third.'));
  clock += 25 * 3600_000;
  outside.calls.tidy();
  assert.deepEqual([late.item().state, existsSync(tasks.folderOf(late.item()))], ['stopped', false]);
  assert.deepEqual(all(project), before);
});

// The real one place that takes a yes, pressed as the window presses it.
function realQuestion() {
  const question = new Question(null), by = { window: true };
  question.open = () => question.pending().map(each => each.action);
  question.of = action => question.waiting(by).find(each => each.action === action);
  question.yes = async (action, choice = 'yes') => { const { id, once, long } = question.of(action); if (long) question.read(id, by); return question.press({ id, once, choice, by }); };
  return question;
}

test('All off keeps finished work: after Turn on again it is taken in, and nothing goes out meanwhile', async t => {
  const question = realQuestion(), d = taskDesk(t, { question }), { project, tasks, page } = d; question.desk = d.desk;
  d.does = folder => write(folder, 'src/page.js', 'dark\n'); d.says = { end: 'done', text: 'Done. It is dark now.' };
  const one = await d.startAndWait(await d.handIn());
  await d.handIn('Another one.');
  assert.deepEqual(question.open().sort(), ['answer.send', 'task.start', 'task.take-in']);

  assert.deepEqual(await page('all-off'), { ok: true });
  assert.deepEqual(question.open(), ['task.take-in'], 'only what stays on this computer can still be answered');
  assert.deepEqual([one.item().state, existsSync(tasks.folderOf(one.item()))], ['waiting_yes', true]);
  assert.equal((await page('look', { id: one.cn, number: one.number })).look.files[0].name, 'src/page.js');
  assert.equal((await one.result()).refuse, 'paused');
  assert.equal(read(project, 'src/page.js'), PROJECT['src/page.js']);

  await page('all-on'); assert.deepEqual(await question.yes('all.on'), { ok: true });
  assert.deepEqual(question.open().sort(), ['answer.send', 'task.take-in'], 'the question about the answer is back');
  assert.deepEqual([(await one.result()).state, (await one.result()).answer], ['waiting_yes', undefined]);
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.equal(read(project, 'src/page.js'), 'dark\n');
  assert.deepEqual(await question.yes('answer.send'), { ok: true });
  assert.deepEqual([(await one.result()).answer, existsSync(tasks.folderOf(one.item()))], ['Done. It is dark now.', false]);
  assert.deepEqual(question.open(), [], 'what had not started stays ended');
});

test('while all is off, finished work can be taken in or thrown away; its answer waits until Turn on again', async t => {
  let clock = Date.now();
  const question = realQuestion(), d = taskDesk(t, { question, now: () => clock }), { project, outside, page } = d; question.desk = d.desk;
  d.does = folder => write(folder, 'src/page.js', 'dark\n');
  const one = await d.startAndWait(await d.handIn());
  await page('all-off'); write(project, 'src/page.js', 'someone else\n');
  assert.equal((await question.yes('task.take-in')).why, 'changed'); assert.deepEqual(question.open(), ['task.take-in'], 'asked again, and still no answer to send');
  write(project, 'src/page.js', PROJECT['src/page.js']); assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.deepEqual([read(project, 'src/page.js'), question.open(), one.item().out], ['dark\n', [], undefined]);
  clock += 5 * 3600_000; await page('all-on'); await question.yes('all.on');
  assert.deepEqual(question.open(), ['answer.send']);
  assert.ok(Math.abs(Date.parse(question.of('answer.send').until) - Date.now() - 19 * 3600_000) < 60_000, 'asked for what is left of its day');
  await question.yes('answer.send', 'no'); assert.deepEqual([one.item().state, (await one.result()).answer], ['done', undefined]);

  // Off for this one AI is for good: its work goes too, as the page says.
  clock = Date.now();
  const two = await d.startAndWait(await d.handIn('Second.'));
  await page('all-off'); assert.equal(two.item().state, 'waiting_yes'); outside.off(two.cn); assert.deepEqual([two.item().state, question.open()], ['stopped', []]);
});

test('what waits for a look is still there after a restart', async t => {
  const d = taskDesk(t), { desk, project } = d;
  d.does = folder => write(folder, 'src/page.js', 'dark\n');
  const one = await d.startAndWait(await d.handIn());
  d.outside.stop();
  const question = pretendQuestion();
  question.asked.push(...d.question.asked);
  const outside = new Outside(desk, { question, tidy: false });
  new Tasks(outside);
  t.after(() => outside.stop());
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.equal(read(project, 'src/page.js'), 'dark\n');
  assert.equal(outside.calls.item(one.cn, one.number).look.got.take, true);
});

// Runs `then` in the middle of the next comparing of a copy with its project.
function whileCompared(tasks, then, { before = false } = {}) {
  const real = tasks.changes.bind(tasks);
  tasks.changes = async item => {
    tasks.changes = real;
    if (before) await then(item);
    const got = await real(item);
    if (!before) await then(item);
    return got;
  };
}

test('Off or Stop while the finished work is compared ends the task for good', async t => {
  const d = taskDesk(t), { question, tasks, outside, server } = d;
  d.does = folder => write(folder, 'src/page.js', 'dark\n');
  outside.set({ limits: { usd: 10, questions: 60, tasks: 20 } });
  const ends = [['Off', one => outside.off(one.cn)], ['Stop', one => server.call(one.cn, 'stop_task', { number: one.number })]];
  // Before the reading the copy is already gone when it starts; after it, the reading has succeeded.
  for (const [how, end] of ends) for (const before of [false, true]) {
    const one = await d.handIn(`${how} ${before}`), asked = question.asked.length;
    whileCompared(tasks, () => end(one), { before });
    await d.startAndWait(one);
    assert.deepEqual([one.item().state, question.asked.length, existsSync(tasks.folderOf(one.item()))], ['stopped', asked, false], `${how}, before ${before}`);
  }

  const copying = await d.handIn('Off while its copy is made.'), copy = tasks.copy;
  tasks.copy = async () => { await null; outside.off(copying.cn); throw new Error('the folder is gone'); };
  await d.startAndWait(copying);
  assert.equal(copying.item().state, 'stopped');
  tasks.copy = copy;

  const late = await d.handIn('Off between the two questions.');
  const ask = tasks.askTakeIn.bind(tasks);
  tasks.askTakeIn = async (item, changes) => { await ask(item, changes); outside.off(late.cn); };
  await d.startAndWait(late);
  assert.equal(late.item().state, 'stopped');
  assert.equal(question.asked.filter(each => each.action === 'answer.send').length, 0, 'no second question for an AI that is off');
});

test('a task that waits in line asks again before it starts', async t => {
  const d = taskDesk(t), { question, tasks, outside } = d;
  const taken = [['right taken back', connection => ({ rights: { ...connection.rights, task: false } })], ['paused', () => ({ state: 'paused' })]];
  for (const [how, patch] of taken) {
    let release, ran = 0;
    d.does = () => (++ran === 1 ? new Promise(resolve => { release = resolve; }) : undefined);
    const first = await d.handIn(`First, ${how}.`);
    await question.yes('task.start');
    await until(() => release, 'the first run', WAIT);
    const second = await d.handIn(`Second, ${how}.`);
    await question.yes('task.start');
    outside.save(outside.get(second.cn), patch(outside.get(second.cn)));
    release();
    await tasks.queue;
    assert.deepEqual([ran, second.item().state], [1, 'stopped'], how);
    assert.equal(first.item().state, 'waiting_yes');
    outside.off(first.cn);
  }
});

test('a press that comes while another is at work is not lost, and Off in that time wins', async t => {
  const d = taskDesk(t), { question, tasks, outside, project } = d, before = all(project);
  // A removed file needs nothing from the copy, which Off deletes: only looking at the item again holds it back.
  d.does = folder => rmSync(path.join(folder, 'src/old.js'));
  const off = await d.startAndWait(await d.handIn('One.'));
  whileCompared(tasks, () => outside.off(off.cn));
  assert.deepEqual(await question.yes('task.take-in'), { why: 'failed' });
  assert.deepEqual([all(project), off.item().state], [before, 'stopped']);

  d.does = folder => write(folder, 'src/page.js', 'dark\n');
  const both = await d.startAndWait(await d.handIn('Two.'));
  whileCompared(tasks, async () => assert.deepEqual(await question.yes('answer.send'), { ok: true }));
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  const done = await both.result();
  assert.deepEqual([done.state, done.answer, read(project, 'src/page.js')], ['done', 'Done.', 'dark\n']);
  assert.equal(existsSync(tasks.folderOf(both.item())), false);
});

test('a write that breaks off halfway is put back too', async t => {
  const d = taskDesk(t), { project, question, tasks } = d, before = all(project);
  d.does = folder => { write(folder, 'src/page.js', 'dark\n'); write(folder, 'docs/new.md', 'new\n'); };
  const one = await d.startAndWait(await d.handIn());
  const real = tasks.write;
  for (const name of ['page.js', 'new.md']) {
    // As a full disk does it: part of the file is there, then the error.
    tasks.write = (target, bytes, options) => {
      if (!target.endsWith(name)) return real(target, bytes, options);
      real(target, bytes.subarray(0, 2), options);
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    };
    assert.deepEqual(await question.yes('task.take-in'), { why: 'failed' }, name);
    assert.deepEqual(all(project), before, name);
  }
  tasks.write = real;
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.equal(one.item().look.got.take, true);
});

test('files that run or give orders are marked', () => {
  for (const name of ['.gitlab-ci.yml', '.circleci/config.yml', 'Jenkinsfile', 'azure-pipelines.yml', '.pre-commit-config.yaml', 'lefthook.yml', '.devcontainer/devcontainer.json', 'compose.yaml', 'docker-compose.yml',
    'tests/conftest.py', '.pnpmfile.cjs', 'vite.config.mts', '.eslintrc.js', 'justfile', 'Rakefile', 'opencode.json', '.roo/rules.md', '.kiro/a.md', '.junie/a.md', '.idea/a.xml', '.aider.conf.yml', '.lfsconfig',
    '.github/workflows/ci.yml', 'AGENTS.md', 'CLAUDE.local.md', 'package.json', 'run.ps1', 'skills/a.md']) assert.equal(canRun(name), true, name);
  for (const name of ['src/page.js', 'README.md', 'docs/compose.md', 'src/config.js', 'notes/agents.txt', 'src/roo.js']) assert.equal(canRun(name), false, name);
});

test('with OpenRouter a task is counted at the price of its own model, and a high one when none is known', async () => {
  const store = { directory: temporary('task-store'), get: () => ({ name: 'App Agent', provider: 'openrouter' }), config: () => ({}) };
  let made, rate = { in: 5, stored: 0.5, out: 25 };
  const asked = [];
  const desk = { store, agents: { environment: () => ({ ANTHROPIC_MODEL: '~anthropic/claude-opus-latest', GIT_CONFIG_COUNT: '1' }) }, openrouterPrice: async model => { asked.push(model); return rate; },
    runnerFactory: given => { made = given; return { start: () => { given.event('spent', { in: 700_000, stored: 0, out: 0 }); return new Promise(() => {}); }, close() {} }; } };
  const run = () => lockedTurn(desk, { agentId: 'app', text: 'x', folder: temporary('task-copy'), task: true, limit: { ...TASK_LIMITS, seconds: 5 } });
  assert.deepEqual([(await run()).used.usd, asked[0]], [3.5, '~anthropic/claude-opus-latest']);
  rate = null;
  assert.equal((await run()).used.usd, 21);

  // Git takes no repository it was not pointed at, after whatever settings the environment already had.
  const env = made.agentEnv;
  assert.deepEqual([env.GIT_CONFIG_COUNT, env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1], ['2', 'safe.bareRepository', 'explicit']);
  const bare = temporary('task-bare');
  git(bare, 'init', '-q', '--bare');
  assert.throws(() => execFileSync('git', ['-C', bare, 'rev-parse', '--git-dir'], { windowsHide: true, stdio: 'pipe', env: { ...process.env, ...env, GIT_CONFIG_KEY_0: 'core.quotepath', GIT_CONFIG_VALUE_0: 'true' } }), /bare/i);
});

test('the price of a model is the dearest OpenRouter lists for it, by its rolling name too', async () => {
  let calls = 0;
  const data = [{ id: '~anthropic/claude-sonnet-latest', pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002', input_cache_write: '0.0000025', overrides: [{ min_prompt_tokens: 1, prompt: '0.000004', completion: '0.00002' }] } },
    { id: 'some/router', pricing: { prompt: '-1', completion: '-1' } }];
  const fetcher = async () => { calls += 1; return { ok: true, json: async () => ({ data }) }; };
  const price = await openrouterPrice('~anthropic/claude-sonnet-latest', { fetcher });
  assert.deepEqual(Object.values(price).map(each => +each.toFixed(6)), [4, 0.2, 20]);
  assert.equal(await openrouterPrice('some/router', { fetcher }), null);
  assert.equal(await openrouterPrice('not/listed', { fetcher }), null);
  assert.equal(calls, 1, 'the list is asked for once');
  assert.equal(await openrouterPrice('x', { fetcher: async () => { throw new Error('offline'); } }), null);
});

test('a question of the task is for the person alone, and an agent without a project takes no task', async t => {
  const d = taskDesk(t), { question, store } = d;
  d.says = { end: 'asks', text: 'Which colour should it be?' };
  const one = await d.startAndWait(await d.handIn());
  const asked = question.of('task.take-in');
  assert.deepEqual([asked.facts[1], asked.choices[0].label], ['Which colour should it be?', 'I have seen it']);
  assert.equal(question.of('answer.send'), undefined);
  assert.equal(JSON.stringify(await one.result()).includes('colour'), false);
  await question.yes('task.take-in');
  assert.equal((await one.result()).state, 'stopped');

  const before = question.asked.length;
  for (const patch of [{ provider: 'codex' }, { projectPath: '' }]) {
    const agent = store.get('specialist', 'app');
    store.put('specialist', 'app', { ...agent, ...patch });
    const reply = await d.server.call(one.cn, 'hand_in_task', { agent: 'App Agent', task: `New ${JSON.stringify(patch)}` });
    assert.equal(reply.refuse, 'not_ready', JSON.stringify(patch));
    store.put('specialist', 'app', agent);
  }
  assert.equal(question.asked.length, before, 'nobody is asked for what cannot run');
});

test('the answer of a task with hidden signs is asked about without them, and signs alone are no answer', async t => {
  const d = taskDesk(t), { question } = d;
  d.says = { end: 'done', text: 'The wo\u200brd is \u{e0041}\u{e0042}fine.' };
  const one = await d.startAndWait(await d.handIn());
  const send = question.of('answer.send');
  assert.equal(send.facts[1], 'The word is fine.');
  assert.deepEqual(send.details, ['Look again: it may hold a hidden.']);
  assert.deepEqual(await question.yes('answer.send'), { ok: true });
  assert.deepEqual([(await one.result()).state, (await one.result()).answer], ['done', 'The word is fine.']);

  d.says = { end: 'done', text: '\u{e0041}\u{e0042}\u200b' };
  const two = await d.startAndWait(await d.handIn('Say nothing anyone can see.'));
  assert.equal((await two.result()).state, 'failed');
});

test('a file the agent put hidden signs into comes first, and its name is in what the yes covers', async t => {
  const d = taskDesk(t), { project, question } = d;
  write(project, 'src/words.js', 'const turn = "\u202e";\n');
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-m', 'words');
  d.does = folder => {
    write(folder, 'src/a.js', 'const b = "\u202e";\n');
    write(folder, 'src/page.js', 'one\ntw\u200bo\nthree\n');
    write(folder, 'notes.txt', Buffer.from('ab\u0000\u{e0041}cd\n'));
    write(folder, 'run.sh', 'echo\n');
    write(folder, 'src/bom.js', '\ufeffexport {};\n');
    write(folder, 'km.md', '\u1781\u17d2\u1789\u17bb\u17c6\u200b\u1785\u1784\u17cb \u{1f468}\u200d\u{1f469}\u200d\u{1f467} 1\ufe0f\u20e3\n');
    write(folder, 'src/words.js', 'const turn = "\u202e";\nconst more = 1;\n');
    write(folder, 'logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe]));
  };
  const one = await d.startAndWait(await d.handIn());
  const takeIn = question.of('task.take-in');
  assert.match(takeIn.facts[1], /Can run or give orders: run\.sh\. Hidden characters in: notes\.txt, src\/a\.js, src\/page\.js\./);
  const { look } = await d.page('look', { id: one.cn, number: one.number });
  assert.deepEqual(look.files.filter(file => file.hidden).map(file => file.name), ['notes.txt', 'src/a.js', 'src/page.js']);
  assert.deepEqual(look.files.slice(0, 4).map(file => file.name), ['notes.txt', 'src/a.js', 'src/page.js', 'run.sh']);
  assert.deepEqual(await question.yes('task.take-in'), { ok: true });
  assert.equal(read(project, 'src/a.js'), 'const b = "\u202e";\n');
});
