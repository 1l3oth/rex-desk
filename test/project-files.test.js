import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FOLDER_MAX, ProjectFiles } from '../src/project-files.js';

function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rex-project-')), shop = path.join(root, 'shop'), other = path.join(root, 'shop-secret'), data = path.join(shop, 'data');
  for (const dir of ['src/parts', 'docs', 'node_modules/x', '.git', 'empty', 'data/artifacts']) mkdirSync(path.join(shop, dir), { recursive: true });
  mkdirSync(other);
  for (const file of ['README.md', 'b10.js', 'b9.js', '.env', '.env.local', '.env.example', 'server.pem', 'id_rsa', '.npmrc', 'src/app.js', '.DS_Store', 'data/secrets.json']) writeFileSync(path.join(shop, file), 'x');
  writeFileSync(path.join(other, 'plan.md'), 'x');
  const store = { directory: data, media: name => path.join(data, name), config: () => ({ repositories: [{ id: 'r1', name: 'Shop', path: shop }] }), list: kind => kind === 'specialist' ? [{ projectPath: shop, projectSlug: 'shop' }, { projectPath: other, projectSlug: 'shop', shadowOf: 'a1' }, { projectPath: path.join(root, 'elsewhere'), projectSlug: 'Zebra' }] : [] };
  return { root, shop, other, files: new ProjectFiles({ store }) };
}
const names = result => result.entries.map(item => item.name);

test('a project shows its folders first, without heavy folders and keys', async () => {
  const { files, shop } = setup(), top = await files.folder(shop);
  assert.deepEqual(files.projects().map(item => [item.id, item.name, item.here]), [['r1', 'Shop', true], ['', 'Zebra', false]], 'the project of its agent is the same one, a clone folder is none');
  assert.deepEqual(names(top), ['docs', 'empty', 'src', '.env.example', 'b9.js', 'b10.js', 'README.md']);
  assert.equal(top.keys, 5); assert.equal(top.more, 0);
  assert.deepEqual((await files.folder(shop, 'src')).entries, [{ name: 'parts', dir: true }, { name: 'app.js', dir: false }]);
  assert.deepEqual((await files.folder(shop, 'empty')).entries, []);
});

test('nothing outside the project opens, by dots, a full path, a hidden folder or another project', async () => {
  const { files, shop, other } = setup();
  for (const bad of ['..', '../shop-secret', 'src/../../shop-secret', other, 'node_modules', '.git', 'src/../.git', 'data', 'data/artifacts/..']) await assert.rejects(files.folder(shop, bad), /does not open here/, bad);
  for (const bad of ['', other, path.dirname(shop), undefined]) await assert.rejects(files.folder(bad), /not in Rex Desk/);
  await assert.rejects(files.folder(path.join(path.dirname(shop), 'elsewhere')), /not on this computer/);
  await assert.rejects(files.folder(shop, 'gone'), { status: 404 });
  await assert.rejects(files.folder(shop, 'README.md'), /a file, not a folder/);
});

test('the data folder of Rex Desk stays closed when Rex Desk knows it by a link or a short name', async () => {
  const { root, shop, files } = setup(), link = path.join(root, 'rex-data'), store = files.desk.store;
  mkdirSync(path.join(shop, 'data', 'uploads')); writeFileSync(path.join(shop, 'data', 'uploads', 'photo.png'), 'x');
  symlinkSync(path.join(shop, 'data'), link, 'junction'); store.directory = link; store.media = name => path.join(link, name);
  assert.ok(!names(await files.folder(shop)).includes('data')); await assert.rejects(files.folder(shop, 'data'), /does not open here/);
  assert.deepEqual(names(await files.folder(shop, 'data/uploads')), ['photo.png'], 'its uploads still open');
  assert.deepEqual(Object.values(await files.there([path.join(shop, 'data', 'secrets.json')])), [false]);
});

test('a link that leads out of the project, or to a key folder, is left out and refused', async () => {
  const { files, shop, other } = setup();
  symlinkSync(other, path.join(shop, 'out'), 'junction'); symlinkSync(path.join(shop, '.git'), path.join(shop, 'inner'), 'junction'); symlinkSync(path.join(shop, 'docs'), path.join(shop, 'manual'), 'junction');
  const list = names(await files.folder(shop));
  assert.ok(!list.includes('out')); assert.ok(!list.includes('inner')); assert.ok(list.includes('manual'));
  await assert.rejects(files.folder(shop, 'out'), /does not open here/); await assert.rejects(files.folder(shop, 'inner'), /does not open here/);
  assert.deepEqual(await files.folder(shop, 'manual').then(names), []);
});

test('a very full folder shows the first 400 and says how many are left', async () => {
  const { files, shop } = setup();
  for (let at = 0; at < FOLDER_MAX + 7; at++) writeFileSync(path.join(shop, 'docs', `${at}.txt`), '');
  const full = await files.folder(shop, 'docs');
  assert.equal(full.entries.length, FOLDER_MAX); assert.equal(full.more, 7);
});

test('there tells which references still exist, and nothing about files outside', async () => {
  const { files, shop, other } = setup(), at = (...parts) => path.join(shop, ...parts), folder = `${at('src')}/`;
  assert.deepEqual(await files.there([at('src', 'app.js'), folder, at('gone.js'), at('.env'), path.join(other, 'plan.md'), 7]),
    { [at('src', 'app.js')]: true, [folder]: true, [at('gone.js')]: false, [at('.env')]: false, [path.join(other, 'plan.md')]: false });
});

test('a file of dist, build, target or coverage is still there, though the list leaves those folders out', async () => {
  const { files, shop } = setup(), made = ['dist', 'build', 'target', 'coverage'].map(name => path.join(shop, name, 'out.txt'));
  for (const file of made) { mkdirSync(path.dirname(file)); writeFileSync(file, 'x'); }
  assert.deepEqual(await files.there([...made, path.join(shop, 'dist', 'gone.txt'), path.join(shop, 'dist', '.env')]), { ...Object.fromEntries(made.map(file => [file, true])), [path.join(shop, 'dist', 'gone.txt')]: false, [path.join(shop, 'dist', '.env')]: false });
  assert.ok(!names(await files.folder(shop)).includes('dist')); await assert.rejects(files.folder(shop, 'dist'), /does not open here/);
});

test('files and folders that hold keys are left out by every usual name, and the window knows the same names', async () => {
  const { files, shop } = setup(), keys = ['prod.env', '.env.production', '.envrc', '.git-credentials', 'credentials.json', '.credentials.json', 'auth.json', 'login.ppk', 'app.keystore'], before = await files.folder(shop);
  for (const name of keys) writeFileSync(path.join(shop, name), 'x');
  for (const name of ['.ssh', '.aws']) { mkdirSync(path.join(shop, name)); writeFileSync(path.join(shop, name, 'config'), 'x'); }
  for (const name of ['env.js', 'author.json', 'keystore.md']) writeFileSync(path.join(shop, name), 'x');
  const after = await files.folder(shop);
  assert.deepEqual(names(after).filter(name => !names(before).includes(name)), ['author.json', 'env.js', 'keystore.md']); assert.equal(after.keys, before.keys + keys.length + 2);
  await assert.rejects(files.folder(shop, '.ssh'), /does not open here/); assert.deepEqual(Object.values(await files.there([path.join(shop, '.aws', 'config'), path.join(shop, 'prod.env')])), [false, false]);
  const rule = (file, name) => readFileSync(new URL(file, import.meta.url), 'utf8').match(new RegExp('^const ' + name + ' = (.*);\\r?$', 'm'))[1];
  assert.equal(rule('../ui/src/components/files/window.tsx', 'KEYS'), rule('../src/project-files.js', 'SECRET'));
});
