// Checks code against the rules in docs/CODE-RULES.md.
//   npm run lint                                 everything
//   npm run lint -- src/team.js                  only these files
//   npm run lint -- --update                     writes the list of old breaks anew, after some were repaired or code moved
//   npm run lint -- --update --grow "<reason>"   for the owner of the rules only: a new rule, or work from before the rules came in
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { BOOK, LIST, breaksIn, changedLines, countsOf, explain, grownRules, isCode, loadList, newOnes, root, shown, totals } from './rules.mjs';

const given = process.argv.slice(2), update = given.includes('--update'), growAt = given.indexOf('--grow'), reason = growAt < 0 ? '' : given[growAt + 1] || '';
const named = given.filter((word, index) => !word.startsWith('--') && index !== growAt + 1).map(file => path.relative(root, path.resolve(file)).replaceAll('\\', '/'));
const sorted = object => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a < b ? -1 : 1));

function save(breaks, old) {
  const next = { ...old, files: sorted(Object.fromEntries(Object.entries(countsOf(breaks)).map(([file, rules]) => [file, sorted(rules)]))) };
  const grown = grownRules(old, next);
  if (grown.length && !reason) {
    console.error(`The list of old breaks would grow, and it may only shrink. Repair the new breaks instead:\n${grown.map(({ rule, from, to }) => `  ${rule}: ${from} before, ${to} now`).join('\n')}`);
    return 1;
  }
  if (grown.length) next.grown = [...old.grown, { day: new Date().toISOString().slice(0, 10), why: reason, added: Object.fromEntries(grown.map(({ rule, from, to }) => [rule, to - from])) }];
  writeFileSync(path.join(root, LIST), `${JSON.stringify(next, null, 1)}\n`);
  console.log(`${LIST} holds ${breaks.length} old breaks in ${Object.keys(next.files).length} files.`);
  return 0;
}

async function check() {
  if (update && named.length) { console.error('Update the list for all code at once, without file names.'); return 1; }
  const wanted = named.filter(isCode);
  if (named.length && !wanted.length) { console.log('No code in these files.'); return 0; }
  const { breaks, rules } = await breaksIn(named.length ? wanted : undefined), old = loadList();
  if (update) return save(breaks, old);
  const fresh = newOnes(breaks, old.files);
  if (!fresh.length) {
    const left = Object.values(totals(old.files)).reduce((sum, count) => sum + count, 0);
    console.log(`No new breaks. ${rules} rules are on; ${left} old breaks stand on the list.`);
    return 0;
  }
  console.error(`New code breaks a rule. Repair these lines (the rules stand in ${BOOK}):\n${explain(shown(fresh, changedLines('HEAD')))}`);
  return 1;
}

process.exitCode = await check().catch(error => { console.error(error.message); return 1; });
