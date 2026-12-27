import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { openrouterList } from '../openrouter.js';

const DAY_MS = 86400000, MILLION = 1e6;
// The logs write a version with dashes, the public list with a dot and the maker in front. A date at the end and what stands behind a colon or in brackets is not part of the name.
export const plainName = model => String(model || '').toLowerCase().replace(/^~/, '').replace(/^[^/]*\//, '').replace(/[:[].*$/, '').replace(/[._]/g, '-').replace(/-20\d{6}$/, '');

const amount = value => (value === undefined || value === null || value === '' || !(Number(value) >= 0) ? null : Number(value) * MILLION);
// Dollars for a million tokens. A list that names no price for stored text means it costs what new text costs.
function rates(listed, base) {
  const input = amount(listed.prompt) ?? base?.in ?? null, out = amount(listed.completion) ?? base?.out ?? null;
  if (input === null || out === null) return null;
  const w5 = amount(listed.input_cache_write) ?? base?.w5 ?? input;
  return { in: input, out, read: amount(listed.input_cache_read) ?? base?.read ?? input, w5, w1: amount(listed.input_cache_write_1h) ?? (base?.w1 === base?.w5 ? w5 : base.w1) };
}
export function priceIn(listed) {
  const base = listed && rates(listed); if (!base) return null;
  const tiers = (listed.overrides || []).filter(tier => Number(tier.min_prompt_tokens) > 0).map(tier => ({ over: Number(tier.min_prompt_tokens), ...rates(tier, base) })).sort((a, b) => a.over - b.over);
  return { ...base, ...(tiers.length ? { tiers } : {}) };
}

// The public price list, kept on disk with every change since it was first read: it works offline, a model that left the list keeps
// its price, and a day keeps the price of that day.
export class PriceBook {
  constructor(file, { fetcher = fetch, now = Date.now } = {}) {
    Object.assign(this, { file, fetcher, now, at: 0, models: {} });
    try { const saved = JSON.parse(readFileSync(file, 'utf8')); if (saved?.models) Object.assign(this, { at: Number(saved.at) || 0, models: saved.models }); } catch { /* first start, or a broken file */ }
    this.index();
  }
  index() {
    this.plain = new Map();
    // Of two makers with the same model name the first one listed counts; a cheaper kind of the same model (":batch") never does.
    for (const id of Object.keys(this.models)) { const name = plainName(id); if (!id.includes(':') && !this.plain.has(name)) this.plain.set(name, id); }
  }
  get empty() { return !this.at; }
  due() { return this.now() - this.at > DAY_MS; }
  async refresh(timeoutMs = 20000) {
    let list; try { list = await openrouterList({ fetcher: this.fetcher, timeoutMs }); } catch { return false; }
    const day = new Date(this.now()).toISOString().slice(0, 10);
    for (const item of list) {
      const price = item?.id && priceIn(item.pricing); if (!price) continue;
      const known = this.models[item.id] ||= [];
      if (JSON.stringify(known.at(-1)?.[1]) !== JSON.stringify(price)) { if (known.at(-1)?.[0] === day) known.pop(); known.push([day, price]); }
    }
    this.at = this.now(); this.index();
    try { writeFileSync(`${this.file}.tmp`, JSON.stringify({ at: this.at, models: this.models })); renameSync(`${this.file}.tmp`, this.file); } catch { /* a full disk: read again at the next start */ }
    return true;
  }
  priceOf(model, day = '9999') {
    const known = this.models[model] || this.models[this.plain.get(plainName(model))];
    return known ? (known.findLast(([from]) => from <= day) || known[0])[1] : null;
  }
  // The price step a prompt of this size falls into: a long one costs more with some models.
  stepOf(model, size) { return this.priceOf(model)?.tiers?.findLast(tier => size >= tier.over)?.over || 0; }
}

// What these tokens cost on that day, or null when nobody lists a price. Never a guess.
export function dollars(book, row) {
  if (row.pay === 'free') return 0;
  // Fast answers cost several times as much; the list has a price for them only under a name of their own.
  const price = book.priceOf(row.fast ? `${plainName(row.model)}-fast` : row.model, row.day); if (!price) return null;
  const rate = price.tiers?.findLast(tier => row.over >= tier.over) || price;
  return (row.in * rate.in + row.out * rate.out + row.read * rate.read + row.w5 * rate.w5 + row.w1 * rate.w1) / MILLION;
}
