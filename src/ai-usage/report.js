import { FIELDS } from './count.js';
import { dollars } from './prices.js';
import { allTokens } from './read.js';

const LISTS = { agents: 'agent', tasks: 'task', projects: 'project', models: 'model', accounts: 'account', chats: 'chat' }, TURN_MS = 8;
const empty = () => ({ tokens: 0, in: 0, out: 0, read: 0, write: 0, answers: 0, dollars: 0, paid: 0, unpriced: 0 });

function add(sum, row, cost) {
  const tokens = allTokens(row);
  sum.tokens += tokens; sum.in += row.in; sum.out += row.out; sum.read += row.read; sum.write += row.w5 + row.w1; sum.answers += row.answers;
  // Without a known price the tokens are shown as such: never as zero dollars.
  if (cost === null) sum.unpriced += tokens; else { sum.dollars += cost; if (row.pay === 'key') sum.paid += cost; }
}
// Every number twice: all AIs together, and each AI for itself.
const group = () => ({ ...empty(), by: {} });
const addTo = (sum, row, cost) => { add(sum, row, cost); add(sum.by[row.ai] ||= empty(), row, cost); };

export const rowsOf = record => record.rows.map(row => ({ day: record.day, agent: record.agent, ...Object.fromEntries(FIELDS.map((key, index) => [key, row[index]])) }));

// One range of days, filled row by row.
class Span {
  constructor(from) { Object.assign(this, { from, total: group(), days: new Map(), lists: Object.fromEntries(Object.keys(LISTS).map(name => [name, new Map()])) }); }
  at(map, id) { let sum = map.get(id); if (!sum) map.set(id, sum = group()); return sum; }
  add(row, cost) {
    addTo(this.total, row, cost); addTo(this.at(this.days, row.day), row, cost);
    for (const [name, key] of Object.entries(LISTS)) {
      // Two AIs can have an account or a model of the same name, and a chat without a known id belongs to its agent.
      const id = key === 'model' || key === 'account' ? `${row.ai}|${row[key]}` : key === 'chat' ? row.chat || `|${row.agent}` : row[key], sum = this.at(this.lists[name], id); addTo(sum, row, cost);
      if (key === 'chat') { sum.agent = row.agent; if (row.day > (sum.last || '')) sum.last = row.day; }
    }
  }
  first(name, top) { return [...this.lists[name]].sort(([, left], [, right]) => right.dollars - left.dollars || right.tokens - left.tokens).slice(0, top).map(([id, sum]) => ({ id, ...sum })); }
}

// The report of several ranges at once, from the day records of every computer of this person. from: the first day of each range ('' is the
// very first). top: how many of each list, the dearest first; what is left out stays in the total.
// A long history has many thousand rows, and the desk does everything else on the same thread: it gets a turn every few milliseconds.
export async function reports(records, { book, from, top = 100 }) {
  let until = performance.now() + TURN_MS;
  const turn = async () => { await new Promise(resolve => { setImmediate(resolve); }); until = performance.now() + TURN_MS; };
  const spans = Object.entries(from).map(([name, day]) => [name, new Span(day)]), done = {};
  for (const record of records) {
    const meant = spans.filter(([, span]) => record.day >= span.from);
    if (meant.length) for (const row of rowsOf(record)) { const cost = dollars(book, row); for (const [, span] of meant) span.add(row, cost); if (performance.now() > until) await turn(); }
    if (performance.now() > until) await turn();
  }
  for (const [name, span] of spans) {
    const lists = {}; for (const list of Object.keys(LISTS)) { lists[list] = span.first(list, top); if (performance.now() > until) await turn(); }
    done[name] = { from: span.from, total: span.total, active: span.days.size, days: [...span.days].map(([day, sum]) => ({ day, ...sum })).sort((left, right) => (left.day < right.day ? -1 : 1)), ...lists, counts: Object.fromEntries(Object.entries(span.lists).map(([list, map]) => [list, map.size])) };
  }
  return done;
}
