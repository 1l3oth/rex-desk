import { FIELDS } from './count.js';
import { dollars } from './prices.js';
import { allTokens } from './read.js';

const LISTS = { agents: 'agent', tasks: 'task', projects: 'project', models: 'model', accounts: 'account', chats: 'chat' };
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

// The days from one to another (both counted), from the day records of every computer of this person. top: how many of each list, the
// dearest first; what is left out stays in the total.
export function report(records, { book, from = '', to = '9999', top = 100 }) {
  const total = group(), days = new Map(), lists = Object.fromEntries(Object.keys(LISTS).map(name => [name, new Map()]));
  const at = (map, id) => { if (!map.has(id)) map.set(id, group()); return map.get(id); };
  for (const record of records) {
    if (record.day < from || record.day > to) continue;
    for (const row of rowsOf(record)) {
      const cost = dollars(book, row); addTo(total, row, cost); addTo(at(days, row.day), row, cost);
      for (const [name, key] of Object.entries(LISTS)) {
        // Two AIs can have an account or a model of the same name, and a chat without a known id belongs to its agent.
        const id = key === 'model' || key === 'account' ? `${row.ai}|${row[key]}` : key === 'chat' ? row.chat || `|${row.agent}` : row[key], sum = at(lists[name], id); addTo(sum, row, cost);
        if (key === 'chat') { sum.agent = row.agent; if (row.day > (sum.last || '')) sum.last = row.day; }
      }
    }
  }
  const sorted = map => [...map].map(([id, sum]) => ({ id, ...sum })).sort((left, right) => right.dollars - left.dollars || right.tokens - left.tokens);
  return { from, to, total, active: days.size, days: [...days].map(([day, sum]) => ({ day, ...sum })).sort((left, right) => (left.day < right.day ? -1 : 1)),
    ...Object.fromEntries(Object.entries(lists).map(([name, map]) => [name, sorted(map).slice(0, top)])), counts: Object.fromEntries(Object.entries(lists).map(([name, map]) => [name, map.size])) };
}
