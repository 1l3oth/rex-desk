import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickerHtml } from '../ui/src/parts/pick.ts';

const esc = value => String(value).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
const shown = html => /<input type="hidden" id="[^"]+"\s+(?:name="[^"]*"\s+)?value="([^"]*)"/.exec(html)[1];
const accounts = [{ value: '', label: 'Same as everyone' }, { value: 'work', label: 'Work account' }, { value: 'home', label: 'Home account' }];

test('an Account picked on one agent does not show on another agent, either way round', () => {
  const ui = { picks: { 'pp-profile': 'work', 'sp-profile': 'work' } }, ctx = { ui, esc };
  for (const id of ['pp-profile', 'sp-profile']) {
    assert.equal(shown(pickerHtml(ctx, { id, remember: false, value: 'home', items: accounts })), 'home', `${id}: B keeps its own account`);
    assert.equal(shown(pickerHtml(ctx, { id, remember: false, value: '', items: accounts })), '', `${id}: B keeps Same as everyone`);
  }
  ui.picks['pp-profile'] = '';
  assert.equal(shown(pickerHtml(ctx, { id: 'pp-profile', remember: false, value: 'work', items: accounts })), 'work', 'Same as everyone picked on A does not show on B');
  assert.equal(shown(pickerHtml(ctx, { id: 'sp-profile', value: 'home', items: accounts })), 'work');
});

test('every per-agent and per-task picker shows its own saved value, and Assign to and Tell this room are kept per task', () => {
  // React pickers take their value from the saved field each time they draw, so one agent's or task's pick never shows on another.
  const read = file => readFileSync(new URL(`../ui/src/${file}`, import.meta.url), 'utf8');
  const files = {
    'classic/side.tsx': [['pp-profile', 'agent.profile']], 'features/agents/page.tsx': [['sp-profile', 'agent.profile']],
    'components/tasks/task.tsx': [['lt-status', 'task.status'], ['lt-priority', 'task.priority'], ['lt-assignee', 'task.assignee'], ['lt-project', 'task.projectSlug']],
  };
  for (const [file, ids] of Object.entries(files)) {
    const text = read(file);
    for (const [id, field] of ids) assert.match(text, new RegExp(`<Picker id="${id}"[^\\n]*value=\\{${field.replace('.', '\\.')} `), `${file} ${id}`);
  }
  const task = read('components/tasks/task.tsx');
  assert.match(task, /<Picker id="lt-block-add"[^\n]*value=""/, 'the add-a-blocker picker starts empty each time');
  assert.match(read('features/agents/actions.tsx'), /<Picker id="newagent-project"[^\n]*value=\{project\}/);
  assert.match(task, /kept = assignPicks\[task\.id\] \|\| \{\}/, 'the pick is read for this task');
  assert.match(task, /assignPicks\[task\.id\] = \{ \.\.\.assignPicks\[task\.id\], \.\.\.change \}/, 'and saved for this task');
  assert.match(task, /useState\(\(kept\.agent && agents\.some\(item => item\.id === kept\.agent\) \? kept\.agent : ''\)/, 'a kept agent that is gone falls back');
  assert.match(task, /<Picker id="assign-agent"[^\n]*keep\(\{ agent: value \}\)/); assert.match(task, /<Picker id="assign-room"[^\n]*keep\(\{ room: value \}\)/);
});
