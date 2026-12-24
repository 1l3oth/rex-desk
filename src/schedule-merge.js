// Two copies of one schedule, from two computers, made into one. Which copy is "here" makes no difference to the result.
import { createHash } from 'node:crypto';
import { nextAt } from '../public/schedule-rule.js';

// What a computer notes for itself while it sends. "pending" and the rest say nothing about the schedule on another computer.
const OWN = ['pending', 'held', 'tries', 'rounds', 'failing', 'retryAt', 'told', 'saidAt', 'waits', 'fired'];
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
const asStamp = ms => `${ms.toString(36).padStart(9, '0')}.0000.`;
// The settings of a schedule, and whether it is on: what a person changes. Sending changes only the rest.
const planOf = (item, on = item.on) => { const part = sharedPart(item); for (const key of ['sent', 'lastAt', 'nextAt', 'missed', 'error', 'sync']) delete part[key]; return createHash('sha1').update(text({ ...part, on: Boolean(on) })).digest('base64url'); };
const finished = item => !item.on && Boolean(time(item.lastAt)) && time(item.lastAt) >= time(item.nextAt);
const isPlan = (item, plan) => Boolean(plan) && (planOf(item) === plan || (finished(item) && planOf(item, true) === plan));
// The stamps that count for this copy. One that 0.0.218 only sent keeps its own, with the time of that send.
function stampsOf(item) {
  if (stamped(item)) return item.sync;
  if (!item.sync?.set || !isPlan(item, item.sync.plan)) return null;
  const ran = asStamp(time(item.lastAt));
  return ran > item.sync.run ? { ...item.sync, run: ran, of: item.sync.set, due: later(item.sync.due, item.lastAt) } : item.sync;
}
// Every stamp seen on this copy: a new one has to be later, also when the clock of the other computer is ahead.
export const stampsOn = item => (item ? [asStamp(editedAt(item)), item.sync?.set, item.sync?.run].filter(Boolean) : []);

// set: the last change of the settings. run: the last send, or time that was given up; of: the settings it was for; due: the time it was for.
// before: the copy as it was saved until now. old: the settings of the last copy without stamps; one that still has them was not changed since.
// woke: the change that turned it on. plan: the settings at the last stamp.
export function stampSchedule(item, stamp, { before = null, due = '' } = {}) {
  const was = (before && stampsOf(before)) || { set: asStamp(editedAt(before || item)), run: '', of: '', due: '', ...(before ? { old: planOf(before) } : {}) };
  const sync = { ...was, ...(due ? { run: stamp, of: was.set, due: later(was.due, due) } : { set: stamp, woke: item.on ? (before && !before.on ? stamp : was.woke) : undefined }), plan: planOf(item) };
  return { ...item, sync: { ...sync, sum: sumOf(item) } };
}

function newest(a, b) {
  const order = (first, second) => a.sync[first] !== b.sync[first] ? a.sync[first] > b.sync[first] : a.sync[second] !== b.sync[second] ? a.sync[second] > b.sync[second] : text(a) >= text(b);
  const set = order('set', 'run') ? a : b, ran = order('run', 'set') ? a : b;
  const base = ran.sync.of === set.sync.set ? ran : set, due = later(a.sync.due, b.sync.due), made = { ...base };
  // A send that did not know the newest settings still counts: the time it was for does not come again.
  if (!isOnce(made)) made.sent = Math.max(Number(a.sent) || 0, Number(b.sent) || 0);
  const lastAt = later(a.lastAt, b.lastAt); if (lastAt) made.lastAt = lastAt;
  if (made.on && due && time(made.nextAt) <= time(due)) {
    const next = isOnce(made) || !made.rule ? null : nextAt(made.rule, time(due), Number(made.sent) || 0);
    made.on = Boolean(next); if (next) made.nextAt = next.toISOString();
  }
  return { ...made, sync: { set: set.sync.set, run: ran.sync.run, of: base === ran ? ran.sync.of : '', due, old: set.sync.old, woke: set.sync.woke, plan: planOf(made), sum: sumOf(made) } };
}
// Copies without stamps do not say which change was last, so the careful one of each: off, and the later time.
function careful(a, b) {
  const set = editedAt(a) !== editedAt(b) ? (editedAt(a) > editedAt(b) ? a : b) : text(a) >= text(b) ? a : b, made = { ...set };
  // It keeps which change it has seen, without the sum: as a copy 0.0.218 wrote on.
  const seen = [a.sync, b.sync].filter(sync => sync?.set).sort((left, right) => (left.set === right.set ? (text(left) < text(right) ? 1 : -1) : left.set < right.set ? 1 : -1))[0];
  delete made.sync; if (seen) { const { sum: _sum, ...rest } = seen; made.sync = rest; }
  made.on = Boolean(a.on && b.on); made.nextAt = later(a.nextAt, b.nextAt); made.sent = Math.max(Number(a.sent) || 0, Number(b.sent) || 0);
  const lastAt = later(a.lastAt, b.lastAt), error = made.on ? '' : [a, b].filter(one => !one.on && one.error).map(one => one.error).sort()[0];
  if (lastAt) made.lastAt = lastAt; if (error) made.error = error; else delete made.error;
  return made;
}
// A copy without stamps that lost to the change on the other one: it still has the settings that change was made on, or it was turned on there and this one is only still off.
function passed(item, other, sync) {
  if (isPlan(item, sync.old)) return true;
  return Boolean(other.on && !item.on && sync.woke) && String(item.sync?.set || '') < sync.woke && editedAt(item) <= editedAt(other);
}
export function mergeSchedule(left, right) {
  const a = sharedPart(left), b = sharedPart(right);
  if (text(a) === text(b)) return a;
  const own = [stampsOf(a), stampsOf(b)], other = [b, a];
  const sync = [a, b].map((item, at) => own[at] || (own[1 - at] && passed(item, other[at], own[1 - at]) ? { set: '', run: '', of: '', due: item.lastAt || '' } : null));
  return sync[0] && sync[1] ? newest({ ...a, sync: sync[0] }, { ...b, sync: sync[1] }) : careful(a, b);
}

// The copy here next to the one in the cloud. item: what to keep here; send: the cloud's copy has to change too; off: the merge switched it off here.
export function mergeCopy(here, cloud) {
  const made = here ? mergeSchedule(here, cloud) : sharedPart(cloud), same = here && made.nextAt === here.nextAt && made.on === here.on;
  const own = Object.fromEntries((same ? OWN.concat(made.on ? 'error' : []) : ['pending']).filter(key => here?.[key] !== undefined).map(key => [key, here[key]]));
  // One that ran on the other computer for the last time is finished, not switched off.
  const done = here && time(made.lastAt) >= time(here.nextAt) && (isOnce(made) || Boolean(made.rule?.end));
  return { item: { ...made, ...own }, send: text(made) !== text(sharedPart(cloud)), off: Boolean(here?.on && !made.on && !done) };
}
