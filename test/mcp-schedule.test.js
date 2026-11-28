import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
function setup() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const store = new Store(temporary('mcpsched')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  const mine = desk.specialists.create({ name: 'Desky', projectSlug: 'shop' }), other = desk.specialists.create({ name: 'Other', projectSlug: 'shop' });
  store.put('run', 'run-mine', { id: 'run-mine', specialistId: mine.id, role: 'specialist', status: 'running' });
  return { store, desk, mine, other };
}
async function connect(desk, scope) {
  const server = createMcp(desk, scope), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  const call = async args => { const answer = await client.callTool({ name: 'desk_schedule', arguments: args }); const text = answer.content?.[0]?.text || ''; return { error: answer.isError === true, text, data: (() => { try { return JSON.parse(text); } catch { return null; } })() }; };
  return { client, call };
}

test('an agent schedules its own lasting job from a chat request, lists, pauses, resumes and removes it', async () => {
  const { store, desk, mine } = setup();
  const { client, call } = await connect(desk, { role: 'specialist', runId: 'run-mine' });
  const tools = (await client.listTools()).tools.map(item => item.name);
  assert.ok(tools.includes('desk_schedule'), 'loaded directly, so agents that cannot use desk_find still have it');

  const added = await call({ action: 'add', text: 'Send the LBC update alert to LBC_BG_Content with desk_text_person.', time: '09:00', repeat: 'weekdays' });
  assert.equal(added.error, false, added.text);
  assert.equal(added.data.scheduled, true);
  const saved = store.get('schedmsg', added.data.id);
  assert.equal(saved.agentId, mine.id, 'saved in the store, so it survives a restart');
  assert.equal(saved.repeat, 'weekdays');

  const listed = await call({ action: 'list' });
  assert.deepEqual(listed.data.schedules.map(item => item.id), [added.data.id]);

  assert.equal((await call({ action: 'pause', id: added.data.id })).data.on, false);
  assert.equal((await call({ action: 'resume', id: added.data.id })).data.on, true);
  assert.equal((await call({ action: 'remove', id: added.data.id })).data.removed, true);
  assert.equal(store.get('schedmsg', added.data.id), undefined);
  await client.close();
});

test('an agent cannot touch another agent\'s schedule, and bad input is refused plainly', async () => {
  const { desk, other } = setup();
  const theirs = desk.schedules.create(other.id, { text: 'Their job', time: '10:00', repeat: 'daily' });
  const { client, call } = await connect(desk, { role: 'specialist', runId: 'run-mine' });
  assert.equal((await call({ action: 'remove', id: theirs.id })).error, true, 'another agent\'s id is not found');
  assert.ok(desk.store.get('schedmsg', theirs.id), 'theirs is kept');
  assert.equal((await call({ action: 'list', agent: 'Other' })).error, true, 'only the main agent may name another agent');
  assert.match((await call({ action: 'add', text: 'x', time: '5pm', repeat: 'daily' })).text, /Pick a time/);
  assert.match((await call({ action: 'add', time: '17:00', repeat: 'daily' })).text, /Write the message/);
  await client.close();
});

test('the main agent can schedule for a named agent', async () => {
  const { desk, other } = setup();
  const { client, call } = await connect(desk, { role: 'coordinator' });
  const added = await call({ action: 'add', agent: 'Other', text: 'Daily check', time: '17:00', repeat: 'daily' });
  assert.equal(added.error, false, added.text);
  assert.equal(desk.store.get('schedmsg', added.data.id).agentId, other.id);
  await client.close();
});
