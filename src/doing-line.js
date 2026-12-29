import { hideSecrets } from './hide-secrets.js';

// The one sentence that says what an agent does, for the server and the page. It comes out as { text }, words that are finished
// (the agent's own, a task title), or as { key, parts }, our words: the page translates the key and puts the parts in.
export const SAID_MAX = 90;
export const say = (strings, ...parts) => ({ key: strings.reduce((out, part, index) => `${out}{${index - 1}}${part}`), ...(parts.length ? { parts } : {}) });
const own = text => ({ text });

// An address can carry a key in any of its parts, and nobody reads a long one: only the site is named.
const siteName = address => { try { return new URL(/^www\./i.test(address) ? `https://${address}` : address).hostname.replace(/^www\./, ''); } catch { return ''; } };
const noAddress = value => String(value ?? '').replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)\S+/gi, found => { const end = /[.,;:!?)\]}'"`»”*]*$/.exec(found)[0]; return `${siteName(found.slice(0, found.length - end.length)) || '…'}${end}`; });
// What follows the word "password" is cut, in the languages Rex Desk speaks, unless it only names a part of the page. For a key or a token only what looks like one.
const PASS = String.raw`\b(?:pass(?:word|phrase|code)s?|pwd)\b`, PART = String.raw`(?:field|page|box|form|reset|change|link|manager|screen|window|dialog|button|input|check|test|rule|prompt|error|e?mail)s?\b`, IS = String.raw`(?:is|are|was|were|be|to|=)`;
const TOLD = new RegExp(String.raw`(${PASS}(?:\s+${IS}|:)\s+|${PASS}\s+(?!${PART})|${PASS}[^.,;!?"“”]{0,24}?(?:\s${IS}|:)\s+|(?:비밀번호|암호|ពាក្យសម្ងាត់|លេខសម្ងាត់)\S{0,3}\s*(?:គឺ|ជា|:)?\s*)\S.*$`, 'iu');
// "I use hunter as the password", "I type hunter into the password field": what stands in front of the word.
const THE = String.raw`(?:(?:the|a|my|your|our|new|old)\s+){0,2}`;
const TOLD_FIRST = new RegExp(String.raw`(?<!\S)(?!(?:this|that|it|here|there|what|which|where)\s)(?:"[^"]{1,80}"|“[^”]{1,80}”|\S{1,80})(\s+(?:is|as)\s+(?:now\s+)?${THE}${PASS})(?!\s+${PART})`, 'giu');
const TOLD_INTO = new RegExp(String.raw`(\b(?:type|enter|paste|put|fill)(?:s|ed|d)?\s+(?:in\s+)?)[^.,;!?\s][^,;!?]{0,80}?(\s+(?:into|in|for|as)\s+${THE}${PASS})`, 'giu');
const TOLD_KEY = /(\b(?:password|passcode|pin|token|secret|key)\s+(?:(?:is|was|to|=)\s+)?["'“]?)(?=\S*\d)[^\s"'”]{4,}/gi;
// A long run that keeps changing between small letters, capitals and digits is a key nobody has a name for. Names of files and folders do not.
const RUN = /[A-Za-z0-9+/=_-]{16,}/g, CHANGE = /[a-z](?=[A-Z0-9])|[A-Z](?=\d)|\d(?=[A-Za-z])/g;
const looksMade = run => /\d/.test(run) && (/[A-Za-z0-9]{24,}/.test(run) || (run.match(CHANGE) || []).length >= 5);
/** Without keys and addresses, for everything a person reads as a sentence. */
export const clean = value => hideSecrets(noAddress(String(value ?? '').slice(0, 2000))).replace(TOLD_INTO, '$1…$2').replace(TOLD_FIRST, '…$1').replace(TOLD, '$1…').replace(TOLD_KEY, '$1…').replace(RUN, run => looksMade(run) ? '…' : run);
// A command in the middle of a sentence: a flag, a pipe, a value that is set, or code with a space in it.
const COMMAND = /(?:^|\s)--?[a-z][\w-]*(?=[\s=]|$)|&&|\|\||\s\||\$[({]|\b[A-Za-z_]\w*=\S|`[^`]*\s[^`]*`|\b(?:curl|wget|ssh|scp|psql|mysql|redis-cli|openssl)\s+\S/i;
const isCommand = text => COMMAND.test(noAddress(text));
const clip = (value, size) => { const text = clean(value).replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const fileName = value => clip(/^\w+:\/\//.test(value || '') ? value : String(value || '').split(/[\\/]/).filter(Boolean).at(-1), 48);
const siteOf = value => clip(siteName(String(value || '')), 48);
const PICTURE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i, ID = /^(#|[0-9a-f]{8}-)/i;
// A search pattern reads as noise to most people: only plain words are named.
const wordsOf = value => { const text = clip(value, 40); return /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u.test(text) ? text : ''; };

export const TEST_COMMAND = /\b(npm (run )?test|yarn test|pnpm test|node\s+--test|jest|vitest|pytest|go test|cargo test|mocha|playwright test|rspec|phpunit|gradle test|mvn test)\b/i;
const COMMANDS = [
  [TEST_COMMAND, say`Runs the tests`],
  [/^git\s+(-C\s+\S+\s+)?(status|diff|log|show|blame)\b/i, say`Looks at the changes`],
  [/^git\s+(-C\s+\S+\s+)?(add|commit)\b/i, say`Saves the changes`],
  [/^(npm|pnpm|yarn)\s+(run\s+)?build|^(npx\s+)?(vite build|tsc)\b|^(cargo|go|gradle|dotnet)\s+build\b/i, say`Builds the app`],
  [/^(npm|pnpm|yarn)\s+(ci|install|add|i)\b|^pip3?\s+install\b/i, say`Installs what it needs`],
  [/^(rg|grep|findstr|find|fd|ls|dir|tree|Get-ChildItem|Select-String)\b/i, say`Looks through the files`],
  [/^(cat|head|tail|less|sed\s+-n|type|Get-Content)\b/i, say`Reads the files`],
];
const commandOf = input => String(input.command ?? input.cmd ?? input.script ?? '').slice(0, 400).replace(/^\s*(cd|Set-Location)\s+[^;&|]+(&&|;)\s*/i, '').trim();
const commandWords = input => { const command = commandOf(input); return COMMANDS.find(([shape]) => shape.test(command))?.[1] || say`Runs a command`; };

const asks = input => { const given = input.agent ?? input.assignTo ?? input.clone ?? input.passTo ?? '', who = clip(given, 40); return who && !ID.test(given) ? say`Asks ${who}` : say`Asks another agent`; };
const reads = input => { const file = fileName(input.file_path || input.path || input.notebook_path); return PICTURE.test(file) ? say`Looks at a picture` : file ? say`Reads ${file}` : say`Reads a file`; };
const changes = input => { const file = fileName(input.file_path || input.path || input.notebook_path); return file ? say`Changes ${file}` : say`Changes a file`; };
const writes = input => { const file = fileName(input.file_path || input.path); return file ? say`Writes ${file}` : say`Writes a file`; };
const searches = input => { const words = wordsOf(input.pattern ?? input.query); return words ? say`Searches for “${words}”` : say`Looks through the files`; };
const opens = input => { const site = siteOf(input.url); return site ? say`Opens ${site}` : say`Opens a web page`; };
const web = input => { const words = clip(input.query, 50); return words ? say`Searches the web: ${words}` : say`Searches the web`; };
const skill = name => { const words = clip(name, 40); return words ? say`Uses the skill ${words}` : say`Uses a skill`; };
const notes = () => say`Reads its notes`, keeps = () => say`Writes in its notes`, tasks = () => say`Looks at the tasks`, updates = () => say`Updates the task`;
const page = () => say`Looks at the page`, screen = () => say`Looks at the screen`, others = () => say`Checks on the other agents`, shows = () => say`Shows you the result`;
const question = () => say`Asks you a question`, helper = () => say`Starts a helper`, room = () => say`Writes in the room`, waits = () => say`Waits for a command`;

const KNOWN = new Map(Object.entries({
  read: reads, read_file: reads, view_file: reads, notebookread: reads,
  write: writes, write_file: writes, edit: changes, multiedit: changes, notebookedit: changes, apply_patch: changes, applypatch: changes, str_replace: changes,
  glob: () => say`Looks for files`, ls: () => say`Looks for files`, list_dir: () => say`Looks for files`, grep: searches,
  webfetch: opens, websearch: web,
  todowrite: () => say`Plans its steps`, update_plan: () => say`Plans its steps`, exitplanmode: () => say`Shows you its plan`,
  toolsearch: () => say`Looks for the right tool`, desk_find: () => say`Looks for the right tool`,
  skill: input => skill(input.skill || input.name),
  agent: helper, task: helper, workflow: helper, desk_background: helper, sendmessage: () => say`Writes to a helper`,
  bashoutput: waits, taskoutput: waits, monitor: waits, desk_wait: waits, desk_job: () => say`Runs a long command`,
  desk_browser: page, desk_computer: screen, desk_computer_screenshot: screen, desk_computer_actions: screen,
  desk_verify: () => say`Runs the tests`, desk_publish: () => say`Opens a pull request`, desk_finish: () => say`Writes the report`, desk_deploy: () => say`Puts it online`,
  desk_team_task: asks, desk_agent_say: asks, desk_assign_task: asks, desk_task_team: asks, desk_clone_say: asks, desk_tell_run: asks,
  desk_team_answer: () => say`Answers another agent`, desk_clone: () => say`Starts a clone`,
  desk_team: others, desk_clones: others, desk_specialists: others, desk_babysit: others, desk_runs: others,
  desk_meeting_start: () => say`Calls a meeting`, desk_meeting_end: () => say`Ends the meeting`,
  desk_room_say: room, desk_room_post: room, desk_rooms: () => say`Reads the room`, desk_room_history: () => say`Reads the room`,
  desk_ask: question, desk_elicit: question, askuserquestion: question, desk_sign_in: () => say`Asks you to sign in`, desk_edit_file: () => say`Asks you to fill in a file`,
  desk_message: () => say`Sends you a message`, desk_share_evidence: shows, desk_show_page: shows, desk_show_file: () => say`Shows you a file`,
  desk_tasks: tasks, desk_task: tasks, desk_lane: tasks, desk_create_task: () => say`Makes a task`,
  desk_update_task: updates, desk_progress: updates, desk_step: updates, desk_status: updates,
  desk_memory: notes, desk_memory_index: notes, desk_memory_open: notes, desk_memory_search: notes, desk_workflow: notes, desk_playbook: notes, desk_my_chat: notes,
  desk_task_notes: keeps, desk_memory_note: keeps, desk_memory_write: keeps, desk_soul_memory: keeps, desk_learn: keeps, desk_learn_person: keeps, desk_learn_workflow: keeps,
  desk_schedule: () => say`Sets a reminder`, desk_widget: () => say`Works on a widget`, desk_repositories: () => say`Looks at the projects`,
}));
// Only in these tools is 'description' what the agent says about its own step. In others it is content, like the text of a new task.
const DESCRIBED = new Set(['agent', 'task', 'mode', 'monitor']);
const SHELL = /^(bash|powershell|shell|local_shell|exec_command|execute|run_command|sh|cmd)$/;

const nameOf = tool => String(tool || '').replace(/^mcp__[a-z0-9_-]+?__/i, '');
const serverOf = tool => /^mcp__([a-z0-9_-]+?)__/i.exec(String(tool || ''))?.[1] || '';
const nice = value => { const text = clip(String(value || '').replace(/^claude_ai_/i, '').replace(/[_-]+/g, ' '), 40); return text.charAt(0).toUpperCase() + text.slice(1); };
const ownServer = server => /^rex[_-]?desk/i.test(server);
// For a tool step that is stored without its server's name in front.
export const fromServer = (tool, server = serverOf(tool)) => server && !ownServer(server) ? { server: String(server).slice(0, 60) } : {};

function verb(name, input) {
  const command = String(input.command ?? input.cmd ?? input.script ?? '').slice(0, 400);
  if (name === 'desk_verify' || (command && TEST_COMMAND.test(command))) return 'Testing';
  if (/(^|_)(write|edit|multiedit|notebookedit|create|replace|insert)(_|$)/.test(name) || /apply_?patch|str_replace/.test(name)) return 'Writing';
  if (/(^|_)(read|glob|grep|ls|list|cat|find|search|view|fetch|open)(_|$)/.test(name) || /websearch|webfetch|list_?dir|readfile/.test(name)) return 'Reading';
  if (/browser|screenshot|computer|screen|snapshot/.test(name)) return 'Checking the screen';
  if (name === 'desk_publish' || /pull.?request|pr[_-]?create|\bgh\b/.test(name)) return 'Opening a pull request';
  if (/(^|_)(task|agent)(_|$)/.test(name) || /desk_team_task|desk_assign|desk_meeting|desk_background|desk_room|desk_agent_say/.test(name)) return 'Asking another agent';
  if (/desk_ask|desk_elicit|desk_edit_file|desk_sign_in|desk_share_evidence|desk_show/.test(name)) return 'Waiting for you';
  if (/render|show_page|three|animate/.test(name)) return 'Rendering';
  return 'Running a command';
}

function words(tool, name, input, server) {
  // desk_run passes a call on: what counts is the tool it names, like "orbit/tasks.next" or "skill:brag".
  if (name === 'desk_run') {
    const use = String(input.use || ''), at = use.indexOf('/');
    if (use.startsWith('skill:')) return skill(use.slice(6));
    if (at > 0) return stepOf(use.slice(at + 1), {}, use.slice(0, at)).words;
    return use && use !== 'desk_run' ? stepOf(use).words : say`Uses a tool`;
  }
  const from = server || serverOf(tool), about = clip(input.description, SAID_MAX);
  if (from && !ownServer(from)) return /browser|chrome|playwright|puppeteer/i.test(from) ? page() : say`Uses ${nice(from)}`;
  if (about && !isCommand(String(input.description).slice(0, 2000)) && (SHELL.test(name) || DESCRIBED.has(name))) return own(about);
  if (SHELL.test(name)) return commandWords(input);
  const known = KNOWN.get(name); if (known) return known(input);
  if (name.startsWith('desk_')) return say`Uses Rex Desk`;
  return name ? say`Uses ${nice(nameOf(tool))}` : say`Uses a tool`;
}

// One tool call: its kind for the small icon (verb) and what it does in plain words. server: where a connected tool comes from.
export function stepOf(tool, input = {}, server = '') {
  const name = nameOf(tool).toLowerCase(), given = input && typeof input === 'object' ? input : {};
  return { verb: verb(name, given), words: words(tool, name, given, server) };
}

// What the agent said, when it is one short line: a longer text is an answer, not what it does now, and a command belongs in the terminal list.
export function saidLine(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > SAID_MAX * 6 || /[\r\n]|^[|<]|```/.test(raw) || isCommand(raw)) return '';
  const bare = clean(raw.replace(/^(#+|[-*>])\s+/, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')).replace(/\s+/g, ' ').replace(/\s*:$/, '').trim();
  return bare.length <= SAID_MAX ? bare : '';
}

// What an agent does now, the first of these that there is: what it said last (one short line), its tool call { tool, input, server },
// the step of its plan, the title of its task. null: it only thinks.
export function doingLine({ said = '', call = null, step = '', title = '' } = {}) {
  const line = saidLine(said);
  if (line) return own(line);
  if (call?.tool) return stepOf(call.tool, call.input, call.server).words;
  const rest = clip(step, SAID_MAX) || clip(title, SAID_MAX);
  return rest ? own(rest) : null;
}

// The same in English, for texts that go to an AI or a log.
export const plainLine = line => !line ? '' : line.text ?? String(line.key || '').replace(/\{(\d+)\}/g, (whole, index) => line.parts?.[index] ?? whole);

// The list an AI keeps of its own steps, the same shape for every AI: at is the step it is on, one more than the last when all are done.
export function aiPlan(entries) {
  const list = (Array.isArray(entries) ? entries : []).map(entry => ({ text: clip(entry?.text, 80), status: String(entry?.status || '').replace('_', '').toLowerCase() })).filter(entry => entry.text).slice(0, 20);
  if (!list.length) return null;
  const doing = list.findIndex(entry => entry.status === 'inprogress'), open = list.findIndex(entry => entry.status !== 'completed');
  return { steps: list.map(entry => entry.text), at: (doing >= 0 ? doing : open >= 0 ? open : list.length) + 1 };
}
