import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// docs/FEATURE-MAP.md: from a cropped screenshot to the feature and its code without searching.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const map = readFileSync(path.join(root, 'docs/FEATURE-MAP.md'), 'utf8');
const named = new Set([...map.matchAll(/`([\w./$-]+\.[a-z][a-z0-9]{1,4})`/g)].map(match => match[1]));
const ids = new Set([...map.matchAll(/^### .+ \(`([a-z0-9-]+)`\)$/gm)].map(match => match[1]));

function walk(folder) {
  return readdirSync(path.join(root, folder)).flatMap(name => {
    const file = `${folder}/${name}`;
    return statSync(path.join(root, file)).isDirectory() ? walk(file) : [file];
  });
}
const ui = walk('ui/src');
const screens = ui.filter(file => /\.tsx$/.test(file) && (file.startsWith('ui/src/features/') || file.startsWith('ui/src/routes/') || /(?:^|[/-])(?:page|pages|panel|view|views|dialog|sheet|window|side|room|inbox|lanes|island|stage|settings|chatlist)\.tsx$/.test(file)));

test('every screen, page, panel and feature file of the app has an entry in docs/FEATURE-MAP.md', () => {
  const missing = screens.filter(file => !named.has(file));
  assert.deepEqual(missing, [], `add these to the right entry of docs/FEATURE-MAP.md (or a new entry): ${missing.join(', ')}`);
});

test('every data-feature on screen names an entry of the feature map', () => {
  const used = new Set(ui.filter(file => /\.tsx?$/.test(file)).flatMap(file => [...readFileSync(path.join(root, file), 'utf8').matchAll(/data-feature="([a-z0-9-]+)"/g)].map(match => match[1])));
  const unknown = [...used].filter(id => !ids.has(id));
  assert.deepEqual(unknown, [], `data-feature ids with no "### Name (\`id\`)" entry: ${unknown.join(', ')}`);
  assert.ok(used.size >= 20, `the main features carry data-feature on their root (${used.size})`);
});

test('every file and reference shot the feature map names still exists', () => {
  const gone = [...named].filter(file => file.includes('/') && !existsSync(path.join(root, file)));
  assert.deepEqual(gone, [], `docs/FEATURE-MAP.md names files that are gone: ${gone.join(', ')}`);
  const shots = [...map.matchAll(/\]\((feature-map\/[\w-]+\.png)\)/g)].map(match => `docs/${match[1]}`);
  assert.ok(shots.length >= 20, `reference shots are linked (${shots.length})`);
  const lost = shots.filter(file => !existsSync(path.join(root, file)));
  assert.deepEqual(lost, [], `missing shots: ${lost.join(', ')}`);
});
