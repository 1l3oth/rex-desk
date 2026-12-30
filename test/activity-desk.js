// A desk with one agent in the middle of a task, and the same agent in every other state, for the tests and pictures of Activity.
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { quietRunner, testFolder } from './test-desk.js';

const STEPS = ['Find out why old notes are missing', 'Read every note once', 'Put the best match first', 'Try it with 2,000 notes', 'Show it to you'];
const CODE = ['+// A word in the title counts more than one in the text.', '+export function score(note, words) {', '+  let points = 0;', '+  for (const word of words) {', '+    if (note.title.includes(word)) points += 5;', '+    else if (note.text.includes(word)) points += 1;', '+  }', '+  return points;', '+}', '…', '-  return notes.filter(hasWord);', '+  return notes.sort((a, b) => score(b, words) - score(a, words));'];
export const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();

/** options: more for createApp. */
export async function activityDesk({ others = 0, options = {} } = {}) {
  const { dir, remove } = testFolder('activity'), own = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].map(name => [name, process.env[name]]); for (const [name] of own) delete process.env[name];
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => quietRunner(), ...options });
  // The programs and accounts of the computer the test runs on stay out of it.
  Object.assign(app.desk.agents, { roots: { home: path.join(dir, 'home'), appData: path.join(dir, 'home') }, found: () => false, run: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }) });
  const shut = app.close.bind(app); app.close = async () => { await shut(); for (const [name, value] of own) if (value !== undefined) process.env[name] = value; remove(); };
  const { store, desk } = app; store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Sam' });
  const agent = (id, name, purpose, run = {}) => {
    store.put('run', `run-${id}`, { id: `run-${id}`, role: 'specialist', specialistId: id, computer: thisComputer(), title: name, provider: 'claude', state: 'finished', createdAt: ago(300), taskIds: [], ...run });
    store.put('specialist', id, { id, kind: 'specialist', name, slug: id, projectSlug: 'notes', purpose, provider: 'claude', runId: `run-${id}`, createdAt: ago(300), updatedAt: ago(300) });
  };
  agent('app', 'App Agent', 'Builds the notes app.'); agent('review', 'Code Reviewer', 'Reads every change.'); agent('design', 'Designer', 'Draws the screens.'); agent('new', 'Writer', 'Writes the help pages.');
  for (let index = 0; index < others; index++) agent(`w${index}`, `Worker ${index + 1}`, 'Works along.', { state: 'running' });
  // An event that happened some minutes ago.
  app.event = (id, minutes, kind, value) => { store.event(`run-${id}`, kind, value, kind !== 'agent-plan'); if (minutes) store.db.prepare('UPDATE events SET created_at=? WHERE sequence=(SELECT MAX(sequence) FROM events)').run(ago(minutes)); };
  let calls = 0;
  app.step = (id, minutes, tool, input, { change, out, failed = false } = {}) => { const call = `c${++calls}`; app.event(id, minutes, 'agent-tool', { id: call, tool, input, ...(change ? { change } : {}) }); if (out !== undefined) app.event(id, minutes - .2, 'agent-tool-result', { id: call, text: out, failed }); return call; };
  const change = (file, added, removed, diff = CODE) => ({ change: { file: `/work/notes/${file}`, created: false, added, removed, diff, more: 0, hidden: false } });
  const say = (minutes, text) => app.event('app', minutes, 'agent-text', { text }), step = (...given) => app.step('app', ...given);

  app.work = ({ plan = true, more = true } = {}) => {
    app.event('app', 41, 'human-message', { text: 'Search does not find my old notes. Can you fix it?' });
    say(41, 'I look at how the search works today.'); step(40, 'Read', { file_path: '/work/notes/search.ts' }); step(39, 'Grep', { pattern: 'search' });
    say(37, 'Trying the search with a note from last year'); step(36, 'Bash', { command: 'npm test -- search', description: 'Runs the search tests' }, { out: 'old notes are found\n  expected 1, got 0\n11 passed, 1 failed', failed: true });
    say(33, 'Making the list read every note, not only the newest 200'); step(32, 'Edit', { file_path: '/work/notes/list.ts' }, change('list.ts', 6, 2)); step(30, 'Edit', { file_path: '/work/notes/search.ts' }, change('search.ts', 3, 1));
    say(24, 'Running the tests again'); step(23, 'Bash', { command: 'npm test', description: 'Runs all tests' }, { out: '148 passed' });
    store.put('team-task', 'look', { id: 'look', managerId: 'app', managerRunId: 'run-app', managerName: 'App Agent', workerId: 'review', workerName: 'Code Reviewer', runId: 'run-review', title: 'Read the change in the list', task: 'Read it', state: 'done', createdAt: ago(20), startedAt: ago(20), endedAt: ago(11), answer: 'It is good. One small thing: empty notes can be left out.' });
    if (!more) return;
    say(9, 'Leaving empty notes out'); step(8, 'Edit', { file_path: '/work/notes/list.ts' }, change('list.ts', 1, 0, ['+  if (!note.text.trim()) continue;']));
    say(3, 'Looking at how other apps order what they find'); step(3, 'WebSearch', { query: 'order search results by title' });
    say(1, 'Putting notes with the word in the title first'); step(.4, 'Read', { file_path: '/work/notes/search.ts' }); app.live = step(.1, 'Edit', { file_path: '/work/notes/score.ts' }, change('score.ts', 10, 1));
    if (plan) app.plan(3);
  };
  app.plan = at => {
    const from = [ago(41), ago(33.5), ago(12)], spent = [450000, 1290000, 0];
    store.put('run', 'run-app', { ...store.get('run', 'run-app'), workNotes: { file: '', at: ago(12), plan: { goal: 'Search', at, changedAt: ago(12), steps: STEPS.map((text, index) => ({ text, ms: spent[index] || 0, ...(index < at ? { from: from[index] || ago(1) } : {}), ...(index === at - 1 ? { since: from[index] || ago(1) } : {}) })) } } });
  };
  app.run = more => store.put('run', 'run-app', { ...store.get('run', 'run-app'), ...more });
  app.now = (tool = 'Edit', input = { file_path: '/work/notes/score.ts' }) => { app.run({ state: 'running', turnStartedAt: ago(41) }); desk.heardLine('run-app', 'Putting notes with the word in the title first'); desk.setActivity('run-app', tool === 'Edit' ? 'Writing' : 'Reading', tool, { call: { tool, input } }); };
  app.card = async () => { const task = await desk.localTasks.create({ title: 'Search finds every note', assignee: 'app', status: 'in_progress' }); store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: 'app', pickedAt: ago(41), at: ago(41) } }); for (const title of ['Bigger text on the phone', 'Drag a picture into a note']) await desk.localTasks.create({ title, assignee: 'app' }); return task; };
  app.ends = () => { app.event('app', 27 / 60, 'agent-text', { text: 'Your old notes are found now, and a note with the word in its title comes first.' }); app.event('app', 26 / 60, 'agent-result', {}); app.run({ state: 'finished' }); };
  app.asks = () => { app.run({ state: 'waiting' }); store.put('interaction', 'ask-1', { id: 'ask-1', runId: 'run-app', kind: 'question', state: 'pending', title: 'Should notes in the bin be found too?', createdAt: ago(2), request: { message: 'Should notes in the bin be found too?', requestedSchema: { type: 'object', properties: { answer: { type: 'string', title: 'Your answer', options: [{ label: 'Yes, all of them' }, { label: 'No, leave them out' }] } }, required: ['answer'] } } }); };
  return app;
}

/** What the page is told, bent a little: signed in as Sam, and states that need a second computer or a meeting. */
export const STATES = {
  off: snap => { const agent = snap.specialists.find(one => one.id === 'app'); Object.assign(agent, { device: 'Work PC', remote: true, node: 'other', status: { state: 'offline', label: 'Offline · Work PC is off' } }); },
  meeting: snap => { const member = (id, name, state, writing = false) => ({ id, name, state, writing, label: '' }); snap.rooms = [{ id: 'room-1', name: 'How search should feel', host: 'app', createdAt: ago(18), members: [member('app', 'App Agent', 'replying', true), member('design', 'Designer', 'busy'), member('review', 'Code Reviewer', 'idle')] }]; },
};
const TOOLS = {
  servers: [{ name: 'Calendar', tools: ['list_events'] }, { name: 'Browser', tools: [] }],
  skills: [{ name: 'notes' }, { name: 'brief' }, { name: 'review' }],
};
async function answerState(route, bend) {
  try {
    const answer = await route.fetch();
    if (answer.status() !== 200) return await route.fulfill({ response: answer });
    const snap = JSON.parse((await answer.text()).replaceAll(os.hostname(), 'Home PC'));
    snap.database = { ...snap.database, account: { ...snap.database?.account, name: 'Sam' } };
    bend?.(snap);
    return await route.fulfill({ response: answer, json: snap });
  } catch {
    // The page closed while its answer was on the way: there is nobody left to answer.
    return route.abort().catch(() => undefined);
  }
}
export async function openActivity(browser, app, { width = 1536, height = 864, lang = 'en', look = 'dark', skin = 'midnight', size = 'compact', tab = 'activity', chat = 'run-app', bend = null, path: hash = '', still = false, system = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', colorScheme: system, reducedMotion: still ? 'reduce' : 'no-preference' }), page = await context.newPage(), errors = [], reads = [];
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => reads.push(new URL(request.url()).pathname));
  await page.route(url => url.pathname === '/api/agents/tools', route => route.fulfill({ json: TOOLS }));
  await page.route(url => url.pathname === '/api/state', route => answerState(route, bend));
  await page.addInitScript(({ lang, look, skin, size, tab }) => { if (window.top !== window || sessionStorage.getItem('set')) return; sessionStorage.setItem('set', '1'); for (const [key, value] of [['rex-tour-done', '1'], ['rex-install-guide-seen', '1'], ['rex-lang', lang], ['rex-desk-theme', look], ['rex-desk-skin', skin], ['rex-desk-size', size], ['rex-side-page', tab]]) localStorage.setItem(key, value); }, { lang, look, skin, size, tab });
  await page.goto(`${app.address}/#/${hash || `chat/${chat}`}`);
  await page.locator('#side #side-page').waitFor({ timeout: 30000 });
  return { page, errors, reads, context };
}
