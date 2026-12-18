import { tokensOf } from './linked-memory.js';

// The rule check: before an agent acts on a new message or task, the rules and lessons that match the work.
// Safety rules are always in full. Rules that match the work come next, then the person's rules from the last 14 days;
// what does not fit the share is named so the agent opens it, never dropped silently.
export const RULE_KINDS = new Set(['rule', 'lesson', 'safety']);
export const RULE_TOKENS = 1500, FRESH_DAYS = 14;
const STOP = new Set('the and for with that this from your you are was were have has not but all any can will just into when what then them they there their its our out about also than only more most some such each other over very would could should after before while where which who how why use used using make made like one two'.split(' '));
// One form per word, so "commit" in a message meets "commits" in a lesson.
const stem = word => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
const wordsOf = text => new Set((String(text || '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) || []).filter(word => !STOP.has(word)).map(stem));

export function ruleCheck(linked, viewer, { text = '', files = [], action = '', seen = [], budget = RULE_TOKENS, at = Date.now() } = {}) {
  const asked = wordsOf([text, ...files.map(file => String(file).split(/[\\/]/).pop())].join(' ')), already = new Set(seen);
  const fresh = note => note.source === 'person' && at - Date.parse(note.createdAt || note.updatedAt || 0) < FRESH_DAYS * 86400000;
  const rules = linked.reachable(viewer).filter(note => RULE_KINDS.has(note.kind) && note.status !== 'archived'), own = new Map(rules.map(note => [note.id, wordsOf(`${note.name} ${note.body}`)]));
  // A word few rules use says more than one most rules use ("commit" against "change" or "test"), so rarer words weigh more.
  const ruleCount = new Map(); for (const words of own.values()) for (const word of words) if (asked.has(word)) ruleCount.set(word, (ruleCount.get(word) || 0) + 1);
  const weight = word => Math.log(1 + rules.length / ruleCount.get(word));
  const scored = rules.filter(note => !already.has(note.id)).map(note => {
    let score = 0; for (const word of asked) if (own.get(note.id).has(word)) score += weight(word);
    if (action && (note.actions || []).includes(action)) score += 10;
    const always = note.kind === 'safety', recent = fresh(note);
    return { note, score, always, recent };
  }).filter(item => item.always || item.recent || item.score > 0);
  // Safety first, then the best matches (a matching lesson never loses its place to a new rule about something else), then recent ones;
  // the person's layer and the project come before the agent's own.
  const order = { user: 0, project: 1, manager: 2, agent: 3 };
  scored.sort((left, right) => Number(right.always) - Number(left.always) || Number(right.score > 0) - Number(left.score > 0) || right.score - left.score || Number(right.recent) - Number(left.recent) || order[left.note.layer] - order[right.note.layer] || String(right.note.updatedAt).localeCompare(String(left.note.updatedAt)));
  const full = [], named = []; let used = 0;
  for (const item of scored) {
    const line = `- ${item.note.kind === 'safety' ? '(safety) ' : ''}${item.note.body.replace(/\s+/g, ' ').trim()}`;
    if (item.always || used + tokensOf(line) <= budget) { full.push({ item, line }); used += tokensOf(line); } else named.push(item.note);
  }
  if (!full.length && !named.length) return { text: '', ids: [], tokens: 0 };
  const lines = ['Rules and lessons for this work (follow them):', ...full.map(entry => entry.line)];
  if (named.length) lines.push(`Also matching, open these first with desk_memory_open: ${named.map(note => `[[${note.name}]]`).join(', ')}`);
  const out = lines.join('\n');
  return { text: out, ids: [...full.map(entry => entry.item.note.id), ...named.map(note => note.id)], tokens: tokensOf(out) };
}

// Every safety rule the agent can reach, in full, for the start of a chat.
export function safetyText(linked, viewer) {
  const list = linked.reachable(viewer).filter(note => note.kind === 'safety' && note.status !== 'archived');
  return list.length ? `Safety rules (always in force):\n${list.map(note => `- ${note.body.replace(/\s+/g, ' ').trim()}`).join('\n')}` : '';
}
