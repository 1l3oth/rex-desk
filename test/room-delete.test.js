// Deleting a group chat (L403): the room and its messages go, the delete is logged for the other devices, a busy room is warned
// about, and Rex Agent's desk_room_delete deletes only an exactly named chat, asks again for one in use, and is main-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { temporary } from './helpers.js';

function setup() {
  const store = new Store(temporary('room-delete'));
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: () => ({ async start() {}, interrupt() {}, close() {} }) });
  const dara = desk.specialists.create({ name: 'Dara', purpose: 'Writes the shop' }), vanna = desk.specialists.create({ name: 'Vanna', purpose: 'Checks billing' });
  store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, state: 'completed', createdAt: new Date().toISOString() });
  return { store, desk, dara, vanna };
}
const old = () => new Date(Date.now() - 3 * 24 * 3600e3).toISOString();
const say = (store, room, text, createdAt) => { const id = `m-${Math.random().toString(36).slice(2)}`; store.put('roommsg', id, { id, roomId: room.id, text, from: { type: 'you' }, at: createdAt }); };
async function call(desk, scope, name, args) {
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await createMcp(desk, scope).connect(serverSide);
  const client = new Client({ name: 'room-delete-test', version: '1' }); await client.connect(clientSide);
  try { const result = await client.callTool({ name, arguments: args }); const body = JSON.parse(result.content[0].text); return result.isError ? { error: body.error } : { data: body }; }
  finally { await client.close(); }
}
const run = (desk, scope, input) => call(desk, scope, 'desk_run', { use: 'desk_room_delete', input });

test('deleting a group chat removes it and its messages, keeps its agents, and logs the delete for the other devices', () => {
  const { store, desk, dara, vanna } = setup();
  const room = desk.rooms.create('Old launch', [dara.id, vanna.id]);
  say(store, room, 'one', old()); say(store, room, 'two', old());
  const info = desk.rooms.deleteInfo(room.id);
  assert.equal(info.messages, 2, 'the joined notes are not counted'); assert.equal(info.inUse, false); assert.deepEqual(info.members.sort(), ['Dara', 'Vanna']);
  desk.rooms.remove(room.id);
  assert.ok(!store.get('room', room.id));
  assert.equal(store.list('roommsg').filter(item => item.roomId === room.id).length, 0);
  assert.ok(store.get('specialist', dara.id) && store.get('specialist', vanna.id), 'the agents stay');
  const logged = store.db.prepare('SELECT deleted FROM changes WHERE kind=? AND id=?').get('room', room.id);
  assert.equal(logged?.deleted, 1, 'the other devices are told the room is gone');
});

test('a room with a message in the last day, or an agent answering in it, reads as in use', () => {
  const { store, desk, dara } = setup();
  const room = desk.rooms.create('Big Room', [dara.id]);
  say(store, room, 'busy', new Date().toISOString());
  assert.equal(desk.rooms.deleteInfo(room.id).inUse, true);
  const quiet = desk.rooms.create('Quiet', [dara.id]);
  store.put('run', 'room-turn', { id: 'room-turn', role: 'specialist', specialistId: dara.id, roomOf: quiet.id, roomAgent: dara.id, state: 'running' });
  desk.live.set('room-turn', {});
  const info = desk.rooms.deleteInfo(quiet.id);
  assert.equal(info.live, true); assert.equal(info.inUse, true);
  desk.live.delete('room-turn');
});

test('Rex Agent deletes a chat only by its exact name, asks again for one in use, and other agents cannot delete', async () => {
  const { store, desk, dara } = setup();
  const main = { role: 'coordinator', runId: 'main-chat' };
  const idle = desk.rooms.create('Old launch', [dara.id]); say(store, idle, 'done', old());
  const busy = desk.rooms.create('Big Room', [dara.id]); say(store, busy, 'now', new Date().toISOString());

  assert.match((await run(desk, main, { room: 'Old' })).error, /No group chat named exactly "Old"/, 'part of a name never deletes');
  assert.ok(store.get('room', idle.id));

  store.put('run', 'dara-chat', { id: 'dara-chat', role: 'specialist', specialistId: dara.id, state: 'completed' });
  assert.match((await run(desk, { role: 'specialist', runId: 'dara-chat' }, { room: 'Old launch' })).error, /Only the main agent/);
  assert.ok(store.get('room', idle.id));

  assert.equal((await run(desk, main, { room: 'old launch' })).data.deleted, true);
  assert.ok(!store.get('room', idle.id));

  const first = (await run(desk, main, { room: 'Big Room' })).data;
  assert.equal(first.deleted, false); assert.equal(first.inUse, true); assert.match(first.note, /Tell the person/);
  assert.ok(store.get('room', busy.id), 'a chat in use is not deleted on the first call');
  assert.equal((await run(desk, main, { room: 'Big Room', confirmInUse: true })).data.deleted, true);
  assert.ok(!store.get('room', busy.id));
});

test('a room just made, with only its joined notes, is not in use', () => {
  const { desk, dara } = setup();
  const room = desk.rooms.create('Fresh', [dara.id]);
  assert.equal(desk.rooms.deleteInfo(room.id).inUse, false);
  assert.equal(desk.rooms.deleteInfo(room.id).messages, 0);
});

test('two chats with the same name: Rex Agent must use the id', async () => {
  const { desk, dara } = setup();
  const main = { role: 'coordinator', runId: 'main-chat' };
  const one = desk.rooms.create('Standup', [dara.id]); desk.rooms.create('Standup', [dara.id]);
  assert.match((await run(desk, main, { room: 'Standup' })).error, /2 group chats are named "Standup"/);
  assert.equal((await run(desk, main, { room: one.id })).data.deleted, true);
});
