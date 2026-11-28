import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickerHtml } from '../public/chat-pick.js';

const esc = value => String(value).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
const shown = html => /<input type="hidden" id="[^"]+"\s+(?:name="[^"]*"\s+)?value="([^"]*)"/.exec(html)[1];
const accounts = [{ value: '', label: 'Same as everyone' }, { value: 'work', label: 'Work account' }, { value: 'home', label: 'Home account' }];

test('an Account picked on one agent does not show on another agent, either way round', () => {
  // A pick on agent A lands in the page-wide picks; agent B must still show its own saved account.
  const ui = { picks: { 'pp-profile': 'work', 'sp-profile': 'work' } }, ctx = { ui, esc };
  for (const id of ['pp-profile', 'sp-profile']) {
    assert.equal(shown(pickerHtml(ctx, { id, remember: false, value: 'home', items: accounts })), 'home', `${id}: B keeps its own account`);
    assert.equal(shown(pickerHtml(ctx, { id, remember: false, value: '', items: accounts })), '', `${id}: B keeps Same as everyone`);
  }
  ui.picks['pp-profile'] = '';
  assert.equal(shown(pickerHtml(ctx, { id: 'pp-profile', remember: false, value: 'work', items: accounts })), 'work', 'Same as everyone picked on A does not show on B');
  // The old way, for the record: a remembered pick beat the saved value.
  assert.equal(shown(pickerHtml(ctx, { id: 'sp-profile', value: 'home', items: accounts })), 'work');
});

test('every per-agent and per-task picker shows its own saved value, and Assign to and Tell this room are kept per task', () => {
  const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const files = { 'chat.js': ['pp-profile'], 'chat-agents.js': ['sp-profile', 'newagent-project'], 'chat-rooms.js': ['lt-status', 'lt-priority', 'lt-assignee', 'lt-project', 'lt-block-add', 'assign-agent', 'assign-room'] };
  for (const [file, ids] of Object.entries(files)) {
    const text = read(file);
    for (const id of ids) assert.match(text, new RegExp(`pickerHtml\\(ctx, \\{ id: '${id}', remember: false,`), `${file} ${id}`);
  }
  const rooms = read('chat-rooms.js');
  assert.match(rooms, /kept = ui\.assignPicks\?\.\[task\.id\] \|\| \{\}/, 'the pick is read for this task');
  assert.match(rooms, /ui\.assignPicks\[task\] = \{ \.\.\.ui\.assignPicks\[task\], \[id === 'assign-agent' \? 'agent' : 'room'\]: value \}/, 'and saved for this task');
  assert.match(rooms, /value: \(kept\.agent && agents\.some\(agent => agent\.id === kept\.agent\) \? kept\.agent : ''\)/, 'a kept agent that is gone falls back');
});
