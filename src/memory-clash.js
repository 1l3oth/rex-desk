// When two computers changed one note, the join keeps every line of both. The person is asked only when a note about them now
// says two different things on one point: "Ship on Friday" next to "Ship on Monday".
const splitter = new Intl.Segmenter(undefined, { granularity: 'word' }); // Khmer has no spaces between words.
const NOT = new Set(['no', 'not', 'never', 'without', 'stop', 'cannot', 'មិន', 'កុំ', 'ឈប់', '안', '못', '없이']);
const wordsOf = line => new Set([...splitter.segment(String(line).normalize('NFKC').toLowerCase())].filter(part => part.isWordLike).map(part => part.segment.replace('’', "'")));
const mark = line => [...wordsOf(line)].join(' ');
const negated = words => [...words].some(word => NOT.has(word) || word.endsWith("n't"));
const linesOf = body => String(body || '').split('\n').map(line => ({ line, words: wordsOf(line), mark: mark(line) })).filter(item => item.words.size);

function differ(left, right) {
  const shared = [...left].filter(word => right.has(word)).length;
  if (shared < Math.max(left.size, right.size) / 2 && !(shared === Math.min(left.size, right.size) && negated(left) !== negated(right))) return false;
  // One line that only says more than the other is no disagreement, unless what it adds is a "not".
  return shared < Math.min(left.size, right.size) || negated(left) !== negated(right);
}

// The pairs of lines on which two copies of a note disagree: [line of the first, line of the second].
export function disputes(first, second) {
  const left = linesOf(first), right = linesOf(second), inLeft = new Set(left.map(item => item.mark)), inRight = new Set(right.map(item => item.mark)), pairs = [];
  const alone = right.filter(item => !inLeft.has(item.mark));
  for (const item of left) if (!inRight.has(item.mark)) for (const other of alone) if (differ(item.words, other.words)) pairs.push([item.line, other.line]);
  return pairs;
}

// What is still open: the joined note says both. Once a later edit took one side out, there is nothing left to ask.
export function openDisputes(note, sides) {
  if (!note || note.deleted || note.layer !== 'user' || note.source === 'vault' || ['confirmed', 'archived'].includes(note.status) || !Array.isArray(sides) || sides.length !== 2) return [];
  const held = new Set(linesOf(note.body).map(item => item.mark));
  return disputes(sides[0], sides[1]).filter(pair => pair.every(line => held.has(mark(line))));
}

// The joined note with the other side's disputed lines taken out. Everything else both computers wrote stays.
export function settle(note, sides, picked) {
  const kept = new Set(linesOf(sides[picked]).map(item => item.mark));
  const out = new Set(openDisputes({ ...note, status: 'active' }, sides).map(pair => mark(pair[1 - picked])).filter(line => !kept.has(line)));
  return String(note.body).split('\n').filter(line => !out.has(mark(line))).join('\n');
}
