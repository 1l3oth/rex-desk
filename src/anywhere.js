import { existsSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nativeProgram, runNative } from './native.js';

const macAgentLabel = 'com.rexdesk.server', TRIED = 'jev-removed';
/** Notes in the data folder that nothing of the helper is left: tried once, or a new folder that never had it. Says whether it could be written. */
export const noteNoJev = directory => { try { writeFileSync(path.join(directory, TRIED), new Date().toISOString()); return true; } catch { return false; } };

// directory: the data folder. The sign-in entry is looked for once in it and not at every start, by our own program and never by reg.exe;
// a source checkout has none and leaves it.
export async function removeJevAnywhere({ dataRoot, directory, platform = process.platform, home = os.homedir(), program = nativeProgram(process.env, platform), run = runNative } = {}) {
  rmSync(path.join(dataRoot, 'jev-anywhere.pid'), { force: true });
  if (platform === 'win32') {
    if (!program || existsSync(path.join(directory, TRIED)) || !noteNoJev(directory)) return false;
    return run(program, ['--rex-forget-jev']).then(() => true, () => false);
  }
  const macAgent = path.join(home, 'Library', 'LaunchAgents', `${macAgentLabel}.plist`);
  if (platform === 'darwin' && existsSync(macAgent)) { rmSync(macAgent, { force: true }); return true; }
  return false;
}
