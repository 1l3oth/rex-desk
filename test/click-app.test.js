import test from 'node:test';
import assert from 'node:assert/strict';
import { says } from '../scripts/click-app/picture.mjs';
import { decide, neverGotAMachine } from '../scripts/click-app/ready.mjs';
import { line, page, verdict } from '../scripts/click-app/report.mjs';
import { spot } from '../scripts/click-app/spot.mjs';
import { check } from '../scripts/click-app/step.mjs';

// Word for word what the readers found in pictures of real runs.
test('a step counts only when the words in its picture hold its text', () => {
  const signingIn = 'Rex Desk\nEnglish\nDemo Person\ndemo@example.com\nCreate a password\nPassword\nType it again\nStay signed in on this computer\nSigning in...';
  assert.equal(says(signingIn, 'Welcome to Rex Desk'), false, 'a busy picture of another screen');
  assert.equal(says('', 'Welcome to Rex Desk'), false, 'an empty window');
  assert.equal(says('Rex Desk\nHello from the stand-in Al. |wrote it down i', 'Hello from the stand-in AI.'), true, 'the reader takes I for l');
  assert.equal(says('1 This file was opened by the click test.', 'This file was opened by the click test.'), true);
});

test('a step passes on what the window says, keeps its picture, and says when the picture could not be read', async () => {
  const text = 'This file was opened by the click test.', step = more => { const shots = []; return check({ text, act: async () => {}, windowText: async () => `demo-note.txt\n${text}`, shoot: async () => shots.push(1), read: async () => text, seconds: 0.5, readSeconds: 0.5, ...more }).then(result => ({ result, shots: shots.length })); };
  assert.deepEqual(await step(), { result: {}, shots: 1 });
  const cut = await step({ read: async () => '1 This file was opened\nthe click test.' });
  assert.deepEqual(cut.result, { look: 'picture not read' }); assert.ok(cut.shots > 0, 'its picture is kept');
  assert.deepEqual((await step({ read: async () => { throw new Error('no reader here'); } })).result, { look: 'picture not read' });
  await assert.rejects(step({ windowText: async () => 'Hello from the stand-in AI.' }), /the text "This file was opened/, 'the window does not have the text, whatever the picture says');
  await assert.rejects(step({ shoot: async () => { throw new Error('no screen'); } }), /no screen/, 'no picture at all');
  await assert.rejects(step({ act: async () => { throw new Error('nothing to press'); } }), /nothing to press/);
  assert.equal(line({ name: 'Windows', state: 'passed', why: '', steps: [{ name: 'Open a file', passed: true, look: 'picture not read' }] }), 'Windows: passed, 1 of 1 steps. Picture not read, look at it: Open a file');
});

test('a version goes out without the Mac clicks only when that was chosen and GitHub never gave a Mac', () => {
  const all = { 'build-windows': 'success', 'build-macos': 'success', 'click-windows': 'success', 'click-macos': 'success' }, noMac = { ...all, 'click-macos': 'cancelled' };
  assert.equal(decide({ results: all, allowed: false, noMac: false }).go, true);
  assert.equal(decide({ results: noMac, allowed: false, noMac: true }).go, false, 'not chosen');
  assert.deepEqual([decide({ results: noMac, allowed: true, noMac: true })].map(({ go, untested }) => [go, untested]), [[true, true]]);
  assert.match(decide({ results: noMac, allowed: true, noMac: true }).say, /Mac clicks not tested/);
  assert.equal(decide({ results: noMac, allowed: true, noMac: false }).go, false, 'it had a machine, or a person cancelled it');
  const dropped = { ...all, 'click-macos': 'abandoned' };
  assert.equal(decide({ results: dropped, allowed: true, noMac: true }).go, true, 'GitHub says abandoned when no Mac was free');
  assert.equal(decide({ results: dropped, allowed: true, noMac: false }).go, false);
  assert.equal(decide({ results: dropped, allowed: false, noMac: true }).go, false);
  assert.equal(decide({ results: { ...all, 'click-macos': 'failure' }, allowed: true, noMac: true }).go, false, 'it ran and failed');
  assert.equal(decide({ results: { ...noMac, 'build-macos': 'cancelled', 'click-macos': 'skipped' }, allowed: true, noMac: true }).go, false, 'no Mac app');
  assert.equal(decide({ results: { ...noMac, 'click-windows': 'failure' }, allowed: true, noMac: true }).go, false, 'Windows failed too');
  // As GitHub wrote them for run 51215179541.
  const job = { conclusion: 'cancelled', runner_id: 0, runner_name: '', steps: [] }, notes = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }];
  assert.equal(neverGotAMachine(job, notes), true);
  assert.equal(neverGotAMachine(job, []), false, 'cancelled by a person while it waited');
  assert.equal(neverGotAMachine({ ...job, runner_id: 7, steps: [{}] }, notes), false);
  assert.equal(neverGotAMachine({ ...job, conclusion: 'failure' }, notes), false); assert.equal(neverGotAMachine(undefined, notes), false);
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
