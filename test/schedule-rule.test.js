import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { makeRule, nextTimes, presetOf } from '../public/schedule-rule.js';
import { temporary } from './helpers.js';

const iso = list => list.map(at => at.toISOString());
const times = (input, from, count = 4) => iso(nextTimes(makeRule(input, { from: Date.parse(from) }), Date.parse(from), count));

test('month ends: day 31 lands on the last day of short months, and "last Friday" / "second Tuesday" follow the calendar', () => {
  assert.deepEqual(times({ freq: 'months', every: 1, times: ['09:00'], month: { by: 'day', day: 31 }, tz: 'UTC' }, '2028-01-15T00:00:00Z'),
    ['2028-01-31T09:00:00.000Z', '2028-02-29T09:00:00.000Z', '2028-03-31T09:00:00.000Z', '2028-04-30T09:00:00.000Z'], 'leap February too');
  assert.deepEqual(times({ freq: 'months', every: 1, times: ['17:00'], month: { by: 'day', day: -1 }, tz: 'UTC' }, '2027-02-01T00:00:00Z', 2), ['2027-02-28T17:00:00.000Z', '2027-03-31T17:00:00.000Z']);
  assert.deepEqual(times({ freq: 'months', every: 1, times: ['09:00'], month: { by: 'weekday', nth: -1, weekday: 5 }, tz: 'UTC' }, '2027-01-01T00:00:00Z', 3),
    ['2027-01-29T09:00:00.000Z', '2027-02-26T09:00:00.000Z', '2027-03-26T09:00:00.000Z']);
  assert.deepEqual(times({ freq: 'months', every: 3, times: ['09:00'], month: { by: 'weekday', nth: 2, weekday: 2 }, tz: 'UTC', start: '2027-01-01' }, '2026-12-20T00:00:00Z', 3),
    ['2027-01-12T09:00:00.000Z', '2027-04-13T09:00:00.000Z', '2027-07-13T09:00:00.000Z'], 'every 3 months from the start date');
});

test('clock changes: a skipped time sends just after the jump and a repeated time sends once', () => {
  const ny = 'America/New_York';
  assert.deepEqual(times({ repeat: 'daily', time: '02:30', tz: ny }, '2027-03-13T12:00:00Z', 3), ['2027-03-14T07:30:00.000Z', '2027-03-15T06:30:00.000Z', '2027-03-16T06:30:00.000Z'], '02:30 does not exist on 14 March: 03:30 EDT, then 02:30 EDT');
  assert.deepEqual(times({ repeat: 'daily', time: '01:30', tz: ny }, '2027-11-06T12:00:00Z', 2), ['2027-11-07T05:30:00.000Z', '2027-11-08T06:30:00.000Z'], '01:30 happens twice on 7 November: only the first');
  const hourly = nextTimes(makeRule({ freq: 'hours', every: 1, window: { start: '00:00', end: '04:00' }, tz: ny }, { from: Date.parse('2027-11-07T03:00:00Z') }), Date.parse('2027-11-07T03:00:00Z'), 5);
  assert.equal(new Set(iso(hourly)).size, 5, 'no time twice across the fall back');
  assert.deepEqual(times({ repeat: 'daily', time: '09:00', tz: ny }, '2027-03-12T00:00:00Z', 3), ['2027-03-12T14:00:00.000Z', '2027-03-13T14:00:00.000Z', '2027-03-14T13:00:00.000Z'], 'the wall clock stays at 09:00 across the change');
});

test('time zones: the same rule follows the zone it was made in', () => {
  const rule = { repeat: 'weekdays', time: '09:00' };
  assert.deepEqual(times({ ...rule, tz: 'Asia/Phnom_Penh' }, '2027-01-15T00:00:00Z', 2), ['2027-01-15T02:00:00.000Z', '2027-01-18T02:00:00.000Z'], 'Friday 09:00, then Monday');
  assert.deepEqual(times({ ...rule, tz: 'Asia/Seoul' }, '2027-01-15T00:00:00Z', 1), ['2027-01-18T00:00:00.000Z'], 'Friday 09:00 Seoul had passed: Monday');
  assert.deepEqual(times({ ...rule, tz: 'America/Los_Angeles' }, '2027-01-15T00:00:00Z', 1), ['2027-01-15T17:00:00.000Z']);
  assert.deepEqual(times({ freq: 'minutes', every: 30, window: { start: '09:00', end: '10:00' }, days: [1], tz: 'Asia/Phnom_Penh' }, '2027-01-15T00:00:00Z', 4),
    ['2027-01-18T02:00:00.000Z', '2027-01-18T02:30:00.000Z', '2027-01-18T03:00:00.000Z', '2027-01-25T02:00:00.000Z'], 'every 30 minutes between 09:00 and 10:00 on Mondays');
  assert.deepEqual(times({ freq: 'days', every: 1, times: ['18:00', '08:00', '12:30'], tz: 'UTC' }, '2027-01-15T10:00:00Z', 4),
    ['2027-01-15T12:30:00.000Z', '2027-01-15T18:00:00.000Z', '2027-01-16T08:00:00.000Z', '2027-01-16T12:30:00.000Z'], 'several times a day, in order');
  assert.deepEqual(times({ freq: 'weeks', every: 2, times: ['09:00'], days: [1, 4], tz: 'UTC', start: '2027-01-04' }, '2027-01-01T00:00:00Z', 4),
    ['2027-01-04T09:00:00.000Z', '2027-01-07T09:00:00.000Z', '2027-01-18T09:00:00.000Z', '2027-01-21T09:00:00.000Z'], 'Mon and Thu every other week');
});

test('end conditions and checks: after N times, on a date, a start date, and plain errors for bad input', () => {
  assert.equal(times({ repeat: 'daily', time: '09:00', tz: 'UTC', end: { type: 'count', count: 2 } }, '2027-01-01T00:00:00Z', 5).length, 2);
  assert.deepEqual(times({ repeat: 'daily', time: '09:00', tz: 'UTC', end: { type: 'date', date: '2027-01-03' } }, '2027-01-01T00:00:00Z', 5), ['2027-01-01T09:00:00.000Z', '2027-01-02T09:00:00.000Z', '2027-01-03T09:00:00.000Z']);
  assert.deepEqual(times({ repeat: 'daily', time: '09:00', tz: 'UTC', start: '2027-02-01' }, '2027-01-01T00:00:00Z', 1), ['2027-02-01T09:00:00.000Z']);
  assert.deepEqual(times({ freq: 'days', every: 3, times: ['09:00'], tz: 'UTC', anchor: '2027-01-01' }, '2027-01-01T10:00:00Z', 2), ['2027-01-04T09:00:00.000Z', '2027-01-07T09:00:00.000Z']);
  assert.throws(() => makeRule({ freq: 'weeks', every: 1, times: ['09:00'], days: [] }), /at least one day/);
  assert.throws(() => makeRule({ freq: 'minutes', every: 1, window: { start: '09:00', end: '10:00' } }), /5 to 720 minutes/);
  assert.throws(() => makeRule({ freq: 'hours', every: 1, window: { start: '17:00', end: '09:00' } }), /end time must be after/);
  assert.throws(() => makeRule({ repeat: 'daily', time: '09:00', start: '2027-02-01', end: { type: 'date', date: '2027-01-01' } }), /end date must be after/);
  assert.throws(() => makeRule({ freq: 'months', every: 1, times: ['09:00'], month: { by: 'day', day: 40 } }), /1 to 31/);
  assert.equal(presetOf(makeRule({ repeat: 'weekly', time: '09:00', day: 3 })), 'weekly');
  assert.equal(presetOf(makeRule({ freq: 'weeks', every: 1, times: ['09:00'], days: [1, 2, 3, 4, 5] })), 'weekdays', 'a custom rule that equals a preset opens as that preset');
  assert.equal(presetOf(makeRule({ freq: 'weeks', every: 1, times: ['09:00'], days: [1, 3] })), 'custom');
});

function desk() {
  const projects = temporary('rule-projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const store = new Store(temporary('rule-sched')), made = new Desk(store, { root: temporary('rule-root'), memoryDirectory: temporary('rule-memory') });
  made.memory.scan({ roots: [projects] });
  const agent = made.specialists.create({ name: 'Desky', projectSlug: 'shop' }), sent = [];
  made.specialistTurn = async (agentId, input) => { sent.push(input.prompt); for (const item of store.list('delivery').filter(entry => entry.state === 'waiting' && String(input.prompt).includes(entry.text))) made.setDelivery(item.id, { state: 'taken' }); return { id: `run-${sent.length}` }; };
  return { store, desk: made, agent, sent };
}

test('the server saves what the preview shows, edits keep the count, and a desk closed for days sends a missed message once, not a burst', async () => {
  const { store, desk: d, agent, sent } = desk();
  const from = new Date('2027-01-04T08:00:00Z'), rule = { freq: 'hours', every: 2, window: { start: '09:00', end: '17:00' }, days: [1, 2, 3, 4, 5], tz: 'UTC', end: { type: 'count', count: 6 } };
  const preview = nextTimes(makeRule(rule, { from: from.getTime() }), from.getTime(), 3);
  const made = d.schedules.create(agent.id, { text: 'CI sweep', rule, workHours: false }, from);
  assert.equal(made.nextAt, preview[0].toISOString(), 'preview equals server');
  assert.equal(made.repeat, 'custom'); assert.equal(made.workHours, false);

  await d.schedules.tick(new Date('2027-01-04T09:00:00Z'));
  assert.equal(sent.length, 1); assert.match(sent[0], /CI sweep/);
  assert.equal(store.get('schedmsg', made.id).nextAt, preview[1].toISOString(), 'the next one is the second preview time');

  const edited = d.schedules.update(made.id, { text: 'CI sweep, red runs only', rule: { ...rule, every: 4 } }, new Date('2027-01-04T09:30:00Z'));
  assert.equal(edited.sent, 1, 'the count so far stays'); assert.equal(edited.nextAt, '2027-01-04T13:00:00.000Z'); assert.equal(edited.text, 'CI sweep, red runs only');

  await d.schedules.tick(new Date('2027-01-07T15:20:00Z'));
  assert.equal(sent.length, 2, 'three days closed: one send for everything missed');
  const after = store.get('schedmsg', made.id);
  assert.equal(after.nextAt, '2027-01-07T17:00:00.000Z', 'then the next time after now, not the missed ones');
  await d.schedules.tick(new Date('2027-01-07T15:21:00Z'));
  assert.equal(sent.length, 2, 'no burst');

  for (const at of ['2027-01-07T17:00:00Z', '2027-01-08T09:00:00Z', '2027-01-08T13:00:00Z', '2027-01-08T17:00:00Z']) await d.schedules.tick(new Date(at));
  assert.equal(sent.length, 6, 'ends after 6 times');
  assert.equal(store.get('schedmsg', made.id).on, false);
  assert.throws(() => d.schedules.toggle(made.id, true), /reached its end/);
  assert.throws(() => d.schedules.update(made.id, { text: 'x', rule }, new Date('2027-01-09T00:00:00Z')), /never be sent/);
  const once = d.schedules.create(agent.id, { text: 'Ping', repeat: 'once', time: '10:00', date: '2027-01-10', tz: 'UTC' }, new Date('2027-01-09T00:00:00Z'));
  await d.schedules.tick(new Date('2027-01-10T10:00:00Z'));
  assert.equal(store.get('schedmsg', once.id).on, false, 'sent');
  const again = d.schedules.update(once.id, { text: 'Ping again', repeat: 'once', time: '11:00', date: '2027-01-12', tz: 'UTC' }, new Date('2027-01-11T00:00:00Z'));
  assert.equal(again.on, true); assert.equal(again.nextAt, '2027-01-12T11:00:00.000Z', 'a sent one-time message edited to a new time is on again');
  await d.shutdown(); store.close();
});
