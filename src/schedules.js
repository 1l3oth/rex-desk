import { randomUUID } from 'node:crypto';
import { inHours } from './specialists.js';
import { makeRule, nextAt, PRESETS, presetOf } from '../public/schedule-rule.js';

export const REPEATS = PRESETS;
// Loop guard for what an agent sets for itself: a few active follow-ups each, none sooner than this.
export const AGENT_TIMERS_MAX = 10, AGENT_TIMER_MIN_MINUTES = 5;
const pad = value => String(value).padStart(2, '0');
export function inMinutes(minutes, from = new Date()) {
  const at = new Date(from.getTime() + Math.ceil(Number(minutes)) * 60000);
  return { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}
// Saved items from before the repeat rule keep their time + once/daily/weekdays/weekly and read as the same rule.
export const ruleOf = (item, from = new Date()) => item.rule || makeRule({ ...item, repeat: item.repeat || 'once' }, { from: from.getTime() });
export function nextRun(item, from = new Date()) { return nextAt(ruleOf(item, from), from.getTime(), Number(item.sent) || 0); }

export class Schedules {
  constructor(store, desk) { this.store = store; this.desk = desk; }
  list(agentId = '') { return this.store.list('schedmsg').filter(item => !agentId || item.agentId === agentId).sort((left, right) => String(left.nextAt).localeCompare(String(right.nextAt))); }
  create(agentId, input = {}, from = new Date()) {
    if (agentId === 'main') this.desk.specialists.ensureMain(); this.desk.specialists.get(agentId);
    const { text, by = '' } = input, body = String(text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write the message to send.');
    const rule = this.rule(input, from);
    const item = { id: randomUUID(), agentId, text: body, ...this.shape(rule, input), sent: 0, on: true, createdAt: from.toISOString(), ...(by === 'agent' ? { by } : {}) };
    const next = nextAt(rule, from.getTime(), 0);
    if (!next || next <= from) throw new Error('That time has already passed.');
    if (by === 'agent') {
      if (next.getTime() - from.getTime() < AGENT_TIMER_MIN_MINUTES * 60000 - 60000) throw new Error(`A follow-up must be at least ${AGENT_TIMER_MIN_MINUTES} minutes away. For something still running, use desk_wait instead.`);
      if (this.list(agentId).filter(entry => entry.by === 'agent' && entry.on).length >= AGENT_TIMERS_MAX) throw new Error(`You already have ${AGENT_TIMERS_MAX} follow-ups set. Remove one you no longer need (desk_schedule action list, then remove) first.`);
    }
    const saved = { ...item, nextAt: next.toISOString() };
    this.store.put('schedmsg', saved.id, saved); return saved;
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
    const rule = this.rule(input, from), sent = rule.freq === 'once' ? 0 : Number(item.sent) || 0, next = nextAt(rule, from.getTime(), sent);
    if (!next) throw new Error('With these settings it would never be sent. Change the end or the date.');
    const { error, tries, ...rest } = item;
    const updated = { ...rest, text: body, ...this.shape(rule, input), sent, on: true, nextAt: next.toISOString(), updatedAt: from.toISOString() };
    this.store.put('schedmsg', id, updated); return updated;
  }
  remove(id) { const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.'); this.desk.forgetDelivery(item.pending?.delivery); this.store.delete('schedmsg', id); return { removed: true }; }
  toggle(id, on) {
    const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.');
    const now = new Date(), next = on ? nextRun(item, now) : null;
    if (on && !next && item.rule?.end) throw new Error('This message has reached its end. Edit it to send it again.');
    if (on && (!next || next <= now)) throw new Error('That time has already passed. Pick a new time.');
    const updated = { ...item, on: Boolean(on) && Boolean(next), ...(next ? { nextAt: next.toISOString() } : {}) };
    this.store.put('schedmsg', id, updated); return updated;
  }
  async tick(at = new Date()) {
    this.clock = at;
    for (const item of this.list().filter(entry => entry.pending)) this.settle(item);
    for (let item of this.list().filter(entry => entry.on && !entry.pending && entry.nextAt && Date.parse(entry.nextAt) <= at.getTime() && (entry.agentId === 'main' || this.desk.peers?.owns?.(entry.agentId) !== false))) {
      if (this.sending?.has(item.id)) continue;
      const agent = item.agentId === 'main' ? this.desk.specialists.ensureMain() : this.store.get('specialist', item.agentId);
      if (!agent) { this.store.delete('schedmsg', item.id); continue; }
      const hours = agent.loop?.hours;
      if (item.workHours !== false && hours?.on && !inHours(hours, at)) continue;
      if (['busy', 'replying'].includes(this.desk.specialists.status(agent)?.state)) continue;
      const fresh = this.store.get('schedmsg', item.id);
      if (!fresh?.on || fresh.pending || !fresh.nextAt || Date.parse(fresh.nextAt) > at.getTime()) continue;
      item = fresh;
      (this.sending ||= new Set()).add(item.id);
      const prompt = `${item.by === 'agent' ? 'Scheduled message you set for yourself' : 'Scheduled message from the person'} (set for ${item.time}${item.repeat === 'custom' ? ', repeating' : ''}):
${item.text}`, delivery = `${item.id}@${new Date().toISOString()}`;
      try {
        this.desk.expectDelivery(delivery, { agentId: item.agentId, text: prompt });
        const run = await this.desk.specialistTurn(item.agentId, { prompt });
        const current = this.store.get('schedmsg', item.id); if (!current) { this.desk.forgetDelivery(delivery); continue; }
        this.store.put('schedmsg', item.id, { ...current, pending: { runId: String(run?.id || ''), delivery, due: at.toISOString() } });
        this.settle(this.store.get('schedmsg', item.id));
      } catch (error) { this.desk.forgetDelivery(delivery); this.failed(item.id, error); } finally { this.sending.delete(item.id); }
    }
  }
  settle(item) {
    const { runId, due, delivery } = item.pending || {}, state = this.desk.deliveryState(delivery, runId);
    if (state === 'waiting' || state === 'turn') return;
    this.desk.forgetDelivery(delivery);
    if (state === 'lost') { const run = runId ? this.store.get('run', runId) : null; return this.failed(item.id, run?.state === 'failed' && run.error ? run.error : 'The agent did not get the message.'); }
    this.sent(item.id, new Date(due || Date.now()));
  }
  // The next send counts from now, not from the missed time: a desk that was closed for days sends one, never a burst.
  sent(id, at) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const sent = (Number(current.sent) || 0) + 1, from = Math.max(at.getTime(), this.clock?.getTime() ?? Date.now());
    const next = current.repeat === 'once' && !current.rule ? null : nextAt(ruleOf(current, at), from, sent);
    const { error, tries, pending, ...rest } = current;
    this.store.put('schedmsg', id, { ...rest, sent, lastAt: at.toISOString(), on: Boolean(current.on) && Boolean(next), nextAt: next ? next.toISOString() : current.nextAt });
  }
  failed(id, error) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const { pending, ...rest } = current;
    const tries = (Number(current.tries) || 0) + 1;
    this.store.put('schedmsg', id, { ...rest, tries, on: Boolean(current.on) && tries < 3, error: String(error?.message || error).slice(0, 300) });
  }
}
