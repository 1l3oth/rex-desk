
export const noteKey = line => String(line || '').replace(/^-\s+/, '').replace(/\s+\(\d{4}-\d{2}-\d{2}[^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

export function parseNotes(text) {
  const head = [], sections = new Map(); let section = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) { section = heading[1].trim(); if (!sections.has(section)) sections.set(section, []); continue; }
    if (/^-\s+/.test(line)) { const name = section ?? ''; if (!sections.has(name)) sections.set(name, []); sections.get(name).push(line.trim()); continue; }
    if (section === null && !sections.size) head.push(line);
  }
  while (head.length && !head.at(-1).trim()) head.pop();
  return { head, sections };
}

export function mergeNotes(local, remote, forgotten = {}) {
  const gone = key => forgotten[key]?.gone === true;
  const base = String(local || '') || String(remote || ''), eol = /\r\n/.test(base) ? '\r\n' : '\n';
  const kept = [], seen = new Set(), after = new Map();
  let section = '', firstHeading = -1;
  for (const line of base.split(/(?<=\n)/)) {
    const bare = line.replace(/\r?\n$/, ''), heading = /^##\s+(.+)$/.exec(bare);
    if (heading) { section = heading[1].trim(); if (firstHeading < 0) firstHeading = kept.length; kept.push(line); after.set(section, kept.length); continue; }
    if (/^-\s+/.test(bare)) {
      const key = noteKey(bare.trim());
      if (key && gone(key)) continue;
      if (key) seen.add(key);
      kept.push(line); after.set(section, kept.length); continue;
    }
    kept.push(line);
  }
  const adds = new Map();
  for (const [name, items] of parseNotes(remote).sections) for (const line of items) {
    const key = noteKey(line); if (!key || seen.has(key) || gone(key)) continue;
    seen.add(key); if (!adds.has(name)) adds.set(name, []); adds.get(name).push(line);
  }
  if (!adds.size) return kept.join('');
  const ended = index => { if (index > 0 && !/\n$/.test(kept[index - 1])) kept[index - 1] += eol; };
  const inserts = [];
  for (const [name, lines] of adds) {
    if (after.has(name)) inserts.push([after.get(name), lines.map(line => line + eol)]);
    else if (name === '' && firstHeading >= 0) inserts.push([firstHeading, [...lines.map(line => line + eol), eol]]);
  }
  for (const [index, lines] of inserts.sort((left, right) => right[0] - left[0])) { ended(index); kept.splice(index, 0, ...lines); }
  for (const [name, lines] of adds) {
    if (after.has(name) || (name === '' && firstHeading >= 0)) continue;
    ended(kept.length);
    if (kept.length && kept.join('').trim()) kept.push(eol);
    if (name) kept.push(`## ${name}${eol}`, eol);
    kept.push(...lines.map(line => line + eol));
  }
  return kept.join('');
}

export function mergeForgotten(left = {}, right = {}) {
  const out = {};
  for (const source of [left, right]) for (const [file, notes] of Object.entries(source || {})) {
    out[file] ||= {};
    for (const [key, mark] of Object.entries(notes || {})) if (!out[file][key] || String(mark?.at || '') > String(out[file][key].at || '')) out[file][key] = { gone: Boolean(mark?.gone), at: String(mark?.at || '') };
  }
  return out;
}
export const MERGED_FILES = name => name === 'user.md' || /^workflows\/[a-z0-9._-]+\.md$/.test(name);

const SKIP = new Set('the and for with from that this when then than they them their into onto only also each every before after about what your you our are was were has have had not but its his her him any all one two can may must should will just own does did done goes get gets via per'.split(' '));
const meaning = line => new Set((noteKey(line).match(/[a-z0-9]+/g) || []).filter(word => word.length > 2 && !SKIP.has(word)));

// Agents save the same rule in their own words: of lines sharing most of their words, keep only the newest (last).
export function dropRepeats(lines, { overlap = 0.7, least = 6 } = {}) {
  const sets = lines.map(meaning);
  return lines.filter((line, index) => sets[index].size < least || !sets.slice(index + 1).some(later => {
    if (later.size < least) return false;
    let shared = 0; for (const word of sets[index]) if (later.has(word)) shared++;
    return shared / Math.min(sets[index].size, later.size) >= overlap;
  }));
}

// What changed in a block the agent already read this session: its new and removed lines, or '' when that is not shorter than the block.
export function changedLines(before, after, title) {
  const old = String(before || '').split('\n'), now = String(after || '').split('\n');
  const had = new Set(old), has = new Set(now);
  const added = now.filter(line => line.trim() && !had.has(line)), removed = old.filter(line => line.trim() && !has.has(line));
  if (!added.length && !removed.length) return '';
  const text = [`${title} changed since you last read it. Only the changed lines are here; everything else is as before.`,
    added.length ? `New or changed:\n${added.join('\n')}` : '', removed.length ? `No longer there:\n${removed.join('\n')}` : ''].filter(Boolean).join('\n');
  return text.length < String(after).length * 0.8 ? text : '';
}
