import test from 'node:test';
import assert from 'node:assert/strict';
import { beforeAfter, behindFirst, changedPart, lineUp, splitAsk, standAt, toBack, toFront } from '../ui/src/lib/desk-line.ts';
import { differing } from '../src/memory-clash.js';

test('the line keeps its order, and whoever comes new joins at the end', () => {
  assert.deepEqual(lineUp([], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(lineUp(['b', 'gone', 'a'], ['new', 'a', 'b']), ['b', 'a', 'new']);
  assert.deepEqual([toFront(['a', 'b', 'c'], 'c'), toBack(['a', 'b', 'c'], 'a'), behindFirst(['a', 'b', 'c'], 'c')], [['c', 'a', 'b'], ['b', 'c', 'a'], ['a', 'c', 'b']]);
});

test('the question becomes the headline and no word is lost', () => {
  assert.deepEqual(splitAsk('Publish version 2.4 of the shop? All 312 checks passed.'), { head: 'Publish version 2.4 of the shop?', rest: 'All 312 checks passed.' });
  assert.deepEqual(splitAsk('The tests are green. Push it now?\nBranch: dev'), { head: 'Push it now?', rest: 'The tests are green.\nBranch: dev' });
  assert.deepEqual(splitAsk('**Which day?**'), { head: 'Which day?', rest: '' });
  const long = 'word '.repeat(60).trim(); assert.deepEqual(splitAsk(long), { head: '', rest: long });
  assert.deepEqual(splitAsk(''), { head: '', rest: '' });
});

test('only the words that differ are marked, in Khmer too', () => {
  assert.deepEqual(changedPart('Ask me in the evening.', 'Ask me in the morning.'), ['Ask me in the ', 'evening', '.']);
  assert.deepEqual(changedPart('same', 'same'), ['same', '', '']);
  for (const [one, two] of [['ខ្ញុំចូលចិត្តកាហ្វេ', 'ខ្ញុំចូលចិត្តតែ'], ['a a', 'a'], ['', 'x']]) assert.equal(changedPart(one, two).join(''), one);
  const note = { layer: 'user', body: 'Ship on Monday.\nShip on Friday.\nNever on Sunday.' };
  assert.deepEqual(differing(note, ['Ship on Monday.', 'Ship on Friday.\nNever on Sunday.']), [['Ship on Monday.'], ['Ship on Friday.']]);
});

test('two pictures are compared only when one is before and the other after', () => {
  const pic = (title, type = 'image/png') => ({ url: `/${title}`, title, type });
  assert.deepEqual(beforeAfter([pic('Cart after'), pic('Cart before')]).map(item => item.title), ['Cart before', 'Cart after']);
  for (const list of [[pic('before and after'), pic('Cart')], [pic('before'), pic('after'), pic('more')], [pic('before'), pic('after', 'video/mp4')], []]) assert.equal(beforeAfter(list), null);
});

test('everyone in view stands inside the page, on wide and narrow windows', () => {
  for (const box of [{ width: 1138, height: 753, top: 346 }, { width: 700, height: 500, top: 230 }, { width: 390, height: 730, top: 306 }, { width: 320, height: 520, top: 218 }]) {
    const spots = [0, 1, 2, 3, 4, 5, 9].map(place => standAt(place, box));
    for (const spot of spots) assert.ok(spot.x - spot.size * 100 >= -1 && spot.x + spot.size * 100 <= box.width + 20 && spot.y - spot.size * 200 >= 0, JSON.stringify([box, spot]));
    assert.deepEqual(spots[5], spots[6]);
  }
});
