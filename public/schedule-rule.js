// One repeat rule for scheduled messages, shared by the server and the form preview so both give the same times.
export const FREQS = ['once', 'minutes', 'hours', 'days', 'weeks', 'months'];
export const PRESETS = ['once', 'daily', 'weekdays', 'weekly', 'custom'];
const LIMITS = { minutes: [5, 720], hours: [1, 12], days: [1, 365], weeks: [1, 52], months: [1, 12], once: [1, 1] };
const DAY = 86400000, pad = value => String(value).padStart(2, '0');
const clock = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? String(value) : '';
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const minutesOf = time => { const [hour, minute] = time.split(':').map(Number); return hour * 60 + minute; };
const timeOf = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

const formats = new Map();
function formatter(tz) {
  if (!formats.has(tz)) formats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  return formats.get(tz);
}
export function localZone() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }
export function validZone(tz) { try { formatter(String(tz)); return true; } catch { return false; } }
function wall(ms, tz) {
  const parts = Object.fromEntries(formatter(tz).formatToParts(new Date(ms)).map(part => [part.type, part.value]));
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), minutes: Number(parts.hour) % 24 * 60 + Number(parts.minute) };
}
/** The date and the time a clock in that zone shows at this moment: { date: '2026-12-31', time: '16:00' }. */
export function clockIn(ms, tz) { const at = wall(ms, tz); return { date: `${at.y}-${pad(at.m)}-${pad(at.d)}`, time: timeOf(at.minutes) }; }
const offset = (ms, tz) => { const at = wall(ms, tz); return Date.UTC(at.y, at.m - 1, at.d) + at.minutes * 60000 - Math.floor(ms / 60000) * 60000; };
// Wall clock in a zone to an instant: a time skipped by a clock change lands just after it, a repeated one on its first pass.
function instant(day, minutes, tz) {
  const guess = day * DAY + minutes * 60000, target = ymd(day);
  const fits = at => { const seen = wall(at, tz); return seen.minutes === minutes && seen.d === target.d && seen.m === target.m && seen.y === target.y; };
  const tries = [guess - offset(guess - 43200000, tz), guess - offset(guess + 43200000, tz)].sort((a, b) => a - b), good = tries.filter(fits);
  return good.length ? good[0] : tries[1];
}
const civil = date => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY);
const dateOf = day => new Date(day * DAY).toISOString().slice(0, 10);
const ymd = day => { const at = new Date(day * DAY); return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() }; };
const weekday = day => ((day + 4) % 7 + 7) % 7;
const monthDays = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function today(tz = localZone(), from = Date.now()) { const at = wall(from, tz); return dateOf(Math.floor(Date.UTC(at.y, at.m - 1, at.d) / DAY)); }

// From the form or an older saved item (time + once/daily/weekdays/weekly) to a full rule; throws a plain sentence when something is off.
export function makeRule(input = {}, { from = Date.now(), tz = '' } = {}) {
  const zone = validZone(input.tz || tz) && (input.tz || tz) ? String(input.tz || tz) : localZone();
  const preset = PRESETS.includes(input.repeat) ? input.repeat : input.freq ? 'custom' : 'once';
  const base = preset === 'custom' ? { ...input } : { freq: { once: 'once', daily: 'days', weekdays: 'weeks', weekly: 'weeks' }[preset], every: 1, times: [input.time], days: preset === 'weekdays' ? [1, 2, 3, 4, 5] : preset === 'weekly' ? (Array.isArray(input.days) && input.days.length ? input.days : [Number(input.day ?? weekday(civil(today(zone, from))))]) : [], date: input.date, start: input.start, end: input.end };
  const freq = FREQS.includes(base.freq) ? base.freq : '';
  if (!freq) throw new Error('Pick how often.');
  const [low, high] = LIMITS[freq], every = freq === 'once' ? 1 : Math.round(Number(base.every ?? 1));
  if (!(every >= low && every <= high)) throw new Error(`Repeat every ${low} to ${high} ${freq}.`);
  const rule = { freq, every, tz: zone, anchor: isDate(base.anchor) ? base.anchor : today(zone, from) };
  if (freq === 'minutes' || freq === 'hours') {
    const start = clock(base.window?.start) || '00:00', end = clock(base.window?.end) || '23:59';
    if (minutesOf(end) < minutesOf(start)) throw new Error('The end time must be after the start time.');
    rule.window = { start, end };
  } else {
    const times = [...new Set((Array.isArray(base.times) ? base.times : [base.time]).map(clock))];
    if (!times.length || times.includes('')) throw new Error('Pick a time, like 09:00.');
    if (times.length > 12) throw new Error('Pick at most 12 times a day.');
    rule.times = times.sort();
  }
  const days = [...new Set((Array.isArray(base.days) ? base.days : []).map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
  if (freq === 'weeks' && !days.length) throw new Error('Pick at least one day of the week.');
  if (['weeks', 'minutes', 'hours'].includes(freq) && days.length) rule.days = days;
  if (freq === 'months') {
    const month = base.month || {};
    if (month.by === 'weekday') {
      const nth = Number(month.nth), day = Number(month.weekday);
      if (![1, 2, 3, 4, -1].includes(nth) || !(day >= 0 && day <= 6)) throw new Error('Pick which weekday of the month.');
      rule.month = { by: 'weekday', nth, weekday: day };
    } else {
      const day = Number(month.day ?? ymd(civil(today(zone, from))).d);
      if (!(day === -1 || (Number.isInteger(day) && day >= 1 && day <= 31))) throw new Error('Pick a day of the month from 1 to 31, or the last day.');
      rule.month = { by: 'day', day };
    }
  }
  if (freq === 'once') {
    if (base.date && !isDate(base.date)) throw new Error('Pick a date.');
    rule.date = base.date || dateOf(civil(today(zone, from)) + (minutesOf(rule.times[0]) <= wall(from, zone).minutes ? 1 : 0));
    rule.times = rule.times.slice(0, 1);
  }
  if (base.start) { if (!isDate(base.start)) throw new Error('Pick a start date.'); rule.start = base.start; rule.anchor = base.start; }
  const end = base.end || {};
  if (freq !== 'once' && end.type === 'date') { if (!isDate(end.date)) throw new Error('Pick an end date.'); if (rule.start && end.date < rule.start) throw new Error('The end date must be after the start date.'); rule.end = { type: 'date', date: end.date }; }
  if (freq !== 'once' && end.type === 'count') { const count = Math.round(Number(end.count)); if (!(count >= 1 && count <= 1000)) throw new Error('End after 1 to 1000 times.'); rule.end = { type: 'count', count }; }
  return rule;
}

function matches(rule, day) {
  const anchor = civil(rule.anchor), wd = weekday(day);
  if (rule.freq === 'once') return day === civil(rule.date);
  if (rule.freq === 'minutes' || rule.freq === 'hours') return !rule.days || rule.days.includes(wd);
  if (rule.freq === 'days') return ((day - anchor) % rule.every + rule.every) % rule.every === 0;
  if (rule.freq === 'weeks') return rule.days.includes(wd) && ((Math.floor((day - wd - (anchor - weekday(anchor))) / 7) % rule.every) + rule.every) % rule.every === 0;
  const at = ymd(day), from = ymd(anchor), months = (at.y - from.y) * 12 + at.m - from.m, size = monthDays(at.y, at.m);
  if ((months % rule.every + rule.every) % rule.every !== 0) return false;
  if (rule.month.by === 'day') return at.d === (rule.month.day === -1 ? size : Math.min(rule.month.day, size));
  return wd === rule.month.weekday && (rule.month.nth === -1 ? at.d + 7 > size : Math.ceil(at.d / 7) === rule.month.nth);
}
function slots(rule) {
  if (rule.times) return rule.times.map(minutesOf);
  const step = rule.every * (rule.freq === 'hours' ? 60 : 1), out = [];
  for (let at = minutesOf(rule.window.start); at <= minutesOf(rule.window.end); at += step) out.push(at);
  return out;
}

// The first send strictly after from, or null when the rule has ended (sent counts the sends so far).
export function nextAt(rule, from = Date.now(), sent = 0) {
  if (rule.end?.type === 'count' && sent >= rule.end.count) return null;
  if (rule.freq === 'once' && sent >= 1) return null;
  const tz = rule.tz || localZone(), times = slots(rule), first = Math.max(civil(today(tz, from)) - 1, rule.start ? civil(rule.start) : -Infinity), last = rule.end?.type === 'date' ? civil(rule.end.date) : Infinity;
  for (let day = first; day <= first + 1500 && day <= last; day++) {
    if (!matches(rule, day)) continue;
    for (const minutes of times) { const at = instant(day, minutes, tz); if (at > from) return new Date(at); }
  }
  return null;
}
export function nextTimes(rule, from = Date.now(), count = 3, sent = 0) {
  const out = [];
  for (let at = from, done = sent; out.length < count; done++) { const next = nextAt(rule, at, done); if (!next) break; out.push(next); at = next.getTime(); }
  return out;
}
// A rule back to the form's preset, so a saved schedule opens in the same place it was made; start and end stay separate.
export function presetOf(rule) {
  if (rule.every !== 1) return 'custom';
  if (rule.freq === 'once') return 'once';
  if (rule.freq === 'days' && rule.times.length === 1) return 'daily';
  if (rule.freq === 'weeks' && rule.times.length === 1 && rule.days.join() === '1,2,3,4,5') return 'weekdays';
  if (rule.freq === 'weeks' && rule.times.length === 1 && rule.days.length === 1) return 'weekly';
  return 'custom';
}
export { timeOf };
