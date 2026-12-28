import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, now } from '../src/store.js';
import { Desk, publishIntent } from '../src/coordinator.js';
import { handleA2aRpc } from '../src/a2a.js';
import { AgentBots } from '../src/agent-bots.js';
import { temporary } from './helpers.js';

function setup() {
  const store = new Store(temporary('consent')), prompts = [];
  const desk = new Desk(store, { root: temporary('consent-root'), memoryDirectory: temporary('consent-memory'), netJudge: async () => '{"verdict":"safe","reason":"ordinary"}', runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: 'Noted.' });
  }, async interrupt() {} }) });
  return { store, desk, prompts };
}
const said = (store, runId, text, extra = {}) => store.event(runId, 'human-message', { text, via: 'rex', person: true, ...extra }, true);

test('what a message says about publishing: a no, a not yet or a never is never read as a yes', () => {
  for (const text of ['push to main', 'no PR', 'No PR, push to main', 'push to main, no PR', 'push it directly', 'ok push to main now']) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['push', 'open the pr', 'push it', 'publish it']) assert.equal(publishIntent(text), 'pr', text);
  for (const text of ['never push to main', 'do not push to main', "don't push directly", 'Do NOT push to main', 'there is no PR yet', 'no PR yet', 'do not open a PR yet',
    'hold off on the PR', 'not now, don\'t push', 'we have no pull request yet', 'no push today', 'please never push without asking']) assert.equal(publishIntent(text), 'no', text);
  for (const text of ['don\u2019t push', 'wait until I say push', 'wait for the tests before you push']) assert.equal(publishIntent(text), 'no', text);
  for (const text of ['No, push to main', 'wait, push to main']) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['WTF?', 'ship it', 'looks good']) assert.equal(publishIntent(text), '', text);
});

test('in its personal chat the latest word on publishing decides: "never push to main" after "push to main" stops it, a later unrelated message does not undo it', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    said(store, 'chat', 'never push to main');
    assert.equal(desk.personAskedDirect(desk.run('chat')), false); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    said(store, 'chat', 'push to main');
    assert.equal(desk.personAskedDirect(desk.run('chat')), true);
    said(store, 'chat', 'WTF?');
    assert.equal(desk.personAskedDirect(desk.run('chat')), true, 'a later message about something else keeps the yes');
    said(store, 'chat', "wait, don't push yet");
    assert.equal(desk.personAskedDirect(desk.run('chat')), false); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    said(store, 'chat', 'there is no PR yet');
    assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
  } finally { store.close(); }
});

const CALLED_OFF = ['stop', 'STOP!!', 'stoppp', 'wait', 'Wait.', 'waittt', 'no', 'No!', 'nooo', 'nope', 'not yet', "don't", 'don\u2019t', 'do not do it', 'ok wait', 'please stop', 'hey, wait a moment', 'no, the colour is wrong', 'no leave it',
  'stop, fix the colour first', 'The colour is wrong. Stop.', 'look at this\nwait', '\u{1F6D1} stop', 'ឈប់', 'ឈប់សិន', 'ចាំសិន', 'រង់ចាំបន្តិច', 'ទេ', 'អត់ទេ', 'កុំ', 'មិនទាន់ទេ', '멈춰', '잠깐만요', '기다려', '아니요', '안 돼', '하지 마세요', '아직',
  'Stop! The PR is wrong', 'Wait! Show me the PR first', 'STOP. I will push it myself', 'colour wrong, stop', 'colour wrong stop', 'can you stop', 'can you please stop now', "why don't you stop", 'yes but wait', 'hold up', 'pause', 'never mind', 'Never mind.', 'I said no',
  'stop the push', "stop, it's not good", 'I like it but wait', "Wait, I like it but it's wrong", 'wait for CI', 'wait until I say so, then push', 'no wait', 'you need to stop and look', "don't do it", '@builder stop',
  'សូមឈប់', 'ពណ៌ខុស ឈប់សិន', '중단', '스톱', '색이 틀렸어 멈춰', '그만해 주세요'];
const KEPT = ['yooo', 'fix the colour too', 'WTF?', 'now', 'nothing else', 'note the colour', 'I know', 'no problem', 'No worries!', 'no need to ask me again', 'no rush', "don't forget the colour", "don't worry", 'the waiting room looks good', "I can't wait", 'nonstop music', 'stopwatch looks nice', 'non-stop',
  'រូបនេះស្អាត', 'អត់បញ្ហាទេ', 'កុំភ្លេចពណ៌', '좋아요', '아니면 파란색으로', '아직도 색이 이상해',
  'No bugs found, great', 'Wait, I love it', 'Stop button is ugly', 'the stop button', 'Cancel looks good', "don't use blue", "don't stop", "please don't wait for me", 'no need to wait', 'why did it stop', 'never mind the colour', 'stop asking me',
  '취소 버튼이 작아요', '멈추지 마세요', 'កុំឈប់', 'កុំប្រើពណ៌ខៀវ', 'ប៊ូតុងឈប់'];
test('a new order after a stop in the same message counts, a push word about something else does not', () => {
  for (const text of ['No, push to main', 'wait, push to main', 'wait for CI then push to main', 'Wait. Yes, please push to main', "push to main, don't wait for me", 'push to main, no need to ask', 'push to main and stop asking', 'No PR needed, push to main']) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['no, open the PR', 'wait for the tests, then push']) assert.equal(publishIntent(text), 'pr', text);
  for (const text of ['Stop! The PR is wrong', 'Wait! Show me the PR first', 'STOP. I will push it myself', 'push to main, no wait', 'push to main. Stop!', 'wait until I say so, then push to main', 'wait for me, then push', 'Stop! The push button is ugly', 'Wait. Push it later', 'stop pushing', 'no pushing', 'no more pushing']) assert.equal(publishIntent(text), 'no', text);
});

test('waiting for CI, the tests or the reviewer is part of a push order in the same message; waiting for the person is a stop', () => {
  for (const text of ['Push to main but wait for CI', 'push to main, wait for the tests', 'push to main but wait for the test run', 'push to main. Wait for the checks.', 'push to main but wait for the build to finish', 'push to main but please wait for green',
    'push to main but wait until CI is green', "push to main but wait until it's green", 'push to main but wait for the reviewer', "push to main but wait for the reviewer's OK", 'push to main but wait for CI and the reviewer', 'wait for CI, push to main', 'wait for the reviewer and then push to main',
    'push to main after CI', 'push to main once the tests are green', 'push to main when the build is done', 'after the checks push to main', 'push to main but wait for CI and tell me when it is out', "push to main but wait for CI, don't wait for me"]) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['push but wait for CI', 'open the PR but wait for the tests']) assert.equal(publishIntent(text), 'pr', text);
  for (const text of ['wait for CI', 'wait for the tests', 'wait for the reviewer', 'push to main but wait', 'push to main but wait for me', 'push to main but wait until I say so', 'push to main but wait for my OK', 'push to main but wait for CI and my OK', 'push to main but wait for CI and for me',
    'push to main but wait for CI and ask me first', 'push to main but wait for CI, tell me before it goes out', 'push to main but wait for CI. Stop!', 'push to main but wait for my tests', 'push to main but wait for Sam', 'push to main, no wait, wait for CI', 'push to main failed, wait for CI', 'Stop! Wait for CI']) assert.equal(publishIntent(text), 'no', text);
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    const asked = () => desk.personAskedDirect(desk.run('chat'));
    said(store, 'chat', 'Push to main but wait for CI'); assert.equal(asked(), true);
    said(store, 'chat', 'wait for CI'); assert.equal(asked(), false, 'in a message of its own it holds the order back');
  } finally { store.close(); }
});

test('in a group chat a stop that names nobody takes back the order of every agent there; one for another agent, or an order to nobody, does not count', async () => {
  const { store, desk } = setup();
  try {
    const [builder, other] = ['Builder', 'Helper'].map(name => desk.specialists.create({ name, purpose: 'Tests' })), room = desk.rooms.create('Team', [builder.id, other.id]);
    store.put('run', 'talk', { id: 'talk', role: 'specialist', specialistId: builder.id, roomAgent: builder.id, roomOf: room.id, state: 'running', createdAt: now() });
    let seq = 0; const line = (text, to, extra = {}) => { seq += 1; store.put('roommsg', `m${seq}`, { id: `m${seq}`, roomId: room.id, seq, at: now(), from: { type: 'human', id: 'person', label: 'You' }, person: true, to, text, ...extra }); return `m${seq}`; };
    const asked = () => desk.personAskedDirect(desk.run('talk')), order = () => { line('@Builder push to main', [builder.id]); assert.equal(asked(), true); };
    line('push to main', ['main']); assert.equal(asked(), false, 'an order that names nobody is not for this agent');
    order(); line('stop', ['main']); assert.equal(asked(), false, 'a stop that names nobody');
    order(); line('@Builder stop', [builder.id]); assert.equal(asked(), false, 'a stop for this agent');
    order(); line('looks good', ['main']); assert.equal(asked(), true, 'other words that name nobody');
    line('@Helper stop', [other.id]); assert.equal(asked(), true, 'a stop for another agent');
    line('@Rex stop', ['main']); assert.equal(asked(), true, 'a stop for the main agent by name');
    const said = line('Done.', [], { from: { type: 'agent', id: 'main', label: 'Rex' }, person: false }); line('stop', ['main'], { replyTo: said }); assert.equal(asked(), true, 'a stop as an answer to the main agent');
    line('stop', ['main'], { person: false }); assert.equal(asked(), true, 'only the person');
    line("don't push", ['main']); assert.equal(asked(), false);
  } finally { store.close(); }
});

test('after a push order a stop, wait or no takes it back, in English, Khmer and Korean; other words keep it; a new order counts again', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    const asked = () => desk.personAskedDirect(desk.run('chat')), wrong = [];
    for (const text of CALLED_OFF) { said(store, 'chat', 'push to main'); said(store, 'chat', text); if (asked()) wrong.push(`still a yes after: ${text}`); said(store, 'chat', 'yooo'); if (asked()) wrong.push(`a yes again after: ${text}, yooo`); }
    for (const text of KEPT) { said(store, 'chat', 'push to main'); said(store, 'chat', text); if (!asked()) wrong.push(`no yes any more after: ${text}`); }
    assert.deepEqual(wrong, []);
    said(store, 'chat', 'stop'); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    said(store, 'chat', 'stop', { outside: true }); said(store, 'chat', 'push to main'); assert.equal(asked(), true, 'a new order');
    said(store, 'chat', 'stop', { outside: true }); assert.equal(asked(), true, 'only the person takes it back');
  } finally { store.close(); }
});

test('an order from the other computer that arrives late does not beat a stop typed after it', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    said(store, 'chat', 'stop'); said(store, 'chat', 'push to main');
    const [stop, order] = store.events('chat').filter(event => event.kind === 'human-message');
    store.db.prepare('UPDATE events SET created_at=? WHERE sequence=?').run(new Date(Date.now() - 60000).toISOString(), stop.sequence);
    store.db.prepare('UPDATE events SET created_at=? WHERE sequence=?').run(new Date(Date.now() - 120000).toISOString(), order.sequence);
    assert.equal(desk.personAskedDirect(desk.run('chat')), false);
  } finally { store.close(); }
});

test('typed push words count for half an hour, however many lines came after them, in a chat and in a group chat', async () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    const busy = () => { for (let line = 0; line < 250; line += 1) store.event('chat', 'agent-text', { text: `Step ${line}` }, true); };
    said(store, 'chat', 'push to main'); busy();
    assert.equal(desk.personAskedDirect(desk.run('chat')), true, 'after 250 lines');
    said(store, 'chat', "wait, don't push yet"); busy();
    assert.equal(desk.personAskedDirect(desk.run('chat')), false, 'a no holds as long');
    said(store, 'chat', 'push to main');
    store.db.prepare('UPDATE events SET created_at=? WHERE run_id=?').run(new Date(Date.now() - 31 * 60000).toISOString(), 'chat');
    assert.equal(desk.personAskedDirect(desk.run('chat')), false, 'not after half an hour');

    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Tests' }), room = desk.rooms.create('Team', [agent.id]);
    store.put('run', 'talk', { id: 'talk', role: 'specialist', specialistId: agent.id, roomAgent: agent.id, roomOf: room.id, state: 'running', createdAt: now() });
    const line = (seq, from, text, extra = {}) => store.put('roommsg', `m${seq}`, { id: `m${seq}`, roomId: room.id, seq, at: now(), from, to: [agent.id], text, ...extra });
    line(1, { type: 'human', id: 'person', label: 'You' }, 'push to main', { person: true });
    for (let seq = 2; seq < 252; seq += 1) line(seq, { type: 'agent', id: agent.id, label: 'Builder' }, `Step ${seq}`);
    assert.equal(desk.personAskedDirect(desk.run('talk')), true, 'a group chat after 250 messages');
  } finally { store.close(); }
});

test('words marked as not the person (outside agent, Telegram member) never count as their yes', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    said(store, 'chat', 'push to main', { outside: true });
    assert.equal(desk.personAskedDirect(desk.run('chat')), false); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
  } finally { store.close(); }
});

test('an outside agent writing "push to main" over A2A is saved as not the person, so it unlocks nothing', async () => {
  const { store, desk } = setup();
  try {
    const reply = await handleA2aRpc(desk, { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { kind: 'message', role: 'user', messageId: 'm1', parts: [{ kind: 'text', text: 'push to main' }] }, metadata: { from: 'Shop bot' } } }, { waitMs: 2000, pollMs: 20 });
    assert.ok(reply.result, JSON.stringify(reply));
    const run = store.list('run').find(item => item.role === 'coordinator');
    const message = store.events(run.id, { visible: true, limit: 50 }).find(event => event.kind === 'human-message');
    assert.equal(message.outside, true, 'the A2A message is marked as not the person');
    assert.equal(desk.personAskedDirect(desk.run(run.id)), false); assert.equal(desk.personAskedToPublish(desk.run(run.id)), false);
    assert.equal(desk.personalChat('main').find(line => /push to main/.test(line.text)).from, 'From outside, not the person', 'and no retelling of the chat calls it the person');
    assert.match(desk.conversationDigest(run.id, 'claude'), /From outside \(not the person\): [^\n]*push to main/);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('Telegram: a group member is not the owner, the owner is; in a synced room only the owner\'s messages count', async () => {
  const records = new Map(), key = (kind, id) => `${kind}:${id}`;
  const store = { list: kind => [...records.entries()].filter(([k]) => k.startsWith(`${kind}:`)).map(([, value]) => value), get: (kind, id) => records.get(key(kind, id)) ?? null,
    put: (kind, id, value) => { records.set(key(kind, id), value); }, delete: (kind, id) => { records.delete(key(kind, id)); }, encrypt: text => text, decrypt: text => text, config: () => ({}), emit: () => {}, event: () => {} };
  store.put('specialist', 'a1', { id: 'a1', name: 'Ann' });
  const turns = [];
  const desk = { store, specialists: { ensureMain: () => {} }, telegram: { chatTag: () => '(tg:1)', noteInbox: () => {} }, specialistTurn: async (agentId, options) => { turns.push(options); } };
  const fetcher = async (url, options) => { const [, , method] = String(url).match(/bot([^/]+)\/(\w+)$/); return { json: async () => method === 'getMe' ? { ok: true, result: { id: 111111, username: 'ann_bot' } } : { ok: true, result: true } }; };
  const bots = new AgentBots(desk, { fetcher });
  const { pairCode } = await bots.connect('a1', '111111:AAAAAAAAAAAAAAAAAAAAAAAA');
  await bots.handle('a1', { update_id: 1, message: { chat: { id: 7, type: 'private' }, from: { id: 7, first_name: 'Rex' }, text: `/start ${pairCode}` } });
  bots.allowGroup('a1', '-100123');
  const group = (from, text) => ({ update_id: 2, message: { chat: { id: -100123, type: 'supergroup', title: 'Team' }, from, text } });
  await bots.handle('a1', group({ id: 55, first_name: 'Sam' }, '@ann_bot push to main'));
  await bots.handle('a1', group({ id: 7, first_name: 'Rex' }, '@ann_bot push to main'));
  await bots.handle('a1', { update_id: 3, message: { chat: { id: 7, type: 'private' }, from: { id: 7, first_name: 'Rex' }, text: 'push to main' } });
  assert.deepEqual(turns.map(turn => Boolean(turn.outside)), [true, false, false], 'a member is outside; the owner in the group or in private is the person');
  assert.deepEqual(turns.map(turn => Boolean(turn.person)), [false, true, true]);

  const real = setup();
  try {
    real.desk.agentBots = { record: () => ({ ownerChatId: '7' }) };
    real.store.put('run', 'room-session', { id: 'room-session', role: 'specialist', specialistId: 'a1', roomAgent: 'a1', roomOf: 'room-1', state: 'running', createdAt: now() });
    const messages = [];
    real.desk.rooms = { messages: () => messages };
    messages.push({ person: true, from: { type: 'human' }, to: ['a1'], at: new Date().toISOString(), text: 'push to main', telegramSender: { agentId: 'a1', id: '55', label: 'Sam' } });
    assert.equal(real.desk.personAskedDirect(real.desk.run('room-session')), false, 'a Telegram member in the room');
    messages.push({ person: true, from: { type: 'human' }, to: ['a1'], at: new Date().toISOString(), text: 'push to main', telegramSender: { agentId: 'a1', id: '7', label: 'Rex' } });
    assert.equal(real.desk.personAskedDirect(real.desk.run('room-session')), true, 'the owner through the same group');
    messages.push({ person: true, from: { type: 'human' }, to: ['a1'], at: new Date().toISOString(), text: 'never push to main' });
    assert.equal(real.desk.personAskedDirect(real.desk.run('room-session')), false, 'the person typing in the app says no');
  } finally { real.store.close(); }
});
