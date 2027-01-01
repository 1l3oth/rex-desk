// The whole desk for a page that has it already: only what changed since that page's last answer goes out again. Every piece is
// kept as text with the number of the answer it last changed in, so any number of windows can ask, each from where it stands.
import { randomBytes } from 'node:crypto';

const textOf = value => JSON.stringify(value) ?? 'null';
const pairs = entries => `{${entries.map(([name, text]) => `${JSON.stringify(String(name))}:${text}`).join(',')}}`;

export class DeskAnswer {
  constructor() { this.mark = randomBytes(6).toString('hex'); this.turn = 0; this.parts = new Map(); }
  get tag() { return `"desk-${this.mark}-${this.turn}"`; }
  // A list keeps one text for each of its rows. It counts as new as a whole when its length changes.
  part(name, value, turn) {
    const was = this.parts.get(name), rows = Array.isArray(value) ? value.map(textOf) : null, text = rows ? '' : textOf(value);
    if (!was || !rows !== !was.rows || rows?.length !== was.rows?.length || (!rows && text !== was.text)) { this.parts.set(name, { text, rows, whole: turn, at: [] }); return true; }
    if (!rows) return false;
    let changed = false;
    for (const [index, row] of rows.entries()) if (row !== was.rows[index]) { was.at[index] = turn; changed = true; }
    was.rows = rows; return changed;
  }
  take(desk) {
    const turn = this.turn + 1, now = Object.entries(desk).filter(([, value]) => value !== undefined), names = new Set(now.map(([name]) => name));
    let changed = false;
    for (const [name, value] of now) changed = this.part(name, value, turn) || changed;
    // A piece that is gone is rare: everybody gets the whole desk once.
    for (const name of this.parts.keys()) if (!names.has(name)) { this.parts.delete(name); this.mark = randomBytes(6).toString('hex'); changed = true; }
    if (changed) this.turn = turn;
  }
  // The answer for a page that holds `tag`: null when nothing changed, and the whole desk for a tag not given out here.
  since(tag) {
    const from = String(tag || '').startsWith(`"desk-${this.mark}-`) ? Number.parseInt(String(tag).split('-')[2], 10) : -1;
    if (from === this.turn) return null;
    const all = [...this.parts], whole = ({ text, rows }) => rows ? `[${rows.join(',')}]` : text;
    if (!(from >= 0 && from < this.turn)) return { text: pairs(all.map(([name, part]) => [name, whole(part)])), parts: false };
    const set = all.filter(([, part]) => part.whole > from).map(([name, part]) => [name, whole(part)]);
    const rows = all.filter(([, part]) => part.rows && part.whole <= from).map(([name, part]) => [name, part.rows.map((row, index) => [index, row]).filter(([index]) => part.at[index] > from)]);
    return { text: pairs([['set', pairs(set)], ['rows', pairs(rows.filter(([, news]) => news.length).map(([name, news]) => [name, pairs(news)]))]]), parts: true };
  }
  answer(response, request, desk) {
    this.take(desk);
    const news = this.since(request.headers['if-none-match']), head = { ETag: this.tag, 'Cache-Control': 'no-store' };
    if (!news) { response.writeHead(304, head); return response.end(); }
    response.writeHead(200, { 'Content-Type': 'application/json', ...head, ...(news.parts ? { 'x-desk-parts': '1' } : {}) }); response.end(news.text);
  }
}
