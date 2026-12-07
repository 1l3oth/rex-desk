// Claude Code PreToolUse hook: exit code 2 refuses the command and shows stderr to the agent.
import { lstatSync } from 'node:fs';
import path from 'node:path';

let input = '';
for await (const chunk of process.stdin) input += chunk;
let call;
try { call = JSON.parse(input); } catch { process.exit(0); }
const refuse = why => { console.error(why); process.exit(2); };

// Text that is only written or searched (heredocs, quotes) is not a command.
const command = String(call.tool_input?.command || '')
  .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|\)|$)/g, '$3')
  .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, 'Q')
  .replace(/"[^"]*"|'[^']*'/g, 'Q');
const start = String.raw`(?:^|[;&|({])\s*(?:\w+=\S*\s+)*`;

if (new RegExp(start + String.raw`git(?:\.exe)?\s[^\n;&|]*\bworktree\s+remove\b[^\n;&|]*\s(?:--force|-f+)(?=\s|$|[;&|)])`, 'm').test(command)) refuse('Never force-remove a worktree: it deletes uncommitted work and can follow a node_modules link. Remove the link with cmd /c rmdir, commit or ask, then remove without force.');

const install = new RegExp(start + String.raw`npm(?:\.cmd)?((?:\s+--?[\w-]+(?:[= ]\S+)?)*)\s+(?:ci|i|install)\b([^\n;&|]*)`, 'm').exec(command);
if (install && !/\s(-g|--global)\b/.test(install[1] + install[2])) {
  const prefix = /\s(?:--prefix|-C)[= ](\S+)/.exec(install[1] + install[2])?.[1] || '.';
  let linked = false;
  try { linked = lstatSync(path.resolve(call.cwd || process.cwd(), prefix, 'node_modules')).isSymbolicLink(); } catch { /* no packages here */ }
  if (linked) refuse('node_modules here is a link to the shared packages: npm would empty them for every agent. Do not install in this folder.');
}
