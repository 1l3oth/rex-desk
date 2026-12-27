import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FIELDS } from '../src/ai-usage/count.js';
import { PriceBook, dollars, plainName } from '../src/ai-usage/prices.js';
import { reports } from '../src/ai-usage/report.js';

const NOW = Date.parse('2026-12-10T08:00:00Z');
const temp = () => path.join(mkdtempSync(path.join(os.tmpdir(), 'prices-')), 'prices.json');
const answers = data => async () => ({ ok: true, json: async () => ({ data }) });
const LIST = [
  { id: 'maker/model-1.5', pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002', input_cache_write: '0.0000025', input_cache_write_1h: '0.000004', overrides: [{ min_prompt_tokens: 1000, prompt: '0.000004', completion: '0.00002' }] } },
  { id: 'maker/model-1.5:batch', pricing: { prompt: '0.000001', completion: '0.000005' } },
  { id: 'maker/plain-2', pricing: { prompt: '0.000001', completion: '0.000002' } },
  { id: 'maker/router', pricing: { prompt: '-1', completion: '-1' } },
];
const row = more => ({ day: '2026-12-10', model: 'model-1-5', pay: 'plan', over: 0, fast: 0, in: 0, out: 0, read: 0, w5: 0, w1: 0, ...more });
const near = (left, right) => assert.ok(Math.abs(left - right) < 1e-9, `${left} is not ${right}`);

test('a model in a log is found in the public list by its name', () => {
  for (const name of ['maker/model-1.5', 'model-1-5', 'model-1-5-20261001', 'model-1.5[1m]', '~maker/Model-1.5', 'model-1.5:free']) assert.equal(plainName(name), 'model-1-5', name);
});

test('each kind of token has its own price, and a long prompt costs what the list says for it', async () => {
  const book = new PriceBook(temp(), { fetcher: answers(LIST), now: () => NOW }); assert.ok(book.empty); assert.ok(await book.refresh());
  const million = 1e6;
  near(dollars(book, row({ in: million })), 2); near(dollars(book, row({ out: million })), 10); near(dollars(book, row({ read: million })), 0.2);
  near(dollars(book, row({ w5: million })), 2.5); near(dollars(book, row({ w1: million })), 4);
  assert.equal(book.stepOf('model-1-5', 999), 0); assert.equal(book.stepOf('model-1-5', 1000), 1000);
  near(dollars(book, row({ in: million, over: 1000 })), 4); near(dollars(book, row({ read: million, over: 1000 })), 0.2);
  near(dollars(book, row({ model: 'plain-2', read: million, w5: million, w1: million })), 3);
});

test('no known price is no price: never zero dollars, never a guess', async () => {
  const book = new PriceBook(temp(), { fetcher: answers(LIST), now: () => NOW }); await book.refresh();
  assert.equal(dollars(book, row({ model: 'unheard-of', in: 5 })), null); assert.equal(dollars(book, row({ model: 'maker/router', in: 5 })), null);
  assert.equal(dollars(book, row({ fast: 1, in: 5 })), null, 'fast answers cost more, and the list does not say how much');
  assert.equal(dollars(book, row({ model: 'home-made', pay: 'free', in: 5 })), 0, 'an AI on this computer is free');
});

test('prices stay on disk: they work offline, keep the price of their day, and survive a model leaving the list', async () => {
  const file = temp(), first = new PriceBook(file, { fetcher: answers(LIST), now: () => NOW }); await first.refresh();
  const dearer = [{ id: 'maker/model-1.5', pricing: { prompt: '0.000003', completion: '0.00001' } }];
  const later = new PriceBook(file, { fetcher: answers(dearer), now: () => NOW + 5 * 86400000 }); assert.ok(later.due()); await later.refresh();
  const offline = new PriceBook(file, { fetcher: async () => { throw new Error('offline'); }, now: () => NOW + 9 * 86400000 });
  assert.equal(await offline.refresh(), false); assert.equal(offline.empty, false);
  near(dollars(offline, row({ in: 1e6 })), 2); near(dollars(offline, row({ day: '2026-12-15', in: 1e6 })), 3); near(dollars(offline, row({ day: '2026-11-01', in: 1e6 })), 2);
  near(dollars(offline, row({ model: 'plain-2', in: 1e6 })), 1);
  writeFileSync(file, '{broken'); assert.ok(new PriceBook(file).empty);
});

test('the report: every number once in total and once per AI, in each list, for the days asked', async () => {
  const book = new PriceBook(temp(), { fetcher: answers(LIST), now: () => NOW }); await book.refresh();
  const line = more => FIELDS.map(key => ({ chat: 'c1', task: 't1', project: 'shop', ai: 'claude', model: 'model-1-5', account: 'a', pay: 'plan', over: 0, fast: 0, in: 0, out: 0, read: 0, w5: 0, w1: 0, answers: 1, ...more })[key]);
  const records = [
    { day: '2026-12-09', agent: 'one', rows: [line({ in: 1e6 }), line({ ai: 'openrouter', model: 'maker/plain-2', pay: 'key', chat: '', task: '', in: 1e6 })] },
    { day: '2026-12-10', agent: 'one', rows: [line({ out: 1e6 })] }, { day: '2026-12-10', agent: 'two', rows: [line({ model: 'unheard-of', chat: 'c2', task: '', in: 7 })] },
    { day: '2026-11-01', agent: 'one', rows: [line({ in: 9e6 })] },
  ];
  const { all, one } = await reports(records, { book, from: { all: '2026-12-09', one: '2026-12-10' } }); assert.equal(one.total.tokens, 1e6 + 7); assert.equal(one.active, 1);
  near(all.total.dollars, 13); near(all.total.paid, 1); assert.equal(all.total.unpriced, 7); assert.equal(all.total.tokens, 3e6 + 7); assert.equal(all.active, 2);
  near(all.total.by.claude.dollars, 12); near(all.total.by.openrouter.dollars, 1);
  for (const name of ['days', 'agents', 'tasks', 'projects', 'models', 'accounts', 'chats']) {
    near(all[name].reduce((sum, item) => sum + item.dollars, 0), 13);
    for (const item of all[name]) near(Object.values(item.by).reduce((sum, part) => sum + part.dollars, 0), item.dollars);
  }
  assert.deepEqual(all.agents.map(item => item.id), ['one', 'two']); assert.deepEqual(all.chats.map(item => item.id), ['c1', '|one', 'c2']);
  const { short } = await reports(records, { book, from: { short: '' }, top: 1 }); assert.equal(short.agents.length, 1); assert.equal(short.counts.agents, 2); assert.equal(short.total.tokens, 12e6 + 7);
});
