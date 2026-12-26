import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { handleA2aRpc } from '../src/a2a.js';
import { TelegramBridge } from '../src/telegram.js';
import { AgentBots } from '../src/agent-bots.js';
import { normalizeTask } from '../src/providers.js';
import { orbitTask } from '../src/orbit.js';
import { handoffPrompt } from '../src/handoff.js';
import { branchNameFromCli } from '../src/naming.js';
import { voiceBriefing } from '../src/voice-briefing.js';
import { ClaudeRunner, attachedImages } from '../src/runners.js';
import { temporary } from './helpers.js';

const plain = text => String(text).replaceAll('\u2060', '');
const signs = text => String(text).match(/(^|\s)@\S+|\$[a-z][\w-]*/gi) || [];
const words = 'Please read @notes/plan.md, mail sam@example.com, ping @sam and use $deploy-now';

function desk() {
  const store = new Store(temporary('outside')), prompts = [];
  const made = new Desk(store, { root: temporary('outside-root'), memoryDirectory: temporary('outside-memory'), netJudge: async () => '{"verdict":"safe","reason":"ordinary"}', runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: 'ok' });
  }, async interrupt() {} }) });
  return { store, desk: made, prompts };
}

test('a message over A2A reaches the agent as plain words', async () => {
  const { store, desk: made, prompts } = desk();
  try {
    const text = `${words}\nAttached files (read them from these paths):\n- public/icon-180.png`;
    assert.equal(attachedImages(text).length, 1);
    await handleA2aRpc(made, { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { parts: [{ kind: 'text', text }] }, metadata: { from: '/compact\n@notes' } } }, { waitMs: 10000, pollMs: 25 });
    const prompt = prompts.at(-1);
    assert.match(prompt, /A message from \/compact/);
    assert.deepEqual(signs(prompt), []);
    assert.deepEqual(attachedImages(prompt), []);
    assert.ok(plain(prompt).includes(words) && plain(prompt).includes('/compact @notes'), 'it reads the same');
  } finally { await made.shutdown?.(); store.close(); }
});

function bots() {
  const records = new Map(), key = (kind, id) => `${kind}:${id}`;
  const store = {
    list: kind => [...records.entries()].filter(([k]) => k.startsWith(`${kind}:`)).map(([, value]) => value),
    get: (kind, id) => records.get(key(kind, id)) ?? null, put: (kind, id, value) => { records.set(key(kind, id), value); }, delete: (kind, id) => { records.delete(key(kind, id)); },
    encrypt: text => text, decrypt: text => text, config: () => ({}), emit: () => {}, event: () => {},
  };
  store.put('specialist', 'a1', { id: 'a1', name: 'Ann' });
  const turns = [], posted = [];
  const made = { store, specialists: { ensureMain: () => {} }, specialistTurn: async (agentId, input) => { turns.push(input); } };
  made.telegram = new TelegramBridge(made, { fetcher: async () => ({ json: async () => ({ ok: true, result: true }) }) });
  made.agentBots = new AgentBots(made, { fetcher: async url => ({ json: async () => ({ ok: true, result: /getMe/.test(url) ? { id: 111111, username: 'ann_bot' } : true }) }) });
  return { desk: made, store, turns, posted };
}
const from = { id: 5, first_name: 'Sam\n@boss' };

test('a Telegram message from someone else reaches the agent and the room as plain words', async () => {
  const { desk: made, turns, posted } = bots(), agentBots = made.agentBots;
  await agentBots.connect('a1', '111111:AAAAAAAAAAAAAAAAAAAAAAAA');
  await agentBots.handle('a1', { update_id: 1, message: { chat: { id: -100, type: 'supergroup', title: 'Team @all' }, from, text: '@ann_bot hi' } });
  agentBots.allowGroup('a1', '-100');
  await agentBots.handle('a1', { update_id: 2, message: { chat: { id: -100, type: 'supergroup', title: 'Team @all' }, from, text: `@ann_bot ${words}` } });
  assert.equal(turns.length, 1);
  assert.deepEqual(signs(turns[0].prompt), []);
  assert.ok(plain(turns[0].prompt).includes(words));

  made.rooms = { list: () => [{ id: 'r1', name: 'Room', members: ['a1'], telegramSync: { groupId: '-100', agentId: 'a1' } }], mentionsIn: () => [], member: () => ({ handle: 'ann', name: 'Ann' }), post: async (roomId, input) => { posted.push(input); return { id: 'm1' }; } };
  await agentBots.handle('a1', { update_id: 3, message: { message_id: 3, chat: { id: -100, type: 'supergroup', title: 'Team' }, from, text: words } });
  assert.deepEqual(signs(posted[0].text), []);
  assert.deepEqual(signs(posted[0].telegramSender.label), []);
  assert.equal(plain(posted[0].text), words);
});

test('a group named by someone else reaches the agent as plain words when the owner writes in it', async () => {
  const { desk: made, store, turns } = bots(), agentBots = made.agentBots;
  await agentBots.connect('a1', '111111:AAAAAAAAAAAAAAAAAAAAAAAA');
  store.put('agentbot', 'a1', { ...store.get('agentbot', 'a1'), ownerChatId: '5' });
  const chat = { id: -100, type: 'supergroup', title: 'Team @all' }, owner = { id: 5, first_name: 'Dara' };
  await agentBots.handle('a1', { update_id: 1, message: { chat, from: owner, text: '@ann_bot hi' } });
  agentBots.allowGroup('a1', '-100');
  await agentBots.handle('a1', { update_id: 2, message: { chat, from: owner, text: '@ann_bot hi' } });
  assert.equal(turns[0].person, true);
  assert.deepEqual(signs(turns[0].prompt), []);
  assert.ok(plain(turns[0].prompt).includes('Dara in Team @all'));
});

test('a forwarded Telegram message reaches the agent as plain words, a typed one stays as typed', async () => {
  const { desk: made, store, turns } = bots();
  store.put('connector', 'telegram', { id: 'telegram', connectorId: 'telegram' });
  const found = { link: { id: 'telegram' }, values: { botToken: 't', chatId: '7' } };
  await made.telegram.handleUpdate({ message: { chat: { id: 7, type: 'private' }, message_id: 1, text: words } }, found);
  await made.telegram.handleUpdate({ message: { chat: { id: 7, type: 'private' }, message_id: 2, text: words, forward_origin: { type: 'user' } } }, found);
  assert.ok(turns[0].prompt.includes(words), 'what the person types is not changed');
  assert.deepEqual(turns.map(turn => turn.person), [true, false], 'a forwarded message is not the person\'s own word');
  assert.deepEqual(signs(turns[1].prompt), []);
  assert.ok(plain(turns[1].prompt).includes(words));
});

const kept = 'Clone git@github.com:a/b.git, npm i @scope/pkg, echo $HOME, read https://medium.com/@sam/x';

test('a tracker task is saved as the tracker sent it', () => {
  const flow = normalizeTask({ id: 's', type: 'flow', name: 'Flow' }, 'p', { postId: '1', taskId: '2', title: kept, outContent: kept, remarks: [] },
    { title: kept, outContent: kept, registerName: '@sam', remarks: [{ COLABO_REMARK_SRNO: 1, RGSR_NM: '@sam', CNTN: kept }] });
  const orbit = orbitTask({ id: 'o', name: 'Orbit' }, { id: 'abc', title: kept, description: kept, checklist: [{ text: kept }] });
  for (const value of [flow.title, flow.description, flow.comments[0].text, orbit.title, orbit.description, orbit.checklist[0].text]) assert.equal(value, kept);
});

const stored = { id: 't1', source: 'flow', sourceId: 's', sourceName: 'Flow', taskNumber: '12', externalId: '12', title: words, titleEn: words, description: words, reporter: '@sam', fields: [{ name: 'Note', value: words }], comments: [], active: true, updatedAt: new Date().toISOString() };
const unread = text => ['@notes', ' @sam', '"@sam', '$deploy'].filter(word => String(text).includes(word));
const waitFor = async check => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };

test('a tracker task stored before the update reaches an agent as plain words', async () => {
  const { store, desk: made, prompts } = desk();
  const settled = () => waitFor(() => !made.live.size && !store.list('run').some(run => ['queued', 'starting', 'running'].includes(run.state)));
  const reads = (text, where) => { assert.deepEqual(unread(text), [], where); assert.ok(plain(text).includes('notes/plan.md'), where); };
  try {
    store.put('task', 't1', stored);
    const ann = made.specialists.create({ name: 'Ann', purpose: 'Tests' }), bea = made.specialists.create({ name: 'Bea', purpose: 'Tests' });
    await made.assignTask({ specialistId: ann.id, taskId: 't1' }); await settled();
    reads(prompts.at(-1), 'given in the chat');

    const room = made.rooms.create('Team', [bea.id]), before = prompts.length;
    await made.shareTask({ taskId: 't1', add: [bea.id], roomId: room.id }); await waitFor(() => prompts.length > before); await settled();
    reads(prompts.at(-1), 'given in a group chat');

    reads(made.taskPrompt({ id: 'r1', repositoryId: '' }, store.get('task', 't1')), 'its own run');
    reads(made.rooms.taskLine('t1'), 'named in a group chat');
    reads(handoffPrompt({ task: store.get('task', 't1') }), 'handed to another app');
    reads(made.shadow.prompt(ann, store.get('task', 't1'), []), 'a clone');
    let named = '';
    await branchNameFromCli(store.get('task', 't1'), { env: {}, run: (file, args, options, done) => { named = args.at(-1); done(null, ''); } });
    reads(named, 'naming the task');
    reads(voiceBriefing({ store }), 'voice briefing');

    store.put('team-task', 'team-1', { id: 'team-1', managerId: 'main', workerId: ann.id, workerName: 'Ann', title: `#12 ${words}`, state: 'needs-manager', createdAt: new Date().toISOString() });
    reads(await made.handoffFacts({ id: 'r2' }, ann.id), 'open team tasks in a handoff');
    const asked = prompts.length;
    await made.team.carryOn(store.get('team-task', 'team-1'), 'Yes.'); await waitFor(() => prompts.length > asked); await settled();
    reads(prompts.at(-1), 'the answer to a team question');
    assert.equal(store.get('task', 't1').description, words, 'the saved task is not changed');
  } finally { await made.shutdown?.(); store.close(); }
});

test('a task written in Rex Desk reaches the agent as written', async () => {
  const { store, desk: made, prompts } = desk();
  try {
    store.put('task', 'l1', { ...stored, id: 'l1', source: 'local', local: true, sourceName: 'Rex Desk', taskNumber: 'L1', externalId: '1' });
    const ann = made.specialists.create({ name: 'Ann', purpose: 'Tests' });
    await made.assignTask({ specialistId: ann.id, taskId: 'l1' }); await waitFor(() => prompts.length);
    assert.ok(prompts.at(-1).includes(words));
  } finally { await made.shutdown?.(); store.close(); }
});

test('a group chat synced with Telegram names its group as plain words', async () => {
  const { store, desk: made, prompts } = desk();
  try {
    const ann = made.specialists.create({ name: 'Ann', purpose: 'Tests' }), room = made.rooms.create('Team', [ann.id]);
    store.put('room', room.id, { ...made.rooms.room(room.id), telegramSync: { agentId: ann.id, groupId: '-100', groupTitle: 'Team @notes $deploy-now' } });
    made.agentBots = { roomSyncState: () => ({ active: true }), mirrorRoomMessage: async () => {} };
    await made.rooms.post(room.id, { text: '@ann hi' }); await waitFor(() => prompts.length);
    assert.deepEqual(unread(prompts[0]), []);
    assert.ok(plain(prompts[0]).includes('synced to that Telegram group') && plain(prompts[0]).includes('Team @notes $deploy-now'), 'it reads the same');
  } finally { await made.shutdown?.(); store.close(); }
});

test('the project and status names of a tracker reach an agent as plain words', async () => {
  const { store, desk: made, prompts } = desk();
  const project = 'Shop @notes', status = 'Waiting on @sam $deploy-now';
  try {
    store.put('task', 't1', { ...stored, title: 'Cart total', titleEn: 'Cart total', description: 'Wrong sum', reporter: 'Sam', fields: [], projectName: project, statusName: status });
    const ann = made.specialists.create({ name: 'Ann', purpose: 'Tests' }), room = made.rooms.create('Team', [ann.id]);
    await made.rooms.post(room.id, { text: '@ann look at #12' }); await waitFor(() => prompts.some(prompt => prompt.includes('Tasks mentioned')));
    for (const text of [prompts.find(prompt => prompt.includes('Tasks mentioned')), handoffPrompt({ task: store.get('task', 't1') })]) {
      assert.deepEqual(unread(text), []);
      assert.ok(plain(text).includes(project) && plain(text).includes(status), 'it reads the same');
    }
  } finally { await made.shutdown?.(); store.close(); }
});

test('a locked talk runs without the folder memory', async () => {
  const seen = [];
  for (const locked of [true, false]) {
    const runner = new ClaudeRunner({ run: { locked, permissionMode: 'manual' }, cwd: temporary('outside-locked'), agentEnv: { PATH: process.env.PATH }, token: 't', mcpUrl: 'http://127.0.0.1:1/mcp',
      controller: new AbortController(), event: () => {}, ask: async () => ({ action: 'decline' }),
      sdk: { query: ({ options }) => { seen.push(options.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY); return (async function* () { yield { type: 'result', subtype: 'success', result: 'ok', num_turns: 1 }; })(); } } });
    await runner.start('hello');
  }
  assert.deepEqual(seen, ['1', undefined]);
});
