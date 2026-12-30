import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEngine } from '../desktop/engine.mjs';
import { ENGINE, isNode } from '../src/engine.js';
import { temporary } from './helpers.js';

const project = fileURLToPath(new URL('..', import.meta.url));

test('on Windows the server runs as a program that is named Rex Desk, has its icon and version, and is a whole Node', { skip: process.platform !== 'win32' }, async () => {
  const { NtExecutable, NtExecutableResource, Resource, Data } = await import('resedit'), to = path.join(temporary('engine'), ENGINE);
  await makeEngine({ project, to });
  // Reading it like this refuses a signed file: the maker's signature is off, and ours can go on.
  const program = NtExecutable.from(readFileSync(to)), parts = NtExecutableResource.from(program), [details] = Resource.VersionInfo.fromEntries(parts.entries);
  const languages = details.getAllLanguagesForStringValues(), said = details.getStringValues(languages[0]);
  const { version } = JSON.parse(readFileSync(path.join(project, 'desktop/src-tauri/tauri.conf.json'), 'utf8'));
  assert.equal(languages.length, 1);
  assert.deepEqual([said.FileDescription, said.ProductName, said.OriginalFilename, said.FileVersion], ['Rex Desk', 'Rex Desk', ENGINE, version]);
  assert.match(said.Comments, /Node\.js v\d+/, 'it says honestly what it is made of');
  const icon = Data.IconFile.from(readFileSync(path.join(project, 'desktop/src-tauri/icons/icon.ico'))), groups = Resource.IconGroupEntry.fromEntries(parts.entries);
  assert.equal(groups[0].icons.length, icon.icons.length, 'every size of our icon');
  const script = path.join(path.dirname(to), 'try.mjs');
  writeFileSync(script, "import { DatabaseSync } from 'node:sqlite'; new DatabaseSync(':memory:').close(); console.log(process.version, process.execPath);");
  assert.equal(execFileSync(to, [script], { encoding: 'utf8', windowsHide: true }).trim(), `${process.version} ${to}`);
});

test('both names of the program that runs our scripts are known, and the window is not one of them', () => {
  for (const name of ['node', 'node.exe', 'Node.EXE', ENGINE, 'rex-desk-engine']) assert.equal(isNode(name), true, name);
  for (const name of ['rex-desk.exe', 'nodepad.exe', 'claude.exe', '']) assert.equal(isNode(name), false, name);
});
