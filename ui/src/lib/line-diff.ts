// What changed between two texts, line by line: "+" new, "-" gone, " " the same; '…' stands for lines that are left out.
export type LineDiff = { added: number; removed: number; lines: string[] };
const AROUND = 2, MOST = 4_000_000;
// Signs that nobody sees, turn the reading order around, or end a line only for the program that reads it, can make
// code read as something else: they are shown by name.
const TRICKS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\p{Default_Ignorable_Code_Point}]/gu;
export const signs = (text: string) => text.replace(TRICKS, sign => `‹U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}›`);
const linesOf = (text: string | null) => {
  if (!text) return [];
  const lines = signs(text.replaceAll('\r\n', '\n')).split('\n');
  if (!lines.at(-1)) lines.pop();
  return lines;
};

export function lineDiff(before: string | null, after: string | null): LineDiff {
  const old = linesOf(before), now = linesOf(after);
  let start = 0, end = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start++;
  while (end < old.length - start && end < now.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  const gone = old.slice(start, old.length - end), came = now.slice(start, now.length - end), all = old.slice(0, start).map(line => ` ${line}`);
  let added = 0, removed = 0;
  const minus = (line: string) => { all.push(`-${line}`); removed++; }, plus = (line: string) => { all.push(`+${line}`); added++; };
  if (gone.length * came.length > MOST) { gone.forEach(minus); came.forEach(plus); }
  else {
    // The longest run of lines that both have, counted from the end.
    const wide = came.length + 1, best = new Uint16Array((gone.length + 1) * wide);
    for (let i = gone.length - 1; i >= 0; i--) for (let j = came.length - 1; j >= 0; j--) best[i * wide + j] = gone[i] === came[j] ? best[(i + 1) * wide + j + 1] + 1 : Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1]);
    let i = 0, j = 0;
    while (i < gone.length || j < came.length) {
      if (i < gone.length && j < came.length && gone[i] === came[j]) { all.push(` ${gone[i]}`); i++; j++; }
      else if (j >= came.length || (i < gone.length && best[(i + 1) * wide + j] >= best[i * wide + j + 1])) minus(gone[i++]);
      else plus(came[j++]);
    }
  }
  all.push(...old.slice(old.length - end).map(line => ` ${line}`));
  const near = new Set<number>(), lines: string[] = [];
  all.forEach((line, at) => { if (line[0] !== ' ') for (let next = at - AROUND; next <= at + AROUND; next++) near.add(next); });
  if (near.size) all.forEach((line, at) => { if (near.has(at)) lines.push(line); else if (lines.at(-1) !== '…') lines.push('…'); });
  return { added, removed, lines };
}
