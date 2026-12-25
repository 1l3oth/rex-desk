import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cleanCopy } from '../src/outside/copy.js';
import { temporary } from './helpers.js';

const git = (cwd, args, input) => execFileSync('git', ['-C', cwd, ...args], { input, windowsHide: true }).toString().trim();
function write(root, name, content) {
  mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  writeFileSync(path.join(root, name), content);
}
function repository(files = {}) {
  const root = temporary('outside-project');
  git(root, ['init', '-q']);
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(root, ['config', key, value]);
  for (const [name, content] of Object.entries(files)) write(root, name, content);
  git(root, ['add', '-A', '-f']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'start']);
  return root;
}
function everything(root, base = root, out = {}) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name), name = path.relative(base, full).replaceAll('\\', '/');
    if (lstatSync(full).isSymbolicLink()) out[name] = 'link';
    else if (entry.isDirectory()) everything(full, base, out);
    else out[name] = createHash('sha256').update(readFileSync(full)).digest('hex');
  }
  return out;
}
const names = folder => Object.keys(everything(folder)).sort();
const privateKey = `-----BEGIN ${'RSA '}PRIVATE KEY-----\nabc\n`, token = `gh${'p_'}abcdefghijklmnopqrstuvwxyz0123456789`;

test('the copy holds the files of the last commit, with no git folder and no links, and leaves the project as it was', async () => {
  const project = repository({ 'README.md': 'hi\n', 'src/a.js': 'export const a = 1;\n', 'src/ខ្មែរ 한글.txt': 'x', '.gitignore': 'node_modules/\n*.log\n', 'picture.bin': Buffer.from([0, 1, 2, 3, 10, 13, 0]) });
  write(project, 'README.md', 'changed, not saved\n');
  write(project, 'draft.txt', 'never saved');
  write(project, 'node_modules/x/index.js', 'x');
  const before = everything(project);
  const copy = await cleanCopy(project, { for: 'question' });
  assert.deepEqual(names(copy.folder), ['.gitignore', 'README.md', 'picture.bin', 'src/a.js', 'src/ខ្មែរ 한글.txt']);
  assert.equal(readFileSync(path.join(copy.folder, 'README.md'), 'utf8'), 'hi\n');
  assert.deepEqual([...readFileSync(path.join(copy.folder, 'picture.bin'))], [0, 1, 2, 3, 10, 13, 0]);
  assert.equal(copy.from, git(project, ['rev-parse', 'HEAD']));
  assert.deepEqual(copy.leftOut, []);
  assert.ok(!existsSync(path.join(copy.folder, '.git')));
  assert.deepEqual(everything(project), before);
  assert.ok(!path.relative(project, copy.folder).startsWith('src'));
});

test('key files by name or by text are left out and named', async () => {
  const byName = ['.env', '.env.local', 'config/prod.env', 'server.pem', 'certs/site.crt', 'app.key', 'id_rsa', 'keys/id_ed25519.pub', '.npmrc', 'credentials.json', '.aws/config', '.ssh/known_hosts', '.rexdesk/memory/a.md', 'data/desk.sqlite', 'infra/terraform.tfstate', 'release.jks',
    'a/.env/prod', '.env.d/prod', 'b/.env.local/x', '.docker/config.json', '.dockercfg', '.kube/config', 'kubeconfig', '.azure/token', '.config/gcloud/x', 'home/.codex/auth.json', 'auth.json', '.pgpass', '.my.cnf', '.yarnrc.yml', 'terraform.tfvars', '.vault-token', '.s3cfg', '.boto', 'credentials.csv', 'a.pkcs12', 'a.cert', 'a.keytab', 'x.pem.bak', 'key.pem~', 'db/turso.connection'];
  const byText = { 'notes.md': `the token is ${token}\n`, 'deploy/old.txt': privateKey, 'wide.txt': Buffer.from(`\ufefftoken=${token}`, 'utf16le'), 'glued.txt': `MY_${token}\n`, 'written.json': `{"a":"x\\n${'sk' + '-ant-'}abcdefghijklmnopqrstuv"}`, 'late.js': `${'// filler\n'.repeat(20000)}const k = '${token}';\n` };
  const project = repository({ 'ok.js': 'const password = readPassword();\n', ...Object.fromEntries(byName.map(name => [name, 'x'])), ...byText });
  const copy = await cleanCopy(project, { for: 'task' });
  assert.deepEqual(names(copy.folder), ['ok.js']);
  assert.deepEqual(copy.leftOut, [...byName, ...Object.keys(byText)].sort());
});

test('what git ignores stays out, also when it was committed anyway', async () => {
  const project = repository({ '.gitignore': 'private/\n*.local\n', 'private/plan.md': 'x', 'a.local': 'x', 'keep.md': 'x' });
  write(project, '.git/info/exclude', 'mine.txt\n');
  write(project, 'mine.txt', 'x');
  git(project, ['add', '-f', 'mine.txt']);
  git(project, ['commit', '-q', '-m', 'more']);
  const copy = await cleanCopy(project, { for: 'question' });
  assert.deepEqual(names(copy.folder), ['.gitignore', 'keep.md']);
  assert.deepEqual(copy.leftOut, ['a.local', 'mine.txt', 'private/plan.md']);
});

test('a committed link, another project inside and names that show wrong are left out', async () => {
  const project = repository({ 'keep.md': 'x' });
  const blob = git(project, ['hash-object', '-w', '--stdin'], '../outside.txt'), head = git(project, ['rev-parse', 'HEAD']);
  const add = (mode, sha, name) => git(project, ['-c', 'core.protectNTFS=false', '-c', 'core.protectHFS=false', 'update-index', '--add', '--cacheinfo', `${mode},${sha},${name}`]);
  add('120000', blob, 'shortcut');
  add('160000', head, 'vendor/other');
  const odd = ['photo\u202egnp.exe', 'aux.js', 'trail.', ...(process.platform === 'win32' ? [] : ['a:b'])];
  for (const name of odd) add('100644', blob, name);
  git(project, ['commit', '-q', '-m', 'odd']);
  const copy = await cleanCopy(project, { for: 'question' });
  assert.deepEqual(names(copy.folder), ['keep.md']);
  assert.deepEqual(copy.leftOut, [...odd, 'shortcut', 'vendor/other'].sort());
});

test('a name that is not readable text is left out, not copied under another name', async () => {
  const project = repository(), blob = git(project, ['hash-object', '-w', '--stdin'], 'x');
  const entry = name => Buffer.concat([Buffer.from(`100644 blob ${blob}\t`), name, Buffer.from([0])]);
  const tree = git(project, ['mktree', '-z'], Buffer.concat([entry(Buffer.from('keep.md')), entry(Buffer.from([0x61, 0xff, 0x62]))]));
  git(project, ['update-ref', 'HEAD', git(project, ['commit-tree', tree, '-m', 'bytes'])]);
  const copy = await cleanCopy(project, { for: 'question' });
  assert.deepEqual(names(copy.folder), ['keep.md']);
  assert.deepEqual(copy.leftOut, ['a\ufffdb']);
});

test('a folder that is a link in the project is not copied', async () => {
  const project = repository({ 'keep.md': 'x', 'shared/data.txt': 'committed' }), elsewhere = temporary('outside-elsewhere');
  write(elsewhere, 'data.txt', 'from elsewhere');
  rmSync(path.join(project, 'shared'), { recursive: true });
  symlinkSync(elsewhere, path.join(project, 'shared'), 'junction');
  const copy = await cleanCopy(project, { for: 'question' });
  assert.deepEqual(names(copy.folder), ['keep.md']);
  assert.deepEqual(copy.leftOut, ['shared/data.txt']);
});

test('two names that differ only in capital letters never write over each other', async () => {
  const project = repository({ 'keep.md': 'x' });
  const add = (name, text) => git(project, ['update-index', '--add', '--cacheinfo', `100644,${git(project, ['hash-object', '-w', '--stdin'], text)},${name}`]);
  git(project, ['config', 'core.ignorecase', 'false']);
  add('Case.txt', 'one'); add('case.txt', 'two');
  git(project, ['commit', '-q', '-m', 'case']);
  const copy = await cleanCopy(project, { for: 'question' });
  const made = names(copy.folder).filter(name => name.toLowerCase() === 'case.txt');
  assert.equal(made.length + copy.leftOut.length, 2);
  assert.equal(readFileSync(path.join(copy.folder, 'Case.txt'), 'utf8'), 'one');
});

test('nothing of the project runs while the copy is made', async () => {
  const project = repository({ 'keep.md': 'as committed\n', '.gitattributes': '* filter=mark diff=mark\n' });
  const marker = path.join(temporary('outside-marker'), 'ran').replaceAll('\\', '/');
  const command = `echo ran > "${marker}"`;
  for (const key of ['filter.mark.smudge', 'filter.mark.clean', 'diff.mark.textconv', 'core.fsmonitor']) git(project, ['config', key, command]);
  write(project, '.git/hooks/post-checkout', `#!/bin/sh\n${command}\n`);
  const copy = await cleanCopy(project, { for: 'task' });
  assert.equal(readFileSync(path.join(copy.folder, 'keep.md'), 'utf8'), 'as committed\n');
  assert.ok(!existsSync(marker));
});

test('git settings the app was started with do not point the copy elsewhere', async () => {
  const project = repository({ 'mine.md': 'x' }), other = repository({ 'other.md': 'y' });
  process.env.GIT_DIR = path.join(other, '.git');
  process.env.GIT_OBJECT_DIRECTORY = path.join(other, '.git', 'objects');
  process.env.GIT_COMMON_DIR = path.join(other, '.git');
  try {
    const copy = await cleanCopy(project, { for: 'question' });
    assert.deepEqual(names(copy.folder), ['mine.md']);
  } finally { for (const name of ['GIT_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR']) delete process.env[name]; }
});

test('a project folder inside a bigger repository gives only its own files', async () => {
  const project = repository({ 'top.md': 'x', 'app/a.js': 'a', 'app/lib/b.js': 'b' });
  write(project, 'new/c.txt', 'x');
  const copy = await cleanCopy(path.join(project, 'app'), { for: 'question' });
  assert.deepEqual(names(copy.folder), ['a.js', 'lib/b.js']);
  await assert.rejects(cleanCopy(path.join(project, 'new'), { for: 'question' }), { code: 'no_git' });
});

test('a project that is not saved with git says so', async () => {
  const plain = temporary('outside-plain');
  write(plain, 'a.txt', 'x');
  const fresh = temporary('outside-fresh');
  git(fresh, ['init', '-q']);
  for (const project of [plain, fresh, path.join(plain, 'missing')]) await assert.rejects(cleanCopy(project, { for: 'question' }), { code: 'no_git' });
});

test('a big file is left out, and many files arrive whole', async () => {
  const many = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [`many/${index}.txt`, `${index}\n`.repeat(index * 3)]));
  const project = repository({ ...many, 'huge.bin': Buffer.alloc(21 * 1024 * 1024), 'empty.txt': '' });
  const into = temporary('outside-into');
  const copy = await cleanCopy(project, { for: 'question', into });
  assert.equal(path.dirname(copy.folder), into);
  assert.deepEqual(copy.leftOut, ['huge.bin']);
  assert.equal(names(copy.folder).length, 401);
  for (const [name, content] of Object.entries(many)) assert.equal(readFileSync(path.join(copy.folder, name), 'utf8'), content, name);
});
