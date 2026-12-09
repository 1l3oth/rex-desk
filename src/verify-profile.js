import { readFileSync } from 'node:fs';
import path from 'node:path';

// The harness's own pipeline order: typecheck can need the build's output.
export const CHECK_ORDER = ['build', 'lint', 'typecheck', 'test'];
const GATE = { lint: 'lint', typecheck: 'typecheck', test: 'tests', build: 'build' };

// Reads only the flat top-level blocks of .ax/project.yaml (from ax-engineering-harness), so Rex Desk needs no YAML library.
function block(text, name) {
  const found = {}; let inside = false, indent = '';
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\S/.test(line)) { inside = new RegExp(`^${name}:\\s*(#.*)?$`).test(line); indent = ''; continue; }
    if (!inside) continue;
    const entry = /^(\s+)([A-Za-z_][\w-]*):\s*(.*?)\s*$/.exec(line); if (!entry) continue;
    indent ||= entry[1]; if (entry[1] !== indent) continue;
    let value = entry[3].replace(/\s+#.*$/, '');
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (value && !/^[|>]/.test(value) && value !== '~' && value !== 'null') found[entry[2]] = value;
  }
  return found;
}

export function axChecks(root) {
  let text; try { text = readFileSync(path.join(root, '.ax', 'project.yaml'), 'utf8'); } catch { return []; }
  const commands = block(text, 'commands'), quality = block(text, 'quality');
  return CHECK_ORDER.filter(name => commands[name] && quality[GATE[name]] !== 'false').map(name => ({ name, command: commands[name] }));
}
