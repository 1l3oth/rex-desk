import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Rex Desk is out of beta: no screen, window title, message, installer text, release note or page a person reads says so.
// Left alone, because nobody sees them: the update channel named beta, an Anthropic request header, and the list of
// words that mark a test site.
const root = path.resolve(import.meta.dirname, '..');
const unseen = [
  ['scripts/release-desktop.mjs', /channel stable\|beta|channels = \['stable', 'beta'\]/],
  ['.github/workflows/desktop.yml', /REX_UPDATE_CHANNEL=beta|beta \(testers\)|options: \[beta, stable, none\]|default: beta$|beta and stable/],
  ['README.md', /\*\*channel\*\*: `beta`|REX_UPDATE_CHANNEL=beta/],
  ['src/coordinator.js', /'anthropic-beta'/],
  ['src/sites.js', /testLabel = /],
];
const word = /(?<![a-z])beta(?![a-z])|베타|បេតា|បែតា/i;
const visible = (file, line) => word.test(line) && !unseen.some(([name, allowed]) => name === file && allowed.test(line));

test('nothing a person can see says Beta', () => {
  const files = execFileSync('git', ['ls-files', 'desktop', 'public', 'src', 'ui', 'scripts', 'skills', 'docs', '.github', '*.md', 'package.json'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(file => /\.(js|mjs|ts|tsx|css|html|json|webmanifest|rs|toml|nsh|nsi|md|yml|ps1|sh)$/.test(file) && !/lock\.json$/.test(file));
  assert.ok(files.includes('desktop/loading/index.html') && files.includes('desktop/src-tauri/src/main.rs') && files.includes('public/i18n/km.json'));
  const found = files.flatMap(file => readFileSync(path.join(root, file), 'utf8').split(/\r?\n/).flatMap((line, index) => visible(file, line) ? [`${file}:${index + 1} ${line.trim().slice(0, 120)}`] : []));
  assert.deepEqual(found, []);
});

test('the check sees the places that said it before', () => {
  for (const [file, line] of [['desktop/loading/index.html', '<h1>Rex Desk <small>Beta</small></h1>'], ['desktop/src-tauri/src/main.rs', '.title("Rex Desk Beta")'], ['src/updates.js', "stage: 'Beta',"], ['README.md', 'Rex Desk is in beta.']]) assert.ok(visible(file, line), file);
  assert.ok(!visible('src/coordinator.js', "headers: { 'anthropic-beta': 'x' }"));
});
