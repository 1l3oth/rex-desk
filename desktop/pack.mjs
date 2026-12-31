// Puts the app into few files: our code by what runs as a program of its own, and everything the window loads in one file.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { terminalFiles } from './terminal-files.mjs';

// Each is started by its own path: as a program (src/hosts.js, OWN_PROGRAMS) or as a worker inside one. The two big ones share their
// code in parts, a small one has all it needs in its own file.
const BIG = ['server', 'agent-host'], SMALL = ['stdio', 'terminal-host', 'ai-usage/child', 'outside/read-tools', 'storage-worker', 'chat-reads', 'db-tidy', 'start-copy', 'share-page'];
// Read from the disk while the app runs.
const DATA = ['src/agent-reach-tools.json', 'src/obscura-tools.json'];
const SCRIPTS = { all: ['electron-isolation.cjs', 'war-check.mjs', 'war-setup.mjs'], win32: ['computer-windows.ps1', 'start-flow-tomcat.ps1'] };
// These find their own files or start programs of their own, so they stay as they are, with only the files the app uses.
const APART = {
  'playwright-core': ['package.json', 'LICENSE', 'NOTICE', 'ThirdPartyNotices.txt', 'index.js', 'index.mjs', 'cli.js', 'browsers.json', 'lib/bootstrap.js', 'lib/coreBundle.js', 'lib/utilsBundle.js', 'lib/webp_codec.wasm',
    'lib/entry/oopBrowserDownload.js', 'lib/server/electron/loader.js', 'lib/server/chromium/appIcon.png'],
  '@anthropic-ai/claude-agent-sdk': ['package.json', 'LICENSE.md', 'sdk.mjs'],
};
const TERMINAL = 'node-pty';
// Loads its languages one by one, which would make each of them a file.
const WHOLE = 'prettier';
const HERE = 'REX-APP-FOLDER';

const slashed = text => text.replaceAll('\\', '/');
// Where Node would find a package: in this folder or in one above it.
function packageFolder(project, name) {
  for (let at = project; ; at = path.dirname(at)) {
    const found = path.join(at, 'node_modules', name);
    if (existsSync(path.join(found, 'package.json'))) return found;
    if (at === path.dirname(at)) throw new Error(`The package ${name} is not installed. Run npm ci in the project folder first.`);
  }
}

// A file that looks for another one beside itself finds it at its old place, whichever part it was put into.
const oldPlaces = (project, used) => ({
  name: 'old-places',
  setup(build) {
    build.onResolve({ filter: /^playwright$/ }, () => ({ path: 'playwright-core', external: true }));
    build.onLoad({ filter: /\.js$/ }, ({ path: file }) => {
      const name = slashed(path.relative(project, file)); if (!name.startsWith('src/')) return undefined;
      const text = readFileSync(file, 'utf8'); if (!text.includes('import.meta')) return undefined;
      if (/import\.meta\.(?!url\b)/.test(text)) throw new Error(`${name}: only import.meta.url finds its place in the packed app.`);
      if (/\.\.\/public\/[^'"`\n]*['"`], import\.meta\.url/.test(text)) throw new Error(`${name}: the packed app has no public folder, read it with src/pages.js.`);
      if (text.includes('new Worker(new URL(import.meta.url)')) used.add(name);
      for (const [, to] of text.matchAll(/new URL\('(\.[^']*\w)', import\.meta\.url\)/g)) used.add(path.posix.join(path.posix.dirname(name), to));
      return { contents: text.replaceAll('import.meta.url', `new URL('${HERE}/${name}', import.meta.url).href`), loader: 'js' };
    });
  },
});

export async function packCode({ project, app, platform = process.platform }) {
  const { build } = createRequire(path.join(project, 'desktop', 'package.json'))('esbuild'), used = new Set();
  const make = async (entryPoints, splitting, external = [...Object.keys(APART), TERMINAL, WHOLE]) => {
    const { outputFiles } = await build({
      entryPoints, splitting, external, outdir: app, write: false, bundle: true, format: 'esm', platform: 'node', target: 'node24', chunkNames: 'src/parts/[name]-[hash]',
      logLevel: 'warning', legalComments: 'none', absWorkingDir: project, plugins: [oldPlaces(project, used)],
      // CommonJS packages (xlsx, mammoth, qrcode) call require() for Node's own modules; ESM output has no require of its own.
      banner: { js: "import { createRequire as __rexRequire } from 'node:module'; const require = __rexRequire(import.meta.url);" },
    });
    for (const { path: file, text } of outputFiles) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text.replaceAll(HERE, slashed(path.relative(path.dirname(file), app))));
    }
  };
  const places = names => Object.fromEntries(names.map(name => [`src/${name}`, path.join(project, 'src', `${name}.js`)]));
  await make(places(BIG), true);
  await make(places(SMALL), false);
  await make({ [`node_modules/${WHOLE}/index`]: path.join(packageFolder(project, WHOLE), 'index.mjs') }, false, []);
  writeFileSync(path.join(app, 'node_modules', WHOLE, 'package.json'), JSON.stringify({ name: WHOLE, private: true, type: 'module', exports: './index.js' }));
  const copy = (from, name) => cpSync(from, path.join(app, name), { recursive: true, dereference: true });
  for (const name of [...DATA, 'skills', 'package.json', ...[...SCRIPTS.all, ...(SCRIPTS[platform] || [])].map(script => `scripts/${script}`)]) copy(path.join(project, name), name);
  for (const [name, files] of Object.entries(APART)) for (const file of files) copy(path.join(packageFolder(project, name), file), `node_modules/${name}/${file}`);
  // What only another system has is not missing here.
  const elsewhere = new Set(Object.values(SCRIPTS).flat().map(name => `scripts/${name}`)), lost = [...used].filter(name => !elsewhere.has(name) && !existsSync(path.join(app, name)));
  if (lost.length) throw new Error(`The packed app lacks files its code looks for: ${lost.join(', ')}. Add them in desktop/pack.mjs.`);
}

// The terminals' package. Gives back its native files, which have to be signed.
export function packTerminal({ project, app, platform = process.platform }) {
  const from = packageFolder(project, TERMINAL), { all, native } = terminalFiles(from, { platform }), to = name => path.join(app, 'node_modules', TERMINAL, name);
  for (const name of all) cpSync(path.join(from, name), to(name), { dereference: true });
  if (platform !== 'win32') for (const name of native) chmodSync(to(name), 0o755);
  return native.map(to);
}

// The files of packages that the server gives to the window (src/server.js).
const FROM_PACKAGES = { three: ['build/three.module.js', 'build/three.core.js'], 'driver.js': ['dist/driver.js.mjs', 'dist/driver.css'] };
const filesIn = (folder, takes = () => true) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && takes(entry.name)).map(entry => slashed(path.relative(folder, path.join(entry.parentPath, entry.name))));
// Each by the name src/pages.js asks for it, with the file it is.
export function pageFiles(project) {
  const found = filesIn(path.join(project, 'public')).map(name => [`public/${name}`, path.join(project, 'public', name)]);
  const add = (name, files) => { for (const file of files) found.push([`node_modules/${name}/${file}`, path.join(packageFolder(project, name), file)]); };
  for (const [name, files] of Object.entries(FROM_PACKAGES)) add(name, files);
  for (const part of ['lib', 'mode', 'addon']) add('codemirror', filesIn(path.join(packageFolder(project, 'codemirror'), part), name => /\.(?:js|css)$/.test(name)).map(name => `${part}/${name}`));
  return new Map(found.sort(([left], [right]) => left < right ? -1 : 1));
}

// The asar form of Electron: the list of files with their sizes, then all their bytes one after the other.
export function packPages({ project, file, files = pageFiles(project) }) {
  const list = { files: {} }, bytes = []; let offset = 0;
  for (const [name, from] of files) {
    const parts = name.split('/'), last = parts.pop(), data = readFileSync(from);
    let folder = list; for (const part of parts) folder = folder.files[part] ??= { files: {} };
    folder.files[last] = { size: data.length, offset: String(offset) }; bytes.push(data); offset += data.length;
  }
  const text = Buffer.from(JSON.stringify(list), 'utf8'), padded = Math.ceil(text.length / 4) * 4, head = Buffer.alloc(16 + padded);
  head.writeUInt32LE(4, 0); head.writeUInt32LE(8 + padded, 4); head.writeUInt32LE(4 + padded, 8); head.writeUInt32LE(text.length, 12); text.copy(head, 16);
  writeFileSync(file, Buffer.concat([head, ...bytes]));
  if (statSync(file).size !== head.length + offset) throw new Error(`${file} was not written whole.`);
  return files.size;
}
