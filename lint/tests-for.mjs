// Names the tests a change can break, so they run before a push instead of the whole set.
//   node lint/tests-for.mjs <from>..<to>   what these commits changed
//   node lint/tests-for.mjs                what is changed here and not committed yet
//   --names                                only the files, for: npm run test:one -- $(node lint/tests-for.mjs <from>..<to> --names)
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { filesOf } from '../test/ui-source.js';
import { IMPORT, importsOf } from './imports.mjs';
import { git, namesOf, root } from './rules.mjs';

// A file that more tests import than this is the whole app: naming them all would be the whole set again.
const WIDE = 25;
const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
const READS = /\b(?:readFileSync|readFile|readdirSync)\s*\(|\bfrom '\.\/ui-source\.js'|\bls-files\b/;
const WALKS = /\breaddirSync\s*\(|\bls-files\b/;
// Words this long with a space in them are a sentence somebody reads, not a name.
const SENTENCE = 14;

// The helper looks into folders, and it is asked for each word of each test.
const moved = new Map();
function pageFiles(name) {
  if (!moved.has(name)) moved.set(name, new Set(filesOf(name)));
  return moved.get(name);
}
const plain = text => text.replace(/\\(.)/g, '$1').replace(/\s+/g, ' ');
const literalsOf = text => [...text.matchAll(LITERAL)].map(match => match.slice(1).find(part => part !== undefined));

/** A path in a test means this file: whole, or its end behind a folder the test puts in front. */
function names(literal, file) {
  const words = literal.replace(/^(?:\.\.?\/)+/, '').replace(/^\$\{[^}]*\}\/?/, '');
  return /\.\w+$/.test(words) && (file === words || file.endsWith(`/${words}`));
}
const walks = (text, literals, file) => WALKS.test(text) && literals.some(literal => {
  const folder = literal.replace(/^(?:\.\.?\/)+/, '').replace(/\/$/, '');
  return /^(?:src|ui\/src|ui|public|scripts)(?:\/|$)/.test(folder) && file.startsWith(`${folder}/`);
});
function readsText(test, file) {
  if (!READS.test(test.text)) return false;
  if (test.outside.some(literal => names(literal, file)) || walks(test.text, test.outside, file)) return true;
  return test.text.includes('./ui-source.js') && test.outside.some(literal => pageFiles(literal).has(file));
}

// Two whole words of a sentence that stand side by side: looked up first, for the whole text is long.
const pairsOf = text => { const parts = text.split(' '); return parts.slice(1).map((word, index) => `${parts[index]} ${word}`); };
function finder(text) {
  const near = plain(text), pairs = new Set(pairsOf(near));
  return sentence => pairsOf(sentence).slice(1, -1).every(pair => pairs.has(pair)) && near.includes(sentence);
}

/** One test file as this program sees it. */
export function testOf(file, text) {
  const imports = importsOf(file, text), taken = new Set([...text.matchAll(IMPORT)].map(match => match[1]));
  const literals = literalsOf(text).filter(literal => !taken.has(literal));
  return { file, text, imports, outside: literals, sentences: [...new Set(literals.map(plain).filter(words => words.length >= SENTENCE && words.trim().includes(' ')))] };
}

/** changed: files. touched: the text of the functions that changed, old and new. */
export function testsFor({ changed, touched, tests }) {
  const stands = finder(touched), found = { texts: [], words: [], imports: [], wide: [] };
  const importers = new Map(changed.map(file => [file, tests.filter(test => test.imports.includes(file)).length]));
  const narrow = changed.filter(file => importers.get(file) <= WIDE);
  for (const test of tests) {
    if (changed.includes(test.file) || changed.some(file => readsText(test, file))) found.texts.push(test.file);
    else if (test.sentences.some(stands)) found.words.push(test.file);
    else if (test.imports.some(file => narrow.includes(file))) found.imports.push(test.file);
  }
  found.wide = changed.filter(file => importers.get(file) > WIDE).map(file => ({ file, count: importers.get(file) }));
  return found;
}

const isTest = file => /^test\/[^/]+\.test\.js$/.test(file);
function change(range) {
  const given = range ? [range.includes('..') ? range : `${range}..HEAD`] : ['HEAD'];
  const changed = namesOf(git('diff', '--no-renames', '-z', '--name-only', ...given)).filter(file => !file.startsWith('public/app/'));
  if (!range) changed.push(...namesOf(git('ls-files', '-z', '--others', '--exclude-standard')));
  // --function-context: a sentence can stand next to the changed line, in the same function.
  const code = changed.filter(file => /\.(?:[cm]?js|tsx?)$/.test(file) && !file.startsWith('test/'));
  if (!code.length) return { changed, touched: '' };
  const lines = git('diff', '--no-renames', '--function-context', ...given, '--', ...code).split('\n').filter(line => /^[-+ ](?![-+]{2} )/.test(line));
  return { changed, touched: lines.map(line => line.slice(1)).join('\n') };
}

function main(given) {
  const began = performance.now(), range = given.find(word => !word.startsWith('--')), { changed, touched } = change(range);
  const tests = readdirSync(path.join(root, 'test')).map(name => `test/${name}`).filter(isTest).map(file => testOf(file, readFileSync(path.join(root, file), 'utf8')));
  const found = testsFor({ changed, touched, tests }), all = [...found.texts, ...found.words, ...found.imports];
  if (given.includes('--names')) { console.log(all.join(' ')); return; }
  const part = (title, files) => files.length ? `${title} (${files.length}):\n${files.map(file => `  ${file}`).join('\n')}\n` : '';
  console.log([part('Read a changed file as text', found.texts), part('Hold a sentence from the changed code', found.words), part('Import a changed file', found.imports)].join(''));
  for (const { file, count } of found.wide) console.log(`${file}: ${count} tests import it, too many to name. Pick the ones for what you changed; the whole set runs on GitHub.`);
  console.log(`${all.length} of ${tests.length} tests, found in ${((performance.now() - began) / 1000).toFixed(1)} s.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(root, 'lint', 'tests-for.mjs')) main(process.argv.slice(2));
