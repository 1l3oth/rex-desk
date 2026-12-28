import path from 'node:path';
import { doorFolder } from './door-key.js';

export const PROTECT_RULE = 'Rex Desk is the app you run inside; keep it running. Never stop, kill or restart its processes: not Rex Desk itself, not every Node process at once (no "taskkill /IM node.exe", "Stop-Process -Name node", "pkill node"), and not its window. To stop one program of your own, stop it by its own process id. Never delete, move or edit Rex Desk\'s data folder, its database or keys, or the installed app\'s folder, and never start another Rex Desk server on its port (4317). If a task seems to need any of this, ask the person instead. Rex Desk refuses such commands.';

export const APP_GUIDE = `How Rex Desk works, for helping the person (tell them the steps; you never restart or update it yourself):
- Restart: right-click the Rex Desk icon by the clock and choose "Restart Rex Desk server", or press Restart on the start screen. Agents keep working through a restart. If the window is black or stuck, that same Restart is the fix.
- Updates: Rex Desk checks for a new version every 10 minutes and whenever its window comes back. A card at the bottom right shows what changed, with "Update now" and "Later". On Windows, agents keep working through an update (they run from a copy of Rex Desk beside its data), so it only offers "Update when it finishes" for an agent that started before that copy was ready. A small window shows the install's progress, and Rex Desk opens again by itself. To check now: Settings, About, Check for updates; the version shows next to Settings at the bottom of the list.
- Settings (the gear at the bottom left). Changes save by themselves; there is no Save button. Four groups:
  You: General (your name, language, theme, start with Windows, the setup tour); Notifications (pop-ups, sound, phone, quiet hours); Voice and control (voice typing, read-aloud, letting agents control this computer).
  Agents: AI (set up or sign in to Claude Code, Codex, Gemini or Local AI; which one agents use; switching when one runs out; models that run on this computer); Agents (how many work at once, default model, branch names, the mode new chats start in, acting on their own, saving Claude usage); Tools and skills (MCP servers, skills, commands and hooks on this computer; agents reach all of them through desk_find and desk_run).
  Work: Projects (repositories, base and target branches, setup, run and test commands, which computer a project's agents work on, keeping a project out of the cloud; test sign-ins agents use in previews, never seen by them); Connectors (the apps this desk is linked to, grouped as task trackers, chat, code hosts and docs; empty until you press Add connector; a task tracker brings its tasks into Tasks, and the schedule that starts work on its own at a set time sits here too).
  This computer: Account and backup (your plan and payments, cloud backup with a Rex Desk account or Turso, upload now and check, other computers and the phone); Storage (what takes the space here and in the cloud, one-click clean-ups, and the folders for Rex Desk's data and agents' files); About (the version, counts, where everything lives, and Check for updates).
- In the sidebar: drag agents and group chats to reorder them, use the pin (or drop on Pinned) to keep them on top, and click an agent's avatar on its page to change it. A chat's "Continue in Claude app" opens it in claude.ai/code and the Claude app.
- Outside AIs (Experimental, bottom of the sidebar): ChatGPT, Claude, Claude Code, Codex or others can ask your agents. Press "Connect" beside it, then "Allow" in the browser. Before that, ChatGPT takes one paste (address already copied), Claude one press on Add. Each task, and its result, waits for your yes in Needs you. Open an AI for "Pause", "Off" (for good) or "Connect again". "All off" stops all until "Turn on again".
- A new phone shows a number and waits, so a stolen sign-in alone opens nothing. The question is on your computer, also in Needs you: same number, "Let it in"; else "Not my phone". Only the person may press it. In use before? Press "Let this phone in" on it, so it can answer other AIs.
- In Settings, Account and backup:
  "Signing in": "Code from your phone", "Set up" is the second step (scan with an authenticator app, save the 10 backup codes); a passkey works too. "It was not me" signs every other device out. Phone lost: use a passkey or backup code; with neither, "Change", "I lost my phone" (when signing in: "I have no code") takes 3 days.
  "Lock your cloud copy": only your own computers can open it, and it stays locked. A new computer then needs "Let it in" on another one, or the recovery key. Keep that key on paper: lose it and all your computers, and the copy is gone for good.
  "Share usage counts", under Privacy: counts, which AI, app version and system; never a name, chat or file.
- Not there? Then it is not switched on for this account yet.`;

const KILL = String.raw`(?:\b(?:taskkill|stop-process|spps|kill|pkill|killall|tskill)\b|\bwmic\b[^|&;\n]*\b(?:delete|terminate)\b)`;
const REMOVE = String.raw`(?:remove-item|\brm\b|\brmdir\b|\brd\b|\bdel\b|\berase\b|move-item|\bmv\b|\bmove\b|rename-item|\bren\b|clear-content|set-content|out-file)`;
const DATA_FILES = new Set(['desk.sqlite', 'desk.sqlite-wal', 'desk.sqlite-shm', 'desk.sqlite.start', 'desk.sqlite.start-wal', 'desk.sqlite.start-shm', 'runtime.lock', 'accounts.json', 'vault.key', 'turso.connection', 'cloud.stopped', 'node.id', 'workspace.id', 'server.version']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

// Reading counts too, not only changing.
const DOOR = 'Rex Desk blocked this: the terminal inside Rex Desk belongs to the person, and agents have no way into it. If a command must run there, ask them to run it.';
const DOOR_KEY = /terminal-[\d*?]+\.key/, DOOR_PLACE = /[\\/](?:rex desk door|rex-desk-door)(?![\w-])/, DOOR_CALL = /(?:127\.0\.0\.1|localhost|\[::1\])[^\s'"]*\/api\/door\//;

const normal = value => path.resolve(String(value || '')).replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
const inside = (file, folder) => Boolean(folder) && (file === folder || file.startsWith(`${folder}/`));
const spellings = folder => {
  if (!folder) return [];
  const plain = normal(folder), back = plain.replace(/\//g, '\\'), names = [plain, back];
  const appData = process.env.APPDATA ? normal(process.env.APPDATA) : '';
  if (appData && inside(plain, appData)) { const rest = plain.slice(appData.length); names.push(`%appdata%${rest}`, `%appdata%${rest.replace(/\//g, '\\')}`, `$env:appdata${rest}`, `$env:appdata${rest.replace(/\//g, '\\')}`); }
  return names;
};

function reachesDoor(name, input, door) {
  if (SHELL_TOOLS.has(name)) { const command = String(input?.command || '').toLowerCase().replace(/\\ /g, ' '); return [DOOR_KEY, DOOR_PLACE, DOOR_CALL].some(mark => mark.test(command)); }
  return [input?.file_path, input?.notebook_path, input?.path].some(value => value && inside(normal(value), door)) || [input?.pattern, input?.glob].some(value => DOOR_KEY.test(String(value || '').toLowerCase()));
}

// The AI's own session timers die with the turn, so a schedule made with them never runs; desk_schedule is kept by Rex Desk.
export const SESSION_TIMER = /^(?:CronCreate|ScheduleWakeup|RemoteTrigger|schedule)$/i;
export const TIMER_HINT = 'Rex Desk blocked this: timers of your AI session end with this turn, so it would never run. Use the rex_desk tool desk_schedule instead (once, in N minutes, daily, weekdays, days of the week, every N minutes or hours, monthly); Rex Desk keeps it and starts your turn at that time. Tell the person only what desk_schedule returned.';

export function guardTool(name, input = {}, places = {}) {
  if (SESSION_TIMER.test(String(name || ''))) return TIMER_HINT;
  if (reachesDoor(name, input, normal(places.door || doorFolder()))) return DOOR;
  const data = places.data ? normal(places.data) : '', install = places.install ? normal(places.install) : '';
  if (SHELL_TOOLS.has(name)) {
    const command = String(input.command || '').toLowerCase().replace(/\\\\/g, '\\');
    if (new RegExp(String.raw`(?:taskkill[^|&;\n]*/im[^|&;\n]*\bnode(?:\.exe)?\b|stop-process[^|&;\n]*-name\s+['"]?node\b|(?:get-process|gps)\s+['"]?node\b[^\n]*\|\s*(?:stop-process|spps|kill)|\b(?:pkill|killall)\b[^|&;\n]*\bnode\b|wmic[^\n]*node\.exe[^\n]*(?:delete|terminate))`).test(command))
      return 'Rex Desk blocked this: it would stop every Node process, and Rex Desk itself runs on Node. Stop only your own program, by its process id.';
    if (new RegExp(`${KILL}[^|&;\\n]*rex-desk`).test(command)) return 'Rex Desk blocked this: it would close the Rex Desk app you run inside.';
    if (places.serverPid && new RegExp(`${KILL}[^|&;\\n]*(?:^|[^0-9])${Number(places.serverPid)}(?:[^0-9]|$)`).test(command)) return 'Rex Desk blocked this: that process id is the Rex Desk server you run inside.';
    for (const [folder, what] of [[install, 'the installed Rex Desk app'], [data, "Rex Desk's data (chats, settings and keys)"]])
      for (const spelled of spellings(folder)) if (command.includes(spelled) && new RegExp(REMOVE).test(command)) return `Rex Desk blocked this: it would delete or change ${what}. Ask the person if that is really needed.`;
    if (install && /uninstall\.exe/.test(command) && spellings(install).some(spelled => command.includes(spelled))) return 'Rex Desk blocked this: it would uninstall Rex Desk.';
    if (/\bport\s*=\s*4317\b|--port[ =]4317\b/.test(command) && /server\.js/.test(command)) return 'Rex Desk blocked this: port 4317 is the real Rex Desk. Start a development copy without PORT (it uses 4318).';
    return '';
  }
  if (EDIT_TOOLS.has(name)) {
    const file = normal(input.file_path || input.notebook_path || '');
    if (!file) return '';
    if (inside(file, install)) return 'Rex Desk blocked this: files of the installed Rex Desk app are not edited by hand; changes go out as a release.';
    if (inside(file, data) && DATA_FILES.has(path.basename(file))) return "Rex Desk blocked this: that file is Rex Desk's own database, keys or lock.";
  }
  return '';
}
