import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

// The installed app's own signed program (REX_DESK_EXE, set by the window when it starts the server) does the Windows jobs
// that once ran through PowerShell: sealing "stay signed in" with DPAPI, keeping the computer awake, keeping the server in
// RAM (desktop/src-tauri/src/native.rs). PowerShell calling DPAPI is how password stealers read saved browser
// passwords, so company antivirus (Microsoft Defender for Endpoint) raised a High "Suspicious DPAPI Activity" incident on
// every install. A run from a checkout (npm start) has no program: those jobs are skipped there, never sent to PowerShell.
export function nativeProgram(env = process.env, platform = process.platform) {
  const program = env.REX_DESK_EXE;
  return platform === 'win32' && program && existsSync(program) ? program : null;
}

// Runs one job of the program with bytes on stdin and gives back its stdout. Exit code 3 is Windows refusing a sealed key.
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

// DPAPI for this Windows user, through the program. The same call older versions made through PowerShell, so keys sealed the old way open.
export function createDpapi({ program = nativeProgram(), run = runNative } = {}) {
  if (!program) return null;
  return { seal: data => run(program, ['--rex-seal'], data), unseal: data => run(program, ['--rex-unseal'], data) };
}
