// Desks in front of a pretend cloud whose copy is locked, for the tests of it.
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { Peers } from '../src/peers.js';
import { temporary } from './helpers.js';
import { fakeTurso } from './fake-cloud.js';
import { COPY, lockCopy } from './locked-cloud.js';

export const url = 'libsql://desk.example.invalid', authToken = 'secret-token', LINE = 'Update Rex Desk to use your cloud copy. Your changes wait on this computer until then.', NO_MARK = 'Your cloud copy does not show its lock any more. Nothing is sent, and your changes wait on this computer.';
export const NO_KEY = 'This computer cannot open your cloud copy. Your desk is safe here, and nothing is sent.';
export const WORKSPACE = '6f1f5b9e-0000-4000-8000-000000000001', KEY = Buffer.alloc(32, 7), auth = { name: 'owner@example.com', kdf: { salt: 'x' }, sealedKey: 'y' };
export const until = async (check, message) => { for (let i = 0; i < 400; i++) { if (await check()) return; await new Promise(resolve => { setTimeout(resolve, 10); }); } throw new Error(message); };

export function cloud() {
  const state = { down: false }, sent = [], given = [], turso = fakeTurso(() => { if (state.down) throw new Error('fetch failed'); });
  const clientFactory = connection => { const client = turso.clientFactory(connection); return { ...client, async batch(statements, mode) { sent.push(...statements.map(one => (typeof one === 'string' ? one : one.sql))); given.push(...statements.flatMap(one => one.args || [])); return client.batch(statements, mode); }, async execute(one) { sent.push(one.sql); given.push(...(one.args || [])); return client.execute(one); } }; };
  // Everything that stands in the cloud, to compare before and after.
  const all = () => JSON.stringify(turso.remote.prepare("SELECT name,sql FROM sqlite_master ORDER BY name").all().map(({ name, sql }) => [name, sql, /^CREATE TABLE/.test(sql || '') ? turso.remote.prepare(`SELECT * FROM ${name} ORDER BY 1,2`).all() : null]));
  return { remote: turso.remote, clientFactory, state, sent, given, all };
}
export async function computer(t, at, { directory = temporary('lock'), workspace = WORKSPACE, key = KEY, copyKey = COPY, open = true } = {}) {
  const store = new Store(directory, { key, auth }), lines = []; store.cloud.closed = true;
  store.cloud = new TursoSync(store, { clientFactory: at.clientFactory, retryMs: 60000, queue: { log: line => lines.push(line) } }); store.cloud.workspace = workspace;
  if (copyKey && !store.cloud.copyKey) store.cloud.keepCopyKey(copyKey);
  // As the server does it: connect, then catch up.
  if (open) { if (!store.cloud.enabled) await store.cloud.connect({ url, authToken }); else if ((await store.cloud.open()).state === 'connected' && !store.fresh) await store.cloud.pullLatest(); }
  let gone = false; const close = async () => { if (gone) return; gone = true; await store.cloud.close(); store.close(); }; t.after(close);
  const peers = new Peers({ store, rooms: { tasksIn: () => [], async deliver() {} }, vaultCopies: null });
  return { store, cloud: store.cloud, peers, lines, directory, close, pull: async () => { const rows = await store.cloud.pullShared(''); await peers.applyAll(rows, { cloud: true }); store.cloud.tookIn(rows); return rows; } };
}
// Computer A with a few chats, tasks and notes, whose copy is locked then. B is a second computer that knows it, if wanted.
export async function lockedDesk(t, { second = false, options } = {}) {
  const at = cloud(), a = await computer(t, at), { store } = a;
  // An agent of another computer, so that this one takes its chat.
  store.put('specialist', 'app-agent', { id: 'app-agent', name: 'App Agent', runId: 'run-1' });
  store.put('run', 'run-1', { id: 'run-1', state: 'finished', specialistId: 'app-agent', createdAt: '2027-01-01T00:00:00.000Z' });
  for (const n of [1, 2, 3]) store.put('task', `local:${n}`, { id: `local:${n}`, title: `Task ${n}`, status: 'todo' });
  store.put('pin', 'pin-1', { id: 'pin-1', agentId: 'app-agent', text: 'Keep the header' });
  store.put('memnote', 'user::likes', { id: 'user::likes', name: 'Likes', body: 'Short answers', version: 1 });
  store.put('notice', 'n-1', { id: 'n-1', text: 'A notice' });
  store.event('run-1', 'human-message', { text: 'Build the page' }, true); store.event('run-1', 'assistant-message', { text: 'It is built' }, true);
  await store.cloud.flush();
  const b = second ? await computer(t, at) : null;
  await a.close(); if (b) await b.close();
  lockCopy(at.remote, store2(store), options);
  const reopen = async one => computer(t, at, { directory: one.directory });
  return { at, a, b, source: store2(store), reopen };
}
// What the helpers need of a computer after it was closed.
export const store2 = store => ({ key: store.key, nodeId: store.nodeId, cloud: { workspace: store.cloud.workspace }, stamp: () => `${(Date.now() + 5000).toString(36).padStart(9, '0')}.${String(++count).padStart(4, '0')}.${store.nodeId}` });
let count = 0;
export const titles = store => store.list('task').map(task => task.title).sort();
