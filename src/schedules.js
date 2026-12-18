import { randomUUID } from 'node:crypto';
import { inHours } from './specialists.js';

export const REPEATS = ['once', 'daily', 'weekdays', 'weekly'];
// Loop guard for what an agent sets for itself: a few active follow-ups each, none sooner than this.
export const AGENT_TIMERS_MAX = 10, AGENT_TIMER_MIN_MINUTES = 5;
const pad = value => String(value).padStart(2, '0');
export function inMinutes(minutes, from = new Date()) {
  const at = new Date(from.getTime() + Math.ceil(Number(minutes)) * 60000);
  return { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}
const clock = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? String(value) : '';

export function nextRun({ time, repeat = 'once', day = null, date = '' }, from = new Date()) {
  const [hour, minute] = time.split(':').map(Number);
  if (repeat === 'once') {
    const at = date ? new Date(`${date}T${time}:00`) : new Date(from);
    if (!date) { at.setHours(hour, minute, 0, 0); if (at <= from) at.setDate(at.getDate() + 1); }
    return at;
  }
  for (let step = 0; step < 8; step++) {
    const at = new Date(from); at.setDate(at.getDate() + step); at.setHours(hour, minute, 0, 0);
    if (at <= from) continue;
    const weekday = at.getDay();
    if (repeat === 'weekdays' && (weekday === 0 || weekday === 6)) continue;
    if (repeat === 'weekly' && weekday !== Number(day ?? weekday)) continue;
    return at;
  }
  return null;
}

export class Schedules {
  constructor(store, desk) { this.store = store; this.desk = desk; }
  list(agentId = '') { return this.store.list('schedmsg').filter(item => !agentId || item.agentId === agentId).sort((left, right) => String(left.nextAt).localeCompare(String(right.nextAt))); }
  create(agentId, { text, time, repeat = 'once', date = '', day = null, by = '' } = {}, from = new Date()) {
    if (agentId === 'main') this.desk.specialists.ensureMain(); this.desk.specialists.get(agentId);
    const body = String(text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write the message to send.');
    if (!clock(time)) throw new Error('Pick a time, like 09:00.');
    if (!REPEATS.includes(repeat)) throw new Error('Pick how often: once, every day, weekdays or once a week.');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a date.');
    const item = { id: randomUUID(), agentId, text: body, time, repeat, date: repeat === 'once' ? date : '', day: repeat === 'weekly' ? Number(day ?? from.getDay()) : null, on: true, createdAt: from.toISOString(), ...(by === 'agent' ? { by } : {}) };
    const next = nextRun(item, from);
    if (!next || next <= from) throw new Error('That time has already passed.');
    if (by === 'agent') {
      if (next.getTime() - from.getTime() < AGENT_TIMER_MIN_MINUTES * 60000 - 60000) throw new Error(`A follow-up must be at least ${AGENT_TIMER_MIN_MINUTES} minutes away. For something still running, use desk_wait instead.`);
      if (this.list(agentId).filter(entry => entry.by === 'agent' && entry.on).length >= AGENT_TIMERS_MAX) throw new Error(`You already have ${AGENT_TIMERS_MAX} follow-ups set. Remove one you no longer need (desk_schedule action list, then remove) first.`);
    }
    const saved = { ...item, nextAt: next.toISOString() };
    this.store.put('schedmsg', saved.id, saved); return saved;
  }
  remove(id) { const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.'); this.desk.forgetDelivery(item.pending?.delivery); this.store.delete('schedmsg', id); return { removed: true }; }
  toggle(id, on) {
    const item = this.store.get('schedmsg', id); if (!item) throw new Error('That scheduled message is gone.');
    const now = new Date(), next = on ? nextRun(item, now) : null;
    if (on && (!next || next <= now)) throw new Error('That time has already passed. Pick a new time.');
    const updated = { ...item, on: Boolean(on) && Boolean(next), ...(next ? { nextAt: next.toISOString() } : {}) };
    this.store.put('schedmsg', id, updated); return updated;
  }
  async tick(at = new Date()) {
    for (const item of this.list().filter(entry => entry.pending)) this.settle(item);
    for (let item of this.list().filter(entry => entry.on && !entry.pending && entry.nextAt && Date.parse(entry.nextAt) <= at.getTime() && (entry.agentId === 'main' || this.desk.peers?.owns?.(entry.agentId) !== false))) {
      if (this.sending?.has(item.id)) continue;
      const agent = item.agentId === 'main' ? this.desk.specialists.ensureMain() : this.store.get('specialist', item.agentId);
      if (!agent) { this.store.delete('schedmsg', item.id); continue; }
      const hours = agent.loop?.hours;
      if (hours?.on && !inHours(hours, at)) continue;
      if (['busy', 'replying'].includes(this.desk.specialists.status(agent)?.state)) continue;
      const fresh = this.store.get('schedmsg', item.id);
      if (!fresh?.on || fresh.pending || !fresh.nextAt || Date.parse(fresh.nextAt) > at.getTime()) continue;
      item = fresh;
      (this.sending ||= new Set()).add(item.id);
      const prompt = `${item.by === 'agent' ? 'Scheduled message you set for yourself' : 'Scheduled message from the person'} (set for ${item.time}):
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
  sent(id, at) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const next = current.repeat === 'once' ? null : nextRun(current, at);
    const { error, tries, pending, ...rest } = current;
    this.store.put('schedmsg', id, { ...rest, lastAt: at.toISOString(), on: Boolean(current.on) && Boolean(next), nextAt: next ? next.toISOString() : current.nextAt });
  }
  failed(id, error) {
    const current = this.store.get('schedmsg', id); if (!current) return;
    const { pending, ...rest } = current;
    const tries = (Number(current.tries) || 0) + 1;
    this.store.put('schedmsg', id, { ...rest, tries, on: Boolean(current.on) && tries < 3, error: String(error?.message || error).slice(0, 300) });
  }
}
