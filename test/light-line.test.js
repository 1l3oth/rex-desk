import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, workKind } from '../src/work-kind.js';
import { countOf, failedOf, spanOfSteps, timeParts, whenDone, whileItWorks } from '../ui/src/design/line/count.ts';

// The light line of a chat: which picture a step gets, how many stand there, and what is left of them when the turn is over.
test('every tool has the picture of its work, whatever the AI calls it', () => {
  const kinds = {
    read: ['Read', 'Grep', 'Glob', 'read_file', 'desk_task', 'mcp__rex_desk__desk_memory_open'], web: ['WebSearch', 'WebFetch', 'google_web_search', 'mcp__rex_desk__desk_find'],
    write: ['Edit', 'Write', 'MultiEdit', 'apply_patch', 'write_file'], run: ['Bash', 'PowerShell', 'exec_command', 'run_shell_command', 'mcp__rex_desk__desk_job'],
    talk: ['desk_team_task', 'mcp__rex_desk__desk_ask', 'AskUserQuestion', 'SendMessage'], look: ['desk_computer_screenshot', 'mcp__playwright__click', 'view_image'],
    think: ['', undefined, 'TodoWrite', 'Skill', 'somethingNew'],
  };
  for (const [kind, tools] of Object.entries(kinds)) for (const tool of tools) assert.equal(workKind(tool), kind, String(tool));
  assert.deepEqual(Object.keys(kinds).sort(), [...KINDS].sort());
  assert.equal(workKind('Read', { file_path: 'D:/shots/phone.PNG' }), 'look'); assert.equal(workKind('Read', {}, '', { key: 'Looks at a picture' }), 'look');
  // A connected tool nobody listed goes by its own name, and one that is passed on by the name of what it calls.
  assert.deepEqual(['slack_send_message', 'createIssue', 'list_events', 'searchFiles', 'run_query'].map(name => workKind(name, {}, 'other')), ['talk', 'write', 'read', 'web', 'run']);
  assert.equal(workKind('mcp__rex_desk__desk_run', { use: 'calendar/list_events' }), 'read'); assert.equal(workKind('desk_run', { use: 'skill:brag' }), 'think');
});

const step = (at, kind = 'read', more = {}) => ({ id: `s${at}`, kind, words: '', ...more }), many = Array.from({ length: 46 }, (_, at) => step(at, KINDS[at % 7]));
test('up to eight steps stand there one by one; of more, every kind once when it is done', () => {
  const six = [step(1), step(2), step(3, 'run', { state: 'failed' }), step(4), step(5, 'web'), step(6)];
  assert.deepEqual(whenDone(six).map(one => one.kind), ['read', 'read', 'run', 'read', 'web', 'read']); assert.deepEqual(whenDone(six).filter(one => one.failed).map(one => one.id), ['s3']);
  assert.deepEqual(whileItWorks(six), { before: 0, icons: whenDone(six) }); assert.equal(failedOf(six), 1);

  const line = whileItWorks(many); assert.equal(line.before, 38); assert.deepEqual(line.icons.map(one => one.id), many.slice(-8).map(one => one.id));
  const done = whenDone(many); assert.equal(done.length, 7); assert.equal(new Set(done.map(one => one.kind)).size, 7);
  assert.equal(whenDone([...many, step(99, 'run', { state: 'failed' }), step(100, 'run')]).find(one => one.kind === 'run').failed, true, 'one that failed keeps its kind red');
});

test('steps that are not read yet are counted, and have no picture', () => {
  const steps = [step('b', 'think', { behind: 170 }), ...many.slice(0, 5)];
  assert.equal(countOf(steps), 175); assert.deepEqual(whileItWorks(steps).before, 170); assert.equal(whileItWorks(steps).icons.length, 5); assert.equal(whenDone(steps).length, 5);
  assert.equal(countOf([]), 0); assert.deepEqual(whenDone([]), []);
});

test('the time is said in seconds, then minutes, then hours', () => {
  const said = seconds => { const { form, first, second } = timeParts(seconds); return `${form} ${first} ${second}`; };
  assert.deepEqual([0, 13.9, 60, 67, 3599, 3600, 7500, -5, NaN].map(said), ['s 0 0', 's 13 0', 'min 1 0', 'min 1 7', 'min 59 59', 'h 1 0', 'h 2 5', 's 0 0', 's 0 0']);
});

test('a long pause before or after the steps is not counted as work', () => {
  const at = minutes => new Date(Date.UTC(2026, 11, 31, 9, minutes)).toISOString();
  assert.deepEqual(spanOfSteps({ said: at(0), first: at(1), last: at(3), next: at(4) }), { began: at(0), ended: at(4) });
  assert.deepEqual(spanOfSteps({ said: at(0), first: at(240), last: at(243), next: at(244) }), { began: at(240), ended: at(244) }, 'the row before is from hours ago');
  assert.deepEqual(spanOfSteps({ first: at(1), last: at(3), next: at(600) }), { began: at(1), ended: at(3) }, 'cut off, and answered much later');
  assert.deepEqual(spanOfSteps({ first: at(1), last: at(3) }), { began: at(1), ended: at(3) });
});
