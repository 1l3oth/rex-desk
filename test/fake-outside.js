// A made-up "Outside AIs" side for page tests: the answers of /api/outside and of its presses, with no other AI and no server behind it.
const HOME = 'node-made-up', GPT = 'cn_0123456789abcdef01234567', CLAUDE = 'cn_89abcdef0123456789abcdef', DOOR = 'cn_aaaaaaaaaaaaaaaaaaaaaaaa';
const NAMES = { claude: 'Claude', codex: 'Codex', 'claude-code': 'Claude Code', chatgpt: 'ChatGPT', other: 'Another AI' };
const openFor = (app, address) => (app === 'chatgpt' ? 'https://chatgpt.com/plugins' : app === 'claude' ? `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Rex%20Desk&connectorUrl=${encodeURIComponent(address)}` : '');
const soon = minutes => new Date(Date.now() + minutes * 60_000).toISOString(), ago = minutes => soon(-minutes);
let nr = 0;
export const question = (action, from, facts, { details = [], yes = 'Yes', no = 'No', ...more } = {}) => ({ id: `oq_${String(++nr).padStart(24, '0')}`, action, from, facts, details, choices: [{ id: 'yes', label: yes }, { id: 'no', label: no }], once: `once-${nr}`, until: soon(1440), home: HOME, ...more });

const agents = [{ id: 'main', name: 'Rex Agent' }, { id: 'a1', name: 'App Agent' }];
export const chatgpt = (more = {}) => ({
  id: GPT, app: 'chatgpt', name: 'ChatGPT', back: 'chatgpt.com', known: true, state: 'live', agents, rights: { ask: true, task: true, project: null }, today: { questions: 7, tasks: 1, share: .22 }, lastAt: ago(10),
  log: [
    { at: ago(3), number: 'T482915', kind: 'task', agent: 'App Agent', state: 'waiting_yes', in: 'Make the settings page open faster. It takes about 2 seconds now.', out: '' },
    { at: ago(25), number: 'Q118204', kind: 'question', agent: 'Rex Agent', state: 'done', in: 'What is open today?', out: 'Three tasks are open. The release waits for the reviewer.' },
    { at: ago(160), number: 'Q118203', kind: 'question', agent: 'Rex Agent', state: 'done', in: 'Is the login page done?', out: 'The login page is done. Code Reviewer read it.' },
    { at: ago(1500), number: 'Q118202', kind: 'question', agent: 'App Agent', state: 'failed', in: 'Which version is live?', out: '' },
  ], ...more,
});
export const claude = (more = {}) => ({ id: CLAUDE, app: 'claude', name: 'Claude', back: 'claude.ai', known: true, state: 'live', agents: agents.slice(0, 1), rights: { ask: true, task: false, project: null }, today: { questions: 2, tasks: 0, share: .08 }, lastAt: ago(1), log: [{ at: ago(1), number: 'Q118300', kind: 'question', agent: 'Rex Agent', state: 'working', in: 'What did my agents finish?', out: '' }], ...more });
export const other = (more = {}) => ({ id: 'cn_bbbbbbbbbbbbbbbbbbbbbbbb', app: 'other', name: 'Mistral', back: 'https://chat.mistral.ai/connect', known: false, state: 'paused', why: 'unused', agents: agents.slice(0, 1), rights: { ask: true, task: false, project: null }, today: { questions: 0, tasks: 0, share: 0 }, lastAt: ago(50_000), log: [], ...more });
export const taskAsk = (text = 'Make the settings page open faster. It takes about 2 seconds now.', more = {}) => question('task.start', { cn: GPT, name: 'ChatGPT' }, ['ChatGPT asks App Agent to do something.', text, 'App Agent works on its own version. Nothing changes in your project until you take it in.'], { yes: 'Yes, start', details: ['Left out of its version: .env'], ...more });

// The task is done: what App Agent changed on its own version, as POST /api/outside/look answers it.
const FAST = ["import { read } from './read.js';", '', 'export function open() {', "  const page = read('settings.html');", '  show(page);', '}'];
export const work = (more = {}) => ({
  number: 'T482915', agent: 'App Agent', task: 'Make the settings page open faster. It takes about 2 seconds now.', answer: '', asks: '', limit: false, notTaken: [], leftOut: ['.env', 'keys.json'],
  files: [
    { name: 'package.json', what: 'changed', runs: true, before: '{\n  "scripts": {\n    "start": "vite"\n  }\n}\n', after: '{\n  "scripts": {\n    "check:speed": "node scripts/speed.js",\n    "start": "vite"\n  }\n}\n' },
    { name: 'scripts/speed.js', what: 'added', runs: true, before: null, after: `${Array.from({ length: 24 }, (_, at) => `console.log('step ${at + 1}');`).join('\n')}\n` },
    { name: 'src/settings.js', what: 'changed', runs: false, before: `${FAST.join('\n')}\n`, after: `${FAST.with(4, '  show(page);\n  pictures(page);').join('\n')}\n` },
    { name: 'src/old-settings.js', what: 'deleted', runs: false, before: 'one\ntwo\n', after: null },
  ], ...more,
});
export const takeAsk = (more = {}) => question('task.take-in', { cn: GPT, name: 'ChatGPT' }, ['Take in what App Agent did for ChatGPT?', '4 files change. Can run or give orders: package.json, scripts/speed.js.', 'Taking it in means you trust this code. It runs the next time you or an agent starts the project.'],
  { number: 'T482915', yes: 'Take it in', no: 'Throw it away', details: ['changed: package.json (can run or give orders)', 'added: scripts/speed.js (can run or give orders)', 'deleted: src/old-settings.js', 'changed: src/settings.js', 'Left out of its version: .env, keys.json'], ...more });

export function fakeOutside() {
  const calls = [], side = {
    calls, told: { on: true, home: { id: HOME, name: 'Home PC', here: true }, waiting: [], mine: [], door: null, limit: { usd: 10, used: 3.1, questions: [7, 60], tasks: [1, 5], share: .31 },
      agents: [{ id: 'main', name: 'Rex Agent', ready: true, tasks: false, answers: '' }, { id: 'a1', name: 'App Agent', ready: true, tasks: true, answers: '' }, { id: 'a2', name: 'Code Reviewer', ready: false, why: 'codex-sign-in', answers: '' }, { id: 'a3', name: 'Release Agent', ready: false, why: 'gemini', answers: '' }],
      projects: [{ id: 'p1', name: 'Rex Notes' }], plan: { most: null }, programs: { 'claude-code': true, codex: true } },
    // no: what the next "yes" answers instead of doing it.
    no: null, own: null, whole: new Map(),
    set(patch) { Object.assign(side.told, patch); },
    // The row of this app opens, as after a press on Connect.
    door(app, more = {}, id = DOOR) {
      const address = `https://mcp.rexdesk.dev/${id}`;
      side.told.door = { id, app, state: 'door', until: soon(30), step: '', address, open: openFor(app, address), ...more };
      return side.told.door;
    },
    // Allow was pressed in the browser: the door is a connection now, and the page is told until it is put away.
    join() {
      const { id, app } = side.told.door;
      side.told.mine = [chatgpt({ id, app, name: NAMES[app], log: [], lastAt: '', agents: agents.slice(0, 1), rights: { ask: true, task: false, project: null } }), ...side.told.mine];
      side.told.door = null; side.told.news = { id, app, name: NAMES[app], agent: 'Rex Agent' };
    },
  };
  const ai = id => side.told.mine.find(item => item.id === id);
  const ask = (action, facts, then, name = 'ChatGPT') => { side.own = { ask: question(action, { cn: '', name }, facts), then }; return { ask: side.own.ask }; };
  // What an agent did for another AI. side.look: what the page gets to see of it.
  side.look = work();
  const act = {
    'look': ({ number }) => (side.look?.number === number ? { look: side.look } : { why: 'failed' }),
    'pause': ({ id }) => { ai(id).state = 'paused'; ai(id).why = 'person'; },
    'off': ({ id }) => { side.told.mine = side.told.mine.filter(item => item.id !== id); if (side.told.door?.id === id) side.told.door = null; },
    'all-off': () => { side.told.on = false; },
    'answers': ({ agent, ai: by }) => { Object.assign(side.told.agents.find(item => item.id === agent), { ready: true, answers: by }); },
    'codex-sign-in': () => {},
    'all-on': () => ask('all.on', ['Every AI you connected can reach you again.', 'Each keeps the settings it had.', 'You can switch all off at any time.'], () => { side.told.on = true; }),
    'go-on': ({ id }) => ask('connection.go-on', [`${ai(id).name} may reach your agents again.`, 'It may do what it did before.', 'You can pause it again at any time.'], () => { ai(id).state = 'live'; }, ai(id).name),
    'connect': ({ app, id }) => {
      if (side.no) { const no = side.no; side.no = null; return no; }
      const again = id && ai(id), door = side.door(again ? again.app : app, again ? { again: true } : {}, again ? id : DOOR);
      side.told.mine = side.told.mine.filter(item => item.id !== door.id); delete side.told.ended;
      return { ok: true, address: door.address, open: door.open };
    },
    'seen': () => { delete side.told.news; },
    'more': ({ id, agents: ids, rights }) => { const run = () => Object.assign(ai(id), { rights, agents: ids.map(each => agents.find(item => item.id === each)) }); if (rights.project && rights.project !== ai(id).rights.project) return ask('connection.more', ['ChatGPT may talk to Rex Agent.', 'It may ask questions.', 'It can read everything in Rex Notes, also customer data in it. What it reads leaves this computer.'], run); run(); },
    'limits': next => { const { limit } = side.told, run = () => Object.assign(limit, { usd: next.usd, questions: [limit.questions[0], next.questions], tasks: [limit.tasks[0], next.tasks] }); if (next.usd > limit.usd) return ask('limits.raise', [`Outside AIs may then use up to $${next.usd} of AI a day.`, `Up to ${next.questions} questions and ${next.tasks} tasks a day.`, 'You can lower this at any time.'], run); run(); },
    'read': ({ id }) => ({ ask: { ...side.told.waiting.find(item => item.id === id), ...side.whole.get(id) } }),
    'press': ({ id, once, choice }) => {
      const own = side.own?.ask.id === id ? side.own : null, item = own?.ask || side.told.waiting.find(each => each.id === id);
      if (!item || item.once !== once) return { refused: 'Answer this in Rex Desk on Home PC' };
      if (choice === 'yes' && side.no) { const no = side.no; side.no = null; if (no.why === 'changed') side.told.waiting = side.told.waiting.map(each => (each === item ? { ...item, id: `${id.slice(0, -1)}x`, once: `${once}-again` } : each)); return no; }
      if (own) { side.own = null; if (choice === 'yes') own.then(); return; }
      side.told.waiting = side.told.waiting.filter(each => each.id !== id);
    },
  };
  // Stands in front of a real desk's page.
  side.wire = page => page.route(/\/api\/outside(\/|$)/, async route => {
    const request = route.request(), what = new URL(request.url()).pathname.split('/api/outside')[1].slice(1);
    if (request.method() === 'GET') return route.fulfill(side.broken ? { status: 500, json: { error: 'x' } } : { json: side.told });
    const input = request.postDataJSON(); calls.push({ what, input });
    return route.fulfill({ json: act[what](input) || { ok: true } });
  });
  return side;
}
