import test from 'node:test';
import assert from 'node:assert/strict';
import { lineDiff } from '../ui/src/lib/line-diff.ts';

test('a change shows with the lines around it, and only its own lines count', () => {
  const before = 'a\nb\nc\nd\ne\nf\ng\n';
  assert.deepEqual(lineDiff(before, before.replace('d\n', 'D\nD2\n')), { added: 2, removed: 1, lines: ['…', ' b', ' c', '-d', '+D', '+D2', ' e', ' f', '…'] });
  assert.deepEqual(lineDiff('one\ntwo\nthree\nfour\n', 'zero\ntwo\nthree\n4\n').lines, ['-one', '+zero', ' two', ' three', '-four', '+4']);
});

test('a new file is all new, a deleted one all gone, and other line ends are no change', () => {
  assert.deepEqual(lineDiff(null, 'x\ny\n'), { added: 2, removed: 0, lines: ['+x', '+y'] });
  assert.deepEqual(lineDiff('x\n', null), { added: 0, removed: 1, lines: ['-x'] });
  assert.deepEqual(lineDiff('x\r\ny\r\n', 'x\ny\n'), { added: 0, removed: 0, lines: [] });
});

test('signs that would make code read as something else are shown by name', () => {
  assert.deepEqual(lineDiff('ok\n', 'ok\nif (admin\u202e) {\n').lines, [' ok', '+if (admin‹U+202E›) {']);
});

test('two very long texts with nothing in common still answer at once', () => {
  const many = word => Array.from({ length: 9000 }, (_, at) => `${word}${at}`).join('\n'), { added, removed } = lineDiff(many('a'), many('b'));
  assert.deepEqual([added, removed], [9000, 9000]);
});
