import { chmodSync, cpSync, rmSync, mkdirSync, existsSync, writeFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { nodeAdvice, unsafeNode } from '../src/node-version.js';
import { signFiles } from './build.mjs';
import { terminalFiles } from './terminal-files.mjs';

const desktop = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(desktop, '..');
const payload = path.join(desktop, 'src-tauri', 'payload'), app = path.join(payload, 'app'), modules = path.join(app, 'node_modules');
if (Number(process.versions.node.split('.')[0]) < 24) throw new Error(`Stage with Node.js 24 or newer; this is ${process.version}.`);
// The Node that runs this goes into the installer.
if (unsafeNode()) throw new Error(nodeAdvice());
// Two connections write the desk's database (src/db-tidy.js). SQLite before 3.51.3 could damage it when both moved its log at once.
if (process.versions.sqlite.split('.').map(Number).reduce((sum, part) => sum * 1000 + part, 0) < 3051003) throw new Error(`Stage with a Node.js that has SQLite 3.51.3 or newer; this one has ${process.versions.sqlite}.`);
if (!existsSync(path.join(project, 'node_modules', 'playwright'))) throw new Error('Run npm ci in the project folder first.');
// The new look is built here, so an installer always carries public/app from the same source as the server.
execFileSync(process.execPath, [path.join(project, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'ui/vite.config.ts', '--logLevel', 'warn'], { cwd: project, stdio: 'inherit' });

rmSync(payload, { recursive: true, force: true });
mkdirSync(path.join(payload, 'node'), { recursive: true });
cpSync(process.execPath, path.join(payload, 'node', process.platform === 'win32' ? 'node.exe' : 'node'));
for (const entry of ['src', 'public', 'scripts', 'skills', 'package.json']) cpSync(path.join(project, entry), path.join(app, entry), { recursive: true, dereference: true });
if (process.env.REX_OFFICIAL_BUILD === '1') writeFileSync(path.join(app, 'build-info.json'), JSON.stringify({ official: true }));

const skip = /[\\/]node_modules[\\/](@anthropic-ai[\\/]claude-agent-sdk-[^\\/]+|@types)([\\/]|$)/;
const unused = /[\\/]node_modules[\\/](.+\.(d\.[cm]?ts|map)|(.+[\\/])?(readme|changelog|changes|history|contributing|code_of_conduct|security|sponsors|upgrading|migration)[^\\/]*\.md|.+[\\/]\.github([\\/].*)?)$/i;
const copy = (from, to = from) => cpSync(path.join(project, 'node_modules', from), path.join(modules, to), { recursive: true, dereference: true, filter: source => !skip.test(source) && !unused.test(source) });

if (process.env.REX_STAGE_FULL === '1') {
  copy('.');
} else {
  // These stay as installed, unbundled: they find their own files on disk at run time or start other programs.
  for (const name of ['playwright', 'playwright-core', '@anthropic-ai/claude-agent-sdk']) copy(name);
  copy('three/build'); copy('three/package.json');
  copy('driver.js/dist'); copy('driver.js/package.json');
  for (const part of ['lib', 'mode', 'addon', 'package.json']) copy(`codemirror/${part}`);
  copyTerminal();
  await bundle();
}
writeFileList();
console.log(`Staged Node ${process.version} and Rex Desk into ${payload} (${count(app)} files)`);

// Before the list of files is written: signing changes their size.
function copyTerminal() {
  const { all, native } = terminalFiles(path.join(project, 'node_modules', 'node-pty')), to = name => path.join(modules, 'node-pty', name);
  for (const name of all) cpSync(path.join(project, 'node_modules', 'node-pty', name), to(name), { dereference: true });
  if (process.platform !== 'win32') for (const name of native) chmodSync(to(name), 0o755);
  signFiles(native.map(to));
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

async function bundle() {
  const { build } = await import('esbuild');
  const specifiers = ['@libsql/client/web', '@modelcontextprotocol/sdk/client/index.js', '@modelcontextprotocol/sdk/client/auth.js', '@modelcontextprotocol/sdk/client/streamableHttp.js', '@modelcontextprotocol/sdk/client/stdio.js', '@modelcontextprotocol/sdk/client/sse.js',
    '@modelcontextprotocol/sdk/server/index.js', '@modelcontextprotocol/sdk/server/mcp.js', '@modelcontextprotocol/sdk/server/stdio.js',
    '@modelcontextprotocol/sdk/server/streamableHttp.js', '@modelcontextprotocol/sdk/types.js', 'mammoth', 'msedge-tts', 'prettier', 'qrcode', 'xlsx', 'zod', 'zod-to-json-schema'];
  const kept = /^(playwright|playwright-core|@anthropic-ai\/claude-agent-sdk|node-pty|node:.*)$/;
  const imported = new Set();
  for (const file of walk(path.join(project, 'src'))) for (const match of readFile(file).matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)'((?:@[a-z0-9-]+\/)?[a-z0-9][\w.-]*(?:\/[\w./-]+)?)'/g)) if (!kept.test(match[1])) imported.add(match[1]);
  const missing = [...imported].filter(name => !specifiers.includes(name));
  if (missing.length) throw new Error(`src/ imports packages the desktop bundle does not have: ${missing.join(', ')}. Add them to the specifiers in desktop/stage.mjs.`);

  // One small entry file per specifier that re-exports the same names the package gives Node (named exports of CommonJS
  // packages are listed by name, since a bundler cannot see them).
  const entries = path.join(desktop, '.stage-entries');
  rmSync(entries, { recursive: true, force: true }); mkdirSync(entries, { recursive: true });
  const entryPoints = {};
  for (const specifier of specifiers) {
    const names = Object.keys(await import(specifier)).filter(name => name !== 'default' && /^[A-Za-z_$][\w$]*$/.test(name));
    const hasDefault = 'default' in await import(specifier);
    const file = path.join(entries, `${specifier.replace(/[\\/@.]/g, '_')}.mjs`);
    writeFileSync(file, `${names.length ? `export { ${names.join(', ')} } from '${specifier}';\n` : ''}${hasDefault ? `export { default } from '${specifier}';\n` : ''}`);
    entryPoints[target(specifier)] = file;
  }
  await build({
    entryPoints, outdir: modules, bundle: true, splitting: true, format: 'esm', platform: 'node', target: 'node24',
    chunkNames: '.rex-bundle/[name]-[hash]', outExtension: { '.js': '.mjs' }, logLevel: 'warning', legalComments: 'none', absWorkingDir: project,
    external: ['playwright', 'playwright-core', '@anthropic-ai/claude-agent-sdk'],
    // CommonJS packages (xlsx, mammoth, qrcode) call require() for Node's own modules; ESM output has no require of its own.
    banner: { js: "import { createRequire as __rexRequire } from 'node:module'; const require = __rexRequire(import.meta.url);" },
  });
  rmSync(entries, { recursive: true, force: true });

  const packages = {};
  for (const specifier of specifiers) {
    const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
    const sub = specifier.slice(name.length);
    (packages[name] ||= {})[sub ? `.${sub}` : '.'] = `./${path.relative(path.join(modules, name), path.join(modules, target(specifier))).replaceAll('\\', '/')}.mjs`;
  }
  for (const [name, exports] of Object.entries(packages)) writeFileSync(path.join(modules, name, 'package.json'), JSON.stringify({ name, private: true, type: 'module', exports }, null, 2));

  for (const specifier of specifiers) {
    const installed = await import(specifier), bundled = await import(pathToFileURL(path.join(modules, `${target(specifier)}.mjs`)).href);
    for (const name of Object.keys(installed).filter(name => name !== 'module.exports')) if (typeof bundled[name] !== typeof installed[name]) throw new Error(`Bundled ${specifier} lost the export ${name}.`);
  }
}

function target(specifier) { return specifier.replace(/\.js$/, '').replace(/^([^@][^/]*)$/, '$1/index').replace(/^(@[^/]+\/[^/]+)$/, '$1/index'); }
function walk(folder) { return readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name)) : entry.name.endsWith('.js') ? [path.join(folder, entry.name)] : []); }
function readFile(file) { return readFileSync(file, 'utf8'); }
function count(folder) { return readdirSync(folder, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile()).length; }
