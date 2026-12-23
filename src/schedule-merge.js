// Two copies of one schedule, from two computers, made into one. Which copy is "here" makes no difference to the result.
import { createHash } from 'node:crypto';
import { nextAt } from '../public/schedule-rule.js';

// What a computer notes for itself while it sends. "pending" and the rest say nothing about the schedule on another computer.
const OWN = ['pending', 'held', 'tries', 'rounds', 'failing', 'retryAt', 'told', 'waits', 'fired'];
export const isOnce = item => (item.rule ? item.rule.freq : item.repeat || 'once') === 'once';
const text = value => (value && typeof value === 'object' && !Array.isArray(value) ? `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${text(value[key])}`).join(',')}}` : Array.isArray(value) ? `[${value.map(text).join(',')}]` : JSON.stringify(value));
const time = value => Date.parse(value || '') || 0;
const later = (left, right) => (time(right) > time(left) ? right : left);
export function sharedPart(item) {
  const part = { ...item }; for (const key of OWN) delete part[key];
  if (part.on) delete part.error; // why a try failed; on one that is off it says why
  return part;
}
const sumOf = item => { const { sync: _sync, ...part } = sharedPart(item); return createHash('sha1').update(text(part)).digest('base64url'); };
// 0.0.218 keeps the stamps when it changes a schedule, but not the sum: then they no longer count.
const stamped = item => Boolean(item.sync?.set) && item.sync.sum === sumOf(item);
const editedAt = item => time(item.updatedAt || item.createdAt);

// set: the last change of the settings. run: the last send, or time that was given up; of: the settings it was for; due: the time it was for.
// before: the copy as it was saved until now.
export function stampSchedule(item, stamp, { before = null, due = '' } = {}) {
  const was = before && stamped(before) ? before.sync : { set: `${editedAt(before || item).toString(36).padStart(9, '0')}.0000.`, run: '', of: '', due: '' };
  const sync = due ? { ...was, run: stamp, of: was.set, due: later(was.due, due) } : { ...was, set: stamp };
  return { ...item, sync: { ...sync, sum: sumOf(item) } };
}

function newest(a, b) {
  const set = a.sync.set >= b.sync.set ? a : b, ran = a.sync.run >= b.sync.run ? a : b;
  const base = ran.sync.of === set.sync.set ? ran : set, due = later(a.sync.due, b.sync.due), made = { ...base };
  // A send that did not know the newest settings still counts: the time it was for does not come again.
  if (!isOnce(made)) made.sent = Math.max(Number(a.sent) || 0, Number(b.sent) || 0);
  const lastAt = later(a.lastAt, b.lastAt); if (lastAt) made.lastAt = lastAt;
  if (made.on && due && time(made.nextAt) <= time(due)) {
    const next = isOnce(made) || !made.rule ? null : nextAt(made.rule, time(due), Number(made.sent) || 0);
    made.on = Boolean(next); if (next) made.nextAt = next.toISOString();
  }
  return { ...made, sync: { set: set.sync.set, run: ran.sync.run, of: base === ran ? ran.sync.of : '', due, sum: sumOf(made) } };
}
// Copies without stamps do not say which change was last, so the careful one of each: off, and the later time.
function careful(a, b) {
  const set = editedAt(a) !== editedAt(b) ? (editedAt(a) > editedAt(b) ? a : b) : text(a) >= text(b) ? a : b, made = { ...set };
  delete made.sync;
  made.on = Boolean(a.on && b.on); made.nextAt = later(a.nextAt, b.nextAt); made.sent = Math.max(Number(a.sent) || 0, Number(b.sent) || 0);
  const lastAt = later(a.lastAt, b.lastAt), error = made.on ? '' : [a, b].filter(one => !one.on && one.error).map(one => one.error).sort()[0];
  if (lastAt) made.lastAt = lastAt; if (error) made.error = error; else delete made.error;
  return made;
}
export function mergeSchedule(left, right) {
  const a = sharedPart(left), b = sharedPart(right);
  if (text(a) === text(b)) return a;
  return stamped(a) && stamped(b) ? newest(a, b) : careful(a, b);
}

// The copy here next to the one in the cloud. item: what to keep here; send: the cloud's copy has to change too; off: the merge switched it off here.
export function mergeCopy(here, cloud) {
  const made = here ? mergeSchedule(here, cloud) : sharedPart(cloud), same = here && made.nextAt === here.nextAt && made.on === here.on;
  const own = Object.fromEntries((same ? OWN.concat(made.on ? 'error' : []) : ['pending']).filter(key => here?.[key] !== undefined).map(key => [key, here[key]]));
  // One that ran on the other computer for the last time is finished, not switched off.
  const finished = here && time(made.lastAt) >= time(here.nextAt) && (isOnce(made) || Boolean(made.rule?.end));
  return { item: { ...made, ...own }, send: text(made) !== text(sharedPart(cloud)), off: Boolean(here?.on && !made.on && !finished) };
}
