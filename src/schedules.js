import { randomUUID } from 'node:crypto';
import { inHours } from './specialists.js';
import { makeRule, nextAt, nextTimes, PRESETS, presetOf } from '../public/schedule-rule.js';

const LATE_MS = 5 * 60000, AWAY_LATE_MS = 86400000;
// A start that keeps failing: three quick tries, then one every five minutes for about an hour.
const QUICK_TRIES = 3, LAST_TRY = 15, RETRY_MS = 5 * 60000;
// How long a due message waits in silence. A turn that is still working is normal for a while.
const SAY_MS = 2 * 60000, SAY_BUSY_MS = 10 * 60000;
const WAITING = { hours: 'for the work hours of the agent', limit: 'for the usage limit to reset', busy: 'because the agent is still working', other: 'for the other computer the agent works on now' };
// Loop guard for what an agent sets for itself: a few active follow-ups each, none sooner than this.
export const AGENT_TIMERS_MAX = 10;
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

const waiting = item => { const why = item.on && WAITING[item.pending?.command ? 'other' : item.held]; return why ? { waiting: `It is due and waits ${why}.` } : {}; };
const setterOf = (input, agentId) => input.by === 'agent' && input.setBy?.id && input.setBy.id !== agentId ? { id: String(input.setBy.id), name: String(input.setBy.name || '').slice(0, 80) } : null;

export class Schedules {
  constructor(store, desk) { this.store = store; this.desk = desk; }
  list(agentId = '') { return this.store.list('schedmsg').filter(item => !agentId || item.agentId === agentId).sort((left, right) => String(left.nextAt).localeCompare(String(right.nextAt))); }
  create(agentId, input = {}, from = new Date()) {
    if (agentId === 'main') this.desk.specialists.ensureMain(); this.desk.specialists.get(agentId);
    const { text, by = '' } = input, body = String(text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write the message to send.');
    const rule = this.rule(input, from), setBy = setterOf(input, agentId);
    const item = { id: randomUUID(), agentId, text: body, ...this.shape(rule, input), sent: 0, on: true, createdAt: from.toISOString(), ...(by === 'agent' ? { by } : {}), ...(setBy ? { setBy } : {}) };
    const next = soonest(rule, nextAt(rule, from.getTime(), 0), from, 0, by === 'agent');
    if (!next || next <= from) throw new Error('That time has already passed.');
    if (by === 'agent') this.guard(agentId, rule, next, from, setBy);
    const saved = { ...item, nextAt: next.toISOString() };
    this.store.put('schedmsg', saved.id, saved);
    return saved;
  }
  // A schedule sent over from another computer: the agent here is told once in its own chat, as on the setter's computer.
  createHere(agentId, input = {}) { const made = this.create(agentId, input); if (made.by === 'agent') this.proof(this.desk.specialists.get(agentId), made, made.setBy); return made; }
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
    if (item.pending) throw new Error('This message is being sent right now. Try again in a moment.');
    const body = input.text === undefined ? item.text : String(input.text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write the message to send.');
    const rule = this.rule(input, from), sent = rule.freq === 'once' ? 0 : Number(item.sent) || 0, next = soonest(rule, nextAt(rule, from.getTime(), sent), from, sent, input.by === 'agent');
    if (!next) throw new Error('With these settings it would never be sent. Change the end or the date.');
    // Whoever edits becomes the author, so an agent's words never go out as the person's (or the other way round).
    const agent = input.by === 'agent', setBy = setterOf(input, item.agentId);
    if (agent) this.guard(item.agentId, rule, next, from, setBy, item.id);
    const { error, tries, retryAt, told, held, missed, by, setBy: _author, ...rest } = item;
    const updated = { ...rest, ...(agent ? { by: 'agent' } : {}), ...(setBy ? { setBy } : {}), text: body, ...this.shape(rule, input), sent, on: true, nextAt: next.toISOString(), updatedAt: from.toISOString() };
    this.store.put('schedmsg', id, updated); return updated;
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
    const setBy = own ? null : { id: caller.id, name: caller.id === 'main' ? 'Rex Agent' : caller.name };
    const plan = input.action === 'create' || input.action === 'edit' ? { text: input.text, ...scheduleInput(input, from), by: 'agent', ...(setBy ? { setBy } : {}) } : null;
    if (input.action === 'create') { const made = remote ? await call('POST', `/api/specialists/${target.id}/schedules`, plan) : this.create(target.id, plan, from); this.proof(target, made, setBy, fromRun); return shown(made); }
    const item = (await items()).find(entry => entry.id === String(input.id || ''));
    if (!item) throw new Error(`${own ? 'You have' : `${target.name} has`} no schedule with that id. Call desk_schedule with action list${own ? '' : ` and agent ${target.name}`}.`);
    if (input.action === 'remove') return remote ? await call('DELETE', `/api/schedules/${item.id}`) : this.remove(item.id);
    if (input.action === 'pause' || input.action === 'resume') return shown(remote ? await call('PUT', `/api/schedules/${item.id}`, { on: input.action === 'resume', by: 'agent' }) : this.toggle(item.id, input.action === 'resume', 'agent'));
    if (input.action === 'edit' && input.workHours === undefined) plan.workHours = item.workHours !== false;
    if (input.action === 'edit') return shown(remote ? await call('PUT', `/api/schedules/${item.id}`, plan) : this.update(item.id, plan, from));
    throw new Error('Pick an action: create, list, edit, pause, resume or remove.');
  }
  remove(id) { const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.'); this.desk.forgetDelivery(item.pending?.delivery); this.store.delete('schedmsg', id); return { removed: true }; }
  toggle(id, on, by = '') {
    const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.');
    if (on && !item.on && by === 'agent' && item.by === 'agent') this.cap(item.agentId, item.setBy, item.id);
    const now = new Date(), next = on ? nextRun(item, now) : null;
    if (on && !next && item.rule?.end) throw new Error('This message has reached its end. Edit it to send it again.');
    if (on && (!next || next <= now)) throw new Error('That time has already passed. Pick a new time.');
    const { tries, retryAt, told, ...rest } = item;
    const updated = { ...rest, on: Boolean(on) && Boolean(next), ...(next ? { nextAt: next.toISOString() } : {}) };
    this.store.put('schedmsg', id, updated); return updated;
  }
  async tick(at = new Date()) {
    this.clock = at;
    for (const item of this.list().filter(entry => entry.pending)) { try { this.settle(item); } catch (error) { this.failed(item.id, error); } }
    // Every computer keeps the schedules made on it and only that one sends them, so a schedule never goes out on two.
    for (const item of this.list().filter(entry => entry.on && !entry.pending && entry.nextAt && Date.parse(entry.nextAt) <= at.getTime() && !(Date.parse(entry.retryAt || 0) > at.getTime()))) {
      if (this.sending?.has(item.id)) { this.late(item, 'it got no answer when it started the agent'); continue; }
      try { await this.send(item.id, at); } catch (error) { this.failed(item.id, error); }
    }
  }
  async send(id, at) {
    const item = this.store.get('schedmsg', id);
    if (!item?.on || item.pending || !item.nextAt || Date.parse(item.nextAt) > at.getTime()) return;
    const agent = item.agentId === 'main' ? this.desk.specialists.ensureMain() : this.store.get('specialist', item.agentId);
    if (!agent) { this.store.delete('schedmsg', id); return; }
    const away = item.agentId !== 'main' && Boolean(this.desk.peers?.isRemote?.(agent)), hours = agent.loop?.hours;
    const held = item.workHours !== false && hours?.on && !inHours(hours, at) ? 'hours' : away ? '' : this.desk.idleCheck?.limited?.(agent, at) ? 'limit' : this.busy(agent) ? 'busy' : '';
    if (held) { this.hold(id, held); return; }
    const late = !item.held && !item.tries && at.getTime() - Date.parse(item.nextAt) > LATE_MS ? { late: item.nextAt } : {};
    const prompt = `${item.setBy ? `Scheduled message ${item.setBy.name || 'another agent'} set for you` : item.by === 'agent' ? 'Scheduled message you set for yourself' : 'Scheduled message from the person'} (set for ${item.time}${item.repeat === 'custom' ? ', repeating' : ''}):
${item.text}`;
    if (away) {
      // One left behind long ago by an agent that moved is old news: it must not start work out of the blue.
      if (item.rule?.freq === 'once' && at.getTime() - Date.parse(item.nextAt) > AWAY_LATE_MS) {
        this.store.put('schedmsg', id, { ...item, on: false }); this.say(item, 'did not start: its time was more than a day ago. Set it again if it still matters.'); return;
      }
      const command = this.desk.peers.sayOnce(agent, `schedule:${id}@${Date.parse(item.nextAt)}:${Number(item.tries) || 0}`, prompt);
      this.store.put('schedmsg', id, { ...item, pending: { command, due: at.toISOString(), ...late } }); return;
    }
    const delivery = `${id}@${new Date().toISOString()}`;
    (this.sending ||= new Set()).add(id);
    try {
      this.desk.expectDelivery(delivery, { agentId: item.agentId, text: prompt });
      const run = await this.desk.specialistTurn(item.agentId, { prompt });
      if (run?.id && this.store.get('run', run.id)) this.store.event(run.id, 'schedule-fired', { message: `Scheduled message started this turn: "${item.text.slice(0, 120)}"`, schedule: id }, true);
      const current = this.store.get('schedmsg', id); if (!current) { this.desk.forgetDelivery(delivery); return; }
      this.store.put('schedmsg', id, { ...current, pending: { runId: String(run?.id || ''), delivery, due: at.toISOString(), ...late } });
      this.settle(this.store.get('schedmsg', id));
    } catch (error) { this.desk.forgetDelivery(delivery); throw error; } finally { this.sending.delete(id); }
  }
  // A chat saved as running that no longer has a turn would hold its agent's schedules until the next restart.
  busy(agent) {
    const status = this.desk.specialists.status(agent); if (!['busy', 'replying'].includes(status?.state)) return false;
    if (!status.runId) return true;
    const gone = run => ['starting', 'running'].includes(run.state) && !run.external && !run.inApp && !run.reattach && !this.desk.live.has(run.id);
    const working = this.store.list('run').filter(run => (run.id === status.runId || run.specialistId === agent.id || run.roomAgent === agent.id) && ['starting', 'running', 'queued', 'verifying'].includes(run.state));
    return !working.length || working.some(run => !gone(run));
  }
  // Why a due message has not gone out yet, shown on its row: off work hours, a usage limit, or the agent busy.
  hold(id, why) { const current = this.store.get('schedmsg', id); if (!current) return;
    if (current.held !== why) this.store.put('schedmsg', id, { ...current, held: why });
    // A daily message set for before the shift waits for it every day, as its row says; that is no news.
    if (why !== 'hours' || current.rule?.freq === 'once') this.late(current, `it waits ${WAITING[why]}`, why === 'busy' ? SAY_BUSY_MS : SAY_MS);
  }
  // One plain line per due time, in the agent's chat, or as a notice while it has none.
  late(item, why, after = SAY_MS) {
    const current = this.store.get('schedmsg', item.id);
    if (!current || current.told === current.nextAt || (this.clock || new Date()).getTime() - Date.parse(current.nextAt) < after) return;
    this.store.put('schedmsg', item.id, { ...current, told: current.nextAt });
    this.say(current, `has not started yet: ${why}.`);
  }
  say(item, what) {
    const agent = this.store.get('specialist', item.agentId), run = agent?.runId && this.store.get('run', agent.runId);
    const message = `The scheduled message for ${new Date(item.nextAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: item.rule?.tz })} ("${item.text.slice(0, 80)}") ${what}`;
    if (run) this.store.event(run.id, 'schedule-late', { message, schedule: item.id }, true);
    else this.desk.notifier?.notify({ kind: 'failed', title: agent?.name || 'Rex Agent', body: message, target: { type: 'notices', id: '' }, agentId: item.agentId });
  }
  settle(item) {
    if (item.pending?.command) return this.settleAway(item);
    const { runId, due, delivery } = item.pending || {}, state = this.desk.deliveryState(delivery, runId);
    if (state === 'waiting' || state === 'turn') return;
    this.desk.forgetDelivery(delivery);
    if (state === 'lost') { const run = runId ? this.store.get('run', runId) : null; return this.failed(item.id, run?.state === 'failed' && run.error ? run.error : 'The agent did not get the message.'); }
    this.sent(item.id, new Date(due || Date.now()));
  }
  settleAway(item) {
    const { command, due } = item.pending, sent = this.store.get('peercmd', command), agent = this.store.get('specialist', item.agentId);
    if (!sent || (sent.done && !sent.error)) return this.sent(item.id, new Date(due));
    if (sent.done) return this.failed(item.id, sent.error);
    if (!agent || agent.node === sent.target) return this.late(item, `it waits ${WAITING.other}`);
    // The agent moved on before that computer saw the message: it is taken back there, and goes out where the agent is now.
    this.store.put('peercmd', command, { ...sent, done: true, doneAt: new Date().toISOString(), error: 'The agent moved to another computer.' });
    const { pending, ...rest } = item; this.store.put('schedmsg', item.id, { ...rest, tries: (Number(item.tries) || 0) + 1 });
  }
  // The next send counts from now, not from the missed time: a desk that was closed for days sends one, never a burst.
  sent(id, at) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const sent = (Number(current.sent) || 0) + 1, from = Math.max(at.getTime(), this.clock?.getTime() ?? Date.now());
    const next = current.repeat === 'once' && !current.rule ? null : nextAt(ruleOf(current, at), from, sent);
    const { error, tries, retryAt, told, pending, held, missed, ...rest } = current;
    this.store.put('schedmsg', id, { ...rest, ...(pending?.late ? { missed: pending.late } : {}), sent, lastAt: at.toISOString(), on: Boolean(current.on) && Boolean(next), nextAt: next ? next.toISOString() : current.nextAt });
  }
  failed(id, error) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const { pending, retryAt, held, ...rest } = current, why = String(error?.message || error).slice(0, 300), clock = this.clock || new Date();
    const tries = (Number(current.tries) || 0) + 1, on = Boolean(current.on);
    if (tries < LAST_TRY) {
      this.store.put('schedmsg', id, { ...rest, tries, on, error: why, ...(tries >= QUICK_TRIES ? { retryAt: new Date(clock.getTime() + RETRY_MS).toISOString() } : {}) });
      if (on && tries === QUICK_TRIES) { this.store.put('schedmsg', id, { ...this.store.get('schedmsg', id), told: current.nextAt }); this.say(current, `could not start: ${why.replace(/[.\s]+$/, '')}. Rex Desk tries again every 5 minutes for an hour.`); }
      return;
    }
    const next = current.rule?.freq === 'once' || current.repeat === 'once' ? null : nextAt(ruleOf(current, clock), clock.getTime(), Number(current.sent) || 0);
    this.store.put('schedmsg', id, { ...rest, tries: 0, on: on && Boolean(next), error: why, nextAt: next ? next.toISOString() : current.nextAt });
    if (on) this.say(current, `did not start: ${why.replace(/[.\s]+$/, '')}. ${next ? 'The next one keeps its time.' : 'Set it again if it still matters.'}`);
  }
}
