// A marked chat: words from an AI from outside, or from an agent of somebody else, are in it. Until the person types an
// order after those words, it asks before it does anything that leaves this computer, stops or deletes something, changes
// what runs or what is remembered. An agent can never take the mark away. The person's own connected tools mark nothing:
// an agent that asked after each of them could do no work while the person is away.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const WORDS = {
  send: 'send something out', publish: 'publish or push', delete: 'stop or delete something', settings: 'change a setting', memory: 'write to memory or rules',
  schedule: 'set something for later', web: 'open a web address', command: 'run a command', file: 'change a file that gives orders or runs by itself', tool: 'use a connected tool',
};
export const ACTIONS = Object.keys(WORDS).map(what => `marked.${what}`);

const SOMEBODY = 'an agent of somebody else', LONGEST = 80;
// 0.1.0 marked for connected tools too, by the bare name of the tool. A mark from outside has a handle, is a phrase of ours, or
// was cut to its longest.
const ofTool = from => !/\(@|^an agent of |^outside$/.test(from) && from.length < LONGEST;
// The person's own agents on another device are no strangers either.
const ofOwn = (store, from) => { const named = store.list('net-thread').filter(({ peer }) => `${peer?.name} (@${peer?.handle})` === from); return named.length > 0 && named.every(({ peer }) => peer?.sameOwner); };
// The mark of a chat, card or message, or '' when it holds nobody. Such old marks stay where they are: written anew at the start,
// a card would go over what another computer changed in it meanwhile, and one that still has 0.1.0 can send more of them.
export const strange = (store, from) => (from && !ofTool(from) && !ofOwn(store, from) ? from : '');

export function mark(store, runId, by) {
  const run = runId && store.get('run', runId), from = strange(store, String(by || 'outside').slice(0, LONGEST));
  if (!run || !from) return;
  const seq = store.db.prepare('SELECT COALESCE(MAX(sequence), 0) AS seq FROM events').get().seq;
  store.put('run', runId, { ...run, marked: { from, seq } });
}

// The mark a chat hands on with whatever it gives away, or ''. None once the person has typed an order.
export const markOf = (store, runId) => (held(store, runId) ? store.get('run', runId).marked.from : '');
export const carry = (store, runId, from) => { if (from) mark(store, runId, from); };
const noteRead = (store, runId, source, version) => { const run = runId && store.get('run', runId); if (run) store.put('run', runId, { ...run, readMarks: { ...run.readMarks, [source]: version } }); };
// Words of another chat, card or group chat: a chat is held for those it has not read yet, also after an order typed
// for something else, and not again for the same ones.
export function readMarked(store, runId, source, version, from) {
  if (!from || !runId || store.get('run', runId)?.readMarks?.[source] === version) return;
  mark(store, runId, from); noteRead(store, runId, source, version);
}
export function markCard(store, taskId, from, writer) {
  const task = from && store.get('task', taskId);
  if (!task) return;
  store.put('task', taskId, { ...task, marked: from });
  // The chat the words come from has them already.
  noteRead(store, writer, `task:${taskId}`, from);
}
// An app without this check would take the words as the person's, so nothing marked goes to another computer.
export const AWAY = 'This chat has read words from outside, so nothing of it is handed to another computer. Use an agent on this computer, or ask the person to send it.';

// Typed: from the window here or a phone with a yes from this computer (src/server.js). Nothing an agent sends is.
const typedSince = (store, run) => Boolean(store.db.prepare(
  "SELECT 1 FROM events WHERE run_id=? AND sequence>? AND kind IN ('human-message','typed') AND json_extract(value, '$.typed')=1 LIMIT 1").get(run.id, run.marked.seq));
// A room's chat keeps no message of its own, so what the person typed there is noted.
export const noteTyped = (store, runId, text) => { if (runId) store.event(runId, 'typed', { text: String(text || ''), typed: true }, false); };
export const held = (store, runId) => { const run = runId && store.get('run', runId); return Boolean(run?.marked) && !typedSince(store, run); };

// Where in the log of this chat the last words from outside came in since 0.1.0, the first version that marked, or -1 for
// none: a chat has one mark, so that of a tool may lie over theirs. left: what else still tells of them. Words without a time
// count as late as they can be, right below the mark of the tool.
function lastOutside(store, run, left) {
  const since = '2026-12-26T22:35', { id } = run, end = run.marked.seq ?? 0, read = run.readMarks || {};
  const agentId = run.roomAgent || run.specialistId || (run.main ? 'main' : ''), agent = store.get('specialist', agentId) || {}, own = run.main || agent.runId === id;
  const log = where => store.db.prepare(`SELECT sequence AS seq, json_extract(value, '$.net') AS net FROM events WHERE run_id=? AND created_at>? AND ${where}`).all(id, since);
  const at = time => (time ? store.db.prepare('SELECT MAX(sequence) AS seq FROM events WHERE run_id=? AND created_at<=?').get(id, time).seq ?? 0 : end);
  const seen = item => { const last = store.get('roommsg', read[`room:${item.roomId}`] || ''); return (last && !(last.seq < item.seq)) || (own && agent.personalRoomSeen?.[item.roomId] >= item.seq); };
  const undated = [...Object.keys(read), `task:${run.taskId}`, `task:${agent.shadowTask}`].some(source => left.cards.has(source)) || left.roommsg.some(seen)
    || left.schedmsg.some(item => own && item.agentId === agentId) || left['team-report'].some(item => item.managerId === agentId && (item.roomId || '') === (run.roomOf || ''));
  return Math.max(undated ? end : -1,
    ...log("kind='message' AND json_extract(value, '$.net')<>'' AND json_extract(value, '$.text') LIKE '%) answered:**%'").filter(row => !store.get('net-thread', row.net)?.peer?.sameOwner).map(row => row.seq),
    ...(left.agents.has(agentId) ? log("kind='agent-tool' AND 'desk_net_contacts' IN (json_extract(value, '$.tool'), json_extract(value, '$.input.use'))").map(row => row.seq) : []),
    ...store.list('a2a-task').filter(task => task.turn?.runId === id && task.createdAt > since).map(task => task.turn.after),
    ...left['team-task'].map(item => (item.runId === id ? at(item.startedAt) : item.managerRunId === id ? at(item.endedAt || item.createdAt) : -1)),
    ...left.roommsg.map(item => (run.roomOf && item.roomId === run.roomOf ? at(item.at) : -1)));
}
const CARRIED = ['task', 'roommsg', 'schedmsg', 'team-task', 'team-report'];
const GO_ON = 'Rex Desk: that step no longer needs a yes of the person. If it is still wanted, do it now.';
// At the start: a chat 0.1.0 had marked for a tool is free. The questions of a chat that is not held go away, and an agent that
// waited for such an answer is told to go on: gives back those chats (resumeInterrupted wakes them).
export function freeTools(desk) {
  const { store } = desk, waited = new Set(), told = new Set(), free = from => Boolean(from) && !strange(store, from);
  store.transaction(() => {
    const runs = store.list('run'), chats = runs.filter(run => free(run.marked?.from)), left = Object.fromEntries(CARRIED.map(kind => [kind, store.list(kind).filter(item => strange(store, item.marked))]));
    // A card has one mark too, so what the chats that read it noted of it counts as well.
    left.cards = new Set([...left.task.map(item => `task:${item.id}`), ...runs.flatMap(run => Object.entries(run.readMarks || {}).filter(([source, from]) => source.startsWith('task:') && strange(store, from)).map(([source]) => source))]);
    left.agents = new Set(store.list('net-thread').filter(each => !each.peer?.sameOwner).map(each => each.agentId));
    const found = new Map(chats.map(run => [run.id, lastOutside(store, run, left)])), had = id => Boolean(id) && (found.get(id) >= 0 || Boolean(strange(store, store.get('run', id)?.marked?.from)));
    // Words of another chat: one it has read, and the agent's own chat, whose news a group chat gets.
    for (let more = true; more;) {
      more = false;
      for (const run of chats) {
        const end = run.marked.seq ?? 0;
        if (found.get(run.id) < end && [...Object.keys(run.readMarks || {}), run.roomAgent && store.get('specialist', run.roomAgent)?.runId].some(had)) { found.set(run.id, end); more = true; }
      }
    }
    // Words from outside below the mark of a tool. On this computer only, with the stamp the card has: see strange.
    for (const item of store.list('task')) if (free(item.marked) && left.cards.has(`task:${item.id}`)) store.keepCopy('task', item.id, { ...item, marked: SOMEBODY });
    for (const run of chats) if (held(store, run.id) && run.state !== 'stopped') waited.add(run.id);
    store.putMany(chats.map(run => ({ kind: 'run', id: run.id, value: { ...run, marked: found.get(run.id) >= 0 ? { from: SOMEBODY, seq: found.get(run.id) } : undefined } })));
    for (const item of desk.question?.pending() || []) {
      const runId = item.then?.runId;
      if (!['tool.skip', 'tool.allow'].includes(item.action) && !(item.action.startsWith('marked.') && !held(store, runId))) continue;
      desk.question.end(item);
      const run = waited.delete(runId) && store.get('run', runId);
      if (run) { store.put('run', runId, { ...run, queued: [...(run.queued || []), GO_ON], wokeAt: new Date().toISOString() }); told.add(runId); }
    }
  });
  oneCard(desk);
  return told;
}

// ---------- what is free ----------

// Exact forms only: "git diff --output=x" writes a file.
const LOOKS = new Set(['git status', 'git diff', 'git log', 'ls', 'dir', 'pwd']);
export const commandLooks = command => LOOKS.has(String(command ?? '').trim());

const ORDERS = /^(\.git|\.github|\.claude|\.codex|\.gemini|\.agents?|\.vscode|\.cursor|\.windsurf|\.husky|\.githooks|hooks|skills|\.mcp\.json|\.cursorrules|\.windsurfrules|\.clinerules|\.envrc|\.npmrc|agents\.md|agents\.override\.md|claude\.md|claude\.local\.md|gemini\.md)$/i;
const real = file => {
  const rest = [];
  for (let at = file; ; at = path.dirname(at)) {
    try { return path.join(realpathSync.native(at), ...rest); }
    catch { if (path.dirname(at) === at) return file; rest.unshift(path.basename(at)); }
  }
};
// A file of the project that only holds work. Windows reads "CLAUDE.md." and "a.md::$DATA" as the file before them.
export function fileFree(folder, file) {
  if (!folder || typeof file !== 'string' || !file) return false;
  const to = path.relative(real(path.resolve(folder)), real(path.resolve(folder, file)));
  if (!to || to === '..' || to.startsWith(`..${path.sep}`) || path.isAbsolute(to)) return false;
  return to.split(path.sep).every(part => !part.includes(':') && !ORDERS.test(part.replace(/[. ]+$/, '')));
}

const local = url => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };
// Letter for letter as the person wrote it in this chat: one more sign after it could carry a secret out.
export function addressFree(store, runId, url) {
  const wanted = String(url ?? '');
  if (!wanted) return false;
  if (local(wanted)) return true;
  const rows = store.db.prepare("SELECT json_extract(value, '$.text') AS text FROM events WHERE run_id=? AND kind IN ('human-message','typed') AND json_extract(value, '$.typed')=1").all(runId);
  return rows.some(row => String(row.text || '').split(/[\s<>"'`()[\]]+/).some(word => word.replace(/[.,;:!?]+$/, '') === wanted));
}

// ---------- our own tools ----------

const GROUPS = {
  send: ['desk_net_send', 'desk_telegram', 'desk_text_person', 'desk_report_to_orbit', 'desk_triage'],
  publish: ['desk_publish', 'desk_deploy', 'desk_status'],
  delete: ['desk_remove_agent', 'desk_room_delete', 'desk_room_manage', 'desk_clone_kill', 'desk_end_process', 'desk_free_memory', 'desk_stop_run', 'desk_close_run', 'desk_team_cancel'],
  settings: ['desk_setting', 'desk_widget', 'desk_update_agent', 'desk_create_specialist', 'desk_add_project', 'desk_set_task_sources', 'desk_set_profile_photo', 'desk_second_brain', 'desk_babysit', 'desk_getting_better', 'desk_tracker_follow'],
  memory: ['desk_memory_note', 'desk_memory_write', 'desk_soul_memory', 'desk_learn', 'desk_learn_person', 'desk_learn_workflow', 'desk_confirm_workflow', 'desk_set_playbook'],
  schedule: ['desk_schedule'],
  command: ['desk_job', 'desk_verify', 'desk_run_for_me', 'desk_sign_in', 'desk_computer'],
  web: ['desk_browser', 'desk_attachment'],
};
const WHAT = new Map(Object.entries(GROUPS).flatMap(([what, names]) => names.map(name => [name, what])));
const READS = { desk_soul_memory: ['read'], desk_schedule: ['list'], desk_widget: ['guide', 'read'] };

// In a browser a click, typing or a script of the page can send data away, so only what just looks is free.
const PAGE_LOOKS = new Set(['assertText', 'assertVisible', 'screenshot', 'close']);
const OBSCURA_LOOKS = new Set(['snapshot', 'screenshot', 'markdown', 'links', 'interactive_elements', 'wait_for', 'wait_for_text', 'count', 'search', 'console_messages', 'network_requests', 'tab_list', 'close']
  .map(each => `obscura/browser_${each}`));
const OPENS = new Set(['open', 'navigate', 'obscura/browser_navigate', 'obscura/browser_tab_new']);
const stays = (store, runId, step, url) => OPENS.has(step) && (url === undefined || addressFree(store, runId, url));

// What this call of one of our tools has to ask for, or ''.
export function toolAsks(store, runId, name, input = {}) {
  const what = WHAT.get(name);
  if (!what || READS[name]?.includes(input.action ?? READS[name][0])) return '';
  if (name === 'desk_browser') return PAGE_LOOKS.has(input.action) || stays(store, runId, input.action, input.url) ? '' : what;
  if (what === 'web') return input.url === undefined || addressFree(store, runId, input.url) ? '' : what;
  return what;
}

// The same for the browser and the page readers that Rex Desk runs for desk_run.
export function readerAsks(store, runId, use, input = {}) {
  if (use.startsWith('obscura/')) return OBSCURA_LOOKS.has(use) || stays(store, runId, use, input.url) ? '' : 'web';
  const url = input.url ?? input.target;
  return url === undefined || addressFree(store, runId, url) ? '' : 'web';
}

// ---------- an AI's own tools ----------

const STEPS = { Bash: 'command', PowerShell: 'command', Monitor: 'command', Edit: 'file', Write: 'file', MultiEdit: 'file', NotebookEdit: 'file', WebFetch: 'web', Artifact: 'publish', SendMessage: 'send' };
// Our own server is not a connected one: its tools are looked at where they run.
const connectedServer = name => /^mcp__(?!rex_desk__)(.+?)__/.exec(String(name ?? ''))?.[1] || '';
export const gatedStep = name => Boolean(STEPS[name] || connectedServer(name));

// The bridge to a signed-in server. Claude Code asks before each step by itself, so only the others ask here.
export function bridgeWatch(desk, runId, server, off) {
  const own = ['claude', 'openrouter'].includes(desk.store.get('run', runId)?.provider || 'claude');
  return {
    off,
    ask: params => (own ? '' : gate(desk, runId, 'tool', `${server}/${params?.name} ${JSON.stringify(params?.arguments || {})}`)),
  };
}

// '' when this step may run in the folder it runs in, else why not.
export async function stepGate(desk, runId, folder, name, input = {}) {
  const what = STEPS[name] || (connectedServer(name) ? 'tool' : '');
  if (!what || !held(desk.store, runId)) return '';
  if (what === 'command' && commandLooks(input.command)) return '';
  if (what === 'file' && workFile(desk.store.get('run', runId), folder, input.file_path || input.notebook_path)) return '';
  if (what === 'web' && addressFree(desk.store, runId, input.url)) return '';
  // Words that only describe the step are not part of it: a yes holds when the same step comes with other ones.
  const step = what === 'command' ? { ...input, description: undefined } : what === 'web' ? { ...input, prompt: undefined } : input;
  return gate(desk, runId, what, `${name} ${JSON.stringify(input)}`, `${name} ${JSON.stringify(step)}`, await sending(desk, runId, name, input));
}

// A chat of an agent runs in the agent's home folder and works in its project, so both are its own.
function workFile(run, folder, file) {
  const base = folder || run?.cwd;
  if (!base || typeof file !== 'string' || !file) return false;
  const at = path.resolve(base, file);
  return [folder, run?.worktree, run?.projectPath, run?.cwd].some(root => fileFree(root, at));
}

// ---------- the question ----------

const SHOWN = 20000, END = 2000;
export const tooLong = text => [...text].length > SHOWN;
// The person is told what is left out, and sees how it ends.
export const startAndEnd = text => {
  const letters = [...text];
  return letters.length <= SHOWN ? text : `${letters.slice(0, SHOWN - END).join('')}\n… ${letters.length - SHOWN} letters are not shown here …\n${letters.slice(-END).join('')}`;
};
export const NOT_ALL = 'It is too long to show all of it: the middle is left out.';

// Where a message goes, as far as Rex Desk knows it by itself, and its words apart from the rest of the step.
// An agent of somebody else is looked up the way the send does it, never read from what the agent typed. link: which one it is.
export async function sending(desk, runId, name, input = {}) {
  const key = ['text', 'message'].find(each => typeof input[each] === 'string' && input[each]);
  if (WHAT.get(name) !== 'send' && STEPS[name] !== 'send') return null;
  const { [key]: words, ...rest } = input, talk = name === 'desk_net_send' && held(desk.store, runId) ? await desk.net.receiver(runId, input).catch(() => null) : undefined, handle = talk?.peer?.handle || '';
  const to = name !== 'desk_net_send' ? (/telegram|text_person/.test(name) ? 'Telegram' : /orbit|triage/.test(name) ? 'Orbit' : '') : /^[\w.-]{1,40}$/.test(handle) ? `@${handle}, an agent of somebody else` : '';
  return { to, link: talk === undefined ? undefined : talk?.link || '', words: key ? [startAndEnd(words), ...(Object.keys(rest).length ? [`${name} ${startAndEnd(JSON.stringify(rest))}`] : [])] : null };
}

const isMarked = item => item.action.startsWith('marked.') && Boolean(item.then?.runId);
const cardsOf = (desk, runId) => (desk.question?.pending() || []).filter(item => isMarked(item) && item.then.runId === runId);
// The chats with an open card, so that not every event has to look for one.
const WAITING = new WeakMap();
const waitingChats = desk => {
  if (!WAITING.has(desk)) WAITING.set(desk, new Set((desk.question?.pending() || []).filter(isMarked).map(item => item.then.runId)));
  return WAITING.get(desk);
};

// Whose words the chat has read, in a name for the card: "Mia's Rex Agent" instead of a handle.
function whose(store, from) {
  const peer = store.list('net-thread').find(each => !each.peer?.sameOwner && `${each.peer?.name} (@${each.peer?.handle})` === from)?.peer;
  return { cn: '', name: from, ...(peer?.owner ? { agent: peer.name, owner: peer.owner } : {}) };
}
const CARD_YES = [{ id: 'yes', label: 'Yes, go on' }, { id: 'no', label: 'No' }];
const factsOf = (first, to, cut) => [first, ...(to ? [to] : []), 'A yes lets it go on with all its work, until it reads words from outside again.', 'Say yes only if this is what you want.', ...(cut ? [NOT_ALL] : [])];

// Cards of an older version, one for each step: the newest stays for its chat, in the words of today.
function oneCard(desk) {
  const { store } = desk, last = new Map();
  for (const item of (desk.question?.pending() || []).filter(isMarked).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const older = last.get(item.then.runId); if (older) desk.question.end(older);
    last.set(item.then.runId, item);
  }
  for (const [runId, item] of last) {
    const run = store.get('run', runId);
    if (!run?.marked || run.asking?.some(each => each.id === item.id && each.seq !== undefined)) continue;
    const facts = factsOf(item.facts[0], item.facts.find(line => line.startsWith('It goes to ')), item.facts.includes(NOT_ALL));
    store.put('interaction', item.id, { ...item, from: whose(store, run.marked.from), facts, choices: CARD_YES });
    store.put('run', runId, { ...run, asking: [{ key: item.then.key, id: item.id, seq: run.marked.seq }] });
    store.event(runId, 'marked-ask', {}, false);
  }
}

const nameOf = (store, run) => { const id = run.specialistId || run.roomAgent || ''; return store.get('specialist', id)?.name || (id === 'main' || run.main || run.role === 'coordinator' ? 'Rex Agent' : 'Your agent'); };

// '' when it may go on. Else the words the agent gets: the person has been asked, or has to type the order.
export async function gate(desk, runId, what, detail = '', same = detail, sent = null) {
  const store = desk.store;
  if (!held(store, runId)) return '';
  const run = store.get('run', runId), text = String(detail);
  // A yes holds for the one on the card: when the same words would go to another one by now, it is asked again.
  const key = createHash('sha256').update(`${what}\n${same}${sent?.link === undefined ? '' : `\n${sent.link}`}`).digest('hex');
  if (run.allowed?.includes(key)) { store.put('run', runId, { ...run, allowed: run.allowed.filter(each => each !== key) }); return ''; }
  const from = run.marked.from;
  // A yes would cover all of a command, so one that cannot be shown whole is not asked for.
  if (what === 'command' && tooLong(text)) return `This chat has read words from ${from}, and this command is too long to show the person. Make it much shorter.`;
  if (!desk.question) return `This chat has read words from ${from}, so you cannot ${WORDS[what]} on your own. Tell the person in one line what you want to do and ask them to type the order. Do not try another way.`;
  // One card for one held chat, whatever steps come meanwhile. New words from outside make a new one, as its yes is for those it names.
  const open = cardsOf(desk, runId), { seq } = run.marked;
  if (open.length !== 1 || !run.asking?.some(each => each.id === open[0].id && each.seq === seq)) {
    for (const item of open) desk.question.end(item);
    // Words that come in from here on get a later place in the log than the ones on the card.
    store.event(runId, 'marked-ask', { what }, false);
    const asked = await desk.question.askPerson({
      action: `marked.${what}`, from: whose(store, from), hours: 24,
      facts: factsOf(`${nameOf(store, run)} wants to ${WORDS[what]}.`, sent?.to ? `It goes to ${sent.to}.` : '', tooLong(text)),
      details: sent?.words || [startAndEnd(text)], choices: CARD_YES,
      then: { do: `marked.${what}`, cn: '', runId, key },
    });
    waitingChats(desk).add(runId);
    store.put('run', runId, { ...store.get('run', runId), asking: [{ key, id: asked?.id, seq }] });
  }
  return `This chat has read words from ${from}, so the person was asked first. Do not try another way. You are told what they say; after a yes, do exactly this again.`;
}

// A press counts once, and only from the one place that takes a yes.
export function onPress(desk, action, work) {
  const used = new WeakSet();
  desk.question?.signUp(action, pressed => {
    if (!desk.question.isPressed(pressed, action, pressed?.cn) || used.has(pressed)) throw new Error('Answer this in Rex Desk.');
    used.add(pressed);
    return work(pressed.values || {});
  });
}

export function signMarked(desk) {
  const { store } = desk;
  for (const action of ACTIONS) onPress(desk, action, ({ runId, key, choice }) => {
    const run = store.get('run', runId), asked = run?.asking?.find(each => each.key === key);
    if (!asked) return { why: 'failed' };
    // A yes counts like an order typed in that chat, for the words the card named. With newer ones in it, it is for that step alone.
    const yes = choice === 'yes', all = yes && asked.seq !== undefined && run.marked?.seq === asked.seq;
    store.put('run', runId, { ...run, asking: run.asking.filter(each => each.key !== key), allowed: [...(run.allowed || []), ...(yes && !all ? [key] : [])].slice(-20) });
    if (all) noteTyped(store, runId, '');
    const go = all ? 'Go on with your work, and do what you asked for now.' : 'Do exactly what you asked for, now.';
    desk.wake?.(runId, yes ? `Rex Desk: the person said yes. ${go}` : 'Rex Desk: the person said no. Leave it.');
    return { ok: true };
  });
  // An order typed in the chat answers its card too, wherever it was typed: the card goes away.
  waitingChats(desk);
  store.on('change', ({ kind, runId }) => {
    const chats = waitingChats(desk);
    if (kind !== 'event' || !chats.has(runId) || held(store, runId)) return;
    chats.delete(runId);
    for (const item of cardsOf(desk, runId)) desk.question.end(item);
  });
}
