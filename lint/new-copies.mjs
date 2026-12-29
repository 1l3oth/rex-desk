// Finds code that a change copied: the same 8 lines or more in two places, one of them written now.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { changedLines, root, touches } from './rules.mjs';

// On Windows the tool writes \\?\ before a full path.
const placeOf = ({ name, start, end }) => ({ file: path.relative(root, path.resolve(root, name.replace(/^\\\\\?\\/, ''))).replaceAll('\\', '/'), start, end });
const MOST_SHOWN = 10;

export function copiesIn(report, lines) {
  return report.duplicates.map(({ firstFile, secondFile }) => [placeOf(firstFile), placeOf(secondFile)])
    .filter(places => places.some(({ file, start, end }) => writtenWhole(lines, file, start, end)));
}
// A copy counts when most of it is new: a small change inside old double code is not a new copy.
function writtenWhole(lines, file, start, end) {
  let fresh = 0;
  for (let line = start; line <= end; line += 1) if (touches(lines, file, line)) fresh += 1;
  return fresh * 2 > end - start;
}

export function newCopies(base) {
  const folder = mkdtempSync(path.join(tmpdir(), 'rex-copies-'));
  try {
    const tool = path.join(root, 'node_modules/jscpd/run-jscpd.js');
    execFileSync(process.execPath, [tool, '--absolute', '--threshold', '100', '--reporters', 'json', '--output', folder], { cwd: root, stdio: 'ignore', windowsHide: true });
    const copies = copiesIn(JSON.parse(readFileSync(path.join(folder, 'jscpd-report.json'), 'utf8')), changedLines(base, 'HEAD'));
    if (!copies.length) return '';
    const told = copies.slice(0, MOST_SHOWN).map(([one, two]) => `  ${one.file}:${one.start}-${one.end} is the same as ${two.file}:${two.start}-${two.end}`);
    return `The same code stands in two places. Make one function of it and use it in both:\n${told.join('\n')}`;
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
