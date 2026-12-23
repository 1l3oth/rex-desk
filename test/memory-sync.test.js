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

// The same note, changed on two computers since they last talked, then sent across.
function clash(note, base, here, there, status) {
  const { a, b, la, lb } = twoComputers(), first = la.save({ ...note, body: base, ...(status ? { status } : {}) });
  send(a, b, 'memnote', first.id); la.save({ ...note, body: here }); lb.save({ ...note, body: there });
  const mine = la.get(first.id), theirs = lb.get(first.id); send(b, a, 'memnote', first.id);
  return { a, b, la, lb, mine, theirs, id: first.id, merged: la.get(first.id), open: a.list('memcheck').filter(item => item.state === 'open') };
}
const PLANS = { layer: 'user', name: 'Plans' };

test('a join that holds both sides asks nothing, and keeps the joined note and both old versions', () => {
  const quiet = [
    ['the same words', PLANS, 'Intro.', 'Ship on Friday.', '-  Ship on **Friday**'],
    ['each side added its own', PLANS, 'Intro.', 'Intro.\nLikes green tea.', 'Intro.\nWorks at night from home.'],
    ['a different thing is not liked', PLANS, 'Intro.', 'Likes coffee.', 'Does not like tea.'],
    ['one side only says more', PLANS, 'Intro.', 'Likes tea.', 'Likes tea with milk.'],
    ['an agent\'s own note', { layer: 'agent', scope: 'a-shop', name: 'Now' }, 'Intro.', 'Ship on Friday.', 'Ship on Monday.'],
    ['a project note', { layer: 'project', scope: 'shop', name: 'About' }, 'Intro.', 'Ship on Friday.', 'Ship on Monday.'],
    ['a copy from the notes vault', { ...PLANS, source: 'vault' }, 'Intro.', 'Ship on Friday.', 'Ship on Monday.'],
  ];
  for (const [why, note, base, here, there] of quiet) {
    const { la, id, mine, theirs, merged, open } = clash(note, base, here, there, 'confirmed');
    assert.equal(open.length, 0, why); assert.equal(merged.by, 'merge', why); assert.equal(merged.status, 'confirmed', `${why}: nobody is asked, so it does not wait for an OK`);
    for (const line of `${here}\n${there}`.split('\n')) assert.ok(merged.body.split('\n').includes(line), `${why}: ${line}`);
    const versions = la.versions(id).map(item => item.body); assert.ok(versions.includes(mine.body) && versions.includes(theirs.body), why);
  }
});

test('a real disagreement about the person is asked once per note, also when both computers join the same two copies', () => {
  for (const [here, there] of [['Ship on Friday.', 'Ship on Monday.'], ['Wants dark mode.', 'Wants no dark mode.'], ['ខ្ញុំចូលចិត្តតែក្តៅ', 'ខ្ញុំចូលចិត្តតែត្រជាក់'],
    ['Likes coffee.', 'Does not like coffee.'], ['Likes coffee.', "Doesn't like coffee."], ['커피를 좋아한다', '커피를 좋아하지 않는다'], ['ខ្ញុំចូលចិត្តកាហ្វេ', 'ខ្ញុំអត់ចូលចិត្តកាហ្វេ'], ['ប្រជុំថ្ងៃសុក្រ', 'ប្រជុំថ្ងៃចន្ទ'], ['Writes code in C++.', 'Writes code in C#.']]) assert.equal(clash(PLANS, 'Intro.', here, there).open.length, 1, here);
  const { a, b, la, mine, id, open } = clash(PLANS, 'Intro.', 'Ship on Friday.', 'Ship on Monday.', 'confirmed');
  assert.equal(la.get(id).status, 'asked'); assert.deepEqual(open[0].choices, ['Ship on Friday.', 'Ship on Monday.']); assert.deepEqual(open[0].nodes, [a.nodeId, b.nodeId], 'each side knows the computer that wrote it');
  b.applyRemote('memnote', id, mine); // The other computer joins them too, with the sides swapped, and both send their question.
  assert.deepEqual(b.list('memcheck')[0].choices, ['Ship on Monday.', 'Ship on Friday.']);
  for (const [from, to] of [[a, b], [b, a]]) { send(from, to, 'memnote', id); for (const check of from.list('memcheck')) send(from, to, 'memcheck', check.id); }
  assert.equal(a.list('memcheck').length, 1); assert.equal(b.list('memcheck').length, 1);
});

test('a second disagreement on the same note does not replace the first', () => {
  const { a, la, lb, b, id } = clash(PLANS, 'Intro.', 'Ship on Friday.', 'Ship on Monday.');
  send(a, b, 'memnote', id); const joined = la.get(id).body;
  la.save({ ...PLANS, body: `${joined}\nWants dark mode.` }); lb.save({ ...PLANS, body: `${joined}\nWants light mode.` }); send(b, a, 'memnote', id);
  assert.equal(a.list('memcheck').filter(item => item.state === 'open').length, 2);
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
