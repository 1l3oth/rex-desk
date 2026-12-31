// What a file imports from this project, and whether it is there. The type check does not see it for .js files.
import path from 'node:path';

const FIXED = String.raw`^import\b[^'"\n]*|^export\s*(?:type\s*)?[*{][^'"\n]*|^\}\s*from\s*`, WANTED = String.raw`['"](\.\.?\/[^'"\n]+)['"]`;
export const IMPORT = new RegExp(String.raw`(?:${FIXED}|\bawait import\(\s*)${WANTED}`, 'gm');
const AT_THE_TOP = new RegExp(`(?:${FIXED})${WANTED}`, 'gm');
const ENDS = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'];

export const importsOf = (file, text, shape = IMPORT) => [...text.matchAll(shape)].map(match => path.posix.join(path.posix.dirname(file), match[1].replace(/\?.*$/, '')));

/** texts: file and its text. all: every file of the commit. A commit whose test needs a file of the next one cannot be tested alone. */
export function missingImports(texts, all) {
  return texts.flatMap(([file, text]) => importsOf(file, text, AT_THE_TOP).filter(wanted => !wanted.endsWith('.gen') && !ENDS.some(end => all.has(wanted + end))).map(wanted => ({ file, wanted })));
}
