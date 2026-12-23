// The line at the desk (Needs you): who stands where, and how one question is cut into a headline and the rest.

// The order the person left it in; whoever comes new joins at the end, so the question in front never changes by itself.
export function lineUp(order: string[], ids: string[]) {
  const here = new Set(ids), known = new Set(order);
  return [...order.filter(id => here.has(id)), ...ids.filter(id => !known.has(id))];
}
export const toFront = (order: string[], id: string) => [id, ...order.filter(other => other !== id)];
export const toBack = (order: string[], id: string) => [...order.filter(other => other !== id), id];
export const behindFirst = (order: string[], id: string) => { const rest = order.filter(other => other !== id); return [...rest.slice(0, 1), id, ...rest.slice(1)]; };

const HEAD = 150;
const unmark = (text: string) => text.replace(/^#+\s+/, '').replace(/\*\*|`/g, '').trim();
// The question itself in big letters, all other words under it. Nothing is ever left out.
export function splitAsk(text: string): { head: string; rest: string } {
  const whole = String(text || '').trim(), first = whole.split('\n')[0], after = whole.slice(first.length);
  const sentences = first.match(/.*?[?？!.។](?=\s|$)|.+$/g)?.map(part => part.trim()).filter(Boolean) || [];
  const at = Math.max(0, sentences.findIndex(part => /[?？]$/.test(part)));
  const head = sentences[at] || first;
  if (head.length > HEAD) return { head: '', rest: whole };
  return { head: unmark(head), rest: `${sentences.filter((_, index) => index !== at).join(' ')}${after}`.trim() };
}

// The question in one line, for the line with Undo. "Is this OK?" says nothing without the piece it is about.
export const shortAsk = (text: string) => { const own = String(text || '').trim().replace(/^Is this OK\?\s*(?=\S)/, ''); return splitAsk(own).head || unmark(own.split('\n')[0]); };

const pieces = (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].map(part => part.segment);
// The one stretch in which two lines differ: [same start, different middle, same end].
export function changedPart(line: string, other: string): [string, string, string] {
  const mine = pieces(line), theirs = pieces(other);
  let start = 0, end = 0;
  while (start < mine.length && start < theirs.length && mine[start] === theirs[start]) start++;
  while (end < mine.length - start && end < theirs.length - start && mine[mine.length - 1 - end] === theirs[theirs.length - 1 - end]) end++;
  return [mine.slice(0, start).join(''), mine.slice(start, mine.length - end).join(''), mine.slice(mine.length - end).join('')];
}

type Shot = { url?: string; title?: string; type?: string };
// Two pictures, one named before and one named after, lie on top of each other with a line to drag.
export function beforeAfter<T extends Shot>(pictures: T[]): [T, T] | null {
  if (pictures.length !== 2 || !pictures.every(picture => picture.url && String(picture.type || '').startsWith('image/'))) return null;
  const is = (word: RegExp) => pictures.filter(picture => word.test(picture.title || ''));
  const before = is(/\bbefore\b/i), after = is(/\bafter\b/i);
  return before.length === 1 && after.length === 1 && before[0] !== after[0] ? [before[0], after[0]] : null;
}

// How many stand in view behind the one in front; the rest are a number at the end of the line.
export const IN_VIEW = 6, FACE = 200;
const WIDE = { at: [0, .7135, .805, .878, .933, .973], size: [1.025, .54, .43, .345, .27, .21] };
const NARROW = { at: [.2, .554, .697, .81, .895, .959], size: [.64, .34, .27, .22, .175, .14] };
export const isNarrow = (width: number) => width < 640;
// The desk's edge is a curve (the same one the page draws): how far below the desk's top it lies at a point from 0 to 1.
const edge = (at: number) => (9 * (1 - at) ** 2 - 14 * at * (1 - at) + 9 * at ** 2) / 100;
export function standAt(place: number, box: { width: number; height: number; top: number }) {
  const narrow = isNarrow(box.width), row = narrow ? NARROW : WIDE, index = Math.min(place, IN_VIEW - 1);
  const size = row.size[index] * Math.min(1, box.top / (narrow ? 300 : 320));
  const x = !narrow && index === 0 ? 156 : row.at[index] * box.width;
  return { x: Math.round(x), y: Math.round(box.top + edge(x / box.width) * (box.height - box.top) + size * FACE * .17), size: Math.round(size * 1000) / 1000 };
}
