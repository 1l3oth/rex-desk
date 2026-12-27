import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
  assert.match(read('features/new-agent/window.tsx'), /<Picker id="newagent-project"[^\n]*value=\{project\}/);
  assert.match(task, /kept = assignPicks\[task\.id\] \|\| \{\}/, 'the pick is read for this task');
  assert.match(task, /assignPicks\[task\.id\] = \{ \.\.\.assignPicks\[task\.id\], \.\.\.change \}/, 'and saved for this task');
  assert.match(task, /useState\(\(kept\.agent && agents\.some\(item => item\.id === kept\.agent\) \? kept\.agent : ''\)/, 'a kept agent that is gone falls back');
  assert.match(task, /<Picker id="assign-agent"[^\n]*keep\(\{ agent: value \}\)/); assert.match(task, /<Picker id="assign-room"[^\n]*keep\(\{ room: value \}\)/);
});
