// What kind of work a tool call is, for the moving picture beside the words: think, read, web (searches), write, run, talk (asks somebody)
// or look. The one place that says it, for every AI: Claude, Codex, Gemini and local models name their tools differently.
export const KINDS = ['think', 'read', 'web', 'write', 'run', 'talk', 'look'];

const NAMED = {
  read: 'read read_file view_file notebookread glob ls list_dir grep desk_tasks desk_task desk_lane desk_repositories desk_rooms desk_room_history desk_runs desk_team desk_clones '
    + 'desk_specialists desk_babysit desk_memory desk_memory_index desk_memory_open desk_memory_search desk_workflow desk_playbook desk_my_chat desk_attachment',
  web: 'webfetch websearch web_search web_fetch google_web_search toolsearch desk_find',
  write: 'write write_file edit multiedit notebookedit apply_patch applypatch str_replace desk_finish desk_task_notes desk_memory_note desk_memory_write desk_soul_memory desk_learn '
    + 'desk_learn_person desk_learn_workflow desk_create_task desk_update_task desk_progress desk_step desk_status desk_widget desk_schedule',
  run: 'bash powershell shell local_shell exec_command execute run_command run_shell_command sh cmd bashoutput taskoutput monitor desk_wait desk_job desk_verify desk_publish desk_deploy',
  talk: 'agent task workflow sendmessage askuserquestion desk_background desk_team_task desk_team_answer desk_agent_say desk_assign_task desk_task_team desk_clone desk_clone_say desk_tell_run '
    + 'desk_meeting_start desk_meeting_end desk_room_say desk_room_post desk_ask desk_elicit desk_sign_in desk_edit_file desk_message desk_share_evidence desk_show_page desk_show_file',
  think: 'todowrite update_plan enterplanmode exitplanmode skill',
  look: 'desk_browser desk_computer desk_computer_screenshot desk_computer_actions view_image',
};
const KNOWN = new Map(Object.entries(NAMED).flatMap(([kind, names]) => names.split(' ').map(name => [name, kind])));
// A connected tool nobody listed: its own name says it, the first of these that fits.
const SHAPES = [
  ['look', /browser|chrome|playwright|puppeteer|screen|snapshot|picture|image/], ['web', /search|(^|_)web(_|$)/], ['talk', /(^|_)(send|reply|ask|comment|message|notify)(_|$)/],
  ['write', /(^|_)(write|edit|create|update|add|set|save|insert|replace|patch|delete|remove|move)(_|$)/], ['run', /(^|_)(run|exec|execute|command|shell|test|build|deploy)(_|$)/],
  ['read', /(^|_)(read|get|list|view|fetch|find|open|query|describe)(_|$)/],
];
const PICTURE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i, LOOKS = 'Looks at a picture';

// desk_run passes a call on: what counts is the tool it names, like "orbit/tasks.next". A skill is only instructions.
function passedOn(use) {
  if (!use || use === 'desk_run' || use.startsWith('skill:')) return 'think';
  const parts = use.split('/');
  return workKind(parts.at(-1), {}, parts.at(-2) || '');
}
const textOf = value => typeof value === 'string' ? value : '';
const spelled = name => name.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();

/**
 * @param {string} [tool] @param {Record<string, unknown> | null} [input] @param {string} [server]
 * @param {{ key?: string } | null} [says] the sentence of the step (doing-line.js): it knows of a picture when the call itself is not here
 */
export function workKind(tool = '', input = {}, server = '', says = null) {
  const full = textOf(tool), given = input || {};
  const name = full.replace(/^mcp__[a-z0-9_-]+?__/i, ''), plain = name.toLowerCase();
  if (plain === 'desk_run') return passedOn(textOf(given.use));
  if (says?.key === LOOKS || (KNOWN.get(plain) === 'read' && PICTURE.test(textOf(given.file_path || given.path)))) return 'look';
  if (KNOWN.has(plain)) return KNOWN.get(plain);
  const words = spelled(`${server} ${full}`);
  return SHAPES.find(([, shape]) => shape.test(words))?.[0] || 'think';
}
