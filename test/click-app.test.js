import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { decode, drawn, shows } from '../scripts/click-app/picture.mjs';
import { line, page, verdict } from '../scripts/click-app/report.mjs';
import { temporary } from './helpers.js';

// A small picture: a title bar with writing on top, as a real window has, and `inside` below it.
function picture(file, inside, filter = 0) {
  const width = 200, height = 100, step = 3, rows = Array.from({ length: height }, (_, y) => Buffer.from(Array.from({ length: width }, (_x, x) => (y < 10 ? (x % 7 < 2 ? [255, 255, 255] : [120, 160, 210]) : inside(x, y))).flat()));
  const packed = rows.map((row, y) => Buffer.from([filter, ...row.map((value, at) => {
    const left = at >= step ? row[at - step] : 0, up = y ? rows[y - 1][at] : 0, corner = y && at >= step ? rows[y - 1][at - step] : 0;
    const a = Math.abs(up - corner), b = Math.abs(left - corner), c = Math.abs(left + up - 2 * corner);
    return value - [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
  })]));
  const chunk = (type, body) => { const size = Buffer.alloc(4); size.writeUInt32BE(body.length); return Buffer.concat([size, Buffer.from(type), body, Buffer.alloc(4)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  writeFileSync(file, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(packed))), chunk('IEND', Buffer.alloc(0))]));
  return file;
}
const place = { x: 20, y: 40, w: 100, h: 16 };

test('a window that has not drawn its text yet does not count as a picture of the step', () => {
  const dir = temporary('click-app'), text = (x, y) => (y >= 42 && y < 54 && x >= 20 && x < 120 && x % 6 < 2 ? [40, 50, 60] : [235, 240, 245]);
  assert.equal(shows(picture(path.join(dir, 'black.png'), () => [10, 14, 22]), place), false, 'an almost black window');
  assert.equal(shows(picture(path.join(dir, 'light.png'), (x, y) => (Math.hypot(x - 170, y - 80) < 9 ? [255, 255, 255] : [218, 230, 242])), place), false, 'an empty light window with a loading dot');
  assert.equal(shows(picture(path.join(dir, 'text.png'), text), place), true);
  assert.equal(shows(path.join(dir, 'text.png'), null), false, 'the text has no place in the window');
  assert.equal(shows(path.join(dir, 'text.png'), { ...place, y: 400 }), false, 'its place is outside the picture');
});

test('a picture is read the same however it was packed', () => {
  const dir = temporary('click-app'), inside = (x, y) => [x, y * 2, (x * y) % 256];
  for (const filter of [0, 1, 2, 3, 4]) {
    const read = decode(picture(path.join(dir, `${filter}.png`), inside, filter));
    for (const [x, y] of [[0, 10], [57, 33], [199, 99]]) assert.deepEqual(read.pixel(x, y), inside(x, y), `filter ${filter}`);
    assert.ok(drawn(read, place) > 0.02);
  }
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
