import test from 'node:test';
import assert from 'node:assert/strict';
import { creditLevel, levelOf, levelsNow } from '../ui/src/lib/ai-levels.ts';

const NOW = Date.parse('2026-12-28T01:00:00Z'), later = hours => NOW + hours * 3600000;

test('an account is as full as the limit that ends first, and comes back when that limit does', () => {
  assert.deepEqual(levelOf({ five_hour: { used: 38, resetsAt: later(2) }, seven_day: { used: 29, resetsAt: later(90) } }, NOW), { left: 62, back: later(2) });
  assert.deepEqual(levelOf({ five_hour: { used: 100, resetsAt: later(2) }, seven_day: { used: 100, resetsAt: later(90) } }, NOW), { left: 0, back: later(90) }, 'both are used up: the later one counts');
});

test('a limit past its reset is full again', () => {
  assert.deepEqual(levelOf({ five_hour: { used: 100, resetsAt: later(-1) } }, NOW), { left: 100, back: 0 });
  assert.deepEqual(levelOf({ five_hour: { used: 100, resetsAt: later(-1) }, seven_day: { used: 40, resetsAt: later(50) } }, NOW), { left: 60, back: later(50) });
});

test('an account that was just refused is empty until its limit comes back, whatever its last number was', () => {
  assert.deepEqual(levelOf({ five_hour: { used: 93, status: 'rejected', resetsAt: later(2) }, seven_day: { used: 29, resetsAt: later(90) } }, NOW), { left: 0, back: later(2) });
  assert.deepEqual(levelOf({ five_hour: { used: null, status: 'rejected', resetsAt: later(2) } }, NOW), { left: 0, back: later(2) });
  assert.deepEqual(levelOf({ five_hour: { used: 93, status: 'rejected', resetsAt: later(-1) } }, NOW), { left: 100, back: 0 }, 'past the reset it is full again');
});

test('an account nobody worked on yet has no level: never empty and never full', () => {
  assert.equal(levelOf(undefined, NOW), null); assert.equal(levelOf({}, NOW), null); assert.equal(levelOf({ five_hour: { used: null, resetsAt: later(2) } }, NOW), null);
  assert.equal(creditLevel(null), null); assert.equal(creditLevel({ left: 0, of: 0 }), null);
});

test('the small logo shows the account in use of each AI', () => {
  const desk = { usage: [{ provider: 'claude', profile: '', windows: { five_hour: { used: 90 } } }, { provider: 'claude', profile: 'D:/work', windows: { five_hour: { used: 20 } } }, { provider: 'codex', id: 'codex:default', windows: { five_hour: { used: 50 } } }], config: { agentProfiles: { claude: 'D:/work' } } };
  const left = levels => Object.fromEntries(Object.entries(levels).map(([ai, level]) => [ai, level && level.left]));
  assert.deepEqual(left(levelsNow(desk, undefined, NOW)), { claude: 80, codex: 50, gemini: null, openrouter: null });
  assert.deepEqual(left(levelsNow(desk, { claude: { selected: '' }, openrouter: { profiles: [{ credit: { left: 8.2, of: 20 } }] } }, NOW)), { claude: 10, codex: 50, gemini: null, openrouter: 41 });
  assert.deepEqual(left(levelsNow(undefined)), { claude: null, codex: null, gemini: null, openrouter: null });
});
