// What the "Outside AIs" page reads and sends. by is {window} or {phone} as the server saw the request, else null:
// then nothing can be done and no code and no text of anybody is given.
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { NAMES } from './connections.js';
import { talkHome } from './talk.js';

const APPS = ['claude', 'codex', 'chatgpt', 'other'].map(app => ({ app, name: app === 'other' ? 'Another AI' : NAMES[app], note: app === 'chatgpt' ? 'business' : '' }));
const OPENING = ['door', 'asks', 'code'];

function agents(outside) {
  const { store, peers } = outside.desk, { answers } = outside.settings();
  return [{ id: 'main', ...store.get('specialist', 'main') }, ...store.list('specialist').filter(agent => agent.id !== 'main' && agent.kind !== 'main' && !peers?.isRemote(agent))].map(agent => {
    const ai = answers[agent.id] || agent.provider || store.config().provider || 'claude';
    const why = ai === 'codex' ? (existsSync(path.join(talkHome(store.directory), 'auth.json')) ? '' : 'codex-sign-in') : ['claude', 'openrouter'].includes(ai) ? '' : ai;
    return { id: agent.id, name: outside.agentName(agent.id), ready: !why, ...(why ? { why } : {}), tasks: Boolean(outside.tasks?.ready(agent.id)), answers: answers[agent.id] || '' };
  });
}

export function view(outside, by) {
  const { store } = outside, secret = Boolean(by), day = outside.today(), { limits, off } = outside.settings();
  const share = usd => (limits.usd ? Math.round(Math.min(1, usd / limits.usd) * 100) / 100 : 0);
  const all = outside.list().map(connection => outside.expired(connection)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const opening = all.find(connection => OPENING.includes(connection.state));
  const log = cn => outside.calls.items(cn).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50)
    .map(item => ({ at: item.createdAt, number: item.number, kind: item.kind, agent: item.agent, state: item.state, ...(secret ? { in: item.text, out: item.out || item.ask || '' } : {}) }));
  const door = opening && { id: opening.id, app: opening.app, state: opening.state, until: new Date(opening.until).toISOString(),
    ...(!secret ? {} : opening.state === 'door' ? { address: opening.address } : { back: opening.back, known: opening.app !== 'other', ...(opening.state === 'code' ? { code: outside.showCode(opening.id), wrong: opening.wrong } : {}) }) };
  const waiting = outside.question?.waiting?.(by) || [];
  return {
    on: !off, home: { id: outside.home, name: outside.desk.peers?.self?.name || 'This computer', here: true }, ...(secret ? {} : { locked: true }),
    waiting: secret ? waiting : waiting.map(({ id, action, home, until }) => ({ id, action, home, until })),
    mine: all.filter(connection => connection.state === 'live' || connection.state === 'paused').map(connection => ({
      id: connection.id, app: connection.app, name: connection.name, back: connection.back, known: connection.app !== 'other', state: connection.state, ...(connection.why ? { why: connection.why } : {}),
      agents: connection.agents.map(id => ({ id, name: outside.agentName(id) })).filter(agent => agent.name), rights: connection.rights,
      today: { questions: day.by[connection.id]?.questions || 0, tasks: day.by[connection.id]?.tasks || 0, share: share(day.by[connection.id]?.usd || 0) }, lastAt: connection.lastAt, log: log(connection.id),
    })),
    door: door || null,
    limit: { usd: limits.usd, used: Math.round(day.usd * 100) / 100, questions: [day.questions, limits.questions], tasks: [day.tasks, limits.tasks], share: share(day.usd) },
    apps: APPS, agents: agents(outside), projects: store.config().repositories.map(({ id, name }) => ({ id, name })), plan: { most: null },
  };
}

const list = value => (Array.isArray(value) ? value.map(String).slice(0, 20) : []);
const rightsOf = input => ({ ask: input?.ask !== false, task: input?.task === true, project: input?.project ? String(input.project) : null });

function facts(outside, name, agentIds, rights) {
  const project = outside.desk.store.config().repositories.find(item => item.id === rights.project)?.name;
  return [`${name} may talk to ${agentIds.map(id => outside.agentName(id)).filter(Boolean).join(', ')}.`,
    rights.task ? 'It may ask questions and hand in tasks. Each task waits for your yes.' : 'It may ask questions.',
    project ? `It can read everything in ${project}, also customer data in it. What it reads leaves this computer.` : 'It can read only the public folder of the agent it asks.'];
}

export async function act(outside, what, input = {}, by = null) {
  if (!by) return { refused: `Answer this in Rex Desk on ${outside.desk.peers?.self?.name || 'this computer'}` };
  const connection = outside.get(input.id);
  const question = async (action, more) => {
    const ask = await outside.ask(action, more);
    return ask ? { ask: outside.question.hand(ask.id, by) } : { why: 'failed' };
  };
  const about = { cn: connection?.id, name: connection?.name };
  switch (what) {
    case 'pause': return outside.pause(connection?.id) ? { ok: true } : { why: 'failed' };
    case 'off': return outside.off(connection?.id) ? { ok: true } : { why: 'failed' };
    case 'all-off': await outside.allOff(); return { ok: true };
    case 'all-on': return question('all.on', { yes: 'Turn on again', facts: ['Every AI you connected can reach you again.', 'Each keeps the settings it had.', 'You can switch all off at any time.'] });
    case 'answers': return outside.setAnswers(String(input.agent || ''), String(input.ai || '')) ? { ok: true } : { why: 'failed' };
    case 'codex-sign-in': {
      // Its window opens on this computer, so it is started from here.
      if (!by.window) return { refused: `Sign in on ${outside.desk.peers?.self?.name || 'this computer'}` };
      const home = talkHome(outside.desk.store.directory), { agents } = outside.desk;
      mkdirSync(home, { recursive: true });
      agents.login('codex', agents.use('codex'), { home });
      return { ok: true };
    }
    case 'read': {
      const ask = outside.question?.read(input.id, by);
      return ask ? { ask } : { why: 'failed' };
    }
    case 'look': {
      const look = await outside.tasks?.look(String(input.id || ''), String(input.number || ''));
      return look ? { look } : { why: 'failed' };
    }
    case 'press': {
      if (!outside.question) return { why: 'failed' };
      return (await outside.question.press({ id: input.id, once: input.once, choice: input.choice, by })) || { ok: true };
    }
    case 'open': {
      const app = String(input.app || ''), ids = list(input.agents).filter(id => outside.agentName(id)), rights = rightsOf(input.rights);
      if (!NAMES[app] || !ids.length) return { why: 'failed' };
      const cn = `cn_${randomBytes(12).toString('hex')}`;
      return question('door.open', { cn, name: NAMES[app], yes: 'Yes, open', facts: facts(outside, NAMES[app], ids, rights), data: { app, agents: ids, rights } });
    }
    case 'longer': return connection ? question('door.longer', { ...about, yes: 'Yes, 10 more minutes', facts: [`Keep the door for ${connection.name} open 10 more minutes.`, 'Only this app can use it.', 'It closes by itself after that.'] }) : { why: 'failed' };
    case 'go-on': return connection?.state === 'paused' ? question('connection.go-on', { ...about, yes: 'Yes, go on', facts: [`${connection.name} may reach your agents again.`, 'It may do what it did before.', 'You can pause it again at any time.'] }) : { why: 'failed' };
    case 'more': {
      if (!connection || connection.state === 'off') return { why: 'failed' };
      const ids = list(input.agents).filter(id => outside.agentName(id)), rights = rightsOf(input.rights), old = connection.rights;
      if (!ids.length) return { why: 'failed' };
      const narrower = ids.every(id => connection.agents.includes(id)) && (old.ask || !rights.ask) && (old.task || !rights.task) && (!rights.project || rights.project === old.project);
      if (!narrower) return question('connection.more', { ...about, yes: 'Yes, allow', facts: facts(outside, connection.name, ids, rights), data: { agents: ids, rights } });
      outside.save(connection, { agents: ids, rights });
      if (old.project && !rights.project) outside.dropProject(old.project);
      return { ok: true };
    }
    case 'limits': {
      const next = outside.cleanLimits(input), now = outside.settings().limits;
      if (Object.keys(next).some(key => next[key] > now[key])) return question('limits.raise', { yes: 'Yes, raise', data: next, facts: [`Outside AIs may then use up to $${next.usd} of AI a day.`, `Up to ${next.questions} questions and ${next.tasks} tasks a day.`, 'You can lower this at any time.'] });
      outside.set({ limits: next }); outside.changed();
      return { ok: true };
    }
    default: return { why: 'failed' };
  }
}
