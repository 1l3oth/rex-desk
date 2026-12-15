import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { openDefault } from './open-default.js';

// Download in the desktop app (L824): a click on Download hands the file to this computer, which saves it in Downloads
// under a free name and answers where. The app then says "Saved to Downloads" with Show in folder, or a plain error.
// The window's own download handling saved files without any sign, so people thought nothing happened.
const LIMIT = 500 * 1024 * 1024;

export const downloadsFolder = () => process.env.REX_DESK_DOWNLOADS || path.join(os.homedir(), 'Downloads');

// Only a plain file name: no folders, no leading dots, nothing Windows refuses; a timestamp prefix from the data folder is dropped.
export function safeName(value) {
  const name = path.posix.basename(String(value || '').replace(/\\/g, '/').replace(/[<>:"|?*\x00-\x1f]+/g, '-')).replace(/^\d{10,}-/, '').replace(/^[.\s]+|[.\s]+$/g, '').slice(-150);
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) || !name ? 'download' : name;
}

// "deck.html", then "deck (1).html", "deck (2).html": an older file of the same name is never overwritten.
function freeName(folder, name) {
  const extension = path.extname(name), stem = name.slice(0, name.length - extension.length);
  for (let n = 0; n < 1000; n += 1) { const candidate = n ? `${stem} (${n})${extension}` : name; if (!existsSync(path.join(folder, candidate))) return candidate; }
  return `${stem} (${Date.now()})${extension}`;
}

export async function saveDownload(stream, name, { folder = downloadsFolder(), size = 0 } = {}) {
  if (size > LIMIT) throw Object.assign(new Error('That file is over 500 MB. Open it where it is instead.'), { status: 413 });
  mkdirSync(folder, { recursive: true });
  const file = freeName(folder, safeName(name)), part = path.join(folder, `.${file}.rexdesk-part`);
  let got = 0;
  try {
    await pipeline(stream, async function* (chunks) { for await (const chunk of chunks) { got += chunk.length; if (got > LIMIT) throw Object.assign(new Error('That file is over 500 MB. Open it where it is instead.'), { status: 413 }); yield chunk; } }, createWriteStream(part));
    const target = path.join(folder, freeName(folder, file));
    renameSync(part, target);
    return { saved: true, path: target, name: path.basename(target), folder, bytes: got };
  } catch (error) { rmSync(part, { force: true }); throw error; }
}

// Show in folder (or open) works only for a file in Downloads, so a page cannot point this at any other file on the computer.
export function showDownload(file, how = 'folder', { folder = downloadsFolder() } = {}) {
  const target = path.resolve(String(file || '')), root = path.resolve(folder);
  if (path.dirname(target).toLowerCase() !== root.toLowerCase() || !existsSync(target) || !statSync(target).isFile()) throw Object.assign(new Error('That file is not in Downloads any more.'), { status: 404 });
  if (how === 'open') return openDefault(target);
  const [command, args] = process.platform === 'win32' ? ['explorer.exe', [`/select,${target}`]] : process.platform === 'darwin' ? ['open', ['-R', target]] : ['xdg-open', [root]];
  spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return { shown: true };
}
