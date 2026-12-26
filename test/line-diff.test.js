import test from 'node:test';
import assert from 'node:assert/strict';
import { lineDiff, signs } from '../ui/src/lib/line-diff.ts';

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

test('a sign that ends a line only for JavaScript is shown, so no code hides behind a comment', () => {
  for (const [sign, name] of [['\u2028', '2028'], ['\u2029', '2029']]) {
    globalThis.ran = false; new Function(`// only a note${sign}globalThis.ran = true;`)();
    assert.equal(globalThis.ran, true, 'JavaScript runs what stands after it');
    assert.deepEqual(lineDiff(null, `// only a note${sign}globalThis.ran = true;\n`).lines, [`+// only a note‹U+${name}›globalThis.ran = true;`]);
  }
  delete globalThis.ran;
});

test('signs nobody can see are shown by name, in code and in the name of a file; words, tabs and Khmer stay', () => {
  for (const code of [0x85, 0xad, 0x61c, 0x200b, 0x200c, 0x200d, 0x2060, 0x3164, 0xfe0f, 0xfeff, 0xe0041, 0xe007f]) {
    const named = `‹U+${code.toString(16).toUpperCase().padStart(4, '0')}›`;
    assert.equal(signs(`a${String.fromCodePoint(code)}b`), `a${named}b`);
    assert.deepEqual(lineDiff(null, `a${String.fromCodePoint(code)}b\n`).lines, [`+a${named}b`]);
  }
  for (const text of ['\tconst a = 1;', 'ការជជែក ខ្មែរ', '한국어', 'Größe 🙂']) assert.equal(signs(text), text);
});

test('two very long texts with nothing in common still answer at once', () => {
  const many = word => Array.from({ length: 9000 }, (_, at) => `${word}${at}`).join('\n'), { added, removed } = lineDiff(many('a'), many('b'));
  assert.deepEqual([added, removed], [9000, 9000]);
});
