import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { copyFolders, workFolder } from '../src/work-folder.js';
import { WORKTREE_RULE } from '../src/coordinator.js';

test('an agent\'s work folder sits next to its project on the same drive; without a project it is in the data folder', () => {
  const project = path.join(os.tmpdir(), 'dev', 'products', 'rex-desk'), data = path.join(os.tmpdir(), 'data');
  assert.equal(workFolder(project, data), path.join(os.tmpdir(), 'dev', 'products', 'rex-desk-work'));
  assert.equal(path.parse(workFolder(project)).root, path.parse(project).root, 'same drive as the project');
  assert.equal(workFolder('', data), path.join(data, 'work'));
  assert.match(WORKTREE_RULE, /work folder next to the project/); assert.match(WORKTREE_RULE, /never on drive C:/);
});

test('older versions kept their copy of the app in the data folder or in the work folder of any project', () => {
  const data = path.join(os.tmpdir(), 'data'), site = path.join(os.tmpdir(), 'dev', 'site'), shop = path.join(os.tmpdir(), 'dev', 'shop'), chosen = path.join(os.tmpdir(), 'elsewhere');
  const repositories = [{ path: site }, { name: 'no folder yet' }, { path: shop, workFolder: chosen }];
  assert.deepEqual(copyFolders(data, repositories), [path.join(data, 'runtime'), path.join(data, 'runtime.gone'), path.join(`${site}-work`, 'runtime'), path.join(chosen, 'runtime')]);
  assert.equal(copyFolders(data).length, 2);
});

test('an agent\'s temp folder is never C:\'s temp: a work folder that cannot be made stops the run with a plain reason', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { Store } = await import('../src/store.js');
  const { Desk } = await import('../src/coordinator.js');
  const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
  const store = new Store(temporary('temp-fail')), desk = new Desk(store, { root: temporary('root'), runnerFactory: () => ({}), memoryDirectory: temporary('memory') });
  const project = path.join(temporary('proj'), 'app');
  assert.deepEqual(desk.workTemp(project), { TMP: path.join(`${project}-work`, 'tmp'), TEMP: path.join(`${project}-work`, 'tmp'), TMPDIR: path.join(`${project}-work`, 'tmp') });
  const blocked = path.join(temporary('blocked'), 'site'); writeFileSync(`${blocked}-work`, 'a file where the folder should be');
  assert.throws(() => desk.workTemp(blocked), /could not make the agent's work folder/);
  await desk.shutdown(); store.close();
});

test('a project named by its short Windows path finds its own work folder when git gives the long one (CI temp folders)', { skip: process.platform !== 'win32' || !existsSync('C:\\PROGRA~1') }, () => {
  assert.equal(workFolder('C:\\Program Files', 'D:\\data', [{ path: 'C:\\PROGRA~1', workFolder: 'D:\\chosen-work' }]), path.resolve('D:\\chosen-work'));
});
