// What the "Outside AIs" page reads and sends. by is {window} or {phone} as the server saw the request, else null:
// then nothing can be done and no code and no text of anybody is given.
import { mkdirSync } from 'node:fs';
import { NAMES, openFor, PROGRAMS } from './connections.js';
import { talkHome } from './talk.js';

// Why a row is back to Connect (30 minutes, No, a restart) is said for this long.
const NOTE_MS = 3600_000;

export function view(outside, by) {
  const { store, programs } = outside, secret = Boolean(by), day = outside.today(), { limits, off } = outside.settings();
  const share = usd => (limits.usd ? Math.round(Math.min(1, usd / limits.usd) * 100) / 100 : 0);
  // While somebody looks at the page, an open door is asked after every few seconds.
  outside.poll(3000);
  const all = outside.list().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const opening = all.find(connection => connection.state === 'door' && connection.confirmed && connection.until > outside.now());
  // For each app its newest record speaks. A door whose time is over is closed for the page, also before the server was asked.
  const ended = {}, seen = new Set();
  for (const { app, state, confirmed, until, note, noteAt } of opening ? [] : all) {
    if (seen.has(app)) continue;
    seen.add(app);
    if (state === 'door' && confirmed && until <= outside.now()) ended[app] = 'late';
    else if (state === 'off' && note && noteAt > outside.now() - NOTE_MS) ended[app] = note;
  }
  // Said until the person puts it away or the new one has asked something, also when nobody looked at that moment.
  const news = all.find(connection => connection.state === 'live' && connection.news && !connection.lastAt);
  const log = cn => outside.calls.items(cn).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50)
    .map(item => ({ at: item.createdAt, number: item.number, kind: item.kind, agent: item.agent, state: item.state, ...(secret ? { in: item.text, out: item.out || item.ask || '' } : {}) }));
  const step = opening && PROGRAMS.includes(opening.app) ? programs?.state(opening.app) || '' : '';
  const door = opening && { id: opening.id, app: opening.app, state: 'door', until: new Date(opening.until).toISOString(), step, again: Boolean(opening.again),
    ...(!secret ? {} : { address: opening.address, open: openFor(opening.app, opening.address), ...(step === 'failed' ? { lines: programs.lines(opening.app, opening.address) } : {}) }) };
  const waiting = outside.question?.waiting?.(by) || [];
  return {
    on: !off, home: { id: outside.home, name: outside.desk.peers?.self?.name || 'This computer', here: true }, ...(secret ? {} : { locked: true }), ...(by?.phone ? { phone: true } : {}),
    waiting: secret ? waiting : waiting.map(({ id, action, home, until }) => ({ id, action, home, until })),
    mine: all.filter(connection => connection.state === 'live' || connection.state === 'paused').map(connection => ({
      id: connection.id, app: connection.app, name: connection.name, back: connection.back, known: connection.app !== 'other', state: connection.state, ...(connection.why ? { why: connection.why } : {}),
      agents: connection.agents.map(id => ({ id, name: outside.agentName(id) })).filter(agent => agent.name), rights: connection.rights,
      today: { questions: day.by[connection.id]?.questions || 0, tasks: day.by[connection.id]?.tasks || 0, share: share(day.by[connection.id]?.usd || 0) }, lastAt: connection.lastAt, log: log(connection.id),
    })),
    door: door || null, ended,
    ...(news ? { news: { id: news.id, app: news.app, name: news.name, agent: outside.agentName(news.agents[0]) } } : {}),
    programs: Object.fromEntries(PROGRAMS.map(app => [app, Boolean(programs?.has(app))])),
    limit: { usd: limits.usd, used: Math.round(day.usd * 100) / 100, questions: [day.questions, limits.questions], tasks: [day.tasks, limits.tasks], share: share(day.usd) },
    agents: outside.agents(), projects: store.config().repositories.map(({ id, name }) => ({ id, name })), plan: { most: null },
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
      // Its page opens in the browser of this computer, so it is started from here.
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
    case 'connect': {
      // The press is the yes: nothing is asked. id: the same AI once more, from its own page.
      const again = input.id ? connection : null, app = again ? again.app : String(input.app || '');
      if (input.id ? !again : !Object.hasOwn(NAMES, app)) return { why: 'failed' };
      // These two are set up on this computer and open its browser.
      if (by.phone && PROGRAMS.includes(app)) return { refused: `Do this on ${outside.desk.peers?.self?.name || 'this computer'}` };
      return (await outside.question?.straight({ action: 'door.open', cn: again?.id || '', values: { app }, by })) || { why: 'failed' };
    }
    case 'seen': if (connection?.news) outside.save(connection, { news: 0 }); return { ok: true };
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
