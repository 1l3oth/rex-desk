import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { LinkedMemory, mergeNotes, noteId } from '../src/linked-memory.js';
import { MemoryCopy } from '../src/memory-copy.js';
import { restoreProjects } from '../src/project-restore.js';
import { temporary } from './helpers.js';

const twoComputers = () => {
  const a = new Store(temporary('sync-a')), b = new Store(temporary('sync-b'));
  for (const store of [a, b]) store.mergeNote = mergeNotes;
  return { a, b, la: new LinkedMemory(a), lb: new LinkedMemory(b) };
};
const send = (from, to, kind, id) => to.applyRemote(kind, id, from.get(kind, id));

test('a note changed on one computer simply wins on the other; the same change twice is no clash', () => {
  const { a, b, la, lb } = twoComputers();
  const first = la.save({ layer: 'user', name: 'Plans', body: 'One.' });
  send(a, b, 'memnote', first.id);
  la.save({ layer: 'user', name: 'Plans', body: 'One.\nTwo.' }); la.save({ layer: 'user', name: 'Plans', body: 'One.\nTwo.\nThree.' });
  send(a, b, 'memnote', first.id);
  assert.equal(lb.get(first.id).body, 'One.\nTwo.\nThree.', 'two saves in a row still win: the lineage holds the older version');
  assert.equal(b.list('memcheck').length, 0);
  assert.deepEqual(send(b, a, 'memnote', first.id), { changed: false }, 'sending it back changes nothing');
});

test('two computers changing one note at once: lines from both are kept, both copies stay as versions, and it becomes a question', () => {
  const { a, b, la, lb } = twoComputers();
  const first = la.save({ layer: 'user', name: 'Plans', body: 'Intro.\nShip on Friday.' });
  send(a, b, 'memnote', first.id);
  la.save({ layer: 'user', name: 'Plans', body: 'Intro.\nShip on Friday.\nAsk Dara about prices.' });
  lb.save({ layer: 'user', name: 'Plans', body: 'Intro.\nShip on Monday.' });
  assert.deepEqual(send(b, a, 'memnote', first.id), { changed: true });
  const merged = la.get(first.id);
  assert.equal(merged.body, 'Intro.\nShip on Monday.\nShip on Friday.\nAsk Dara about prices.', 'a line both changed keeps both, side by side');
  assert.equal(merged.by, 'merge');
  assert.deepEqual(la.versions(first.id).map(item => item.body).sort(), ['Intro.\nShip on Friday.', 'Intro.\nShip on Friday.\nAsk Dara about prices.', 'Intro.\nShip on Monday.'].sort());
  const [check] = a.list('memcheck');
  assert.equal(check.noteId, first.id); assert.equal(check.state, 'open'); assert.match(check.question, /Two computers changed "Plans"/);
  send(a, b, 'memnote', first.id);
  assert.equal(lb.get(first.id).body, merged.body, 'the merge then wins everywhere');
});

test('memory syncs, except a private agent\'s; Rex Agent\'s memory follows to every computer', () => {
  const { a, la } = twoComputers();
  a.put('specialist', 'secret-agent', { id: 'secret-agent', name: 'Private', noCloud: true });
  const own = la.save({ layer: 'agent', scope: 'secret-agent', name: 'Diary', body: 'Private.' });
  const main = la.save({ layer: 'agent', scope: 'main', name: 'Who I am', body: 'Rex Agent.' });
  assert.equal(a.isPrivate('memnote', a.get('memnote', own.id)), true);
  assert.equal(a.isPrivate('memnote', a.get('memnote', main.id)), false);
  la.save({ layer: 'agent', scope: 'secret-agent', name: 'Diary', body: 'Private, changed.' });
  assert.equal(a.isPrivate('memversion', a.list('memversion').find(item => item.noteId === own.id)), true);
});

test('a computer that received the copied memory switches without copying again', () => {
  const { a, b, la, lb } = twoComputers();
  const copied = la.save({ layer: 'user', name: 'How to explain', body: 'Plain words.', source: 'migration' });
  send(a, b, 'memnote', copied.id);
  const result = new MemoryCopy({ store: b, linked: lb, memory: { file: () => 'nowhere', list: () => [], secondBrain: () => '' } }).copyAndCheck();
  assert.equal(result.received, true); assert.equal(b.get('meta', 'linked-memory').switchedAt.length > 0, true);
});

test('on a new computer each agent\'s project comes back: cloned when missing, pulled when clean, kept when it has changes', async () => {
  const root = temporary('restore-projects'), gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim();
  const origin = path.join(root, 'origin.git'); mkdirSync(origin); gitIn(origin, 'init', '--bare', '-b', 'main');
  const seed = path.join(root, 'seed'); mkdirSync(seed); gitIn(seed, 'init', '-b', 'main'); gitIn(seed, 'config', 'user.email', 't@example.com'); gitIn(seed, 'config', 'user.name', 'T');
  writeFileSync(path.join(seed, 'a.txt'), 'one'); gitIn(seed, 'add', '.'); gitIn(seed, 'commit', '-m', 'one'); gitIn(seed, 'remote', 'add', 'origin', origin); gitIn(seed, 'push', 'origin', 'main');
  const store = new Store(temporary('restore-data')), linked = new LinkedMemory(store);
  const shopPath = path.join(root, 'work', 'shop'); mkdirSync(path.dirname(shopPath));
  linked.save({ layer: 'project', scope: 'shop', name: 'shop: about', body: `Sells socks.\n\n- Path: \`${shopPath}\`\n- Remote: ${origin}\n- Branch when scanned: main` });
  store.put('specialist', 'a-shop', { id: 'a-shop', name: 'Shop agent', projectSlug: 'shop', projectPath: shopPath });
  const dirty = path.join(root, 'work', 'blog'); gitIn(root, 'clone', origin, dirty); writeFileSync(path.join(dirty, 'draft.txt'), 'unsaved');
  store.put('specialist', 'a-blog', { id: 'a-blog', name: 'Blog agent', projectSlug: 'blog', projectPath: dirty });
  const results = await restoreProjects({ store, linked }, { home: root });
  assert.deepEqual(results.map(item => `${item.project}:${item.state}`).sort(), ['blog:kept: uncommitted changes', 'shop:cloned']);
  assert.equal(existsSync(path.join(shopPath, 'a.txt')), true);
  assert.equal(await restoreProjects({ store, linked }), null, 'once per computer');
  writeFileSync(path.join(seed, 'b.txt'), 'two'); gitIn(seed, 'add', '.'); gitIn(seed, 'commit', '-m', 'two'); gitIn(seed, 'push', 'origin', 'main');
  store.delete('meta', `projects-restored:${store.nodeId}`);
  const again = await restoreProjects({ store, linked }, { home: root });
  assert.equal(again.find(item => item.project === 'shop').state, 'pulled'); assert.equal(existsSync(path.join(shopPath, 'b.txt')), true);
  assert.ok(store.get('memnote', noteId('project', 'shop', 'shop: about')));
});
