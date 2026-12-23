import { createHash } from 'node:crypto';

// When two computers changed one note, the join keeps every line of both. The person is asked only when a note about them now
// says two different things on one point: "Ship on Friday" next to "Ship on Monday".
const splitter = new Intl.Segmenter(undefined, { granularity: 'word' }); // Khmer has no spaces between words.
const NOT = /^(?:no|not|never|without|stop|cannot|.*n't|មិន|កុំ|ឈប់|អត់|គ្មាន|안|못|않.*|없.*|말고)$/, HELPER = /^(?:do|does|did)$/;
// Signs that change the meaning count as words: C++ and C#, -5 and 5.
const isWord = part => part.isWordLike || /[\p{S}#]/u.test(part.segment);
const wordsOf = line => new Set([...splitter.segment(String(line).normalize('NFKC').toLowerCase().replace(/^\s*#+\s/, '').replaceAll('’', "'").replace(/(?<![\p{L}\p{N}])-(?=\d)/gu, '\u2212').replaceAll('ថ្ងៃ', ' ថ្ងៃ '))].filter(isWord).map(part => part.segment));
const mark = line => [...wordsOf(line)].join(' ');
// The same word in its everyday forms: like and likes, 좋아한다 and 좋아하지.
const root = word => (/^[\p{Script=Hangul}]{3,}$/u.test(word) ? word.slice(0, 2) : /^[a-z]{4,}$/.test(word) && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
const linesOf = body => String(body || '').split('\n').map(line => {
  const words = [...wordsOf(line)], roots = new Set(words.filter(word => !NOT.test(word) && !HELPER.test(word)).map(root));
  return { line, mark: words.join(' '), roots, not: words.some(word => NOT.test(word)) };
}).filter(item => item.mark);

function differ(left, right) {
  const shared = [...left.roots].filter(word => right.roots.has(word)).length, less = Math.min(left.roots.size, right.roots.size);
  if (left.not !== right.not) return less > 0 && shared === less;
  // One line that only says more than the other is no disagreement.
  return shared < less && shared >= Math.max(left.roots.size, right.roots.size) / 2;
}

// The pairs of lines on which two copies of a note disagree: [line of the first, line of the second].
export function disputes(first, second) {
  const left = linesOf(first), right = linesOf(second), inLeft = new Set(left.map(item => item.mark)), inRight = new Set(right.map(item => item.mark)), pairs = [];
  const alone = right.filter(item => !inLeft.has(item.mark));
  for (const item of left) if (!inRight.has(item.mark)) for (const other of alone) if (differ(item, other)) pairs.push([item.line, other.line]);
  return pairs;
}

// What is still open: the joined note says both. Once a later edit took one side out, there is nothing left to ask.
export function openDisputes(note, sides) {
  if (!note || note.deleted || note.layer !== 'user' || note.source === 'vault' || note.status === 'archived' || !Array.isArray(sides) || sides.length !== 2) return [];
  const held = new Set(linesOf(note.body).map(item => item.mark));
  return disputes(sides[0], sides[1]).filter(pair => pair.every(line => held.has(mark(line))));
}

// For the question itself: per side only the lines that differ, each once.
export function differing(note, sides) {
  const pairs = openDisputes(note, sides);
  return pairs.length ? [0, 1].map(side => [...new Set(pairs.map(pair => pair[side].trim()))]) : null;
}

// One name for a disagreement, the same on both computers whichever side came first.
export const disputeKey = pairs => createHash('sha256').update(JSON.stringify(pairs.map(pair => pair.map(mark).sort().join('|')).sort())).digest('hex').slice(0, 16);
// Does one answer settle all of these too?
export const covers = (answered, pairs) => { const known = new Set(answered.map(pair => pair.map(mark).sort().join('|'))); return pairs.every(pair => known.has(pair.map(mark).sort().join('|'))); };

// The joined note with the other side's disputed lines taken out. Everything else both computers wrote stays.
export function settle(note, sides, picked) {
  const kept = new Set(linesOf(sides[picked]).map(item => item.mark));
  const out = new Set(openDisputes({ ...note, status: 'active' }, sides).map(pair => mark(pair[1 - picked])).filter(line => !kept.has(line)));
  return String(note.body).split('\n').filter(line => !out.has(mark(line))).join('\n');
}
