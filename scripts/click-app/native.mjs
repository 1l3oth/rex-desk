// Windows and Mac: the installed app is read and clicked from outside, as a person does it; nothing in the app is opened up for the test.
import { execFile, execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { sleep, until } from './wait.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
function build(work) {
  const tool = path.join(work, process.platform === 'win32' ? 'ui.exe' : 'ui');
  if (process.platform === 'darwin') execFileSync('swiftc', ['-O', '-o', tool, path.join(here, 'macos-ui.swift')], { stdio: 'inherit' });
  else execFileSync('powershell.exe', ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition (Get-Content -Raw '${path.join(here, 'windows-ui.cs')}') -OutputType ConsoleApplication -OutputAssembly '${tool}' -ReferencedAssemblies UIAutomationClient,UIAutomationTypes,WindowsBase,System.Core,System.Web.Extensions`], { stdio: 'inherit' });
  return tool;
}
export async function open({ app, env, work }) {
  const tool = build(work), child = spawn(app, [], { env, stdio: 'ignore' }), pid = String(child.pid);
  const run = promisify(execFile), ui = async (...args) => (await run(tool, args, { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60000, windowsHide: true })).stdout;
  const list = async () => JSON.parse(await ui('list', pid));
  const pick = async (name, kind) => { const items = (await list()).filter(item => item.kind === kind && item.w > 0 && item.h > 0); return items.find(item => item.names.includes(name)) || items.find(item => item.names.some(text => text.startsWith(name))); };
  const press = async (name, kind) => {
    await ui('front', pid);
    let item = await until(`"${name}"`, () => pick(name, kind));
    if (!item.seen) { await ui('reveal', pid, String(item.index)); await sleep(500); item = await until(`"${name}" to scroll into view`, async () => { const now = await pick(name, kind); return now?.seen && now; }, 10); }
    await ui('click', String(item.x + item.w / 2), String(item.y + item.h / 2)); await sleep(400);
  };
  const holds = async (name, text) => Boolean((await pick(name, 'field'))?.names.some(shown => shown === text || shown === '•'.repeat(text.length)));
  await until('Rex Desk in the window', async () => (await list()).some(item => item.kind === 'button' && item.names.includes('Continue with email')), 240);
  const zoom = Number(process.platform === 'darwin' ? await ui('zoom') : 1);
  return {
    front: () => ui('front', pid),
    where: async text => {
      const item = (await list()).findLast(item => item.seen && item.w > 0 && item.h > 0 && item.names.some(name => name.toLowerCase().includes(text.toLowerCase())));
      return item && { x: item.x * zoom, y: item.y * zoom, w: item.w * zoom, h: item.h * zoom };
    },
    click: name => press(name, 'button'),
    // The browser opened for the sign-in can take the keyboard at any moment, so what was typed is read back (a password reads as dots).
    type: async (name, text) => {
      for (let tries = 0; tries < 3; tries++) {
        await press(name, 'field'); await ui('clear');
        await ui('type', text); await sleep(300);
        if (await holds(name, text)) return;
      }
      throw new Error(`Typed in the box "${name}" three times, and the text did not land there.`);
    },
    text: async () => (await list()).flatMap(item => item.names).join('\n'),
    holds,
    close: async () => { child.kill(); },
  };
}
