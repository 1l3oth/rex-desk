import { dayOf } from './ai-usage/count.js';
import { planNow } from './work-notes.js';
import { thisComputer } from './store.js';

// The live data a widget may ask for, by name. Only what stands here ever goes into a widget, and only the names it asked for.
// Every source gets the desk and the agent whose board the widget stands on. `again`: after how many seconds it is worth asking anew;
// without it the page asks when something on the desk changes.
const DAY = 86400000, TASK_DAYS = 56, TASKS = 200, READ_AGAIN = 30, COUNT_AGAIN = 120, COUNTING = 10;
const STATES = { waiting: 'asks', replying: 'working', busy: 'working', offline: 'off' };
const short = (value, size) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, size);

function now(desk, agent) {
  const status = desk.specialists.status(agent), run = desk.store.get('run', status.runId || agent.runId || '');
  const plan = planNow(run?.workNotes?.plan), taskId = run ? desk.sessionTask(run.id) : '', task = taskId && desk.store.get('task', taskId);
  return {
    name: agent.name, state: STATES[status.state] || 'resting', line: short((run && desk.doing(run.id)) || status.label, 160),
    since: (run && desk.activityOf(run.id)?.at) || '', task: task ? { number: task.taskNumber || '', title: short(task.titleEn || task.title, 160) } : null,
    step: plan ? { at: plan.at, of: plan.steps.length, text: short(plan.steps[plan.at - 1]?.text, 120) } : null,
  };
}

const agents = desk => desk.specialists.list().slice(0, 60).map(agent => {
  const { state, label } = desk.specialists.status(agent);
  return { name: agent.name, state: STATES[state] || 'resting', line: short(label, 120), clone: Boolean(agent.shadowOf) };
});

function mine(agent, task) { return task.assignee === agent.id || (task.team || []).includes(agent.id); }
function tasks(desk, agent) {
  const main = agent.kind === 'main', from = new Date(Date.now() - TASK_DAYS * DAY).toISOString();
  const wanted = task => (main || mine(agent, task) || (agent.projectSlug && task.projectSlug === agent.projectSlug)) && (task.status !== 'done' || (task.doneAt || task.updatedAt || '') > from);
  return desk.store.list('task').filter(task => task.local && wanted(task))
    .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt))).slice(0, TASKS)
    .map(task => ({
      number: task.taskNumber || '', title: short(task.titleEn || task.title, 120), state: task.status, mine: mine(agent, task),
      who: desk.store.get('specialist', task.assignee || '')?.name || '', from: task.stepHistory?.[0]?.at || task.createdAt || '',
      changed: task.updatedAt || '', done: task.status === 'done' ? task.doneAt || task.updatedAt || '' : '', due: task.dueDate || '',
    }));
}

const sum = item => ({ tokens: item?.tokens || 0, dollars: Math.round((item?.dollars || 0) * 100) / 100 });
// Every day of the last 30, also the ones without work: a line drawn from it has no gaps.
const month = () => { const day = new Date(); return Array.from({ length: 30 }, (_, at) => dayOf(new Date(day.getFullYear(), day.getMonth(), day.getDate() - 29 + at, 12))); };
async function tokens(desk, agent) {
  if (!desk.usage.on) return { missing: 'off' };
  desk.usage.look();
  const { ranges } = await desk.usage.sums(), days = new Map(ranges[30].days.map(day => [day.day, day]));
  const own = range => sum(ranges[range].agents.find(item => item.id === agent.id));
  return {
    today: sum(ranges.today.total), week: sum(ranges[7].total), month: sum(ranges[30].total),
    mine: { today: own('today'), week: own(7), month: own(30) },
    days: month().map(day => ({ day, ...sum(days.get(day)) })), counted: desk.usage.state.at || '',
  };
}

// No names of accounts: those are mail addresses.
function limits(desk, agent) {
  const at = time => (time ? new Date(time).toISOString() : '');
  return desk.store.list('usage').map(({ provider, profile, windows }) => ({
    ai: provider, mine: provider === agent.provider && (profile || '') === (agent.profile || ''),
    windows: Object.entries(windows || {}).map(([kind, item]) => ({ kind, used: item.used ?? null, until: at(item.resetsAt) })),
  }));
}

function quiet(desk) {
  const until = desk.notifier.prefs().dndUntil || 0;
  return { on: desk.notifier.quietNow(), until: until > Date.now() ? new Date(until).toISOString() : '' };
}

// What is read from the computer itself is kept for a moment: three widgets that show the battery are one look.
const kept = new WeakMap();
function reading(desk, name, read) {
  const { computer } = desk;
  if (!computer || desk.store.config().control?.enabled === false) return { missing: 'off' };
  const all = kept.get(computer) || new Map(), had = all.get(name); kept.set(computer, all);
  if (had && Date.now() - had.at < (READ_AGAIN - 5) * 1000) return had.answer;
  const answer = Promise.resolve().then(() => read(computer)).catch(() => ({ missing: 'none' }));
  all.set(name, { at: Date.now(), answer }); return answer;
}
/** After a switch the next look is a new one. */
export const readAnew = desk => { if (desk.computer) kept.delete(desk.computer); };
const result = async (computer, id) => (await computer.run(id)).result;

const battery = desk => reading(desk, 'battery', async computer => {
  const found = await result(computer, 'battery_status');
  if (found.hasBattery === false || !Number.isFinite(found.percent)) return { missing: 'none' };
  return { percent: found.percent, charging: Boolean(found.pluggedIn), minutesLeft: found.minutesLeft ?? null };
});
const radios = desk => reading(desk, 'radios', computer => result(computer, 'radios'));
const sound = desk => reading(desk, 'sound', async computer => {
  const found = await result(computer, 'volume_status');
  return { volume: found.level ?? null, muted: Boolean(found.muted ?? found.mute) };
});
const system = desk => reading(desk, 'system', async computer => {
  const found = await result(computer, 'system_info');
  return {
    processor: found.processorBusyPercent, memoryFree: found.memoryFreeGB, memoryTotal: found.memoryTotalGB,
    diskFree: found.systemDisk?.freeGB ?? null, diskTotal: found.systemDisk?.totalGB ?? null, onForHours: found.onForHours,
  };
});

const SOURCES = {
  now: { read: now, says: 'what this agent does now: { name, state (working, asks, resting, off), line, since, task: { number, title }, step: { at, of, text } }' },
  agents: { read: agents, says: 'all agents: [{ name, state, line, clone }]' },
  tasks: { read: tasks, says: 'tasks of this agent and its project, 8 weeks back: [{ number, title, state, mine, who, from, changed, done, due }]; '
    + 'state is backlog, todo, in_progress, in_review, blocked or done; mine: this agent works on it; from, changed and done are ISO times or empty, done is when it was finished' },
  tokens: { read: tokens, again: desk => (desk.usage.running ? COUNTING : COUNT_AGAIN),
    says: 'counted tokens of all agents: { today, week, month } (each { tokens, dollars }), mine: { today, week, month }, '
    + 'days: [{ day ("2026-12-29"), tokens, dollars }] (the last 30, oldest first, none left out), counted (when; every ten minutes while the widget is in sight); '
    + '{ missing: "off" } when the person turned counting off' },
  limits: { read: limits, says: 'what is used of each AI account, in percent: [{ ai, mine, windows: [{ kind (five_hour, seven_day), used, until }] }]' },
  quiet: { read: quiet, says: 'Do not disturb: { on, until (ISO time, empty when it has no end) }' },
  battery: { read: battery, again: READ_AGAIN, says: 'the battery of the computer: { percent, charging, minutesLeft (null while it charges or nobody knows) }' },
  radios: { read: radios, again: READ_AGAIN, says: 'Wi-Fi and Bluetooth of the computer: { wifi, bluetooth } (true, false, or null when it has none)' },
  sound: { read: sound, again: READ_AGAIN, says: 'the speakers: { volume (0 to 100), muted }' },
  system: { read: system, again: READ_AGAIN, says: 'how busy the computer is: { processor (percent), memoryFree, memoryTotal, diskFree, diskTotal (GB), onForHours }' },
};
export const WANTS = Object.keys(SOURCES);
export const wantsText = () => WANTS.map(name => `- ${name}: ${SOURCES[name].says}`).join('\n');

/** What one widget gets now. A source that has nothing says so ({ missing }), it never stops the others. */
export async function widgetData(desk, widget, agent) {
  const data = {}, wants = widget.wants.filter(name => SOURCES[name]);
  await Promise.all(wants.map(async name => { try { data[name] = await SOURCES[name].read(desk, agent); } catch { data[name] = { missing: 'none' }; } }));
  if (widget.values) data.values = { ...widget.values, at: widget.valuesAt };
  const times = wants.map(name => SOURCES[name].again).map(again => (typeof again === 'function' ? again(desk) : again)).filter(Boolean);
  return { data, computer: thisComputer(), at: new Date().toISOString(), again: times.length ? Math.min(...times) : 0 };
}
