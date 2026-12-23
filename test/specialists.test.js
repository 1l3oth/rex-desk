import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { listClaudeModels, temporary } from './helpers.js';

function setup() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop for Acme', scripts: { test: 'node --test' } }));
  const store = new Store(temporary('spec')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  return { desk, store };
}

test('a specialist starts from what memory knows and gets an identity card file', () => {
  const { desk } = setup();
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop', rules: 'Never touch the checkout flow.', unsure: ['Which payment sandbox?'], by: 'main agent' });
  assert.equal(agent.purpose, 'Online shop for Acme');
  assert.equal(agent.createdBy, 'main agent');
  const card = readFileSync(desk.specialists.cardFile(agent), 'utf8');
  assert.match(card, /# Shopkeeper/);
  assert.match(card, /Never touch the checkout flow\./);
  assert.match(card, /Which payment sandbox\?/);
  assert.equal(desk.snapshot().specialists.length, 1);
});

test('an unknown project and a taken name are refused', () => {
  const { desk } = setup();
  assert.throws(() => desk.specialists.create({ name: 'A', projectSlug: 'nope' }), /No project "nope"/);
  desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  assert.throws(() => desk.specialists.create({ name: 'shopkeeper', projectSlug: 'shop' }), /already exists/);
});

test('rename moves the card; duplicate copies the rules under a new name', () => {
  const { desk } = setup();
  const original = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop', rules: 'Use pnpm.' });
  const oldCard = desk.specialists.cardFile(original);
  const renamed = desk.specialists.rename(original.id, 'Cashier');
  assert.equal(renamed.name, 'Cashier');
  assert.ok(!existsSync(oldCard), 'the old card is gone');
  assert.ok(existsSync(desk.specialists.cardFile(renamed)));
  const copy = desk.specialists.duplicate(original.id, 'Cashier Two');
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.projectSlug, 'shop');
  assert.equal(copy.rules, 'Use pnpm.');
  assert.equal(copy.provider, 'claude');
  assert.equal(copy.cloneOf, original.id);
  assert.match(readFileSync(desk.specialists.cardFile(copy), 'utf8'), /duplicate of Cashier/);
  assert.throws(() => desk.specialists.duplicate(original.id, 'cashier two'), /already exists/);
});

test('editing a specialist updates its rules and model; removing deletes the card', () => {
  const { desk, store } = setup(); listClaudeModels(store);
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  const updated = desk.specialists.update(agent.id, { rules: 'Ask before schema changes.', model: 'Opus 5.5' });
  assert.equal(updated.model, 'claude-opus-5-5', 'a typed model name becomes the listed id');
  assert.throws(() => desk.specialists.update(agent.id, { model: 'gpt-5' }), /Choose a model from the list/);
  assert.equal(desk.specialists.update(agent.id, { model: '' }).model, '', 'empty means the default');
  assert.match(readFileSync(desk.specialists.cardFile(updated), 'utf8'), /Ask before schema changes\./);
  desk.specialists.remove(agent.id);
  assert.equal(desk.specialists.list().length, 0);
  assert.ok(!existsSync(desk.specialists.cardFile(agent)));
});

test('the main agent starts from the chat with the first message and the onboarding prompt, and only one runs at a time', async () => {
  const { desk, store } = setup();
  desk.closed = true;
  const run = await desk.startMain({ prompt: 'Meet my projects' });
  assert.equal(run.role, 'coordinator'); assert.equal(run.main, true); assert.equal(run.provider, 'claude');
  assert.ok(store.events(run.id, { visible: true }).some(item => item.kind === 'human-message' && item.text === 'Meet my projects'));
  const prompt = desk.prompt(run);
  assert.match(prompt, /desk_create_specialist/); assert.match(prompt, /one at a time/); assert.match(prompt, /Meet my projects/);
  await assert.rejects(desk.startMain({}), /already running/);
});

test('each computer has its own main agent: one synced from another computer is not used here', async () => {
  const { desk, store } = setup();
  desk.closed = true;
  store.put('run', 'elsewhere', { id: 'elsewhere', role: 'coordinator', main: true, computer: 'OTHER-LAPTOP', title: 'Rex Agent', state: 'running', createdAt: '2030-01-01T00:00:00.000Z', taskIds: [] });
  desk.specialists.ensureMain();
  const run = await desk.startMain({ prompt: 'Hello' });
  assert.notEqual(run.id, 'elsewhere', 'a main agent running on another computer does not block this one');
  assert.equal(run.computer, desk.snapshot().computer);
  assert.equal(desk.specialists.status(desk.specialists.get('main')).runId, run.id);
  assert.deepEqual(desk.personalChat('main').map(item => item.text), ['Hello']);
});

test('an agent saves what it learned from a correction, sees it in its prompt and card, and the person can delete it', () => {
  const { desk } = setup();
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  desk.specialists.learn(agent.id, 'Morningmate QA issues: check global/release, not global/develop.');
  desk.specialists.learn(agent.id, 'morningmate qa issues: check global/release, not global/develop.');
  desk.specialists.learn(agent.id, 'Never print token=abc123 in chat.');
  const saved = desk.specialists.get(agent.id).lessons;
  assert.equal(saved.length, 2, 'the same lesson is kept once');
  assert.ok(!saved[1].text.includes('abc123'), 'secrets are stripped');
  assert.match(desk.specialists.identity(desk.specialists.get(agent.id)), /Lessons you learned from the person[\s\S]*global\/release/);
  assert.match(readFileSync(desk.specialists.cardFile(agent), 'utf8'), /## Lessons learned[\s\S]*global\/release/);
  desk.specialists.forget(agent.id, 0);
  assert.equal(desk.specialists.get(agent.id).lessons.length, 1);
  desk.specialists.learn('main', 'Rooms: answer in two sentences.');
  assert.match(desk.specialists.lessonsText('main'), /answer in two sentences/);
});

test('the main agent adds a project folder itself: it becomes a repository and a memory project, and keeps the projects already known', async () => {
  const { desk, store } = setup();
  const folder = path.join(temporary('add'), 'billing');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'billing', description: 'Invoices for Acme' }));
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: folder });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start'], { cwd: folder });
  execFileSync('git', ['branch', 'master'], { cwd: folder }); execFileSync('git', ['branch', 'dev'], { cwd: folder });
  const result = await desk.addProject(folder);
  assert.equal(result.added, true); assert.equal(result.project, 'billing');
  assert.equal(store.config().repositories.length, 1); assert.equal(result.repository.baseBranch, 'develop');
  assert.deepEqual(desk.memory.list().map(item => item.slug).sort(), ['billing', 'shop']);
  assert.equal((await desk.addProject(folder)).added, false, 'adding it again changes nothing');
  assert.equal((await desk.addProject(folder, { baseBranch: 'master' })).repository.targetBranch, 'master', 'new branches update the repository');
  const branches = () => { const { baseBranch, targetBranch } = store.config().repositories[0]; return [baseBranch, targetBranch]; };
  await assert.rejects(desk.addProject(folder, { baseBranch: 'dev', targetBranch: 'dev', change: false }), /Only the main agent, a manager agent or the agent of billing.*Nothing was changed: it still starts from master/);
  await assert.rejects(desk.addProject(folder, { baseBranch: 'release/0.0.113' }), /billing has no branch named release\/0\.0\.113.*Nothing was changed/);
  assert.deepEqual(branches(), ['master', 'master']);
  const manager = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); desk.specialists.setManager(manager.id, true);
  const changed = await desk.addProject(folder, { baseBranch: 'dev', targetBranch: 'dev', change: false, agentId: manager.id });
  assert.deepEqual([changed.added, changed.repository.baseBranch, changed.repository.targetBranch], [false, 'dev', 'dev'], 'a manager agent changes them and gets the new values back');
  const own = desk.specialists.create({ name: 'Biller', projectSlug: 'billing' });
  assert.equal((await desk.addProject(folder, { baseBranch: 'master', change: false, agentId: own.id })).repository.baseBranch, 'master', "the project's own agent may change them");
  const other = desk.specialists.create({ name: 'Shopper', projectSlug: 'shop' });
  await assert.rejects(desk.addProject(folder, { baseBranch: 'dev', change: false, agentId: other.id }), /Only the main agent/, "another project's agent may not");
  assert.equal((await desk.addProject(folder, { change: false, agentId: other.id })).added, false, 'any agent may still call it without branches');
  assert.equal(own.purpose, 'Invoices for Acme');
});

test('a profile photo is kept only when it is a real picture, and the About you profile lists notes and projects', () => {
  const { desk } = setup();
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex');
  const folder = temporary('photo'), picture = path.join(folder, 'me.png'), fake = path.join(folder, 'notes.png');
  writeFileSync(picture, png); writeFileSync(fake, 'not a picture');
  assert.throws(() => desk.memory.setPhotoFrom(fake), /Only PNG, JPEG or WebP/);
  assert.equal(desk.memory.photo(), null);
  desk.memory.setPhotoFrom(picture);
  assert.match(desk.memory.photo().file, /profile\.png$/);
  desk.memory.personNote('likes', 'Short answers first');
  const profile = desk.memory.profile();
  assert.ok(profile.photo); assert.equal(profile.sections[0].title, 'Likes'); assert.match(profile.sections[0].items[0], /Short answers first/);
  assert.deepEqual(profile.projects.map(item => item.slug), ['shop']);
  desk.memory.removePhoto(); assert.equal(desk.memory.photo(), null);
});

test('how to explain things to the person comes first in what every agent reads, and the person can remove a line', () => {
  const { desk } = setup();
  desk.memory.personNote('likes', 'Plain words');
  desk.memory.personNote('explain', 'Short answer first, then numbered steps', { lasting: true });
  const person = desk.memory.person();
  assert.ok(person.indexOf('## How to explain things to me') < person.indexOf('## Likes'), 'explain comes first');
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  assert.match(desk.specialists.identity(agent), /Follow these in every answer[\s\S]*How to explain things to me[\s\S]*Short answer first, then numbered steps/);
  assert.doesNotMatch(desk.specialists.identity(agent), /Plain words/, 'likes are read with desk_memory("user") when needed, not sent every turn');
  assert.deepEqual(desk.memory.forgetPersonNote('explain', 'Short answer first'), { removed: true });
  assert.ok(!desk.memory.person().includes('numbered steps'));
  assert.throws(() => desk.memory.personNote('mood', 'x y z'), /Choose one of: explain, personality/);
});

test('the first task on a project ends with the person checking its workflow, once', () => {
  const { desk, store } = setup();
  const repository = { id: 'repo-shop', name: 'shop', path: desk.memory.list()[0].path, baseBranch: 'main', targetBranch: 'main' };
  store.saveConfig({ ...store.publicConfig(), repositories: [repository] });
  store.put('task', 't1', { id: 't1', title: 'Fix the cart', active: true });
  const run = { id: 'w1', role: 'worker', taskId: 't1', repositoryId: 'repo-shop', provider: 'claude', taskIds: ['t1'] };
  assert.match(desk.prompt(run), /first task on shop whose workflow the person has not checked[\s\S]*desk_confirm_workflow/);
  desk.memory.confirmWorkflow('shop');
  assert.ok(!/whose workflow the person has not checked/.test(desk.prompt(run)), 'not asked again');
});

test('an agent can be made for anything, with no code project: only a name and what it is for', () => {
  const { desk } = setup();
  assert.throws(() => desk.specialists.create({ name: 'Writer' }), /what this agent is for/);
  assert.throws(() => desk.specialists.create({ name: 'Writer', purpose: 'Writes posts', folder: 'not/a/real/folder' }), /full path of a folder/);
  const agent = desk.specialists.create({ name: 'Writer', purpose: 'Writes posts for my bakery in a warm, simple voice.', rules: 'Keep posts under 100 words.', by: 'main agent' });
  assert.equal(agent.general, true); assert.equal(agent.projectSlug, ''); assert.equal(agent.projectPath, '');
  const identity = desk.specialists.identity(agent);
  assert.match(identity, /You are Writer, an agent the person made for this: Writes posts for my bakery/);
  assert.match(identity, /not tied to a code project/);
  assert.doesNotMatch(identity, /desk_memory\(""\)|the specialist agent for the project/);
  assert.match(desk.ownProjectRule(agent), /You have no code project/);
  assert.match(readFileSync(desk.specialists.cardFile(agent), 'utf8'), /For: anything the person asks/);
  const coder = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  assert.match(desk.specialists.identity(coder), /the specialist agent for the project "shop"/);
  assert.equal(desk.snapshot().specialists.length, 2);
  assert.equal(desk.specialists.duplicate(agent.id, 'Writer Two').purpose, agent.purpose, 'a copy keeps what it is for');
});

test('a task run moves into an agent personal chat; the old chat stays under earlier chats', () => {
  const { desk, store } = setup();
  const desky = desk.specialists.create({ name: 'Desky', projectSlug: 'shop' }), bot = desk.specialists.create({ name: 'Shop_bot', projectSlug: 'shop' });
  store.put('run', 'old-chat', { id: 'old-chat', role: 'specialist', specialistId: bot.id, state: 'finished', createdAt: '2026-11-01T00:00:00Z' });
  store.put('specialist', bot.id, { ...store.get('specialist', bot.id), runId: 'old-chat' });
  store.put('run', 'task-run', { id: 'task-run', role: 'worker', specialistId: desky.id, taskId: 't1', state: 'ready_for_review', createdAt: '2026-11-02T00:00:00Z' });
  assert.equal(desk.personalRun(store.get('run', 'task-run')), false);
  const moved = desk.specialists.moveToChat('task-run', bot.id);
  assert.equal(moved.runId, 'task-run');
  assert.deepEqual(moved.earlierRuns, ['old-chat']);
  assert.equal(store.get('run', 'task-run').specialistId, bot.id, 'the run now belongs to the agent that took it');
  assert.equal(store.get('run', 'task-run').movedFrom, desky.id);
  assert.equal(desk.personalRun(store.get('run', 'task-run')), true);
  assert.equal(desk.specialists.status(store.get('specialist', bot.id)).runId, 'task-run', 'clicking the agent opens the moved run');
  assert.equal(desk.specialists.moveToChat('task-run', bot.id).runId, 'task-run', 'moving it again changes nothing');
  assert.deepEqual(store.get('specialist', bot.id).earlierRuns, ['old-chat']);
});

test('a run moves only to an agent on its own project, and never from a group chat', () => {
  const { desk, store } = setup();
  const desky = desk.specialists.create({ name: 'Desky', projectSlug: 'shop' });
  store.put('specialist', 'other', { ...store.get('specialist', desky.id), id: 'other', name: 'Other', slug: 'other', projectSlug: 'blog' });
  store.put('run', 'r1', { id: 'r1', role: 'worker', specialistId: desky.id, state: 'finished' });
  assert.throws(() => desk.specialists.moveToChat('r1', 'other'), /not on blog/);
  store.put('run', 'room', { id: 'room', role: 'specialist', specialistId: desky.id, roomAgent: desky.id, roomOf: 'x', state: 'finished' });
  assert.throws(() => desk.specialists.moveToChat('room'), /group chat/);
  assert.throws(() => desk.specialists.moveToChat('gone'), /gone/);
  assert.equal(desk.specialists.moveToChat('r1').runId, 'r1', 'without an agent it goes to the agent that did it');
});

test('L62: a project agent starts lean and loads app help, the second brain and the whole profile by tool', () => {
  const { desk } = setup();
  const vault = temporary('vault'); mkdirSync(path.join(vault, 'wiki'), { recursive: true }); writeFileSync(path.join(vault, 'wiki', 'index.md'), '# Index');
  desk.memory.setSecondBrain({ path: vault, how: 'Start from the index.' });
  desk.memory.personNote('about', 'Lives in Seoul');
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  const prompt = desk.prompt({ id: 'r1', role: 'specialist', specialistId: agent.id, provider: 'claude' });
  assert.doesNotMatch(prompt, /Restart Rex Desk server/, 'app help is not in a project agent\'s start');
  assert.match(prompt, /desk_memory\("app-help"\)/);
  assert.match(desk.memory.readDoc('app-help'), /Restart Rex Desk server/);
  assert.match(prompt, /second brain[^\n]*desk_memory\("second-brain"\)/);
  assert.doesNotMatch(prompt, /Start from the index/, 'how to use the vault is read when needed');
  assert.match(desk.memory.readDoc('second-brain'), /Start from the index/);
  assert.doesNotMatch(prompt, /Lives in Seoul/); assert.match(desk.memory.readDoc('user'), /Lives in Seoul/);
  assert.match(desk.prompt({ id: 'm1', role: 'coordinator', main: true, taskIds: [], prompt: 'hi' }), /Restart Rex Desk server/, 'the main agent keeps the app help');
});

test('L63: a manager agent sets "Start a fresh chat at" through desk_setting, and "sonnet" picks the Sonnet model for any agent', async () => {
  const { desk, store } = setup();
  const { createMcp } = await import('../src/mcp.js');
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  desk.specialists.setManager(agent.id, true);
  store.put('run', 'r1', { id: 'r1', role: 'specialist', specialistId: agent.id, state: 'running', permissionMode: 'bypassPermissions', createdAt: new Date().toISOString() });
  const server = createMcp(desk, { role: 'specialist', runId: 'r1' });
  const out = JSON.parse((await server._registeredTools.desk_run.handler({ use: 'desk_setting', input: { setting: 'freshChatAt', value: 150000 } }, {})).content[0].text);
  assert.equal(store.config().handoffTokens, 150000, JSON.stringify(out));
  const sonnet = desk.specialists.update(agent.id, { model: 'sonnet' }).model;
  assert.match(sonnet, /sonnet/i);
});

test('a copied agent whose record has no unsure list can still change its model', () => {
  const { desk, store } = setup();
  const original = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  const copy = desk.specialists.duplicate(original.id, 'Shopkeeper Two');
  const { unsure, ...bare } = store.get('specialist', copy.id);
  store.put('specialist', copy.id, bare);
  const updated = desk.specialists.update(copy.id, { model: 'sonnet' });
  assert.match(updated.model, /sonnet/);
  assert.match(readFileSync(desk.specialists.cardFile(updated), 'utf8'), /Nothing open\./);
});

test('a lesson saved twice in other words reaches the prompt once, the newer wording kept', () => {
  const { desk } = setup();
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  desk.specialists.learn(agent.id, 'Page clones: do not put page plans or small choices in Needs you; decide yourself or ask the Manager.');
  desk.specialists.learn(agent.id, 'Page clones: do not put page plans or small choices in Needs you; decide yourself or ask the Manager. Shared changes go as a note.');
  desk.specialists.learn(agent.id, 'Use pnpm, never npm.');
  const text = desk.specialists.lessonsText(agent.id);
  assert.equal((text.match(/Page clones/g) || []).length, 1);
  assert.match(text, /Shared changes go as a note/);
  assert.match(text, /Use pnpm/);
  assert.equal(desk.specialists.get(agent.id).lessons.length, 3, 'the saved lessons are untouched');
});

test('at 30 lessons a new one is refused with the list, nothing is dropped, and replaces merges it into an older one', () => {
  const { desk } = setup();
  const agent = desk.specialists.create({ name: 'Shopkeeper', projectSlug: 'shop' });
  desk.specialists.learn(agent.id, 'Give times in KST.', 'agent');
  for (let index = 1; index < 30; index++) desk.specialists.learn(agent.id, `Rule number ${index} from the person.`);
  assert.throws(() => desk.specialists.learn(agent.id, 'Check GitHub for an open PR first.'), error => /30 lessons/.test(error.message) && /1\. Give times in KST/.test(error.message) && /replaces/.test(error.message));
  const kept = desk.specialists.get(agent.id).lessons;
  assert.equal(kept.length, 30); assert.equal(kept[0].text, 'Give times in KST.', 'the oldest rule from the person is still there');
  assert.throws(() => desk.specialists.learn(agent.id, 'Merged rule.', 'agent', { replaces: 'Rule number' }), /More than one/);
  assert.throws(() => desk.specialists.learn(agent.id, 'Merged rule.', 'agent', { replaces: 'not in any lesson' }), /No saved lesson/);
  desk.specialists.learn(agent.id, 'Rules 7: check GitHub for an open PR first.', 'agent', { replaces: 'Rule number 7 ' });
  const after = desk.specialists.get(agent.id).lessons.map(item => item.text);
  assert.equal(after.length, 30); assert.ok(after.includes('Give times in KST.')); assert.ok(!after.includes('Rule number 7 from the person.'));
  assert.ok(after.includes('Rules 7: check GitHub for an open PR first.'));
});
