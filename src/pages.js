import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Everything the window loads, by its place in the project ('public/login.html'). A checkout has it in folders, the installed app in
// one file (written by desktop/pack.mjs) of the kind Electron apps use, so every asar tool opens it.
export const PAGES_FILE = 'pages.asar';

function contentsOf(file) {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    if (readSync(fd, head, 0, 16, 0) !== 16 || head.readUInt32LE(0) !== 4) throw new Error(`${file} is not a pages file.`);
    const text = Buffer.alloc(head.readUInt32LE(12)), start = 8 + head.readUInt32LE(4), found = new Map();
    if (readSync(fd, text, 0, text.length, 16) !== text.length) throw new Error(`${file} is cut short.`);
    const walk = (files, folder) => {
      for (const [name, entry] of Object.entries(files)) {
        if (entry.files) walk(entry.files, `${folder}${name}/`);
        else found.set(`${folder}${name}`, { from: start + Number(entry.offset), size: entry.size });
      }
    };
    walk(JSON.parse(text.toString('utf8')).files, '');
    if (fstatSync(fd).size < Math.max(0, ...[...found.values()].map(item => item.from + item.size))) throw new Error(`${file} is cut short.`);
    return found;
  } finally { closeSync(fd); }
}

export function pagesOf(root) {
  const file = path.join(root, PAGES_FILE), packed = existsSync(file); let contents;
  const all = () => contents ??= contentsOf(file), at = name => path.join(root, ...name.split('/'));
  const isFile = name => { try { return statSync(at(name)).isFile(); } catch { return false; } };
  // An open file and the part of it that is this page; whoever asks closes it. Null: there is no such page.
  const open = name => {
    if (packed) { const found = all().get(name); return found ? { fd: openSync(file, 'r'), name, ...found } : null; }
    if (!isFile(name)) return null;
    const fd = openSync(at(name), 'r'); return { fd, name, from: 0, size: fstatSync(fd).size };
  };
  return {
    open,
    has: name => packed ? all().has(name) : isFile(name),
    // The files that lie straight in this folder.
    names(folder) {
      if (packed) return [...all().keys()].filter(name => name.startsWith(`${folder}/`) && !name.includes('/', folder.length + 1)).map(name => name.slice(folder.length + 1));
      return existsSync(at(folder)) ? readdirSync(at(folder), { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name) : [];
    },
    text(name) {
      if (!packed) return readFileSync(at(name), 'utf8');
      const page = open(name); if (!page) throw new Error(`Rex Desk has no page ${name}.`);
      try { const bytes = Buffer.alloc(page.size); readSync(page.fd, bytes, 0, page.size, page.from); return bytes.toString('utf8'); } finally { closeSync(page.fd); }
    },
  };
}
export const pages = pagesOf(fileURLToPath(new URL('..', import.meta.url)));
