// Reads the words in a picture with the text reader of the system: a window can know its text long before it has drawn it.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), options = { encoding: 'utf8', timeout: 60000, windowsHide: true };
export function read(file, tool) {
  if (process.platform === 'win32') return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'windows-read.ps1'), '-File', file], options);
  if (process.platform === 'darwin') return execFileSync(tool, ['read', file], options);
  // Each letter against what is right around it, so text on a picture and faint text are read too.
  const clear = execFileSync('convert', [file, '-colorspace', 'Gray', '-resize', '300%', '-negate', '-lat', '60x60+3%', '-negate', 'png:-'], { timeout: 60000, maxBuffer: 1 << 28 });
  return execFileSync('tesseract', ['-', '-', '--psm', '11'], { ...options, input: clear });
}
// Text readers mix up I, l and 1, and O and 0, and lose spaces and dots.
const plain = text => text.toLowerCase().replace(/[i1|]/g, 'l').replace(/0/g, 'o').replace(/[^\p{L}\p{N}]/gu, '');
export const says = (words, text) => plain(words).includes(plain(text));
