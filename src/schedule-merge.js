// Two copies of one schedule, from two computers, made into one. Which copy is "here" makes no difference to the result.
// 0.0.218 keeps the stamps of a copy when it changes it, but not the sum, so such a change shows ("touched") and says on which change it was made.
//  1. Both stamped: the later stamp wins.
//  2. A touched copy wins from the change it was made on.
//  3. A touched copy that a later change already knew loses to it.
//  4. Anything else is not sure: off if one of them is off, and the later time.
//  5. A time that was sent on one computer never comes again.
import { createHash } from 'node:crypto';
import { nextAt } from '../public/schedule-rule.js';

// What a computer notes for itself while it sends. "pending" and the rest say nothing about the schedule on another computer.
const OWN = ['pending', 'held', 'tries', 'rounds', 'failing', 'retryAt', 'told', 'saidAt', 'waits', 'fired'];
const KNOWN_MOST = 8;
export const isOnce = item => (item.rule ? item.rule.freq : item.repeat || 'once') === 'once';
const text = value => (value && typeof value === 'object' && !Array.isArray(value) ? `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${text(value[key])}`).join(',')}}` : Array.isArray(value) ? `[${value.map(text).join(',')}]` : JSON.stringify(value));
const time = value => Date.parse(value || '') || 0;
const later = (left, right) => (time(right) > time(left) ? right : left);
const hash = value => createHash('sha1').update(text(value)).digest('base64url');
export function sharedPart(item) {
  const part = { ...item }; for (const key of OWN) delete part[key];
  if (part.on) delete part.error; // why a try failed; on one that is off it says why
  return part;
}
const sumOf = item => { const { sync: _sync, ...part } = sharedPart(item); return hash(part); };
const editedAt = item => time(item.updatedAt || item.createdAt);
const asStamp = ms => `${ms.toString(36).padStart(9, '0')}.0000.`;
const finished = item => !item.on && Boolean(time(item.lastAt)) && time(item.lastAt) >= time(item.nextAt);
// The settings of a schedule, and whether it is on: what a person changes. Sending changes only the rest, also when the last send switched it off.
const planOf = item => { const part = sharedPart(item); for (const key of ['sent', 'lastAt', 'nextAt', 'missed', 'error', 'sync']) delete part[key]; return hash({ ...part, on: Boolean(item.on) || finished(item) }); };

// Every stamp seen on this copy: a new one has to be later, also when the clock of the other computer is ahead.
export const stampsOn = item => (item ? [asStamp(editedAt(item)), item.sync?.set, item.sync?.run].filter(Boolean) : []);

// sync, as saved. set: the last change of the settings; "~" behind it is a touched copy that won from it, "+" one that was put together because it was not sure.
// run: the last send, or time that was given up; due: the time it was for. known: the touched copies this one comes after. plan: its settings.
// Here also: touched, and only: touched, but with the settings of its stamp, so it was only sent.
function read(item) {
  const saved = item.sync || {}, plan = planOf(item), set = saved.set || '', touched = !set || saved.sum !== sumOf(item), only = touched && Boolean(set) && saved.plan === plan;
  const ran = time(item.lastAt) ? asStamp(time(item.lastAt)) : '', newer = touched && ran > (saved.run || '');
  return { item, plan, set, touched, only, name: `${set} ${plan}`, known: saved.known || [], run: newer ? ran : saved.run || '', due: newer ? later(saved.due, item.lastAt) : saved.due || '' };
}
const setOf = name => name.slice(0, name.lastIndexOf(' '));
const names = list => [...new Set(list)].sort().reverse().slice(0, KNOWN_MOST);
// A touched copy takes the place of an earlier one that was made on the same change.
const knowing = (copy, other = []) => { const mine = copy.touched ? [copy.name, ...copy.known.filter(name => setOf(name) !== copy.set)] : copy.known, sets = new Set(mine.map(setOf)); return names([...mine, ...other.filter(name => !sets.has(setOf(name)))]); };
const seal = (item, sync) => { const made = { ...item }; delete made.sync; return { ...made, sync: { ...sync, plan: planOf(made), sum: sumOf(made) } }; };
const least = copy => copy.set || asStamp(editedAt(copy.item));

// before: the copy as it was saved until now. due: it was sent for this time; without it the settings were changed.
export function stampSchedule(item, stamp, { before = null, due = '' } = {}) {
  const was = before ? read(before) : null, known = was ? knowing(was) : [];
  const set = was ? `${least(was)}${was.set && was.touched && !was.only ? '~' : ''}` : asStamp(editedAt(item));
  return seal(item, due ? { set, run: stamp, due: later(was?.due, due), known } : { set: stamp, run: was?.run || '', due: was?.due || '', known });
}

// A send that did not know the newest settings still counts: the time it was for does not come again.
function notAgain(made, due) {
  if (!made.on || !due || time(made.nextAt) > time(due)) return;
  const next = isOnce(made) || !made.rule ? null : nextAt(made.rule, time(due), Number(made.sent) || 0);
  made.on = Boolean(next); if (next) made.nextAt = next.toISOString();
}
// The settings of the first, and the sends of both.
function take(first, second, set) {
  const ran = first.run >= second.run ? first : second, base = ran === second && second.plan === first.plan ? second : first, due = later(first.due, second.due), a = first.item, b = second.item, made = { ...base.item };
  if (!isOnce(made)) made.sent = Math.max(Number(a.sent) || 0, Number(b.sent) || 0);
  const lastAt = later(a.lastAt, b.lastAt); if (lastAt) made.lastAt = lastAt;
  notAgain(made, due);
  return seal(made, { set, run: ran.run, due: due || '', known: knowing(first, second.known) });
}
function careful(one, two) {
  const [a, b] = [one.item, two.item], first = editedAt(a) !== editedAt(b) ? editedAt(a) > editedAt(b) : text(a) >= text(b), made = { ...(first ? a : b) };
  made.on = Boolean(a.on && b.on); made.nextAt = later(a.nextAt, b.nextAt); made.sent = Math.max(Number(a.sent) || 0, Number(b.sent) || 0);
  const due = later(one.due, two.due) || ''; notAgain(made, due);
  const lastAt = later(a.lastAt, b.lastAt), error = made.on ? '' : [a, b].filter(copy => !copy.on && copy.error).map(copy => copy.error).sort()[0];
  if (lastAt) made.lastAt = lastAt; if (error) made.error = error; else delete made.error;
  const set = [least(one), least(two)].sort()[1], run = [one.run, two.run].sort()[1];
  return seal(made, { set: `${set}+`, run, due, known: names([...knowing(one), ...knowing(two)]) });
}
export function mergeSchedule(left, right) {
  const a = sharedPart(left), b = sharedPart(right); if (text(a) === text(b)) return a;
  // The later stamp first, and of two with the same one the touched copy, then the later send; the rest only makes the order the same on both computers.
  const rank = copy => [copy.set, copy.touched && !copy.only ? 1 : 0, copy.run, time(copy.item.nextAt), text(copy.item)];
  const [x, y] = [read(a), read(b)].sort((one, two) => { const p = rank(one), q = rank(two), at = p.findIndex((value, index) => value !== q[index]); return at < 0 ? 0 : p[at] > q[at] ? -1 : 1; });
  if (x.name === y.name) return take(x, y, least(x));
  const changed = copy => copy.touched && !copy.only;
  if (changed(x)) return x.known.includes(y.name) || !changed(y) ? take(x, y, `${x.set}~`) : careful(x, y);
  if (!y.touched || x.known.includes(y.name)) return take(x, y, x.set);
  // Made on the change that x still is, apart from touched copies that won since.
  if (y.set && y.set >= x.set.replace(/~+$/, '')) return take(y, x, `${x.set}~`);
  return y.only ? take(x, y, x.set) : careful(x, y);
}

// The copy here next to the one in the cloud. item: what to keep here; send: the cloud's copy has to change too; off: the merge switched it off here.
export function mergeCopy(here, cloud) {
  const made = here ? mergeSchedule(here, cloud) : sharedPart(cloud), same = here && made.nextAt === here.nextAt && made.on === here.on;
  const own = Object.fromEntries((same ? OWN.concat(made.on ? 'error' : []) : ['pending']).filter(key => here?.[key] !== undefined).map(key => [key, here[key]]));
  // One that ran on the other computer for the last time is finished, not switched off.
  const done = here && time(made.lastAt) >= time(here.nextAt) && (isOnce(made) || Boolean(made.rule?.end));
  return { item: { ...made, ...own }, send: text(made) !== text(sharedPart(cloud)), off: Boolean(here?.on && !made.on && !done) };
}
