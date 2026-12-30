import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

// What of node-pty goes into the app: its own code and the native files this system runs. Not the other systems' part, not the files for
// finding faults (.pdb), not the old Windows way (winpty) and not its second console.
const NATIVE = {
  win32: arch => ['conpty.node', 'conpty_console_list.node'].map(name => `prebuilds/win32-${arch}/${name}`),
  darwin: arch => ['pty.node', 'spawn-helper'].map(name => `prebuilds/darwin-${arch}/${name}`),
  // Microsoft has no ready-made file for Linux: npm builds it on the machine that makes the app.
  linux: () => ['build/Release/pty.node'],
};

// The first two hold only the names of types; the last one runs terminals on Mac and Linux.
const UNUSED = ['interfaces.js', 'types.js', 'unixTerminal.js'];

export function terminalFiles(folder, { platform = process.platform, arch = process.arch } = {}) {
  const code = readdirSync(path.join(folder, 'lib'), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith('.js') && !entry.name.endsWith('.test.js') && !(platform === 'win32' ? UNUSED : UNUSED.slice(0, 2)).includes(entry.name))
    .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  const native = NATIVE[platform](arch), all = ['package.json', 'LICENSE', ...code, ...native], missing = all.filter(name => !existsSync(path.join(folder, name)));
  if (missing.length) throw new Error(`The terminal's package is not complete: ${missing.join(', ')}. Run npm ci again.`);
  return { all, native };
}
