import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../ui/src/components/chat/sidebits.tsx', import.meta.url), 'utf8').replace(/\r/g, '');
// The event reader is plain TypeScript inside the component file: cut it out, strip its types and run it.
const start = source.indexOf('export function subagentsFromEvents('), end = source.indexOf('\n}\n', start) + 2;
const subagentsFromEvents = new Function('t', `${stripTypeScriptTypes(source.slice(start, end).replace('export function', 'function'))}; return subagentsFromEvents;`)(text => text);

const at = n => `2026-11-16T09:0${n}:00.000Z`;
const events = [
  { kind: 'agent-tool', tool: 'Agent', id: 'a1', input: { description: 'Find the bug', prompt: 'Look in src' }, createdAt: at(1) },
  { kind: 'agent-tool', tool: 'Read', id: 'r1', parent: 'a1', input: { file: 'src/x.js' }, createdAt: at(2) },
  { kind: 'subagent-done', id: 'a1', text: 'Found it', failed: false, createdAt: at(3) },
  { kind: 'agent-tool', tool: 'Agent', id: 'a2', input: { description: 'Second one' }, createdAt: at(4) },
  { kind: 'agent-tool', tool: 'Agent', id: 'a3', parent: 'a2', input: { description: 'Nested' }, createdAt: at(5) },
];

test('every sub-agent of a chat is listed with its steps and report; a nested one is a step of its parent', () => {
  const subs = subagentsFromEvents(events, { who: 'Bug_Fix' });
  assert.deepEqual(subs.map(item => item.id), ['a1', 'a2']);
  assert.equal(subs[0].steps.length, 1); assert.equal(subs[0].done, true); assert.equal(subs[0].result, 'Found it'); assert.equal(subs[0].who, 'Bug_Fix');
  assert.equal(subs[1].steps.length, 1); assert.equal(subs[1].done, false);
});

test('the Sub-agents tab shows newest first, with a jump button only where the chat can show the card', () => {
  const panel = source.slice(source.indexOf('export function SubAgents('));
  assert.match(panel, /\.sort\(\(left, right\) => String\(right\.at\)\.localeCompare\(String\(left\.at\)\)\)/, 'newest first');
  assert.match(source, /\{onJump \? <button type="button" className="btn small quiet" onClick=\{\(\) => onJump\(item\)\}>\{t`Show in chat`\}<\/button> : null\}/, 'Show in chat only with a jump');
  assert.match(panel, /No sub-agents yet\. When an agent starts one, it is listed here\./);
  assert.match(readFileSync(new URL('../ui/src/classic/side-activity.tsx', import.meta.url), 'utf8'), /onJump=\{jumpToSub\}/, 'the chat side panel can jump; the room panel cannot');
});
