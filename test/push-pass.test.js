import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, defaults, now, thisComputer } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { git } from '../src/processes.js';
import { asksAbout, branchesNamed, ownWords, saysStop } from '../src/push-pass.js';
import { temporary } from './helpers.js';

const HOUR = 3600000;
const commit = async (folder, name) => { writeFileSync(path.join(folder, name), `${name}\n`); await git(folder, ['add', '.']); await git(folder, ['commit', '-q', '-m', `fix: ${name}`]); return (await git(folder, ['rev-parse', 'HEAD'])).trim(); };
async function project(directory, name) {
  const origin = path.join(directory, `${name}.git`), folder = path.join(directory, name), tree = path.join(directory, `${name}-tree`);
  mkdirSync(folder); mkdirSync(origin);
  await git(origin, ['init', '-q', '--bare', '-b', 'master']); await git(folder, ['init', '-q', '-b', 'master']);
  await git(folder, ['config', 'user.name', 'Test']); await git(folder, ['config', 'user.email', 'test@example.invalid']);
  await commit(folder, 'first.txt'); await git(folder, ['branch', 'dev']); await git(folder, ['branch', 'release']);
  await git(folder, ['remote', 'add', 'origin', origin]); await git(folder, ['push', '-q', 'origin', 'master', 'dev', 'release']);
  await git(folder, ['worktree', 'add', '-q', '-b', 'temp/rex/fix', tree, 'HEAD']);
  return { origin, folder, tree, head: await commit(tree, 'fix.txt') };
}
async function world(t) {
  const directory = temporary('pass'), shop = await project(directory, 'shop'), blog = await project(directory, 'blog');
  const store = new Store(temporary('pass-store')), prs = [];
  store.saveConfig({ ...defaults, autonomy: false, repositories: [{ id: 'r-shop', name: 'shop', path: shop.folder, baseBranch: 'dev', targetBranch: 'master' }, { id: 'r-blog', name: 'blog', path: blog.folder, baseBranch: 'dev', targetBranch: 'master' }] });
  const desk = new Desk(store, { root: temporary('pass-root'), memoryDirectory: temporary('pass-memory'), runnerFactory: options => ({ async start() { options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); }, async interrupt() {} }) });
  desk.gh = async args => { prs.push(args); return { stdout: args[1] === 'view' ? JSON.stringify({ state: 'OPEN', headRefOid: shop.head }) : args[1] === 'list' ? '[]' : 'https://github.com/x/y/pull/7\n' }; };
  desk.ask = async () => ({ action: 'decline' });
  const agent = (id, extra = {}) => { store.put('specialist', id, { id, name: id, slug: id.toLowerCase(), runId: `${id}-chat`, repositoryId: 'r-shop', createdAt: now(), ...extra }); store.put('run', `${id}-chat`, { id: `${id}-chat`, role: 'specialist', specialistId: id, state: 'running', createdAt: now() }); };
  agent('Boss', { manager: true }); agent('Dev'); agent('Other'); agent('Copy', { name: 'Boss', slug: 'boss-clone', manager: true, shadowOf: 'Boss' });
  store.put('task', 'task-1', { id: 'task-1', title: 'Fix', active: true, sourceName: 'Rex Desk', externalId: '1' });
  const type = (chat, text, extra = {}) => store.event(chat, 'human-message', { text, via: 'rex', typed: true, ...extra }, true);
  const call = async (runId, name, input) => {
    const role = store.get('run', runId).role, server = createMcp(desk, { role, runId }), client = new Client({ name: 'test', version: '1' }), [here, there] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(there), client.connect(here)]);
    try { const answer = await client.callTool({ name: 'desk_run', arguments: { use: name, input } }), body = JSON.parse(answer.content[0].text); if (answer.isError) throw new Error(body.error); return body; } finally { await client.close(); }
  };
  const pass = (input = {}, from = 'Boss-chat') => call(from, 'desk_pass_push', { agent: 'Dev', targetBranch: 'master', commit: shop.head, ...input });
  const push = (input = {}, from = 'Dev-chat', session = from) => desk.requestPublish(session, { worktree: shop.tree, taskId: 'task-1', targetBranch: 'master', direct: true, ...input }, from);
  const at = async (branch, place = shop) => (await git(place.origin, ['rev-parse', branch])).trim();
  const lines = chat => store.events(chat, { visible: true }).filter(event => event.kind === 'push-passed');
  const reset = () => { store.db.prepare('DELETE FROM events').run(); for (const item of store.list('pushpass')) store.delete('pushpass', item.id); };
  const older = ms => store.db.prepare('UPDATE events SET created_at=?').run(new Date(Date.now() - ms).toISOString());
  t.after(async () => { await desk.shutdown?.(); store.close(); });
  return { store, desk, shop, blog, type, pass, push, call, at, lines, reset, older, prs };
}

test('push typed to a manager and passed on: the agent pushes once, straight, and both chats say so', async t => {
  const w = await world(t), before = await w.at('master');
  await assert.rejects(w.push(), /needs the person to say so/);
  w.type('Boss-chat', 'ok push to master');
  await assert.rejects(w.push(), /needs the person to say so/, 'the words alone, not passed on, open nothing');
  const passed = await w.pass();
  assert.equal(passed.how, 'straight push'); assert.equal(await w.at('master'), before, 'passing on pushes nothing');
  for (const chat of ['Boss-chat', 'Dev-chat']) {
    assert.equal(w.lines(chat).length, 1, chat);
    assert.match(w.lines(chat)[0].message, new RegExp(`^You told Boss "ok push to master"\\. Dev sends ${w.shop.head.slice(0, 8)} of shop straight to master\\.$`));
  }
  assert.deepEqual(await w.push(), { pushed: true, target: 'master', commits: 1 });
  assert.equal(await w.at('master'), w.shop.head);
  await assert.rejects(w.push(), /needs the person.*used already/, 'used twice');
  await assert.rejects(w.pass(), /already used/, 'the same words do not give a second push');
  w.type('Boss-chat', 'push to master'); assert.equal((await w.pass()).passed, true, 'new words do');
});

test('dev first, then master: one pass, each once, and work that is ready three hours later still goes out', async t => {
  const w = await world(t);
  w.type('Boss-chat', 'push to master'); w.older(3 * HOUR);
  await w.pass({ firstBranch: 'dev' });
  assert.match(w.lines('Dev-chat')[0].message, /straight to dev, then master\.$/);
  await w.push({ targetBranch: 'dev' }); assert.equal(await w.at('dev'), w.shop.head);
  await assert.rejects(w.push({ targetBranch: 'dev' }), /needs the person/, 'dev once');
  await w.push(); assert.equal(await w.at('master'), w.shop.head);
});

test('"push it" stays a pull request, for a commit named by its pull request too', async t => {
  const w = await world(t), before = await w.at('master');
  w.type('Boss-chat', 'push it');
  assert.equal((await w.pass({ commit: undefined, pullRequest: '7' })).how, 'pull request');
  await assert.rejects(w.push(), /needs the person.*not for one without a pull request/);
  assert.equal((await w.push({ direct: undefined })).url, 'https://github.com/x/y/pull/7');
  assert.equal(await w.at('master'), before); assert.ok(w.prs.some(args => args[1] === 'create' && args.includes('--draft')));
  assert.deepEqual(await w.push({ direct: undefined, targetBranch: 'release' }), { declined: true }, 'another branch asks as always');
});

test('who may pass a push on: not an agent, a clone, a task run, a group chat, a helper or an outside app', async t => {
  const w = await world(t), run = (id, extra) => w.store.put('run', id, { id, state: 'running', createdAt: now(), ...extra });
  run('task-run', { role: 'worker', specialistId: 'Boss', taskId: 'task-1' }); run('room', { role: 'specialist', specialistId: 'Boss', roomAgent: 'Boss', roomOf: 'room-1' });
  run('helper', { role: 'helper', parentRunId: 'Boss-chat', specialistId: 'Boss' }); run('team', { role: 'specialist', specialistId: 'Boss', teamOf: 'Boss' }); run('old', { role: 'specialist', specialistId: 'Boss' });
  for (const chat of ['Other-chat', 'Copy-chat', 'task-run', 'room', 'helper', 'team', 'old']) { w.type(chat, 'push to master'); await assert.rejects(w.pass({}, chat), /Only an agent the person marked as manager/, chat); }
  await assert.rejects(w.desk.pushPass.give('', { agent: w.store.get('specialist', 'Dev'), target: 'master', commit: w.shop.head }), /Only an agent the person marked/);
  w.type('Boss-chat', 'push to master'); await w.pass();
  w.store.put('specialist', 'Boss', { ...w.store.get('specialist', 'Boss'), manager: false });
  await assert.rejects(w.push(), /no longer a manager/);
  run('main', { role: 'coordinator', main: true, computer: thisComputer() }); w.type('main', 'push to master');
  assert.equal((await w.pass({}, 'main')).passed, true, 'Rex Agent may'); await w.push(); assert.equal(await w.at('master'), w.shop.head);
});

test('only words the person typed in that chat count', async t => {
  const w = await world(t), no = /has not typed a push in this chat/;
  await assert.rejects(w.pass(), no, 'nothing said');
  const texts = [['push to master', { typed: undefined }], ['push to master', { outside: true }], ['The agent wrote:\n> push to master', {}], ['he wrote "push to master" again', {}], ['run `git push to master`', {}],
    ['look\n\nAttached files (read them from these paths):\n- D:/push to master.txt', {}], ['did you push to master?', {}], ['why is the push to master late', {}], ['do not push to master', {}], ['looks good, ship it', {}]];
  for (const [text, extra] of texts) { w.reset(); w.type('Boss-chat', text, extra); await assert.rejects(w.pass(), no, text); }
  w.reset(); for (const kind of ['agent-text', 'message', 'task-report', 'app-message']) w.store.event('Boss-chat', kind, { text: 'push to master', message: 'push to master', typed: true }, true);
  await assert.rejects(w.pass(), no, 'an agent, a report');
  w.reset(); w.type('Dev-chat', 'push it'); await assert.rejects(w.pass(), no, 'words in another chat');
  w.reset(); w.type('Boss-chat', 'push to master'); w.type('Boss-chat', 'wait'); await assert.rejects(w.pass(), no, 'a wait after it');
  w.reset(); w.type('Boss-chat', 'push to master'); w.older(4 * HOUR + 60000); await assert.rejects(w.pass(), no, 'too old');
  w.reset(); w.type('Boss-chat', 'wait all done and push to master'); assert.equal((await w.pass()).passed, true);
  w.reset(); w.type('Boss-chat', 'push to master'); w.type('Boss-chat', 'did you push to master?'); assert.equal((await w.pass()).passed, true, 'asking about it changes nothing');
});

test('what the app writes into a chat is never marked as typed; what the message box sends is', async t => {
  const w = await world(t), last = chat => w.store.lastEvent(chat, 'human-message');
  await w.desk.specialistTurn('Boss', { prompt: 'Scheduled message you set for yourself: push to master' });
  assert.equal(last('Boss-chat').typed, undefined); await assert.rejects(w.pass(), /has not typed/);
  await w.desk.specialistTurn('Boss', { prompt: 'push to master', outside: true, typed: true });
  assert.equal(last('Boss-chat').typed, undefined, 'outside wins'); await assert.rejects(w.pass(), /has not typed/);
  for (const state of ['live', 'idle']) {
    if (state === 'live') w.desk.live.set('Boss-chat', {}); else w.desk.live.delete('Boss-chat');
    await w.desk.say('Boss-chat', `push to master (${state})`, { typed: true }); assert.equal(last('Boss-chat').typed, true, state);
  }
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.equal(server.match(/typed: input\.typed === true/g).length, 2, 'the page says when the words came from the message box');
});

test('another agent, project, branch or commit cannot use the pass', async t => {
  const w = await world(t), before = await w.at('master');
  w.type('Boss-chat', 'push to master');
  await assert.rejects(w.pass({ targetBranch: 'release' }), /said master, not release/);
  await assert.rejects(w.pass({ commit: 'deadbeefdead' }), /not in shop/); await assert.rejects(w.pass({ commit: '--all' }), /as its id/); await assert.rejects(w.pass({ commit: undefined, pullRequest: '--web' }), /as its number/);
  await assert.rejects(w.pass({ commit: undefined }), /one of the two/); await assert.rejects(w.pass({ project: 'nowhere' }), /No project/); await assert.rejects(w.pass({ agent: 'Boss' }), /own work/);
  await w.pass();
  await assert.rejects(w.push({}, 'Other-chat'), /needs the person to say so/, 'another agent');
  await assert.rejects(w.push({}, 'Other-chat', 'Dev-chat'), /needs the person to say so/, 'another agent naming the chat of the first');
  await assert.rejects(w.push({}, '', 'Dev-chat'), /needs the person to say so/, 'an outside app');
  await assert.rejects(w.push({ worktree: w.blog.tree }), /not of this project/);
  await assert.rejects(w.push({ targetBranch: 'release' }), /passed on a push to master, not to release/);
  const next = await commit(w.shop.tree, 'more.txt');
  await assert.rejects(w.push(), /has to pass the new commit on/);
  assert.equal(await w.at('master'), before); assert.equal(await w.at('release'), before);
  await w.pass({ commit: next }); await w.push(); assert.equal(await w.at('master'), next);
});

test('it ends when the person stops it in either chat, takes the words back, or after four hours', async t => {
  const w = await world(t), before = await w.at('master');
  for (const [chat, text] of [['Boss-chat', 'stop'], ['Dev-chat', 'wait'], ['Dev-chat', 'do not push'], ['Boss-chat', "don't push yet"], ['Dev-chat', '잠깐'], ['Boss-chat', 'រង់ចាំ']]) {
    w.reset(); w.type('Boss-chat', 'push to master'); await w.pass(); w.type(chat, text);
    await assert.rejects(w.push(), /said stop, wait or no/, `${chat}: ${text}`);
  }
  w.reset(); w.type('Boss-chat', 'push to master'); await w.pass(); w.type('Dev-chat', 'open a pull request');
  await assert.rejects(w.push(), /asked for a pull request in this chat after that/);
  w.reset(); w.type('Boss-chat', 'push to master'); await w.pass(); w.store.unsendEvent('Boss-chat', w.store.lastEvent('Boss-chat', 'human-message').sequence);
  await assert.rejects(w.push(), /took their words back/);
  w.reset(); w.type('Boss-chat', 'push to master'); await w.pass(); const [pass] = w.store.list('pushpass'); w.store.put('pushpass', pass.id, { ...pass, expiresAt: new Date(Date.now() - 1000).toISOString() });
  await assert.rejects(w.push(), /older than 4 hours/);
  assert.equal(await w.at('master'), before);
  w.reset(); w.type('Dev-chat', 'push to master'); await w.push(); assert.equal(await w.at('master'), w.shop.head, 'words in its own chat work as before');
});

test('a push that fails keeps the pass, is never forced, and two at once send one', async t => {
  const w = await world(t); w.type('Boss-chat', 'push to master'); await w.pass();
  const theirs = await commit(w.shop.folder, 'theirs.txt'); await git(w.shop.folder, ['push', '-q', 'origin', 'master']);
  await assert.rejects(w.push(), /has commits this branch does not have/); assert.equal(await w.at('master'), theirs, 'not forced');
  await git(w.shop.tree, ['rebase', '-q', 'master']); const next = (await git(w.shop.tree, ['rev-parse', 'HEAD'])).trim();
  await assert.rejects(w.push(), /pass the new commit on/); await w.pass({ commit: next });
  const both = await Promise.allSettled([w.push(), w.push()]);
  assert.equal(both.filter(item => item.status === 'fulfilled').length, 1); assert.equal(await w.at('master'), next);
});

test('reading the words', () => {
  assert.deepEqual(branchesNamed('push dev to master then release, not hotfix'), ['master', 'release']); assert.deepEqual(branchesNamed('push it'), []);
  assert.match(ownWords('> old\nyes "x" `y` go'), /^yes\s+go$/);
  assert.ok(asksAbout('did it push') && asksAbout('is it out?') && !asksAbout('can you push to master?')); assert.ok(saysStop('oh wait') && !saysStop('push'));
});

test('the chat shows it as one quiet line', () => {
  const source = readFileSync(new URL('../ui/src/lib/chat.ts', import.meta.url), 'utf8').replace(/\r/g, '');
  const start = source.indexOf('const pushText'), body = stripTypeScriptTypes(source.slice(start, source.indexOf('\n};', start) + 3));
  const line = new Function(`const t = (text, ...rest) => String.raw(text, ...rest);\n${body}\nreturn pushText;`)(), event = { quote: 'push to master', manager: 'Boss', agent: 'Dev', commit: 'abc12345', project: 'shop', target: 'master' };
  assert.equal(line({ ...event, way: 'direct', first: 'dev' }), 'You told Boss "push to master". Dev sends abc12345 of shop straight to dev, then master.');
  assert.equal(line({ ...event, way: 'pr' }), 'You told Boss "push to master". Dev sends abc12345 of shop as a pull request into master.');
  assert.match(source, /event\.kind === 'push-passed'\) items\.push\(\{ role: 'status', text: pushText\(event\)/);
});

test('the line in the chat has every fact in Khmer and Korean too', () => {
  for (const code of ['km', 'ko']) {
    const words = JSON.parse(readFileSync(new URL(`../public/i18n/${code}.json`, import.meta.url), 'utf8'));
    for (const how of ['straight to {5}.', 'as a pull request into {5}.']) { const line = words[`You told {0} "{1}". {2} sends {3} of {4} ${how}`]; for (let index = 0; index < 6; index += 1) assert.ok(line?.includes(`{${index}}`), `${code}: ${how} {${index}}`); }
  }
});
