import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp, DEFERRED_TOOLS } from '../src/mcp.js';

// L191: Rex Agent, or a manager agent, removes an agent when the person asks, the same way as Remove on its card.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
function setup() {
  const store = new Store(temporary('remove')), desk = new Desk(store, { root: temporary('remove-root'), memoryDirectory: temporary('remove-memory') });
  const make = (name, projectSlug, extra = {}) => { const agent = desk.specialists.create({ name, purpose: `${name} test agent` }); store.put('specialist', agent.id, { ...store.get('specialist', agent.id), projectSlug, ...extra }); return store.get('specialist', agent.id); };
  return { store, desk, make };
}
// Calls the tool as the agent whose chat run is runId.
async function call(desk, scope, args) {
  const server = createMcp(desk, scope), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  try { return await client.callTool({ name: 'desk_run', arguments: { use: 'desk_remove_agent', input: args } }); } finally { await client.close(); }
}
const text = answer => answer.content.map(item => item.text).join('\n');
const chatOf = (store, agent) => { const id = `chat-${agent.id}`; store.put('run', id, { id, role: 'specialist', specialistId: agent.id, state: 'done', createdAt: now() }); return id; };

test('Rex Agent removes an agent: its soul and memory are saved first, the card is gone, past runs stay, and its chat says so in one line', async () => {
  const { store, desk, make } = setup();
  try {
    const helper = make('Helper', 'shop');
    desk.notes.put(helper.id, 'soul', '# Helper\nI help.'); desk.notes.put(helper.id, 'memory', '- Remember the cart bug.');
    store.put('run', 'old-run', { id: 'old-run', role: 'worker', specialistId: helper.id, state: 'done', createdAt: now() });
    store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, state: 'done', createdAt: now() });
    const answer = await call(desk, { role: 'coordinator', runId: 'main-chat' }, { agent: 'Helper' });
    assert.notEqual(answer.isError, true, text(answer));
    const result = JSON.parse(text(answer));
    assert.equal(result.removed, true);
    assert.match(readFileSync(path.join(result.exported, 'SOUL.md'), 'utf8'), /I help/);
    assert.match(readFileSync(path.join(result.exported, 'MEMORY.md'), 'utf8'), /cart bug/);
    assert.ok(result.exported.startsWith(path.join(store.directory, 'exports')), 'saved in the exports folder of the data folder');
    assert.ok(!desk.specialists.list().some(item => item.id === helper.id), 'the card is gone from the team');
    assert.ok(store.get('run', 'old-run'), 'past runs stay');
    const note = store.events('main-chat', { visible: true }).find(event => event.kind === 'message');
    assert.match(note.text, /Rex Agent removed Helper; its soul and memory are saved in /);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a manager removes an agent of its own project; outside it, a plain agent, itself, Rex Agent or a busy agent are refused', async () => {
  const { store, desk, make } = setup();
  try {
    const boss = make('Boss', 'shop', { manager: true }), qa = make('QA', 'shop'), other = make('Orbit Dev', 'orbit'), plain = make('Plain', 'shop'), busy = make('Busy', 'shop');
    const bossChat = chatOf(store, boss), plainChat = chatOf(store, plain);
    const refused = async (scope, args, pattern) => { const answer = await call(desk, scope, args); assert.equal(answer.isError, true, `${args.agent} should be refused`); assert.match(text(answer), pattern); };
    await refused({ role: 'specialist', runId: bossChat }, { agent: 'Orbit Dev' }, /not on shop\. A manager removes only agents of its own project/);
    await refused({ role: 'specialist', runId: plainChat }, { agent: 'QA' }, /Only Rex Agent or a manager agent can remove an agent/);
    await refused({ role: 'specialist', runId: bossChat }, { agent: 'Boss' }, /cannot remove itself/);
    await refused({ role: 'specialist', runId: bossChat }, { agent: 'main' }, /Rex Agent cannot be removed/);
    store.put('run', 'busy-run', { id: 'busy-run', role: 'specialist', specialistId: busy.id, state: 'running', createdAt: now() });
    await refused({ role: 'specialist', runId: bossChat }, { agent: 'Busy' }, /working right now\. Stop it first/);
    await refused({ role: 'worker', runId: '' }, { agent: 'QA' }, /Only Rex Agent or a manager agent/);
    assert.ok(desk.specialists.list().some(item => item.id === other.id) && desk.specialists.list().some(item => item.id === busy.id), 'nothing refused was removed');
    // A manager may not skip the export: the soul and memory are never deleted with no copy on a manager's word.
    await refused({ role: 'specialist', runId: bossChat }, { agent: 'QA', exportFirst: false }, /Only Rex Agent can remove an agent without saving its soul and memory first/);
    assert.ok(desk.specialists.list().some(item => item.id === qa.id), 'QA is still there');
    const answer = await call(desk, { role: 'specialist', runId: bossChat }, { agent: '@' + qa.slug });
    assert.notEqual(answer.isError, true, text(answer));
    assert.ok(JSON.parse(text(answer)).exported, 'the export was saved');
    assert.ok(!desk.specialists.list().some(item => item.id === qa.id), 'the manager removed QA');
    assert.match(store.events(bossChat, { visible: true }).find(event => event.kind === 'message').text, /Boss removed QA; its soul and memory are saved in /);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a manager\'s task run (it reads tracker text) can never remove an agent, with or without the export', async () => {
  const { store, desk, make } = setup();
  try {
    const boss = make('Boss', 'shop', { manager: true }), qa = make('QA', 'shop');
    // A real task run of the manager: stored with the manager's id, worker role and a task, as Rex Desk stores one.
    store.put('task', 'task-1', { id: 'task-1', title: 'Tracker issue', active: true });
    store.put('run', 'task-run', { id: 'task-run', role: 'worker', taskId: 'task-1', specialistId: boss.id, state: 'running', createdAt: now() });
    for (const args of [{ agent: 'QA' }, { agent: 'QA', exportFirst: false }]) {
      const answer = await call(desk, { role: 'worker', runId: 'task-run' }, args);
      assert.equal(answer.isError, true, JSON.stringify(args)); assert.match(text(answer), /A task run cannot remove agents/);
    }
    // Its team session (reports from other agents land there) cannot either.
    store.put('run', 'team', { id: 'team', role: 'specialist', specialistId: boss.id, roomAgent: boss.id, teamOf: boss.id, state: 'done', createdAt: now() });
    assert.match(text(await call(desk, { role: 'specialist', runId: 'team' }, { agent: 'QA' })), /not from a team session/);
    assert.ok(desk.specialists.list().some(item => item.id === qa.id), 'nothing was removed');
    assert.equal(store.list('run').filter(run => run.specialistId === qa.id).length, 0);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('Rex Agent may remove an agent without the export when the person asks for that', async () => {
  const { store, desk, make } = setup();
  try {
    const temp = make('Temp', 'shop');
    store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, state: 'done', createdAt: now() });
    const answer = await call(desk, { role: 'coordinator', runId: 'main-chat' }, { agent: 'Temp', exportFirst: false });
    assert.notEqual(answer.isError, true, text(answer));
    assert.equal(JSON.parse(text(answer)).exported, '');
    assert.ok(!desk.specialists.list().some(item => item.id === temp.id));
    assert.match(store.events('main-chat', { visible: true }).find(event => event.kind === 'message').text, /Rex Agent removed Temp, with no export\./);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('desk_find finds it as "remove agent", and it says to use it only when the person asks', async () => {
  const { store, desk } = setup();
  try {
    assert.ok(DEFERRED_TOOLS.has('desk_remove_agent'));
    const server = createMcp(desk, { role: 'coordinator', runId: '' }), client = new Client({ name: 'test', version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(there), client.connect(here)]);
    const found = JSON.parse(text(await client.callTool({ name: 'desk_find', arguments: { query: 'remove agent', kind: 'tool' } }))).found;
    await client.close();
    const tool = found.find(item => item.use === 'desk_remove_agent');
    assert.ok(tool, JSON.stringify(found.map(item => item.use)));
    assert.match(tool.description, /only when the person asks you to \(never on your own idea\)/);
  } finally { await desk.shutdown?.(); store.close(); }
});
