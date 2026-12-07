// Claude Code PreToolUse hook: exit code 2 refuses the command and shows stderr to the agent.
import { lstatSync } from 'node:fs';
import path from 'node:path';

let input = '';
for await (const chunk of process.stdin) input += chunk;
let call;
try { call = JSON.parse(input); } catch { process.exit(0); }
const command = String(call.tool_input?.command || '');
const refuse = why => { console.error(why); process.exit(2); };

if (/\bgit\b[^\n;&|]*\bworktree\s+remove\b[^\n;&|]*\s(--force|-f)\b/.test(command)) refuse('Never force-remove a worktree: it deletes uncommitted work and can follow a node_modules link. Remove the link with cmd /c rmdir, commit or ask, then remove without force.');

// Only where a command starts, so a file being written that mentions an install is not refused.
if (/(^|[;&|(])\s*npm(\.cmd)?\s+(ci|i|install)\b/m.test(command) && !/\s(-g|--global)\b/.test(command)) {
  let linked = false;
  try { linked = lstatSync(path.join(call.cwd || process.cwd(), 'node_modules')).isSymbolicLink(); } catch { /* no packages here */ }
  if (linked) refuse('node_modules here is a link to the shared packages: npm would empty them for every agent. Do not install in this folder.');
}
