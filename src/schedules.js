import { randomUUID } from 'node:crypto';
import { inHours } from './specialists.js';
import { latestLocalMain } from './store.js';
import { makeRule, nextAt, nextTimes, PRESETS, presetOf } from '../public/schedule-rule.js';
import { AWAY, markOf } from './outside/mark.js';

const LATE_MS = 5 * 60000, OLD_MS = 86400000, GONE_MS = 7 * OLD_MS;
// A start that keeps failing: three quick tries, then one every five minutes for about an hour.
// A repeat is turned off only when this many rounds in a row failed over at least this long: a while without internet is no reason.
// Only time Rex Desk ran and tried counts: not a sleeping computer (no look for longer than AWAKE_MS), and of a long pause between two tries at most PAUSE_MS.
const QUICK_TRIES = 3, LAST_TRY = 15, RETRY_MS = 5 * 60000, ROUNDS = 3, FAILING_MS = 6 * 3600000, AWAKE_MS = 2 * 60000, PAUSE_MS = 2 * 3600000;
// While it still fails the chat hears it again, once a day at most. Not a full 24 hours, or a computer that is on for a few minutes at the same time each day skips every second day.
const AGAIN_MS = 20 * 3600000;
const sayAgain = (last, now) => !last || (now.getTime() - Date.parse(last) >= AGAIN_MS && new Date(last).toDateString() !== now.toDateString());
// How long a due message waits in silence, and how long for an agent that is working. After that it goes into the chat like a message the person types.
const SAY_MS = 2 * 60000, BUSY_MS = 10 * 60000;
// A start that gives no answer for this long counts as failed. Its message stays with it, so until that start ends or comes through no second one is sent.
const HANG_MS = 15 * 60000, NO_ANSWER = 'The agent gave no answer when it was started.';
// The hour a one-time message gets once the chat was told that Rex Desk keeps trying, with room for the time between two looks.
const HOUR_MS = (LAST_TRY - QUICK_TRIES) * RETRY_MS + 10 * 60000;
const WAITING = { hours: 'for the work hours of the agent', limit: 'for the usage limit to reset', busy: 'because the agent is still working' };
// Loop guard for what an agent sets for itself: a few active follow-ups each, none sooner than this.
export const AGENT_TIMERS_MAX = 10;
const TRY_ID = /^[\w-]{16,64}$/;
const AGENT_TIMER_MIN_MINUTES = 5, AGENT_REPEAT_MIN_MINUTES = 15;
const pad = value => String(value).padStart(2, '0');
export function inMinutes(minutes, from = new Date()) {
  const at = new Date(from.getTime() + Math.ceil(Number(minutes)) * 60000);
  return { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}
// Saved items from before the repeat rule keep their time + once/daily/weekdays/weekly and read as the same rule.
const ruleOf = (item, from = new Date()) => item.rule || makeRule({ ...item, repeat: item.repeat || 'once' }, { from: from.getTime() });
// A repeat whose next time is inside the agents' 5 minute floor starts at the time after it instead of being refused.
const soonest = (rule, next, from, sent, agent) => (agent && next && rule.freq !== 'once' && next.getTime() - from.getTime() < AGENT_TIMER_MIN_MINUTES * 60000 - 60000 ? nextAt(rule, next.getTime(), sent) || next : next);
export function nextRun(item, from = new Date()) { return nextAt(ruleOf(item, from), from.getTime(), Number(item.sent) || 0); }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], NTH = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', '-1': 'last' };
export function describe(rule) {
  const at = (rule.times || []).join(', '), days = (rule.days || []).join() === '1,2,3,4,5' ? 'weekdays' : (rule.days || []).map(day => DAYS[day]).join(', ');
  const every = unit => rule.every === 1 ? `every ${unit}` : `every ${rule.every} ${unit}s`;
  const head = rule.freq === 'once' ? `once on ${rule.date} at ${at}`
    : rule.freq === 'minutes' || rule.freq === 'hours' ? `${every(rule.freq.slice(0, -1))} ${rule.window.start}-${rule.window.end}${days ? ` on ${days}` : ''}`
    : rule.freq === 'days' ? `${every('day')} at ${at}`
    : rule.freq === 'weeks' ? `${rule.every === 1 ? 'every' : `every ${rule.every} weeks on`} ${days} at ${at}`
    : `${every('month')} on ${rule.month.by === 'day' ? (rule.month.day === -1 ? 'the last day' : `day ${rule.month.day}`) : `the ${NTH[rule.month.nth]} ${DAYS[rule.month.weekday]}`} at ${at}`;
  return [head, rule.start ? `from ${rule.start}` : '', rule.end?.type === 'date' ? `until ${rule.end.date}` : rule.end?.type === 'count' ? `${rule.end.count} times` : ''].filter(Boolean).join(', ');
}

// The desk_schedule fields as one repeat rule: a preset (once, daily, weekdays, weekly on days) or a custom rule, with start, end and inMinutes.
function scheduleInput(input = {}, from = new Date()) {
  if (input.inMinutes) return { ...inMinutes(input.inMinutes, from), repeat: 'once', workHours: input.workHours === true };
  const end = input.end?.type === 'date' || input.end?.type === 'count' ? input.end : undefined;
  if (input.repeat !== 'custom') return { repeat: input.repeat || 'once', time: input.time, date: input.date || '', day: input.day ?? null, ...(input.days?.length ? { days: input.days } : {}), start: input.start, end, workHours: input.workHours === true };
  const month = input.monthWeekday ? { by: 'weekday', ...input.monthWeekday } : { by: 'day', day: input.monthDay };
  return { repeat: 'custom', rule: { freq: input.freq, every: input.every ?? 1, times: input.times?.length ? input.times : [input.time], window: input.between, days: input.days, month, date: input.date, start: input.start, end }, workHours: input.workHours === true };
}

const isOnce = item => (item.rule ? item.rule.freq : item.repeat || 'once') === 'once';
const time = value => Date.parse(value || '') || 0, later = (left, right) => (time(right) > time(left) ? right : left);
// The time the last send was for. A send can be late, so the hour it went out counts only when nothing says what it was for.
const doneFor = item => (item.doneAt && item.doneAt === item.lastAt ? item.sentFor : later(item.sentFor, item.lastAt));
// What an edit can change, to see whether two copies say the same.
const saying = item => JSON.stringify([item.text, item.rule || [item.repeat, item.time, item.date, item.day], item.workHours !== false]);
const waiting = item => { const why = item.on && WAITING[item.held]; return why ? { waiting: `It is due and waits ${why}.` } : {}; };
const localTime = (item, options) => new Date(item.nextAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: item.rule?.tz, ...options });
const setterOf = (input, agentId) => input.by === 'agent' && input.setBy?.id && input.setBy.id !== agentId ? { id: String(input.setBy.id), name: String(input.setBy.name || '').slice(0, 80) } : null;

// At a start the cloud's copy takes the place of the one here. On the agent's own computer (own) a time that was sent here does not come again,
// and a message that is with the agent right now stays followed. off: it was on here and is switched off now.
export function takeCopy(here, cloud, own) {
  const { pending: _theirs, ...item } = cloud; if (!own || !here) return { item, off: false, changed: false };
  const { pending } = here, done = doneFor(here); let changed = false;
  if (pending && time(item.nextAt) <= time(pending.time || here.nextAt)) item.pending = pending;
  if (time(done) > time(doneFor(item))) item.sentFor = done;
  if (item.on && done && !item.pending && time(item.nextAt) <= time(done)) {
    if (!isOnce(item)) item.sent = Math.max(Number(here.sent) || 0, Number(item.sent) || 0);
    const from = time(later(done, here.lastAt)), next = isOnce(item) ? null : nextAt(ruleOf(item, new Date(from)), from, Number(item.sent) || 0);
    item.on = Boolean(next); if (next) item.nextAt = next.toISOString(); changed = true;
  }
  // One that ran for the last time is finished, not switched off.
  const finished = time(doneFor(item)) >= time(here.nextAt) && (isOnce(item) || Boolean(item.rule?.end));
  return { item, off: Boolean(here.on && !item.on && !finished), changed };
}

export class Schedules {
  constructor(store, desk) { this.store = store; this.desk = desk; this.ran = 0; this.triedAt = new Map(); this.sending = new Map(); this.silent = new Map(); this.tries = new Map(); this.news = []; }
  list(agentId = '') { return this.store.list('schedmsg').filter(item => !agentId || item.agentId === agentId).sort((left, right) => String(left.nextAt).localeCompare(String(right.nextAt))); }
  // due: the time that was sent or given up with this save.
  save(item, due = '') { const sentFor = later(item.sentFor, due); return this.store.put('schedmsg', item.id, { ...item, ...(sentFor ? { sentFor } : {}) }); }
  // The computer the agent works on has the real copy, so a change from the page or the phone goes there when it is linked, and its answer is shown here.
  // When it is not linked the copy here changes, and that computer gets it from the cloud at its next start.
  async there(agentId) {
    const agent = agentId === 'main' ? null : this.store.get('specialist', agentId), peers = this.desk.peers;
    if (!agent || !peers?.isRemote?.(agent) || !peers.direct(agent.node)) return null;
    const call = (method, route, data) => peers.forward(agent.node, method, route, data);
    try { return { call, items: await call('GET', `/api/specialists/${agentId}/schedules`) }; } catch { return null; }
  }
  // Shown here, never sent to the cloud from here.
  shows(id, item) { if (this.store.get('schedwait', id)) this.store.delete('schedwait', id); if (!item) return this.store.keepCopy('schedmsg', id, null); const { pending: _pending, ...copy } = item; this.store.keepCopy('schedmsg', id, copy); return copy; }
  async createFrom(agentId, input = {}) {
    const there = await this.there(agentId); if (!there || !this.desk.peers.live.get(this.store.get('specialist', agentId).node)?.schedIds) return this.createHere(agentId, input);
    const made = await there.call('POST', `/api/specialists/${agentId}/schedules`, input); return this.shows(made.id, made);
  }
  async removeFrom(id) {
    const item = this.store.get('schedmsg', id), there = item && await this.there(item.agentId);
    if (!there?.items.some(entry => entry.id === id)) return this.remove(id);
    const result = await this.over(id, () => there.call('DELETE', `/api/schedules/${id}`)); this.shows(id, null); return result;
  }
  change(id, input) { return Object.hasOwn(input, 'on') && Object.keys(input).every(key => key === 'on' || key === 'by') ? this.toggle(id, input.on, input.by) : this.update(id, input); }
  async changeFrom(id, input = {}) {
    const item = this.store.get('schedmsg', id), there = item && await this.there(item.agentId), entry = there?.items.find(one => one.id === id);
    if (!entry) {
      const made = this.change(id, input), agent = this.store.get('specialist', made.agentId);
      // The agent's computer does not have this edit yet, so the next change that goes there takes it along.
      if ('text' in input || 'rule' in input || 'repeat' in input) if (agent && this.desk.peers?.isRemote?.(agent)) this.store.put('schedwait', id, { id, at: made.updatedAt, was: this.store.get('schedwait', id)?.was || saying(item) }); return made;
    }
    return this.give(there.call, entry, input);
  }
  // While that computer is asked, a change of this schedule that still waits to go up is held here. Once it has answered, the older change must not go up over it.
  async over(id, ask) {
    const waits = await this.store.cloud?.holdUpload?.('schedmsg', id);
    try { const answer = await ask(); waits?.drop(); return answer; } catch (error) { waits?.release(); throw error; }
  }
  // entry: the copy that computer has now. An edit made here while it was not linked goes along, unless that computer has a newer edit.
  give(call, entry, input) {
    const { id } = entry, put = data => call('PUT', `/api/schedules/${id}`, data), wait = this.store.get('schedwait', id), item = wait && this.store.get('schedmsg', id);
    const newer = wait && saying(entry) !== wait.was && time(entry.updatedAt) > time(wait.at), along = item && !newer && Object.hasOwn(input, 'on') && !('text' in input);
    return this.over(id, async () => {
      if (!along) return this.shows(id, await put(input));
      const whole = { text: item.text, ...(item.rule ? { repeat: 'custom', rule: item.rule } : { repeat: item.repeat, time: item.time, date: item.date, day: item.day }), workHours: item.workHours !== false };
      if (input.on) return this.shows(id, await put(whole));
      // One with no time left to run at goes off as it is. Refused for another reason, the edit still waits here.
      try { await put(whole); } catch (error) { if (!/would never be sent|already passed/.test(error.message)) throw error; }
      return this.shows(id, await put(input));
    });
  }
  create(agentId, input = {}, from = new Date()) {
    if (agentId === 'main') this.desk.specialists.ensureMain(); this.desk.specialists.get(agentId);
    const { text, by = '' } = input, body = String(text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write the message to send.');
    const rule = this.rule(input, from), setBy = setterOf(input, agentId), made = this.sameTry(agentId, input);
    if (made) return saying(made) === saying({ text: body, ...this.shape(rule, input) }) ? made : this.update(made.id, input, from);
    const id = TRY_ID.test(input.id) && !this.store.get('schedmsg', input.id) && !this.store.get('schedgone', input.id) ? input.id : randomUUID();
    const item = { id, agentId, text: body, ...this.shape(rule, input), sent: 0, on: true, createdAt: from.toISOString(), ...(by === 'agent' ? { by } : {}), ...(setBy ? { setBy } : {}) };
    const next = soonest(rule, nextAt(rule, from.getTime(), 0), from, 0, by === 'agent');
    if (!next || next <= from) throw new Error('That time has already passed.');
    if (by === 'agent') this.guard(agentId, rule, next, from, setBy);
    return this.save({ ...item, nextAt: next.toISOString() });
  }
  // Whoever asks for a new one names it, so a second try after no answer is the same schedule.
  sameTry(agentId, input) { const made = TRY_ID.test(input.id) && this.store.get('schedmsg', input.id); return made?.agentId === agentId ? made : null; }
  // A schedule sent over from another computer: the agent here is told once in its own chat, as on the setter's computer.
  createHere(agentId, input = {}) { const again = this.sameTry(agentId, input), made = this.create(agentId, input); if (!again && made.by === 'agent') this.proof(this.desk.specialists.get(agentId), made, made.setBy); return made; }
  // Rex Desk's own line in the chat the schedule was set from (a group chat or a personal one), so a schedule an agent claims is visibly saved;
  // an agent set by another one is told once in its own chat.
  proof(target, item, setBy, fromRun = '') {
    if (!item?.nextAt || !item.rule) return;
    const next = new Date(item.nextAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: item.rule.tz });
    const what = `${describe(item.rule)}, next ${next}. "${item.text.slice(0, 120)}"`, own = target?.runId && this.store.get('run', target.runId);
    const at = (fromRun && this.store.get('run', fromRun)) || own, roomId = at?.roomTurn?.roomId || at?.roomOf;
    const here = at && at.id !== own?.id ? `Scheduled for ${target?.name || 'an agent'}: ${what}` : `Scheduled${setBy ? ` by ${setBy.name || 'another agent'}` : ''}: ${what}`;
    if (roomId && this.desk.rooms?.system) this.desk.rooms.system(roomId, here); else if (at) this.store.event(at.id, 'schedule-set', { message: here, schedule: item.id }, true);
    if (own && at && at.id !== own.id) this.store.event(own.id, 'schedule-set', { message: `Scheduled${setBy ? ` by ${setBy.name || 'another agent'}` : ''}: ${what}`, schedule: item.id }, true);
  }
  // Loop guard for what agents set (for themselves or each other): capped per target, nothing sooner than 5 minutes, repeats at least 15 minutes apart.
  guard(agentId, rule, next, from, setBy, skip = '') {
    if (next.getTime() - from.getTime() < AGENT_TIMER_MIN_MINUTES * 60000 - 60000) throw new Error(`A follow-up must be at least ${AGENT_TIMER_MIN_MINUTES} minutes away. For something still running, use desk_wait instead.`);
    const times = rule.freq === 'once' ? [] : nextTimes(rule, from.getTime(), 12).map(at => at.getTime());
    if (times.some((at, index) => index && at - times[index - 1] < AGENT_REPEAT_MIN_MINUTES * 60000)) throw new Error(`Repeats set by an agent must be at least ${AGENT_REPEAT_MIN_MINUTES} minutes apart.`);
    this.cap(agentId, setBy, skip);
  }
  cap(agentId, setBy, skip = '') {
    if (this.list(agentId).filter(entry => entry.by === 'agent' && entry.on && entry.id !== skip).length >= AGENT_TIMERS_MAX) throw new Error(`${setBy ? 'This agent already has' : 'You already have'} ${AGENT_TIMERS_MAX} scheduled messages set by agents. Remove one no longer needed (desk_schedule action list, then remove) first.`);
  }
  rule(input, from) {
    const custom = input.rule && typeof input.rule === 'object' ? { ...input.rule, repeat: input.repeat || 'custom' } : input;
    if (!PRESETS.includes(custom.repeat || 'once') && !custom.freq) throw new Error('Pick how often: once, every day, weekdays, once a week or custom.');
    return makeRule(custom, { from: from.getTime(), tz: input.tz || input.rule?.tz || '' });
  }
  shape(rule, input) {
    const repeat = presetOf(rule);
    return { rule, repeat, time: rule.times?.[0] || rule.window.start, date: rule.freq === 'once' ? rule.date : '', day: repeat === 'weekly' ? rule.days[0] : null, workHours: input.workHours !== false };
  }
  // Editing keeps the sends so far, so "after 5 times" still counts the ones already sent; a one-time message edited to a new time sends again.
  update(id, input = {}, from = new Date()) {
    const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.');
    const call = this.sending.get(id), ticket = call && this.store.get('delivery', call.delivery);
    if (item.pending || (ticket && !ticket.left)) throw new Error('This message is being sent right now. Try again in a moment.');
    const body = input.text === undefined ? item.text : String(input.text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write the message to send.');
    const rule = this.rule(input, from), sent = rule.freq === 'once' ? 0 : Number(item.sent) || 0, next = soonest(rule, nextAt(rule, from.getTime(), sent), from, sent, input.by === 'agent');
    if (!next) throw new Error('With these settings it would never be sent. Change the end or the date.');
    // Whoever edits becomes the author, so an agent's words never go out as the person's (or the other way round).
    const agent = input.by === 'agent', setBy = setterOf(input, item.agentId);
    if (agent) this.guard(item.agentId, rule, next, from, setBy, item.id);
    const { error, tries, rounds, failing, retryAt, told, saidAt, waits, fired, held, missed, by, setBy: _author, ...rest } = item;
    const updated = { ...rest, ...(agent ? { by: 'agent' } : {}), ...(setBy ? { setBy } : {}), text: body, ...this.shape(rule, input), sent, on: true, nextAt: next.toISOString(), updatedAt: from.toISOString() };
    return this.save(updated);
  }
  // desk_schedule: an agent sets, lists, edits, pauses and removes schedules for itself, or for another agent it may manage.
  async forAgent(caller, target, input = {}, from = new Date(), fromRun = '') {
    const own = caller.id === target.id;
    if (!own && !(caller.id === 'main' || caller.manager || (caller.projectSlug && caller.projectSlug === target.projectSlug))) throw new Error(`Only Rex Agent, a manager agent or an agent of the same project can set schedules for ${target.name}. Ask one of them, or desk_team_task ${target.name} to set it itself.`);
    const remote = target.id !== 'main' && this.desk.peers?.isRemote?.(target);
    if (remote && !this.desk.peers.direct(target.node)) throw new Error(`${target.name} works on ${this.desk.peers.deviceName(target.node)}, which cannot be reached now. Try again when it is on.`);
    const call = (method, route, data) => this.desk.peers.forward(target.node, method, route, data);
    const items = async () => remote ? await call('GET', `/api/specialists/${target.id}/schedules`) : this.list(target.id);
    const shown = item => ({ id: item.id, text: item.text, repeat: item.repeat, rule: item.rule, on: item.on, nextAt: item.nextAt, ...(item.setBy ? { setBy: item.setBy.name } : {}), ...(item.error ? { error: item.error } : {}), ...(item.workHours !== false ? { workHours: true } : {}), ...waiting(item) });
    if (input.action === 'list') return (await items()).map(shown);
    const marked = markOf(this.store, fromRun), keep = made => { if (marked) this.store.put('schedmsg', made.id, { ...this.store.get('schedmsg', made.id), marked }); return shown(made); };
    if (marked && remote) throw new Error(AWAY);
    const setBy = own ? null : { id: caller.id, name: caller.id === 'main' ? 'Rex Agent' : caller.name };
    const plan = input.action === 'create' || input.action === 'edit' ? { text: input.text, ...scheduleInput(input, from), by: 'agent', ...(setBy ? { setBy } : {}) } : null;
    const again = `${caller.id} ${target.id} ${String(input.text || '').trim()}`, far = async () => {
      const name = this.tries.get(again) || randomUUID(); this.tries.set(again, name);
      const made = await call('POST', `/api/specialists/${target.id}/schedules`, { ...plan, id: name }); this.tries.delete(again); return this.shows(made.id, made);
    };
    if (input.action === 'create') { const made = remote ? await far() : this.create(target.id, plan, from); this.proof(target, made, setBy, fromRun); return keep(made); }
    const item = (await items()).find(entry => entry.id === String(input.id || ''));
    if (!item) throw new Error(`${own ? 'You have' : `${target.name} has`} no schedule with that id. Call desk_schedule with action list${own ? '' : ` and agent ${target.name}`}.`);
    if (input.action === 'remove') { if (!remote) return this.remove(item.id); const result = await this.over(item.id, () => call('DELETE', `/api/schedules/${item.id}`)); this.shows(item.id, null); return result; }
    if (input.action === 'pause' || input.action === 'resume') return shown(remote ? await this.give(call, item, { on: input.action === 'resume', by: 'agent' }) : this.toggle(item.id, input.action === 'resume', 'agent'));
    if (input.action === 'edit' && input.workHours === undefined) plan.workHours = item.workHours !== false;
    if (input.action === 'edit') return remote ? shown(await this.give(call, item, plan)) : keep(this.update(item.id, plan, from));
    throw new Error('Pick an action: create, list, edit, pause, resume or remove.');
  }
  remove(id) { const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.'); this.desk.forgetDelivery(item.pending?.delivery); for (const ticket of this.leftOver(id)) this.desk.forgetDelivery(ticket.id); this.store.transaction(() => { this.store.put('schedgone', id, { id, agentId: item.agentId, at: new Date().toISOString() }); this.store.delete('schedmsg', id); if (this.store.get('schedwait', id)) this.store.delete('schedwait', id); }); return { removed: true }; }
  toggle(id, on, by = '') {
    const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.');
    if (on && !item.on && by === 'agent' && item.by === 'agent') this.cap(item.agentId, item.setBy, item.id);
    const now = new Date(), next = on ? nextRun(item, now) : null;
    if (on && !next && item.rule?.end) throw new Error('This message has reached its end. Edit it to send it again.');
    if (on && (!next || next <= now)) throw new Error('That time has already passed. Pick a new time.');
    const { tries, rounds, failing, retryAt, told, saidAt, waits, fired, held, ...rest } = item;
    const updated = { ...rest, on: Boolean(on) && Boolean(next), ...(next ? { nextAt: next.toISOString() } : {}), updatedAt: now.toISOString() };
    return this.save(updated);
  }
  // Every computer can have a copy of a schedule. Only the one the agent works on uses its copy; here it is not touched at all.
  ours(item) { return item.agentId === 'main' || this.desk.peers?.owns?.(item.agentId) !== false; }
  async tick(at = new Date()) {
    const since = this.clock ? at.getTime() - this.clock.getTime() : 0; if (since > 0 && since <= AWAKE_MS) this.ran += since;
    this.clock = at;
    for (const ticket of this.leftOver()) { try { this.settleLeft(ticket); } catch (error) { this.desk.forgetDelivery(ticket.id); console.error(`${new Date().toISOString()} ${error.message}`); } }
    for (const item of this.list().filter(entry => entry.pending && this.ours(entry))) { try { this.settle(item); } catch (error) { this.failed(item.id, error); } }
    // Paused while its start still hangs: it is followed like the others.
    for (const [id, call] of [...this.sending]) { const item = this.store.get('schedmsg', id), ticket = this.store.get('delivery', call.delivery); if (item && !item.on && this.ours(item) && ticket && !ticket.left && this.hangs(call.delivery)) this.noAnswer(id, call.delivery, call.time); }
    for (const item of this.list().filter(entry => entry.on && entry.nextAt && Date.parse(entry.nextAt) <= at.getTime() && !(Date.parse(entry.retryAt || 0) > at.getTime()) && this.ours(entry))) {
      const call = this.sending.get(item.id), ticket = call && this.store.get('delivery', call.delivery); if (ticket && !ticket.left) { if (this.hangs(call.delivery)) this.noAnswer(item.id, call.delivery, call.time); else this.late(item, 'it got no answer when it started the agent'); continue; }
      try { await this.send(item.id, at); } catch (error) { if (this.ours(item)) this.failed(item.id, error); }
    }
    this.tellNews();
  }
  // A one-time message that could have started more than a day ago is old news: it must not start work out of the blue.
  // One kept for work hours could not start before they began, so its day counts from there. When the chat was told that it waits, it still starts later, up to a week after its time.
  old(item, hours, at) {
    const last = at.getTime() - OLD_MS, gone = at.getTime() - Date.parse(item.nextAt) > GONE_MS; let open = Date.parse(item.nextAt); if (!isOnce(item) || open >= last) return false;
    if (item.tries >= QUICK_TRIES && at.getTime() - Date.parse(item.saidAt || 0) < HOUR_MS) return false;
    if (!gone && item.waits === item.nextAt) return false;
    if (!gone && item.workHours !== false && hours?.on) for (const week = open + 7 * OLD_MS; open < week && !inHours(hours, new Date(open)); open += 5 * 60000) if (open >= last) return false;
    const { held, retryAt, ...rest } = item;
    this.save({ ...rest, on: false }, item.nextAt); this.report('old', item, gone ? '7 days' : 'a day'); return true;
  }
  prompt(item, at) {
    const from = item.setBy ? `Scheduled message ${item.setBy.name || 'another agent'} set for you` : item.by === 'agent' ? 'Scheduled message you set for yourself' : 'Scheduled message from the person';
    const days = isOnce(item) ? Math.floor((at.getTime() - Date.parse(item.nextAt)) / OLD_MS) : 0;
    const late = days > 0 ? `, ${days} ${days === 1 ? 'day' : 'days'} late: first check whether it still matters` : '';
    return `${from} (set for ${localTime(item)}${item.repeat === 'custom' ? ', repeating' : ''}${late}):\n${item.text}`;
  }
  async send(id, at) {
    const item = this.store.get('schedmsg', id);
    if (!item?.on || item.pending || !item.nextAt || Date.parse(item.nextAt) > at.getTime()) return;
    const agent = item.agentId === 'main' ? this.desk.specialists.ensureMain() : this.store.get('specialist', item.agentId);
    if (!agent) return;
    const hours = agent.loop?.hours; if (this.old(item, hours, at)) return;
    // The earlier start stands in for the message it carries only. One that was changed since waits for that start to end and goes out then, so it is never lost and never sent twice.
    const [left] = this.leftOver(id); if (left) { if (isOnce(item) || left.words !== item.text) this.waitForOld(item, at); else this.noAnswer(id, '', item.nextAt); return; }
    const held = item.workHours !== false && hours?.on && !inHours(hours, at) ? 'hours' : this.desk.idleCheck?.limited?.(agent, at) ? 'limit' : this.busy(agent, at.getTime() - Date.parse(item.nextAt)) ? 'busy' : '';
    if (held || !this.startWaiting(agent)) { this.hold(id, held || 'busy'); return; }
    const late = !item.held && !item.tries && at.getTime() - Date.parse(item.nextAt) > LATE_MS ? { late: item.nextAt } : {};
    // A new try adds nothing to the chat. When it works after a failed round, or when the first try never got to the chat, the message and its start come then (started).
    const again = Boolean(item.tries || item.rounds), prompt = this.prompt(item, at), delivery = `${id}@${new Date().toISOString()}`;
    // A chat that is working shows the message by itself.
    const show = again && (item.rounds || !item.fired) ? { schedule: id, text: item.text, message: !this.desk.live.has(this.chatRun(agent)?.id) } : null;
    this.sending.set(id, { delivery, time: item.nextAt });
    try {
      this.desk.expectDelivery(delivery, { agentId: item.agentId, text: prompt, show, words: item.text });
      const run = await this.desk.specialistTurn(item.agentId, { prompt, marked: item.marked || '', ...(again ? { quiet: true, again } : {}) });
      if (!again && run?.id && this.store.get('run', run.id)) this.firedLine(run.id, id, item.text);
      const current = this.store.get('schedmsg', id); if (!current) { this.desk.forgetDelivery(delivery); return; }
      // Counted as failed meanwhile: the message is with that start now, and is followed there.
      const ticket = this.store.get('delivery', delivery); if (!ticket) return;
      if (ticket.left) { this.desk.setDelivery(delivery, { runId: String(run?.id || '') }); return; }
      this.store.put('schedmsg', id, { ...current, ...(again ? {} : { fired: true }), pending: { runId: String(run?.id || ''), delivery, due: at.toISOString(), time: item.nextAt, ...late } });
      this.settle(this.store.get('schedmsg', id));
    } catch (error) {
      const ticket = this.store.get('delivery', delivery); if (!ticket) return;
      if (ticket.left) { if (ticket.state !== 'taken') this.desk.setDelivery(delivery, { state: 'lost' }); return; }
      this.desk.forgetDelivery(delivery); throw error;
    } finally { if (this.sending.get(id)?.delivery === delivery) this.sending.delete(id); this.silent.delete(delivery); }
  }
  firedLine(runId, id, text) { this.store.event(runId, 'schedule-fired', { message: `Scheduled message started this turn: "${text.slice(0, 120)}"`, schedule: id }, true); }
  // The agent took a message whose earlier tries stayed out of the chat.
  started({ agentId, runId, text, show }) {
    const agent = this.store.get('specialist', agentId), run = (runId && this.store.get('run', runId)) || (agent && this.chatRun(agent)); if (!run) return;
    if (show.message) this.store.event(run.id, 'human-message', { text, via: 'rex' }, true);
    this.firedLine(run.id, show.schedule, show.text);
  }
  chatRun(agent) { return agent.kind === 'main' ? latestLocalMain(this.store.list('run')) : agent.runId && this.store.get('run', agent.runId); }
  // A chat saved as running that no longer has a turn would hold its agent's schedules until the next restart, and an agent with many chats is hardly ever
  // seen free. So a working agent holds one for a while only.
  busy(agent, waited) {
    const status = this.desk.specialists.status(agent); if (!['busy', 'replying'].includes(status?.state)) return false;
    if (waited >= BUSY_MS) return false;
    if (!status.runId) return true;
    const gone = run => ['starting', 'running'].includes(run.state) && !run.external && !run.inApp && !run.reattach && !this.desk.live.has(run.id);
    const working = this.store.list('run').filter(run => (run.id === status.runId || run.specialistId === agent.id || run.roomAgent === agent.id) && ['starting', 'running', 'queued', 'verifying'].includes(run.state));
    return !working.length || working.some(run => !gone(run));
  }
  // A chat left on "queued" is started first, with its own message and the place its answer goes to (Telegram); this message then waits its turn in it.
  startWaiting(agent) {
    const run = this.chatRun(agent); if (run?.state !== 'queued' || this.desk.live.has(run.id)) return true;
    void this.desk.drain(); return this.desk.live.has(run.id);
  }
  // Why a due message has not gone out yet, shown on its row: off work hours, a usage limit, or the agent busy.
  hold(id, why) { const current = this.store.get('schedmsg', id); if (!current) return;
    if (current.held !== why) this.store.put('schedmsg', id, { ...current, held: why });
    // A daily message set for before the shift waits for it every day, as its row says; that is no news.
    if ((why !== 'hours' || isOnce(current)) && this.late(current, `it waits ${WAITING[why]}${isOnce(current) ? '. It is switched off if that takes more than 7 days' : ''}`, why === 'busy' ? BUSY_MS : SAY_MS)) this.store.put('schedmsg', id, { ...this.store.get('schedmsg', id), waits: current.nextAt });
  }
  // One plain line per due time, in the agent's chat, or as a notice while it has none.
  late(item, why, after = SAY_MS) {
    const current = this.store.get('schedmsg', item.id);
    if (!current || current.told === current.nextAt || (this.clock || new Date()).getTime() - Date.parse(current.nextAt) < after) return false;
    this.store.put('schedmsg', item.id, { ...current, told: current.nextAt });
    this.say(current, `has not started yet: ${why}.`); return true;
  }
  say(item, what) { this.line(item.agentId, `The scheduled message for ${localTime(item)} ("${item.text.slice(0, 80)}") ${what}`, item.id); }
  line(agentId, message, schedule) {
    const agent = this.store.get('specialist', agentId), run = agent?.runId && this.store.get('run', agent.runId);
    if (run) this.store.event(run.id, 'schedule-late', { message, schedule }, true);
    else this.desk.notifier?.notify({ kind: 'failed', title: agent?.name || 'Rex Agent', body: message, target: { type: 'notices', id: '' }, agentId });
  }
  // An agent that is kept off the cloud moves here: the copies of its schedules on this computer can be old, so none of them starts by itself.
  stopOld(agentId) {
    const items = this.list(agentId).filter(item => item.on);
    for (const { pending, held, tries, rounds, failing, retryAt, told, saidAt, waits, fired, ...rest } of items) this.save({ ...rest, on: false, updatedAt: new Date().toISOString() });
    return items;
  }
  sayStopped(agent, items, from) {
    const names = items.slice(0, 3).map(item => `"${item.text.slice(0, 40)}"`).join(', '), more = items.length > 3 ? ` and ${items.length - 3} more` : '', one = items.length === 1;
    this.line(agent.id, `${agent.name} is kept off the cloud, so the scheduled ${one ? 'message' : 'messages'} on this computer can be older than on ${from}. ${one ? 'It is' : 'They are'} off now: ${names}${more}. Check ${one ? 'it' : 'them'} and turn on what you still need.`, items[0].id);
  }
  settle(item) {
    const { runId, due, delivery } = item.pending || {}, state = this.desk.deliveryState(delivery, runId);
    if (state === 'waiting') {
      const run = this.store.get('run', runId);
      if (!this.desk.starting?.has(runId) && !['starting', 'queued'].includes(run?.state)) this.silent.delete(delivery);
      else if (this.hangs(delivery)) this.noAnswer(item.id, delivery, item.pending.time || item.nextAt);
      return;
    }
    this.silent.delete(delivery); if (state === 'turn') return;
    this.desk.forgetDelivery(delivery);
    if (state === 'lost') { const run = runId ? this.store.get('run', runId) : null; return this.failed(item.id, run?.state === 'failed' && run.error ? run.error : 'The agent did not get the message.'); }
    this.sent(item.id, new Date(due || Date.now()));
  }
  // Only time Rex Desk ran counts, so a computer that slept is not a start that hangs.
  hangs(delivery) { if (!this.silent.has(delivery)) this.silent.set(delivery, this.ran); return this.ran - this.silent.get(delivery) >= HANG_MS; }
  // Messages that are still with a start that counted as failed.
  leftOver(id = '') { return this.store.list('delivery').filter(ticket => ticket.left && (!id || ticket.schedule === id)); }
  settleLeft(ticket) {
    const state = ticket.state !== 'taken' && this.sending.get(ticket.schedule)?.delivery === ticket.id ? 'waiting' : this.desk.deliveryState(ticket.id, ticket.runId);
    if (state === 'waiting' || state === 'turn') return;
    this.desk.forgetDelivery(ticket.id); const current = this.store.get('schedmsg', ticket.schedule); if (!current || !this.ours(current)) return;
    const { error, saidAt, ...rest } = current, same = current.text === ticket.words, once = isOnce(current);
    if (state !== 'taken' || !same) {
      if (once && same && !current.on) this.report('gone', current, '');
      else if (saidAt && current.held) this.store.put('schedmsg', current.id, { ...current, saidAt: undefined }); // it waited for this start, so what comes next is said again
      return;
    }
    if (once && current.on) this.report('came', current, '');
    const sent = (Number(current.sent) || 0) + 1, clock = this.clock || new Date();
    this.save({ ...rest, sent, lastAt: clock.toISOString(), doneAt: clock.toISOString(), on: Boolean(current.on) && !once && Boolean(nextAt(ruleOf(current, clock), clock.getTime(), sent)) }, once && current.on ? current.nextAt : ticket.time);
  }
  // Due, but an earlier start of it still hangs with other words or for another time. Said at first and then once a day.
  waitForOld(item, at) {
    const tell = at.getTime() - Date.parse(item.nextAt) >= SAY_MS && sayAgain(item.saidAt, at); if (!tell && item.held) return;
    this.store.put('schedmsg', item.id, { ...item, held: 'busy', ...(tell ? { told: item.nextAt, saidAt: at.toISOString(), waits: item.nextAt } : {}) });
    if (tell) this.report('waits', item, '');
  }
  // This time is given up and the schedule goes on at its next one.
  noAnswer(id, delivery, time) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    if (delivery) { this.silent.delete(delivery); const ticket = this.store.get('delivery', delivery); this.desk.setDelivery(delivery, { left: true, schedule: id, time, words: ticket?.words ?? current.text, runId: ticket?.runId || current.pending?.runId || '' }); }
    const { pending, held, tries, rounds, failing, retryAt, waits, fired, ...rest } = current, clock = this.clock || new Date(), on = Boolean(current.on);
    const next = isOnce(current) ? null : nextAt(ruleOf(current, clock), clock.getTime(), Number(current.sent) || 0), tell = on ? !next || current.error !== NO_ANSWER || sayAgain(current.saidAt, clock) : Boolean(delivery);
    this.save({ ...rest, ...(tell ? { told: time, saidAt: clock.toISOString() } : {}), on: on && Boolean(next), error: NO_ANSWER, nextAt: next ? next.toISOString() : current.nextAt }, time);
    if (tell) this.report(!on ? 'silent paused' : !delivery ? 'hangs' : next ? 'silent' : 'silent off', { ...current, nextAt: time }, '');
  }
  // The next send counts from now, not from the missed time: a desk that was closed for days sends one, never a burst.
  sent(id, at) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const sent = (Number(current.sent) || 0) + 1, from = Math.max(at.getTime(), this.clock?.getTime() ?? Date.now());
    const next = current.repeat === 'once' && !current.rule ? null : nextAt(ruleOf(current, at), from, sent);
    const { error, tries, rounds, failing, retryAt, told, saidAt, waits, fired, pending, held, missed, ...rest } = current;
    this.save({ ...rest, ...(pending?.late ? { missed: pending.late } : {}), sent, lastAt: at.toISOString(), doneAt: at.toISOString(), on: Boolean(current.on) && Boolean(next), nextAt: next ? next.toISOString() : current.nextAt }, pending?.time || current.nextAt);
  }
  failed(id, error) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const { pending, retryAt, held, ...rest } = current, why = String(error?.message || error).slice(0, 300), clock = this.clock || new Date();
    const tries = (Number(current.tries) || 0) + 1, rounds = Number(current.rounds) || 0, on = Boolean(current.on), reason = why.replace(/[.\s]+$/, '');
    const last = current.tries || rounds ? this.triedAt.get(id) : undefined, failing = (Number(current.failing) || 0) + (last === undefined ? 0 : Math.min(this.ran - last, PAUSE_MS)); this.triedAt.set(id, this.ran);
    const once = isOnce(current), next = once ? null : nextAt(ruleOf(current, clock), clock.getTime(), Number(current.sent) || 0);
    // The next time of a repeat is a new round, so its tries end before that. Once a round has failed, one that comes round within the hour gets one try each time.
    const gap = next ? next.getTime() - clock.getTime() : Infinity, one = rounds && gap <= 3600000;
    const tell = on && (one || tries >= QUICK_TRIES) && sayAgain(current.saidAt, clock), said = tell ? { told: current.nextAt, saidAt: clock.toISOString() } : {};
    const sayTrying = () => this.report('trying', current, reason);
    if (!one && (tries < QUICK_TRIES || (tries < LAST_TRY && gap > RETRY_MS))) {
      this.store.put('schedmsg', id, { ...rest, tries, failing, on, error: why, ...(tries >= QUICK_TRIES ? { retryAt: new Date(clock.getTime() + RETRY_MS).toISOString() } : {}), ...said });
      if (tell) sayTrying();
      return;
    }
    const off = !next || (rounds + 1 >= ROUNDS && failing >= FAILING_MS);
    this.save({ ...rest, ...said, tries: 0, rounds: off ? 0 : rounds + 1, failing: off ? undefined : failing, on: on && !off, error: why, nextAt: next ? next.toISOString() : current.nextAt }, pending?.time || current.nextAt);
    if (on && off) this.report('off', current, reason, next ? rounds + 1 : 0);
    else if (tell) sayTrying(); // a repeat so short that its quick tries were the whole round
  }
  // What one look finds out is told at its end: the same reason in one chat is one line, however many schedules it is about.
  report(kind, item, reason, times = 0) { this.news.push({ kind, item, reason, times }); }
  tellNews() {
    const groups = new Map(); for (const one of this.news.splice(0)) { const key = [one.kind, one.item.agentId, one.reason].join('|'); groups.set(key, [...(groups.get(key) || []), one]); }
    for (const group of groups.values()) {
      const { kind, reason } = group[0]; if (kind === 'trying') group.push(...this.alsoFailing(group));
      if (group.length === 1) this.say(group[0].item, this.words(group[0]));
      else this.line(group[0].item.agentId, `${group.length} scheduled messages ${this.wordsForMany(kind, reason, group.map(one => one.item))} ${this.names(group.map(one => one.item))}`, group[0].item.id);
    }
  }
  // The others that fail for this reason, at other hours of the day, are in the same line and stay quiet for as long.
  alsoFailing(group) {
    const { item: { agentId }, reason } = group[0], has = new Set(group.map(one => one.item.id)), saidAt = (this.clock || new Date()).toISOString();
    const more = this.list(agentId).filter(item => item.on && !has.has(item.id) && item.saidAt && (item.tries || item.rounds) && String(item.error || '').replace(/[.\s]+$/, '') === reason);
    for (const item of more) this.store.put('schedmsg', item.id, { ...item, saidAt }); return more.map(item => ({ item }));
  }
  words({ kind, item, reason, times }) {
    if (kind === 'old') return `did not start: its time was more than ${reason} ago, so it is off now. Set it again if it still matters.`;
    if (kind === 'silent') return `did not start: the agent gave no answer for 15 minutes. If that start still comes through, the agent gets the message then. The schedule goes on at its next time.`;
    if (kind === 'silent off') return `did not start: the agent gave no answer for 15 minutes, so it is off now. If that start still comes through, the agent gets the message then.`;
    if (kind === 'silent paused') return `is paused, but its start was already under way and gave no answer for 15 minutes. If that start still comes through, the agent gets the message then.`;
    if (kind === 'hangs') return `did not start: an earlier start of it still hangs, and no new one can begin before that ends. Restarting Rex Desk frees it.`;
    if (kind === 'waits') return `has not started yet: an earlier start of it still hangs. It goes out when that ends, and restarting Rex Desk frees it.${isOnce(item) ? ' It is switched off if that takes more than 7 days.' : ''}`;
    if (kind === 'gone') return `will not reach the agent any more: the start that hung has ended without it. Set it again if it still matters.`;
    if (kind === 'came') return `reached the agent with the earlier start, which came through late, so it is off now.`;
    if (kind === 'off') return times ? `did not start ${times} times in a row, so this schedule is off now: ${reason}. Turn it on again when that is solved.` : `did not start: ${reason}. Set it again if it still matters.`;
    return `${item.saidAt ? 'still could' : 'could'} not start: ${reason}. Rex Desk keeps trying${isOnce(item) ? ' for an hour' : ', and turns this schedule off if that goes on for hours'}.`;
  }
  wordsForMany(kind, reason, items) {
    if (kind === 'old') return `did not start: their time was more than ${reason} ago, so they are off now. Set again what still matters.`;
    if (kind === 'silent') return 'did not start: the agent gave no answer for 15 minutes. If that start still comes through, the agent gets them then. The schedules go on at their next time.';
    if (kind === 'silent off') return 'did not start: the agent gave no answer for 15 minutes, so they are off now. If that start still comes through, the agent gets them then.';
    if (kind === 'silent paused') return 'are paused, but their start was already under way and gave no answer for 15 minutes. If that start still comes through, the agent gets them then.';
    if (kind === 'hangs') return 'did not start: an earlier start of each still hangs, and no new one can begin before that ends. Restarting Rex Desk frees them.';
    if (kind === 'waits') return 'have not started yet: an earlier start of each still hangs. They go out when that ends, and restarting Rex Desk frees them.';
    if (kind === 'gone') return 'will not reach the agent any more: the start that hung has ended without them. Set again what still matters.';
    if (kind === 'came') return 'reached the agent with the earlier start, which came through late, so they are off now.';
    if (kind === 'off') return `did not start and are off now: ${reason}. Turn on or set again what still matters when that is solved.`;
    const once = items.filter(isOnce).length, long = once === items.length ? ' for an hour' : once ? ': for an hour with one-time messages, and it turns a repeating one off if that goes on for hours' : ', and turns them off if that goes on for hours';
    return `${items.every(item => item.saidAt) ? 'still could' : 'could'} not start: ${reason}. Rex Desk keeps trying${long}.`;
  }
  names(items) { return `They are: ${items.slice(0, 3).map(item => `"${item.text.slice(0, 40)}"`).join(', ')}${items.length > 3 ? ` and ${items.length - 3} more` : ''}.`; }
}
