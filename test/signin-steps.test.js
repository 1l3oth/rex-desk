import test from 'node:test';
import assert from 'node:assert/strict';
import { doorOf, firstDesk, letterOf, lightOf, openOf, screenOf, waitDone, waitLeft } from '../ui/src/features/signin/steps.ts';

const NOW = Date.parse('2026-12-25T10:00:00Z'), LATER = new Date(NOW + 60000).toISOString(), LINA = 'lina@example.com';
const desk = { id: 'd1', email: LINA, name: 'Lina', way: 'google' };
const shown = facts => screenOf({ desks: [], picked: '', ended: false, empty: false, account: null, door: { state: 'out' }, view: '', browser: false, unreached: '', offline: false, pause: null, now: NOW, ...facts });
const here = facts => shown({ desks: [desk], picked: LINA, ...facts });
const step = (door = {}, facts = {}) => shown({ door: { state: 'step', ways: { code: true, passkey: true, backup: true, computer: true }, ...door }, ...facts });

test('signing in: one screen for each drawn picture', () => {
  assert.equal(shown(), 'first');
  assert.equal(shown({ view: 'mail' }), 'mail');
  assert.equal(shown({ browser: true }), 'browser', 'Google, GitHub and a passkey go on in the browser');
  assert.equal(shown({ unreached: 'ENOTFOUND' }), 'unreached');
  assert.equal(shown({ offline: true }), 'nonet');
  assert.equal(shown({ pause: { on: 'mail', until: NOW + 5000 }, view: 'mail' }), 'many');
  assert.equal(shown({ pause: { on: 'mail', until: NOW + 5000 } }), 'first', 'a pause on one way leaves the others open');
  assert.equal(shown({ pause: { on: 'mail', until: NOW - 1 }, view: 'mail' }), 'mail');
});

test('coming back: this computer asks for its own password, and knows what to do when that is not enough', () => {
  assert.equal(here(), 'back');
  assert.equal(here({ offline: true }), 'offline');
  assert.equal(here({ view: 'forgot' }), 'forgot');
  assert.equal(here({ view: 'forgot', offline: true }), 'forgot');
  assert.equal(here({ ended: true }), 'again', 'the sign-in was ended on another device');
  assert.equal(here({ empty: true }), 'again', 'an empty desk needs the account first');
  assert.equal(here({ ended: true, view: 'mail' }), 'mail');
  assert.equal(here({ pause: { on: 'back', until: NOW + 5000 } }), 'many');
  assert.equal(here({ view: 'who' }), 'who', '"Use another account" with more than one desk');
  assert.equal(shown({ view: 'who' }), 'first', 'nobody to choose from');
  assert.equal(shown({ desks: [desk] }), 'first', 'after "Use another account"');
});

test('the second step: what is open decides, and nothing goes past it', () => {
  assert.equal(step(), 'code');
  assert.equal(step({ ways: { passkey: true, backup: true } }), 'key');
  assert.equal(step({ ways: { backup: true } }), 'backup');
  assert.equal(step({ ways: {} }), 'lost');
  assert.equal(step({}, { view: 'backup' }), 'backup'); assert.equal(step({}, { view: 'lost' }), 'lost');
  const paused = doorOf({ retryAfter: 840 }, NOW); assert.equal(step(paused), 'many'); assert.equal(step(paused, { now: NOW + 840001 }), 'code', 'by itself, when the pause is over'); assert.equal(step(paused, { view: 'lost' }), 'lost', 'another computer and the 3 days do not wait');
  assert.equal(step({ ask: { number: '418 205', until: LATER, answer: 'waiting' } }, { view: 'ask' }), 'ask');
  assert.equal(step({ ask: { number: '418 205', until: LATER, answer: 'no' } }, { view: 'ask' }), 'denied');
  assert.equal(step({ ask: { number: '418 205', until: new Date(NOW - 1).toISOString(), answer: 'waiting' } }, { view: 'ask' }), 'ask', 'the clock of this computer may be wrong');
  assert.equal(step({ ask: null }, { view: 'ask' }), 'lost', 'nobody answered in time');
  assert.equal(step({ wait: { since: LATER, until: LATER } }), 'wait3'); assert.equal(step({ wait: { since: LATER, until: LATER } }, { view: 'sent' }), 'sent', 'the mail with the link is on its way');
  assert.equal(step({}, { desks: [desk], picked: LINA, offline: true }), 'code', 'the open step comes first');
});

test('after the account: open this computer, bring the cloud copy, or start new', () => {
  const account = workspace => ({ account: { workspace, email: LINA } });
  assert.equal(shown(account('here')), 'back'); assert.equal(shown({ ...account('here'), view: 'forgot' }), 'forgot');
  assert.equal(shown(account('claim')), 'claim'); assert.equal(shown(account('backup')), 'cloud'); assert.equal(shown(account('new')), 'new');
  assert.equal(shown({ ...account('here'), empty: true }), 'new', 'an empty desk beside the old one');
  const first = workspace => ({ account: { workspace, email: LINA, first: true } }); assert.equal(shown(first('new')), 'visit', 'nobody has a desk with this account yet');
  assert.equal(shown({ ...first('new'), empty: true }), 'new'); assert.equal(shown(first('claim')), 'claim'); assert.equal(shown(first('here')), 'back');
  assert.equal(shown({ ...account('here'), pause: { on: 'back', until: NOW + 5000 } }), 'many');
});

test('in front of a locked desk: the number, the question, the key, and the way without one', () => {
  const at = (join, facts = {}) => shown({ account: { workspace: 'locked', email: LINA }, join, ...facts });
  assert.equal(at(null), 'locked', 'before the first answer'); assert.equal(at({ step: 'ask', number: '418 205' }), 'locked'); assert.equal(at({ step: 'same', number: '418 205' }), 'pressed'); assert.equal(at({ step: 'no' }), 'refused'); assert.equal(at({ step: 'in' }), 'new', 'a password for this computer');
  assert.equal(at({ step: 'same' }, { view: 'mykey' }), 'mykey', 'a yes from the other computer does not take the page away while someone types'); assert.equal(at({ step: 'in' }, { view: 'mykey' }), 'new');
  for (const view of ['nokey', 'blank', 'prove']) { assert.equal(at({ step: 'ask' }, { view }), view); assert.equal(shown({ knocked: true, join: { step: 'ask', desk: true }, view }), 'locked', 'a computer that has its desk is not asked to give it up'); }
  assert.equal(at({ step: 'many', until: NOW + 5000 }), 'many'); assert.equal(at({ step: 'many', until: NOW - 1 }), 'locked'); assert.equal(at(null, { pause: { on: 'locked', until: NOW + 5000 } }), 'many');
  assert.equal(here({ knocked: true }), 'locked', 'from Settings, over the desk that is open'); assert.equal(at(null, { empty: true }), 'new', 'an empty desk beside the old one');
});

test('a desk that is on its way: the page waits, or asks for the key of its copy', () => {
  assert.equal(shown({ coming: {} }), 'coming'); for (const is of ['locking', 'offline', 'update', 'trouble']) assert.equal(here({ coming: { is } }), 'coming');
  assert.equal(shown({ coming: { is: 'key' } }), 'locked'); assert.equal(shown({ coming: { is: 'key' }, view: 'mykey' }), 'mykey');
});

test('every screen has its door: shut until the account is there, and brighter with each digit', () => {
  const open = (screen, facts = {}) => openOf(screen, { door: { state: 'step' }, now: NOW, ...facts });
  for (const screen of ['first', 'who', 'back', 'again', 'mail', 'browser', 'unreached', 'offline', 'nonet', 'code', 'backup', 'key', 'ask', 'denied', 'lost', 'sent', 'many', 'forgot']) assert.deepEqual(open(screen), [0, 0], screen);
  for (const screen of ['new', 'claim', 'cloud']) assert.deepEqual(open(screen), [26, 1], screen);
  for (const screen of ['locked', 'pressed', 'refused', 'mykey', 'nokey', 'blank', 'prove']) assert.deepEqual(open(screen), [0, 0], screen);
  assert.deepEqual(open('cloud', { restoring: true }), [54, 1], 'while the desk comes from the cloud'); assert.deepEqual(open('coming', { coming: {} }), [54, 1]); assert.deepEqual(open('coming', { coming: { is: 'locking' } }), [0, 0], 'nothing comes yet');
  assert.deepEqual(open('wait3', { door: { state: 'step', wait: { since: new Date(NOW - 1000).toISOString(), until: new Date(NOW + 1000).toISOString() } } }), [0, 0.46], 'half of the 3 days');
  assert.deepEqual([0, 3, 6, 9].map(lightOf), [0, 0.46, 0.92, 0.92], 'full after six digits, but not lit before the answer');
});

test('small things on the screens: whose desk, whose letter, how long', () => {
  const aside = { id: 'd0', email: LINA, aside: true }, tom = { id: 'd2', email: 'tom@example.com' };
  assert.equal(firstDesk([aside, tom, desk]), 'tom@example.com', 'opened last'); assert.equal(firstDesk([tom, desk], LINA), LINA, 'open in another window'); assert.equal(firstDesk([aside]), '');
  assert.equal(letterOf('back', { desk: { ...desk, name: ' lina' } }), 'L'); assert.equal(letterOf('back', { desk: tom }), 'T'); assert.equal(letterOf('new', { account: { name: 'ដារ៉ា' }, desk }), 'ដ'); assert.equal(letterOf('first', { desk }), ''); assert.equal(letterOf('coming', { coming: { who: { name: 'Lina', email: LINA } }, desk: tom }), 'L', 'whose desk is on its way');
  const half = { state: 'step', user: { name: 'Tom', email: 'tom@example.com' } }; assert.equal(letterOf('code', { door: half }), '', 'a half sign-in does not tell that the account exists'); assert.equal(letterOf('code', { door: half, desk }), ''); assert.equal(letterOf('code', { door: half, desk: tom }), 'T', 'known here already');
  assert.deepEqual(waitLeft(NOW + 840000, NOW), { minutes: 14 }); assert.deepEqual(waitLeft(NOW + 839000, NOW), { minutes: 14 }); assert.deepEqual(waitLeft(NOW + 40000, NOW), { seconds: 40 }); assert.deepEqual(waitLeft(NOW, NOW), { seconds: 1 });
  assert.equal(waitDone({ since: new Date(NOW - 1000).toISOString(), until: new Date(NOW + 3000).toISOString() }, NOW), 0.25); assert.equal(waitDone({ since: LATER, until: LATER }, NOW), 0);
});
