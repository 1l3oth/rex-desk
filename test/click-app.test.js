import test from 'node:test';
import assert from 'node:assert/strict';
import { says } from '../scripts/click-app/picture.mjs';
import { line, page, verdict } from '../scripts/click-app/report.mjs';

// Word for word what the readers found in pictures of real runs.
test('a step counts only when the words in its picture hold its text', () => {
  const signingIn = 'Rex Desk\nEnglish\nDemo Person\ndemo@example.com\nCreate a password\nPassword\nType it again\nStay signed in on this computer\nSigning in...';
  assert.equal(says(signingIn, 'Welcome to Rex Desk'), false, 'a busy picture of another screen');
  assert.equal(says('', 'Welcome to Rex Desk'), false, 'an empty window');
  assert.equal(says('Rex Desk\nHello from the stand-in Al. |wrote it down i', 'Hello from the stand-in AI.'), true, 'the reader takes I for l');
  assert.equal(says('1 This file was opened by the click test.', 'This file was opened by the click test.'), true);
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
