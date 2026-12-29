import { readdir, realpath, stat } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

export const FOLDER_MAX = 400, REFS_MAX = 200;
const HEAVY = new Set(['.git', '.hg', '.svn', 'node_modules', 'bower_components', '__pycache__', '.venv', 'venv', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache', '.gradle', 'dist', 'build', 'target', 'coverage']);
const LEFTOVER = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const SECRET = /^((?!\.env\.(example|sample|template)$)(.*\.env|\.env\..*)|\.envrc|\.ssh|\.aws|\.git-credentials|\.?credentials\.json|auth\.json|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ed25519|ecdsa)(\..*)?|.*\.(pem|key|p12|pfx|ppk|keystore))$/i;
const keyOf = folder => process.platform === 'win32' ? path.resolve(folder).toLowerCase() : path.resolve(folder);
const inside = (file, root) => { const relative = path.relative(root, file); return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)); };
// A folder can be known by a link or a short Windows name (RUNNER~1): only real paths can be compared.
const realOf = folder => { try { return realpathSync.native(folder); } catch { return path.resolve(folder); } };
const refuse = text => Object.assign(new Error(text), { status: 400 });

// The folders of the person's own projects, one folder at a time and read only. Nothing outside a project, no keys.
export class ProjectFiles {
  constructor(desk) { this.desk = desk; }
  projects() {
    const seen = new Map();
    const add = (folder, item) => { if (folder && !seen.has(keyOf(folder))) seen.set(keyOf(folder), { ...item, path: path.resolve(folder), here: existsSync(folder) }); };
    for (const repo of this.desk.store.config().repositories || []) add(repo.path, { id: repo.id, name: repo.name || path.basename(repo.path) });
    for (const agent of this.desk.store.list('specialist')) if (!agent.shadowOf) add(agent.projectPath, { id: agent.repositoryId || '', name: agent.projectSlug || path.basename(agent.projectPath || '') });
    return [...seen.values()].sort((left, right) => left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }));
  }
  async root(project) {
    const found = this.projects().find(item => keyOf(item.path) === keyOf(String(project || '.')));
    if (!project || !found) throw refuse('That project is not in Rex Desk.');
    return { ...found, real: await realpath(found.path).catch(() => { throw refuse('The folder of this project is not on this computer.'); }) };
  }
  closed(real) {
    const store = realOf(this.desk.store.directory);
    return inside(real, store) && !['artifacts', 'uploads'].some(name => inside(real, realOf(this.desk.store.media(name))));
  }
  hiddenIn(relative, heavy = true) { return relative.split(/[\\/]/).filter(Boolean).some(part => (heavy && HEAVY.has(part.toLowerCase())) || SECRET.test(part)); }
  // Where a path of the project really is: a link that leads out of the project is refused.
  async at(root, relative, heavy = true) {
    const full = path.resolve(root.path, relative);
    if (!inside(full, root.path) || this.hiddenIn(path.relative(root.path, full), heavy)) throw refuse('That folder does not open here.');
    const real = await realpath(full).catch(() => { throw Object.assign(refuse('That folder is not there any more.'), { status: 404 }); });
    if (!inside(real, root.real) || this.hiddenIn(path.relative(root.real, real), heavy) || this.closed(real)) throw refuse('That folder does not open here.');
    return { full, real };
  }
  async folder(project, relative = '') {
    const root = await this.root(project), { full, real } = await this.at(root, String(relative || ''));
    const found = await readdir(real, { withFileTypes: true }).catch(error => { throw refuse(error.code === 'ENOTDIR' ? 'That is a file, not a folder.' : 'This folder cannot be read.'); });
    let keys = 0; const entries = [];
    for (const item of found) {
      if (LEFTOVER.has(item.name.toLowerCase()) || HEAVY.has(item.name.toLowerCase())) continue;
      if (SECRET.test(item.name)) { keys++; continue; }
      let dir = item.isDirectory();
      if (item.isSymbolicLink()) {
        try { const there = await this.at(root, path.join(path.relative(root.path, full), item.name)); dir = (await stat(there.real)).isDirectory(); } catch { continue; }
      } else if (!dir && !item.isFile()) continue;
      if (dir && this.closed(path.join(real, item.name))) continue;
      entries.push({ name: item.name, dir });
    }
    entries.sort((left, right) => Number(right.dir) - Number(left.dir) || left.name.localeCompare(right.name, 'en', { sensitivity: 'base', numeric: true }));
    return { path: full, entries: entries.slice(0, FOLDER_MAX), more: Math.max(0, entries.length - FOLDER_MAX), keys };
  }
  // Which of these files and folders of the person's projects are still there. The list leaves out dist and the like, but a file of theirs can be open and added.
  async there(paths) {
    const roots = this.projects(), out = {};
    for (const file of (Array.isArray(paths) ? paths : []).slice(0, REFS_MAX)) {
      if (typeof file !== 'string') continue;
      const home = roots.filter(item => inside(path.resolve(file), item.path)).sort((left, right) => right.path.length - left.path.length)[0];
      out[file] = home ? await this.root(home.path).then(root => this.at(root, path.relative(root.path, path.resolve(file)), false)).then(() => true, () => false) : false;
    }
    return out;
  }
}
