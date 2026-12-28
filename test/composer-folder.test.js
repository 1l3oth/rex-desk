import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../ui/src/components/chat/composer.tsx', import.meta.url), 'utf8').replace(/\r/g, '');
const start = source.indexOf('const MAX_FOLDER_FILES = ');
const end = source.indexOf('\n}\n', source.indexOf('export function pickFolderFiles')) + 2;
const pickFolderFiles = new Function(`${stripTypeScriptTypes(source.slice(start, end).replace(/export /g, ''))}; return pickFolderFiles;`)();

test('folder selection skips VCS and build directories, keeps regular files, and caps at 20 files', () => {
  const skipped = [
    { name: 'config', webkitRelativePath: 'app/.git/config' },
    { name: 'index.js', webkitRelativePath: 'app/node_modules/pkg/index.js' },
    { name: 'bundle.js', webkitRelativePath: 'app/dist/bundle.js' },
    { name: 'out.js', webkitRelativePath: 'app/build/out.js' },
    { name: 'cache.json', webkitRelativePath: 'app/.next/cache.json' },
    { name: 'mod.pyc', webkitRelativePath: 'app/__pycache__/mod.pyc' },
    { name: 'pyvenv.cfg', webkitRelativePath: 'app/.venv/pyvenv.cfg' },
  ];
  const kept = [
    { name: 'build', webkitRelativePath: 'app/build' },
    ...Array.from({ length: 24 }, (_, index) => ({ name: `f${index}.txt`, webkitRelativePath: `app/src/f${index}.txt` })),
  ];
  const result = pickFolderFiles([...skipped, ...kept]);
  assert.equal(result.truncated, true);
  assert.equal(result.files.length, 20);
  assert.equal(result.files[0].webkitRelativePath, 'app/build');
  assert.equal(result.files[19].webkitRelativePath, 'app/src/f18.txt');

  const onlySkipped = pickFolderFiles(skipped);
  assert.deepEqual(onlySkipped, { files: [], truncated: false });

  const exact = pickFolderFiles(kept.slice(0, 20));
  assert.equal(exact.truncated, false);
  assert.equal(exact.files.length, 20);
});

test('message box + menu offers Attach a folder with a directory picker in normal and embedded boxes', () => {
  assert.match(source, /const attachFolder: Command = \{ name: t\('Attach a folder'\)/);
  assert.match(source, /embedded \? \[attach, attachFolder\] : \[\s*attach,\s*attachFolder,/);
  assert.match(source, /id=\{embedded \? undefined : 'folder-input'\}[^>]*webkitdirectory:/);
  assert.match(source, /name: file\.webkitRelativePath \|\| file\.name \|\| 'pasted-file'/);
  assert.match(source, /const shown = file\.webkitRelativePath \|\| body\.name \|\| file\.name;/);
  assert.match(source, /\{filePicker\}\{folderInput\}/);
});
