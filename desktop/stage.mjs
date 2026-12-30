import { cpSync, rmSync, mkdirSync, existsSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { nodeAdvice, unsafeNode } from '../src/node-version.js';
import { PAGES_FILE } from '../src/pages.js';
import { ENGINE } from '../src/engine.js';
import { signFiles } from './build.mjs';
import { makeEngine } from './engine.mjs';
import { packCode, packPages, packTerminal } from './pack.mjs';

const desktop = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(desktop, '..');
const payload = path.join(desktop, 'src-tauri', 'payload'), app = path.join(payload, 'app');
if (Number(process.versions.node.split('.')[0]) < 24) throw new Error(`Stage with Node.js 24 or newer; this is ${process.version}.`);
// The Node that runs this goes into the installer.
if (unsafeNode()) throw new Error(nodeAdvice());
// Two connections write the desk's database (src/db-tidy.js). SQLite before 3.51.3 could damage it when both moved its log at once.
if (process.versions.sqlite.split('.').map(Number).reduce((sum, part) => sum * 1000 + part, 0) < 3051003) throw new Error(`Stage with a Node.js that has SQLite 3.51.3 or newer; this one has ${process.versions.sqlite}.`);
if (!existsSync(path.join(project, 'node_modules', 'playwright'))) throw new Error('Run npm ci in the project folder first.');
// The new look is built here, so an installer always carries public/app from the same source as the server.
execFileSync(process.execPath, [path.join(project, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'ui/vite.config.ts', '--logLevel', 'warn'], { cwd: project, stdio: 'inherit' });

rmSync(payload, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
const engine = await addEngine();
await packCode({ project, app });
packPages({ project, file: path.join(app, PAGES_FILE) });
if (process.env.REX_OFFICIAL_BUILD === '1') writeFileSync(path.join(app, 'build-info.json'), JSON.stringify({ official: true }));
// Before the list of files is written: signing changes their size.
signFiles([engine, ...packTerminal({ project, app })]);
writeFileList();
console.log(`Staged Node ${process.version} and Rex Desk into ${payload} (${count(payload)} files)`);

// On Windows the Node is a program of ours beside the code; on Mac and Linux it keeps its name and folder.
async function addEngine() {
  const file = process.platform === 'win32' ? path.join(payload, ENGINE) : path.join(payload, 'node', 'node');
  mkdirSync(path.dirname(file), { recursive: true });
  if (process.platform === 'win32') await makeEngine({ project, to: file });
  else cpSync(process.execPath, file);
  const says = execFileSync(file, ['--version'], { encoding: 'utf8' }).trim();
  if (says !== process.version) throw new Error(`${path.basename(file)} says ${says}, not ${process.version}.`);
  return file;
}

function writeFileList() {
  const list = path.join(payload, '.rex-desk-files');
  const lines = readdirSync(payload, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile()).map(entry => {
    const file = path.join(entry.parentPath, entry.name), relative = path.relative(payload, file).replaceAll('/', '\\');
    // (NSIS reads at most 1024 characters a line.)
    if (!/^[\x20-\x7e]+$/.test(relative) || relative.includes('|') || relative.length > 900) throw new Error(`Payload file name the installer cannot check: ${relative}`);
    return `${statSync(file).size}|${relative}\n`;
  });
  writeFileSync(list, `${lines.join('')}end|${lines.length}\n`);
}

function count(folder) { return readdirSync(folder, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile()).length; }
