import test from 'node:test';
import assert from 'node:assert/strict';
import { says } from '../scripts/click-app/picture.mjs';
import { line, page, verdict } from '../scripts/click-app/report.mjs';
import { spot } from '../scripts/click-app/spot.mjs';

// Word for word what the readers found in pictures of real runs.
test('a step counts only when the words in its picture hold its text', () => {
  const signingIn = 'Rex Desk\nEnglish\nDemo Person\ndemo@example.com\nCreate a password\nPassword\nType it again\nStay signed in on this computer\nSigning in...';
  assert.equal(says(signingIn, 'Welcome to Rex Desk'), false, 'a busy picture of another screen');
  assert.equal(says('', 'Welcome to Rex Desk'), false, 'an empty window');
  assert.equal(says('Rex Desk\nHello from the stand-in Al. |wrote it down i', 'Hello from the stand-in AI.'), true, 'the reader takes I for l');
  assert.equal(says('1 This file was opened by the click test.', 'This file was opened by the click test.'), true);
});

test('a link in a sentence is pressed on its words, also when it breaks over two lines', () => {
  const on = (at, lines) => lines.some(line => at.x > line.x && at.x < line.x + line.w && at.y > line.y && at.y < line.y + line.h);
  // The link as the Windows run drew it in a 1024 px window: the end of one line and the start of the next.
  const lines = [{ x: 605, y: 234, w: 108, h: 13 }, { x: 300, y: 257, w: 107, h: 13 }], both = { x: 300, y: 234, w: 413, h: 36 };
  assert.equal(on(spot(both), lines), false, 'the middle of the box is empty');
  assert.equal(on(spot(both, true), lines), true);
  const one = { x: 300, y: 258, w: 228, h: 13 }, tiny = { x: 10, y: 10, w: 6, h: 6 };
  assert.equal(on(spot(one, true), [one]), true); assert.equal(on(spot(tiny, true), [tiny]), true);
  assert.deepEqual(spot({ x: 10, y: 20, w: 40, h: 30 }), { x: 30, y: 35 }, 'a button is pressed in its middle');
});

test('a system passed only when every job of it did; no machine is "not tested", never passed', () => {
  const job = (name, conclusion) => ({ name, conclusion }), good = { passed: true };
  assert.equal(verdict([job('build macos', 'success'), job('click macos', 'success')], good), 'passed');
  assert.equal(verdict([job('build macos', 'success'), job('click macos', 'cancelled')], null), 'not tested');
  assert.equal(verdict([job('build macos', 'success'), job('click macos', 'success')], null), 'not tested');
  assert.equal(verdict([job('build linux', 'success'), job('try linux', 'failure'), job('click linux', 'success')], good), 'failed');
  assert.equal(verdict([], good), 'not tested');
});

test('the result page names what failed and never runs what a step says', () => {
  const item = { name: 'Linux', system: 'linux', state: 'failed', why: 'Open a file: <img src=x onerror=alert(1)>', steps: [], pictures: [] };
  assert.equal(line({ ...item, state: 'passed', why: '', steps: [{}, {}] }), 'Linux: passed, 2 of 2 steps');
  assert.doesNotMatch(page('Test', [item]), /<img src=x/);
});
