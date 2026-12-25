import { createHash } from 'node:crypto';
import { inHours } from './specialists.js';

// Without work hours set, idle pick-up keeps to daytime so nobody's agents work through the night.
const DAYTIME = { on: true, start: '08:00', end: '20:00', days: [0, 1, 2, 3, 4, 5, 6] };
const dutyHours = loop => (loop.hours.on ? loop.hours : DAYTIME);
import { canonical } from './agents.js';
import { outsideText, titleForPrompt } from './outside.js';

export const IDLE_EVERY_MS = 30 * 60000;
export const IDLE_WAKES_PER_DAY = 12;
const clip = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);

// Always on (Orbit d5ad83fa): an idle agent comes back to its own unfinished work by itself, once per change of that work.
export class IdleCheck {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.checked = new Map(); }
  on(agent) { return this.desk.specialists.loopOf(agent).idle !== false; }
  openWork(agent) {
    const desk = this.desk, local = desk.localTasks, items = [];
    for (const task of local.laneList(agent.id)) {
      const move = local.takeable(task);
      items.push({ ref: `task:${task.id}`, state: task.status, move, text: `#${task.taskNumber || task.id.slice(0, 8)} ${titleForPrompt(task, clip(task.title))} (${task.status.replace('_', ' ')}${move ? '' : local.openBlockers(task).length ? ', waits on another task' : ''})` });
    }
    for (const task of this.store.list('team-task')) {
      if (task.workerId === agent.id && ['queued', 'working'].includes(task.state)) items.push({ ref: `team:${task.id}`, state: task.state, move: true, text: `Team task "${outsideText(clip(task.title))}" from ${desk.specialists.get?.(task.managerId)?.name || 'your manager'} (${task.state})` });
      else if (task.managerId === agent.id && task.state === 'needs-manager') items.push({ ref: `team:${task.id}`, state: task.state, move: true, text: `Team task "${outsideText(clip(task.title))}" asks you: ${clip(task.question)} (answer it with desk_team_answer)` });
      else if (task.managerId === agent.id && ['queued', 'working'].includes(task.state)) items.push({ ref: `team:${task.id}`, state: task.state, move: false, text: `Team task "${outsideText(clip(task.title))}" you gave (${task.state})` });
    }
    const runs = new Set(this.store.list('run').filter(run => run.specialistId === agent.id || run.roomAgent === agent.id).map(run => run.id));
    const waits = desk.waits.open().filter(item => runs.has(item.runId));
    for (const wait of waits.filter(item => Date.parse(item.until) < Date.now())) items.push({ ref: `wait:${wait.key}`, state: 'stale', move: true, text: `Your wait on ${desk.waits.label(wait)} passed its time limit: check it yourself` });
    const asks = this.store.list('interaction').filter(item => item.state === 'pending' && runs.has(item.runId)).map(item => ({ ref: `ask:${item.id}`, text: outsideText(clip(item.title || item.message)), at: Date.parse(item.createdAt || item.at || 0) || 0 }));
    const key = createHash('sha256').update(JSON.stringify([...items.map(item => [item.ref, item.state]), ...asks.map(item => item.ref)].sort())).digest('hex').slice(0, 16);
    return { items, asks, key, move: items.filter(item => item.move), watching: waits.some(item => Date.parse(item.until) >= Date.now()) };
  }
  limited(agent, at = Date.now()) {
    const run = agent.runId && this.store.get('run', agent.runId), until = this.store.get('accounts', 'limited')?.until || {};
    return Date.parse(run?.resumeAt || 0) > at || Number(until[canonical(agent.profile || '')]) > at;
  }
  due(agent, at) {
    const loop = this.desk.specialists.loopOf(agent), last = Math.max(this.checked.get(agent.id) || 0, Date.parse(loop.idleAt || 0) || 0);
    return { ok: at - last >= IDLE_EVERY_MS, nextAt: last ? last + IDLE_EVERY_MS : at };
  }
  async tick(at = Date.now()) {
    for (const agent of this.store.list('specialist').filter(item => item.id !== 'main' && !item.shadowOf && this.desk.peers.owns(item.id))) {
      const loop = this.desk.specialists.loopOf(agent);
      if (!this.on(agent) || !inHours(dutyHours(loop), new Date(at)) || !this.due(agent, at).ok) continue;
      if (this.desk.specialists.status(agent, { questions: false }).state !== 'idle' || this.limited(agent, at)) continue;
      this.checked.set(agent.id, at);
      const work = this.openWork(agent);
      if (work.watching || work.key === loop.idleKey || (!work.move.length && !work.asks.length)) continue;
      if (!work.move.length && work.asks.some(item => at - item.at < IDLE_EVERY_MS)) continue;
      const day = new Date(at).toDateString(), count = loop.idleDay === day ? Number(loop.idleWakes) || 0 : 0;
      if (work.move.length && count >= IDLE_WAKES_PER_DAY) continue;
      this.store.put('specialist', agent.id, { ...agent, loop: { ...(agent.loop || {}), idleKey: work.key, idleAt: new Date(at).toISOString(), ...(work.move.length ? { idleDay: day, idleWakes: count + 1 } : {}) } });
      if (work.move.length) await this.wake(agent, work, at);
      else this.desk.notifier?.notify({ kind: 'ask', title: `${agent.name} is waiting on you`, body: `Nothing it can move on its own until you answer: ${work.asks.slice(0, 3).map(item => item.text).join('; ')}`, target: { type: 'inbox', id: '' }, agentId: agent.id, source: `idle:${agent.id}:${work.key}` });
    }
  }
  async wake(agent, work, at) {
    const prompt = ['Always on: you are idle and this work of yours is still open. Nobody had to wake you for it.', ...work.items.map(item => `- ${item.text}${item.move ? '' : ' [waiting, not yours to move now]'}`),
      work.asks.length ? `Still waiting for the person: ${work.asks.map(item => item.text).join('; ')}` : '',
      'Carry on with the first one you can move (the order above is your line). Do one piece, then stop; the next check comes by itself. If none can move, reply in one line why.'].filter(Boolean).join('\n');
    const run = agent.runId && this.store.get('run', agent.runId);
    if (run) return this.desk.wake(run.id, prompt, { source: 'idle', id: `${work.key}@${at}` });
    return this.desk.specialistTurn(agent.id, { prompt, quiet: true });
  }
  view(agent, at = Date.now()) {
    const loop = this.desk.specialists.loopOf(agent), work = this.openWork(agent), offDuty = !inHours(dutyHours(loop), new Date(at));
    return { on: this.on(agent), nextAt: new Date(this.due(agent, at).nextAt).toISOString(), offDuty, pick: work.move[0]?.text || '', open: work.items.length, waitingOnYou: !work.move.length && work.asks.length > 0 };
  }
}
