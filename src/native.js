import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

// Own program instead of PowerShell: PowerShell calling DPAPI raises Defender 'Suspicious DPAPI Activity' incidents.
export function nativeProgram(env = process.env, platform = process.platform) {
  const program = env.REX_DESK_EXE;
  return platform === 'win32' && program && existsSync(program) ? program : null;
}

// Exit code 3 is Windows refusing a sealed key.
export function runNative(program, args, input = Buffer.alloc(0), { timeout = 20000, spawner = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawner(program, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error('The Rex Desk program did not answer in time.')); }, timeout);
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out);
      if (code === 0 && stdout.length) return resolve(stdout);
      reject(Object.assign(new Error(Buffer.concat(err).toString().trim() || `The Rex Desk program stopped (${code}).`), { code, refused: code === 3 }));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** What runs on this computer, or only the program with this number. started in milliseconds since 1970, cpu in seconds. */
export async function programsHere({ pid = 0, program = nativeProgram(), run = runNative } = {}) {
  const text = (await run(program, ['--rex-programs', ...(pid ? [String(pid)] : [])])).toString('utf8');
  return text.split('\n').slice(1).filter(Boolean).map(line => {
    const [id, parent, started, spent, memory, name, ...rest] = line.split('\t');
    return { pid: Number(id), ppid: Number(parent), started: Number(started), cpu: Number(spent) / 1000, mb: Math.round(Number(memory) / 1048576), name, cmd: rest.join(' ') };
  });
}

/** Starts the server that takes over from this one, outside the group of programs that ends with it. names: which of the settings in env it keeps. */
export const startServer = (program, { node, folder, log, names, env }, { spawner = spawn } = {}) => new Promise((resolve, reject) => {
  // Nothing of it is read: the new server would hold those lines open, and this one would wait for its end.
  const child = spawner(program, ['--rex-serve', node, folder, log, ...names], { env, windowsHide: true, stdio: 'ignore', timeout: 30000 });
  child.on('error', reject);
  child.on('exit', code => { if (code === 0) resolve(); else reject(new Error(`The Rex Desk program could not start the server (${code}).`)); });
});

export function createDpapi({ program = nativeProgram(), run = runNative } = {}) {
  if (!program) return null;
  return { seal: data => run(program, ['--rex-seal'], data), unseal: data => run(program, ['--rex-unseal'], data) };
}
