import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('a room row and room view show typing only from member.writing, never from a member busy in another chat', () => {
  for (const file of ['ui/src/classic/rail.tsx', 'ui/src/components/chatlist.tsx', 'ui/src/components/rooms/room.tsx']) {
    const code = read(file);
    assert.doesNotMatch(code, /members\.(some|filter)\(\(?member(: any)?\)? => member\.state === 'replying'/, file);
    assert.match(code, /member\.writing/, file);
  }
});

test('the clones bar counts every clone with a line, which is also what Stop all clones stops', () => {
  const code = read('ui/src/classic/rail.tsx');
  assert.match(code, /const clonesCount = specialists\.filter\(item => item\.shadowOf\)\.length;/);
  assert.equal(code.match(/stopAllClones\(clonesCount\)/g)?.length, 1, 'the phone list'); assert.match(code, /clonesCount && \(stopping \|\| tab === 'agents'\) \? <ClonesLine /, 'the computer');
});
