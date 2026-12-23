// L1303: after a start the desk did not answer for 11 s. A chat's shared files were looked at, read and stored in one go on
// the thread that answers the page, one wait for the disk after another.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { Desk } from '../src/coordinator.js';
import { chatFileId, evidenceId } from '../src/peers.js';
import { Store } from '../src/store.js';
import { quietRunner, testFolder } from './test-desk.js';

const RUN = 'e1303000-1b2c-4d3e-8f90-a1b2c3d4e5f6', LOOK_MS = 15, READ_MS = 60, OLD = 100, FRESH = 30;

// The waits of a busy hard disk, made up: each look at a shared file and each read of a big one takes this long, whichever way it is asked.
function slowDisk(folder) {
  const { existsSync, statSync, readFileSync } = fs, { stat, readFile } = fs.promises, slow = file => String(file).startsWith(folder);
  const hold = (real, ms) => (file, ...rest) => { if (slow(file)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); return real(file, ...rest); };
  const wait = (real, ms) => async (file, ...rest) => { if (slow(file)) await new Promise(resolve => setTimeout(resolve, ms)); return real(file, ...rest); };
  Object.assign(fs, { existsSync: hold(existsSync, LOOK_MS), statSync: hold(statSync, LOOK_MS), readFileSync: hold(readFileSync, READ_MS) });
  Object.assign(fs.promises, { stat: wait(stat, LOOK_MS), readFile: wait(readFile, READ_MS) }); syncBuiltinESMExports();
  return () => { Object.assign(fs, { existsSync, statSync, readFileSync }); Object.assign(fs.promises, { stat, readFile }); syncBuiltinESMExports(); };
}
async function longestPause(work) {
  let longest = 0, last = performance.now();
  const look = () => { const at = performance.now(); longest = Math.max(longest, at - last); last = at; };
  const timer = setInterval(look, 5), began = last;
  await work(); await new Promise(resolve => setTimeout(resolve, 20)); look(); clearInterval(timer);
  return { longest: Math.round(longest), took: Math.round(last - began) };
}
async function painter(t, label) {
  const { dir, remove } = testFolder(label);
  const app = await createApp({ dataDirectory: path.join(dir, 'home'), port: 0, requireAccount: false, runnerFactory: quietRunner, catchUp: false }), { store, desk } = app;
  t.after(async () => { await app.close(); remove(); });
  const agent = desk.specialists.create({ name: 'Painter', purpose: 'Makes pictures' });
  store.put('run', RUN, { id: RUN, title: 'Painter', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
  const folder = path.join(store.media('artifacts'), RUN); fs.mkdirSync(folder, { recursive: true });
  const share = (name, bytes) => { fs.writeFileSync(path.join(folder, name), bytes); store.put('artifact', name, { id: name, runId: RUN, file: name, title: name, type: 'image/png', createdAt: new Date().toISOString() }); };
  const stored = [], copies = []; store.on('change', event => { if (event.kind === 'chatfile') stored.push(event.id); if (event.kind === 'chatcopy') copies.push(event.id); });
  return { store, desk, peers: desk.peers, folder, share, stored, copies };
}

const UPLOAD = '3f6aa13b-910c-4871-a64a-af4c48269fff';
function attach(store, count, bytes) {
  const folder = path.join(path.resolve(store.media('uploads')), UPLOAD); fs.mkdirSync(folder, { recursive: true });
  return ['Look', ...Array.from({ length: count }, (_, n) => { const file = path.join(folder, `shot-${n}.png`); fs.writeFileSync(file, bytes(n)); return `- ${file}`; })].join('\n');
}

test('the desk keeps answering while the files of a chat are shared, and no file is stored twice', { timeout: 120000 }, async t => {
  const { store, peers, folder, share, stored } = await painter(t, 'share-freeze');
  for (let n = 0; n < OLD; n++) share(`old-${n}.png`, Buffer.from(`picture ${n}`));
  await peers.copyChat(RUN);
  assert.equal(stored.length, OLD);

  for (let n = 0; n < FRESH; n++) share(`new-${n}.png`, Buffer.from(`new picture ${n}`));
  const normal = slowDisk(folder); let pause;
  try { pause = await longestPause(() => Promise.all([peers.copyChat(RUN), peers.copyChat(RUN)])); } finally { normal(); }
  t.diagnostic(`${OLD} known and ${FRESH} new files: longest pause ${pause.longest} ms of ${pause.took} ms`);
  assert.ok(pause.longest < 1000, `the desk did not answer for ${pause.longest} ms`);
  assert.equal(stored.length, OLD + FRESH, 'each file is stored once, also when two copies are asked for at once');
  assert.deepEqual(stored.toSorted(), store.list('artifact').map(item => evidenceId(RUN, item.file)).toSorted(), 'under the same id as before');
  assert.equal(Buffer.from(store.get('chatfile', evidenceId(RUN, 'new-3.png')).data, 'base64').toString(), 'new picture 3');
  assert.equal(Object.keys(store.get('copymark', RUN).files).length, OLD + FRESH, 'the mark names every file');
});

test('a chat that goes, or a desk that quits, while its files are read leaves nothing behind and sends nothing twice', async t => {
  const { store, peers, folder, share, stored, copies } = await painter(t, 'share-cut');
  for (let n = 0; n < 5; n++) share(`shot-${n}.png`, Buffer.from(`picture ${n}`));
  const normal = slowDisk(folder);
  try {
    const cut = peers.copyChat(RUN); while (stored.length < 2) await new Promise(resolve => setTimeout(resolve, 5));
    peers.stopped = true; await cut;
    assert.ok(stored.length < 5, 'it stopped where it was'); assert.equal(copies.length, 1);
    // The next start: nothing in memory, only what was saved.
    peers.stopped = false; peers.copied = new Map(); await peers.copyChat(RUN, store.list('artifact'));
    assert.equal(copies.length, 1, 'the chat copy is not sent again'); assert.equal(stored.length, 5); assert.equal(new Set(stored).size, 5, 'nor a file');

    share('late.png', Buffer.from('late')); const late = peers.copyChat(RUN); store.delete('run', RUN); store.delete('copymark', RUN); await late;
    assert.equal(stored.length, 5); assert.equal(store.get('copymark', RUN), undefined);
  } finally { normal(); }
});

test('big new files wait for the database log to be moved, so it never grows until this thread has to move it', async t => {
  const { store, peers, share, stored } = await painter(t, 'share-log');
  const at = []; let moving = false;
  store.on('change', event => { if (event.kind === 'chatfile') assert.equal(moving, false, 'no file is stored while the log is moved'); });
  store.mover = { stop() {}, async moved() { at.push(stored.length); moving = true; await new Promise(resolve => setTimeout(resolve, 20)); moving = false; } };
  for (let n = 0; n < 4; n++) share(`big-${n}.png`, Buffer.alloc(600 * 1024, n + 1));
  await peers.copyChat(RUN);
  assert.deepEqual(at, [2, 4]);
  store.event(RUN, 'human-message', { text: attach(store, 3, n => Buffer.alloc(600 * 1024, n + 1)) }, true);
  await peers.copyChat(RUN);
  assert.equal(stored.length, 7); assert.deepEqual(at, [2, 4, 6], 'attached pictures wait too');
});

test('attached pictures are no longer stored once their chat is gone', async t => {
  const { store, peers, stored } = await painter(t, 'share-gone');
  store.event(RUN, 'human-message', { text: attach(store, 4, n => Buffer.from(`shot ${n}`)) }, true);
  const normal = slowDisk(path.resolve(store.media('uploads')));
  try {
    const look = peers.copyChat(RUN); while (!stored.length) await new Promise(resolve => setTimeout(resolve, 5));
    store.delete('run', RUN); await look;
    assert.equal(stored.length, 1);
  } finally { normal(); }
});

test('a group message is saved only once its files are, so a quit in between never leaves it without them', async t => {
  const { dir, remove } = testFolder('share-room'), folder = path.join(dir, 'home'); let store = new Store(folder);
  const desk = new Desk(store, { root: dir, memoryDirectory: path.join(dir, 'memory'), runnerFactory: quietRunner }), room = desk.rooms.create('Team');
  const text = attach(store, 1, () => Buffer.from('shot')), id = chatFileId(text.split('- ')[1]), normal = slowDisk(path.resolve(store.media('uploads')));
  t.after(() => { normal(); store.close(); remove(); });
  const saved = []; store.on('change', event => { if (['chatfile', 'roommsg'].includes(event.kind)) saved.push(event.kind); });
  await desk.rooms.post(room.id, { text, to: ['you'] });
  assert.deepEqual(saved, ['chatfile', 'roommsg'], 'the file first');

  store.delete('chatfile', id); const before = store.list('roommsg').length;
  const cut = desk.rooms.post(room.id, { text, to: ['you'] }).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, LOOK_MS + 5)); // the file is being read
  desk.peers.stop(); store.close(); await cut;
  store = new Store(folder);
  assert.equal(store.list('roommsg').length, before, 'no message without its file'); assert.equal(store.get('chatfile', id), undefined);
});
