import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Memory } from '../src/memory.js';
import { LinkedMemory, noteId, BODY_CAP } from '../src/linked-memory.js';
import { MemoryCopy, pieces } from '../src/memory-copy.js';
import { temporary } from './helpers.js';

function desk() {
  const store = new Store(temporary('copy-data')), memory = new Memory(temporary('copy-memory')), vault = temporary('copy-vault');
  memory.ensure();
  const put = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
  store.put('specialist', 'a-shop', { id: 'a-shop', name: 'Shop agent', projectSlug: 'shop', lessons: [{ text: 'Run the browser tests before every commit.', at: '2026-12-01' }, { text: 'Never push to master without the person typing push.', at: '2026-12-02' }] });
  store.put('specialist', 'a-shop-2', { id: 'a-shop-2', name: 'Shop agent 2', shadowOf: 'a-shop', lessons: [{ text: 'A clone lesson stays with its original.' }] });
  store.put('agentnote', 'a-shop:soul', { id: 'a-shop:soul', agentId: 'a-shop', kind: 'soul', text: '# Shop agent\n\nI build the shop.', at: '2026-12-01', by: 'Shop agent' });
  store.put('agentnotehist', 'a-shop:soul:old1', { id: 'a-shop:soul:old1', agentId: 'a-shop', kind: 'soul', text: '# Shop agent\n\nOld soul.', by: 'Rex Desk', at: '2026-11-01', replacedAt: '2026-12-01', replacedBy: 'Shop agent' });
  store.put('agentnote', 'a-shop:memory', { id: 'a-shop:memory', agentId: 'a-shop', kind: 'memory', text: 'My notes.\n\n## Deploys\nUse the desktop workflow.\n\n## CI\nFour minutes, eight shards.', at: '2026-12-01', by: 'Shop agent' });
  put(memory.file('user.md'), '# About the person\n\nIntro.\n\n## How to explain things to me\n\n- Plain words. (2026-11-26, may change)\n\n## Dislikes\n\n- Em dashes. (2026-11-12)\n');
  writeFileSync(memory.file('scan.json'), JSON.stringify({ projects: { shop: { path: 'D:/work/shop' } } }));
  put(memory.file('projects', 'shop.md'), '# Shop\n\n- Path: `D:/work/shop`\n- Remote: git@github.com:me/shop.git\n- Stack: node\n\n## What it is for\n\nSells socks.\n\n## Set up, test, run\n\n- Test: `npm test`\n\n## The project\'s own instructions\n\nNo CLAUDE.md or AGENTS.md.\n\n## Notes from agents\n\n<!-- notes:begin -->\n- 2026-12-01 (Shop agent): The cart lives in src/cart.\n<!-- notes:end -->\n');
  put(memory.file('workflows', 'shop.md'), '# How work is done on shop\n\nLearned.\n\n- Every UI change gets screenshots at phone size. (2026-12-01, Shop agent)\n- Never read customer data. (2026-12-02, Shop agent)\n');
  put(path.join(vault, 'Daily', 'Ideas.md'), '---\ntags: x\n---\nA link to [[Plans]].');
  put(path.join(vault, 'Plans.md'), `# Plans\n\n${'Long paragraph about plans. '.repeat(400)}`);
  put(path.join(vault, '.obsidian', 'app.md'), 'Settings, never copied.');
  put(memory.file('second-brain.md'), `# Second brain\n\nWhere: \`${vault}\`\n`);
  const notesFile = path.join(temporary('copy-worknotes'), 'task-1.md'); put(notesFile, '## Goal\nFix the cart\n\n## Next step\nRun the tests');
  store.put('task', 'task-1', { id: 'task-1', taskNumber: 'L7', title: 'Cart total is wrong' });
  store.put('run', 'r1', { id: 'r1', role: 'specialist', specialistId: 'a-shop', workNotes: { file: notesFile, taskId: 'task-1' } });
  const fake = { store, memory, linked: new LinkedMemory(store) };
  return { fake, copy: new MemoryCopy(fake), vault, put };
}

test('the copy turns every source into linked notes in the right layer, splits big ones, and the check switches on a clean count', () => {
  const { fake, copy } = desk(), { linked, store } = fake;
  const result = copy.copyAndCheck();
  assert.equal(result.checked.clean, true, JSON.stringify(result.checked));
  assert.equal(result.switched, true); assert.equal(copy.switched(), true);
  const soul = linked.get(noteId('agent', 'a-shop', 'Who I am (Shop agent)'));
  assert.equal(soul.kind, 'entry'); assert.equal(linked.versions(soul.id)[0].body, '# Shop agent\n\nOld soul.', 'the soul history comes along as versions');
  assert.equal(linked.get(noteId('agent', 'a-shop', 'My notes')).kind, 'hub');
  assert.equal(linked.get(noteId('agent', 'a-shop', 'My notes - CI')).body, 'Four minutes, eight shards.');
  const lessons = linked.notes().filter(note => note.layer === 'agent' && note.scope === 'a-shop' && ['lesson', 'safety'].includes(note.kind));
  assert.deepEqual(lessons.map(note => note.kind).sort(), ['lesson', 'safety'], 'the push lesson is marked safety');
  assert.deepEqual(lessons.find(note => note.kind === 'lesson').actions, ['commit']);
  assert.ok(!linked.notes().some(note => note.scope === 'a-shop-2'), 'a clone has no memory of its own');
  assert.match(linked.get(noteId('user', '', 'How to explain things to me')).body, /Plain words/);
  assert.equal(linked.get(noteId('project', 'shop', 'shop: how to run')).kind, 'howto');
  assert.match(linked.get(noteId('project', 'shop', 'shop: about')).body, /Sells socks[\s\S]*Remote: git@github.com:me\/shop.git/);
  assert.equal(linked.get(noteId('project', 'shop', 'shop: notes from agents')).body, '- 2026-12-01 (Shop agent): The cart lives in src/cart.');
  const rules = linked.notes().filter(note => note.layer === 'project' && ['rule', 'safety'].includes(note.kind));
  assert.deepEqual(rules.map(note => `${note.kind}:${note.actions}`).sort(), ['rule:ui', 'safety:']);
  assert.ok(rules.every(note => note.source === 'person'), 'rules from the person stay the person\'s');
  assert.deepEqual(rules.map(note => note.createdAt.slice(0, 10)).sort(), ['2026-12-01', '2026-12-02'], 'a copied rule keeps the day it was given');
  assert.equal(linked.get(noteId('agent', 'a-shop', 'Where I stopped: L7 Cart total is wrong')).kind, 'stopped');
  assert.ok(linked.notes().every(note => Buffer.byteLength(note.body) <= BODY_CAP));
  assert.equal(store.get('meta', 'linked-memory').notes, result.checked.notes);
});

test('the copy runs again safely: nothing twice, only what changed, and the old files stay as they were', () => {
  const { fake, copy, put } = desk();
  const before = readFileSync(fake.memory.file('user.md'), 'utf8');
  const first = copy.run(), count = fake.linked.notes().length;
  const second = copy.run();
  assert.equal(second.copied, 0); assert.equal(second.same, first.copied); assert.equal(fake.linked.notes().length, count);
  put(fake.memory.file('projects', 'shop.md'), readFileSync(fake.memory.file('projects', 'shop.md'), 'utf8').replace('Sells socks', 'Sells hats'));
  const third = copy.run();
  assert.equal(third.copied, 1); assert.match(fake.linked.get(noteId('project', 'shop', 'shop: about')).body, /Sells hats/);
  assert.equal(readFileSync(fake.memory.file('user.md'), 'utf8'), before);
});

// One vault of 7,800 files became 34,000 notes and froze the app: agents get the pointer to the vault, never a copy of it.
test('the person\'s notes vault is never copied into memory, and what an earlier version copied is left alone', async () => {
  const { fake, copy, vault, put } = desk(), { linked, store } = fake;
  for (let n = 0; n < 50; n++) put(path.join(vault, 'wiki', `Page ${n}.md`), `# Page ${n}\n\nVAULT TEXT ${n}`);
  put(path.join(vault, 'Loose.md'), 'VAULT TEXT loose');
  const old = linked.save({ layer: 'user', name: 'Page 3', body: 'Copied by an earlier version.', source: 'vault' }); store.put('memsource', 'vault:wiki/Page 3.md', { id: 'vault:wiki/Page 3.md', hash: 'x', notes: [old.id] });
  copy.copyAndCheck(); await copy.loaded(() => copy.run()); await copy.loaded(() => copy.copyAndCheck());
  assert.deepEqual(linked.notes().filter(note => note.source === 'vault').map(note => note.name), ['Page 3']);
  assert.ok(!linked.notes().some(note => /VAULT TEXT|Long paragraph about plans/.test(note.body)), 'nothing from the vault is in memory');
  assert.ok(!store.list('memsource').some(item => item.id.startsWith('vault:') && item.id !== 'vault:wiki/Page 3.md'));
  assert.equal(copy.check().clean, true);
  assert.match(fake.memory.secondBrainPointer(), new RegExp(`second brain.*${vault.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`), 'agents still get the pointer');
});

test('a source with a secret in it is left out by name, and a changed source keeps the switch off until copied', () => {
  const { fake, copy, put } = desk();
  fake.store.put('specialist', 'a-blog', { id: 'a-blog', name: 'Blog agent', lessons: [{ text: 'The key is api_key = abcdef1234567' }] });
  const first = copy.copyAndCheck();
  assert.equal(first.checked.clean, true);
  assert.equal(first.checked.left.length, 1); assert.match(first.checked.left[0].problems[0], /key, token or password/);
  assert.ok(!fake.linked.notes().some(note => /abcdef/.test(note.body)));
  const fresh = desk();
  fresh.copy.run();
  fresh.put(fresh.fake.memory.file('workflows', 'shop.md'), '# How work is done on shop\n\n- A brand new rule. (2026-12-03, you)\n');
  const checked = fresh.copy.check();
  assert.equal(checked.clean, false); assert.deepEqual(checked.missing, ['workflow:shop:' + checked.missing[0].split(':')[2]]);
  void put;
});

test('pieces keep every word of a long body: by ## section first, then by paragraph', () => {
  const body = `Intro.\n\n## One\n${'a '.repeat(3000)}\n\n## Two\nShort.`;
  const split = pieces('Big', body);
  assert.match(split.hub, /^Intro\.\n- \[\[Big - One \(part 1\)\]\]/);
  assert.ok(split.notes.every(note => Buffer.byteLength(note.body) <= BODY_CAP));
  assert.equal(split.notes.map(note => note.body).join(' ').replace(/\s+/g, ''), `${'a'.repeat(3000)}Short.`);
});

test('a lesson the person replaced leaves linked memory too, with its old text kept as a version', () => {
  const { fake, copy } = desk(), { linked, store } = fake;
  copy.run();
  const before = linked.notes().filter(note => note.scope === 'a-shop' && note.kind === 'lesson');
  assert.equal(before.length, 1);
  store.put('specialist', 'a-shop', { ...store.get('specialist', 'a-shop'), lessons: [{ text: 'Run every browser test before a commit, at phone size too.' }, store.get('specialist', 'a-shop').lessons[1]] });
  const after = copy.run();
  assert.equal(after.retired, 1);
  assert.equal(linked.get(before[0].id), null);
  assert.equal(linked.versions(before[0].id)[0].body, before[0].body);
  assert.match(linked.notes().find(note => note.scope === 'a-shop' && note.kind === 'lesson').body, /phone size/);
});
