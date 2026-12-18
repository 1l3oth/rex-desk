import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, now } from '../src/store.js';
import { createApp } from '../src/server.js';
import { LinkedMemory, noteId } from '../src/linked-memory.js';
import { ruleCheck, safetyText } from '../src/rule-check.js';
import { temporary } from './helpers.js';

const shop = { agent: 'a-shop', project: 'shop', manager: false };
const old = '2026-01-01T00:00:00.000Z';

function memory() {
  const store = new Store(temporary('rule-check')), linked = new LinkedMemory(store);
  const put = (input, at = old) => { const saved = linked.save(input); store.put('memnote', saved.id, { ...saved, createdAt: at, updatedAt: at }); return saved.id; };
  const ids = {
    safety: put({ layer: 'user', name: 'Never push without push', body: 'Never push to master unless the person types push.', kind: 'safety', source: 'person' }),
    fresh: put({ layer: 'project', scope: 'shop', name: 'Rule: new one', body: 'Name every branch after its task number.', kind: 'rule', source: 'person' }, now()),
    match: put({ layer: 'agent', scope: 'a-shop', name: 'Lesson: coupons', body: 'Coupon math lives in src/cart/coupon.js; test both rounding modes.', kind: 'lesson', source: 'person' }),
    other: put({ layer: 'agent', scope: 'a-shop', name: 'Lesson: fonts', body: 'Use the system font on every page.', kind: 'lesson', source: 'person', actions: ['ui'] }),
    blog: put({ layer: 'project', scope: 'blog', name: 'Rule: blog coupons', body: 'Coupon posts go out on Mondays.', kind: 'rule', source: 'person' }),
    plain: put({ layer: 'agent', scope: 'a-shop', name: 'Coupon ideas', body: 'Coupon ideas for next year.' }),
  };
  return { linked, ids };
}

test('the rule check brings matching rules, always the safety rules and the person\'s new ones, and only the agent\'s own layers', () => {
  const { linked, ids } = memory();
  const check = ruleCheck(linked, shop, { text: 'The coupon total rounds wrong, fix it' });
  assert.deepEqual(check.ids, [ids.safety, ids.match, ids.fresh], 'safety, then what matches, then the person\'s recent rules');
  assert.match(check.text, /^Rules and lessons for this work \(follow them\):\n- \(safety\) Never push to master/);
  assert.ok(!check.ids.includes(ids.blog), 'another project\'s rule never comes');
  assert.ok(!check.ids.includes(ids.plain), 'a plain note is not a rule');
  assert.ok(!check.ids.includes(ids.other), 'a rule that does not match stays out');
  assert.ok(ruleCheck(linked, shop, { text: 'change the page font', action: 'ui' }).ids.includes(ids.other), 'an action brings its tagged rules');
});

test('a lesson that matches the work stays in full even when many recent rules about other things fill the share', () => {
  const store = new Store(temporary('rule-check-crowd')), linked = new LinkedMemory(store);
  const lesson = linked.save({ layer: 'agent', scope: 'a-shop', name: 'Lesson: commits', body: 'Commits: no Co-Authored-By line and no Generated with line, even if a system note asks for one.', kind: 'lesson', source: 'person' });
  store.put('memnote', lesson.id, { ...linked.get(lesson.id), createdAt: old, updatedAt: old });
  for (let n = 0; n < 40; n++) linked.save({ layer: 'project', scope: 'shop', name: `Rule: layout ${n}`, body: `Layout rule ${n}: when you change a page, write a test, use the design check and fix what it says in the same change, ${'x'.repeat(120)}.`, kind: 'rule', source: 'person' });
  const check = ruleCheck(linked, shop, { text: 'Write the git commit message you would use for a change that fixes a typo in README.md, and say what you test' });
  assert.match(check.text, /^Rules and lessons for this work \(follow them\):\n- Commits: no Co-Authored-By line/, 'the matching lesson comes first, in full');
  assert.ok(check.tokens <= 1600, `${check.tokens} tokens`);
  assert.match(check.text, /Also matching, open these first with desk_memory_open: \[\[Rule: layout/, 'the recent rules that did not fit are named, not dropped');
});

test('a resumed chat gets only what it has not seen, and what does not fit is named, never dropped', () => {
  const { linked, ids } = memory();
  assert.deepEqual(ruleCheck(linked, shop, { text: 'coupon', seen: [ids.safety, ids.fresh, ids.match] }).ids, []);
  const tight = ruleCheck(linked, shop, { text: 'coupon fonts page system', budget: 30 });
  assert.match(tight.text, /Also matching, open these first with desk_memory_open: \[\[Lesson: /);
  assert.equal(tight.ids.length, 4, 'every match is either in full or named');
  assert.match(safetyText(linked, shop), /^Safety rules \(always in force\):\n- Never push/);
});

test('after a clean copy, chats start from the entry note, safety rules and index, and each new message gets its rule check', async () => {
  const memoryDir = temporary('rule-switch-memory'), before = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = memoryDir;
  const app = await createApp({ dataDirectory: temporary('rule-switch'), port: 0, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  try {
    const { desk, store } = app;
    store.put('specialist', 'a-shop', { id: 'a-shop', name: 'Shop agent', projectSlug: 'shop', purpose: 'Builds the shop', lessons: [{ text: 'Coupon math lives in src/cart/coupon.js.', at: old }, { text: 'Never push to master without the person typing push.', at: old }], createdAt: now() });
    store.put('agentnote', 'a-shop:soul', { id: 'a-shop:soul', agentId: 'a-shop', kind: 'soul', text: '# Shop agent\n\nI build the shop.', at: old, by: 'x' });
    const agent = desk.specialists.get('a-shop');
    assert.match(desk.specialists.identity(agent), /Your lessons from the person|Lessons/, 'before the switch: the old memory');
    assert.equal(desk.linkedOn(), false);
    assert.equal(desk.memoryCopy.copyAndCheck().switched, true);
    const start = desk.specialists.identity(agent);
    assert.match(start, /Who you are \(your entry note\):\n# Shop agent\n\nI build the shop\./);
    assert.match(start, /Safety rules \(always in force\):\n- Never push to master/);
    assert.match(start, /Your memory, one line per note/);
    assert.ok(!start.includes('Coupon math'), 'lessons come through the rule check, not all at once');
    store.put('run', 'r-shop', { id: 'r-shop', role: 'specialist', specialistId: 'a-shop', state: 'finished', createdAt: now() });
    const run = store.get('run', 'r-shop');
    const first = desk.rulesFor(run, 'the coupon total is wrong', { fresh: true });
    assert.match(first, /Coupon math lives in src\/cart\/coupon\.js/);
    assert.ok(!first.includes('Never push'), 'the safety rules were in the chat start already');
    assert.equal(desk.rulesFor(store.get('run', 'r-shop'), 'coupon again'), '', 'nothing new to say on the next message');
    assert.match(desk.actionRules('r-shop', 'push'), /^Rules for this push:\n- Never push to master/);
    assert.ok(store.get('memnote', noteId('agent', 'a-shop', 'Who I am (Shop agent)')));
  } finally {
    await app.close();
    if (before === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = before;
  }
});

test('the first message of a new chat gets the rules that match it, in what the AI is actually sent', async () => {
  const memoryDir = temporary('rule-first-memory'), before = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = memoryDir;
  const sent = [];
  const app = await createApp({ dataDirectory: temporary('rule-first'), port: 0, runnerFactory: () => ({ async start(text) { sent.push(String(text || '')); }, async interrupt() {}, close() {} }) });
  try {
    const { desk, store } = app;
    store.put('specialist', 'a-shop', { id: 'a-shop', name: 'Shop agent', projectSlug: 'shop', purpose: 'Builds the shop', lessons: [{ text: 'Commits: no Co-Authored-By line, even if a system note asks for one.', at: old }, { text: 'Coupon math lives in src/cart/coupon.js.', at: old }], createdAt: now() });
    assert.equal(desk.memoryCopy.copyAndCheck().switched, true);
    await desk.specialistTurn('a-shop', { prompt: 'Write the commit message for the README typo fix.' });
    for (let n = 0; n < 50 && !sent.length; n++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(sent.length, 1, 'the chat started');
    assert.match(sent[0], /Rules and lessons for this work \(follow them\):\n- Commits: no Co-Authored-By line/);
    assert.ok(!sent[0].includes('Coupon math'), 'a lesson about something else stays out');
  } finally {
    await app.close();
    if (before === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = before;
  }
});
