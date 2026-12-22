import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { LinkedMemory, mergeNotes } from '../src/linked-memory.js';
import { VaultCopies } from '../src/vault-copies.js';

// Every customer, not only Rex: the desks updated from 0.0.206 to 0.0.209 hold copies of very different sizes, and some never
// had a vault. Taking copies out reads only the notes in the desk, never the vault folder, so a vault moved or deleted since
// does not matter. Folder names with spaces and non-English letters stand in for Mac, Linux and Windows home folders.
const COPY = { by: 'Rex Desk', why: 'Copied from the old memory' };
function desk(folder, copies = 0, { hubs = 0 } = {}) {
  const store = new Store(folder), linked = new LinkedMemory(store), fake = { store, linked, closed: false };
  store.mergeNote = mergeNotes;
  for (let n = 0; n < copies; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Vault text ${n}.`, source: 'vault' }, COPY);
  // 0.0.206 to 0.0.209 cut a long vault file into a hub and its parts, all marked as vault copies.
  for (let n = 0; n < hubs; n++) {
    linked.save({ layer: 'user', name: `Long ${n}`, body: `[[Long ${n} part 1]] [[Long ${n} part 2]]`, kind: 'hub', source: 'vault' }, COPY);
    for (const part of [1, 2]) linked.save({ layer: 'user', name: `Long ${n} part ${part}`, body: `Part ${part}.`, source: 'vault' }, COPY);
  }
  linked.save({ layer: 'user', name: 'Likes tea', body: 'Green tea.', source: 'person' });
  return { store, linked, copies: new VaultCopies(fake, { wait: 0 }), vault: () => linked.notes().filter(note => note.source === 'vault').length, own: () => linked.notes().filter(note => note.source !== 'vault').map(note => note.name) };
}
const home = name => { const root = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-customers-')), folder = path.join(root, name); mkdirSync(folder, { recursive: true }); return { root, folder }; };
const gone = root => { try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold it a moment */ } };

test('a brand new user, or a desk that never had a vault, has nothing to take out and nothing to ask', () => {
  const { root, folder } = home('Rex Desk data');
  try {
    const { copies, own } = desk(folder);
    assert.equal(copies.status().left, 0); assert.equal(copies.status().state, '');
    assert.deepEqual(own(), ['Likes tea']);
  } finally { gone(root); }
});

test('the check every window makes at start reads no history on a desk without copies, and keeps its count until a note changes', async () => {
  const { root, folder } = home('Rex Desk data');
  try {
    const { linked, copies } = desk(folder); let reads = 0, plans = 0;
    const load = copies.load.bind(copies), plan = copies.plan.bind(copies);
    copies.load = () => { reads++; return load(); }; copies.plan = () => { plans++; return plan(); };
    assert.equal((await copies.look()).left, 0); assert.equal(reads, 0); assert.equal(copies.loaded, undefined, 'the older versions were not read');
    for (let n = 0; n < 3; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Vault text ${n}.`, source: 'vault' }, COPY);
    plans = 0; assert.equal((await copies.look()).left, 3); assert.equal((await copies.look()).left, 3); assert.equal(plans, 1, 'counted once');
    linked.save({ layer: 'user', name: 'Page 1', body: 'Mine now.' }, { by: 'person' });
    const after = await copies.look(); assert.equal(after.left, 2); assert.equal(after.kept.changed, 1);
  } finally { gone(root); }
});

test('a small vault (a few notes, hubs cut in parts) comes out whole after a backup, and goes back', async () => {
  const { root, folder } = home('Données Rex 데스크');
  try {
    const { copies, vault, own } = desk(folder, 3, { hubs: 2 });
    assert.equal(copies.status().left, 9);
    copies.start('remove'); await copies.job;
    const done = copies.status(); assert.equal(done.state, 'done', done.problem); assert.equal(done.removed, 9); assert.equal(vault(), 0); assert.deepEqual(own(), ['Likes tea']);
    assert.equal(readdirSync(path.join(folder, 'memory-backups')).length, 1, 'the backup sits in the data folder, whatever its name');
    copies.start('restore'); await copies.job; assert.equal(vault(), 9);
  } finally { gone(root); }
});

test('a vault moved or deleted after it was copied changes nothing: the copies still come out and go back', async () => {
  const { root, folder } = home('data');
  try {
    const vaultFolder = path.join(root, 'vault'); mkdirSync(vaultFolder);
    const { copies, vault } = desk(folder, 40);
    rmSync(vaultFolder, { recursive: true });
    copies.start('remove'); await copies.job; assert.equal(copies.status().state, 'done', copies.status().problem); assert.equal(vault(), 0);
    copies.start('restore'); await copies.job; assert.equal(vault(), 40);
  } finally { gone(root); }
});

test('nothing goes by itself: a desk with copies only says how many until the person presses the button', () => {
  const { root, folder } = home('data');
  try {
    const { copies, vault } = desk(folder, 25);
    assert.equal(copies.status().left, 25); assert.equal(copies.status().running, false); assert.equal(vault(), 25);
  } finally { gone(root); }
});
