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

// Same call older versions made through PowerShell, so keys sealed the old way open.
export function createDpapi({ program = nativeProgram(), run = runNative } = {}) {
  if (!program) return null;
  return { seal: data => run(program, ['--rex-seal'], data), unseal: data => run(program, ['--rex-unseal'], data) };
}
