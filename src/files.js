import { readFileSync, writeFileSync, statSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { dataKey } from './peer-files.js';
import { thisComputer } from './store.js';
import { openDefault, showInFolder } from './open-default.js';

export const TEXT_MAX = 1.8 * 1024 * 1024;
const EXT = {
  image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif'],
  video: ['.mp4', '.webm', '.mov', '.m4v', '.ogv'],
  audio: ['.mp3', '.wav', '.ogg', '.m4a', '.flac'],
  pdf: ['.pdf'],
  sheet: ['.xlsx', '.xlsm', '.xls', '.ods'],
  doc: ['.docx'],
};
const MIME = { '.avif': 'image/avif', '.m4v': 'video/mp4', '.ogv': 'video/ogg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac' };
const SECRET = /(^|[\\/])(\.credentials\.json|id_(rsa|ed25519|ecdsa)(\.pub)?|[^\\/]+\.(pem|key|p12|pfx))$/i;
const PRETTIER = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.json', '.jsonc', '.json5', '.css', '.scss', '.less', '.html', '.htm', '.vue', '.md', '.markdown', '.mdx', '.yaml', '.yml', '.graphql', '.gql', '.hbs', '.handlebars'];

export const kindOf = (file, head = null) => {
  const ext = path.extname(file).toLowerCase();
  for (const [kind, list] of Object.entries(EXT)) if (list.includes(ext)) return kind;
  if (head && head.includes(0)) return 'binary';
  return ['.md', '.markdown', '.mdx'].includes(ext) ? 'markdown' : ['.html', '.htm'].includes(ext) ? 'html' : ext === '.csv' || ext === '.tsv' ? 'csv' : 'text';
};
export const mimeOf = file => MIME[path.extname(file).toLowerCase()];
const inside = (file, root) => { const relative = path.relative(root, file); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };

// The editor hands back \n only. A file with Windows line ends keeps them, or saving one word would change every line of it.
function withItsLineEnds(file, text) {
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '', count = end => old.split(end).length - 1;
  return count('\r\n') * 2 > count('\n') ? text.replace(/\r?\n/g, '\r\n') : text;
}

export class Files {
  constructor(desk) { this.desk = desk; }
  check(file) {
    const full = path.resolve(file), store = path.resolve(this.desk.store.directory), shared = [this.desk.store.media('artifacts'), this.desk.store.media('uploads')];
    if (inside(full, store) && !shared.some(folder => inside(full, folder))) throw new Error('That file is part of Rex Desk\'s private data (keys and sign-ins), so it does not open here.');
    if (SECRET.test(full)) throw new Error('That looks like a private key or a sign-in file, so it does not open here.');
    return full;
  }
  bases(runId = '', roomId = '') {
    const runs = this.desk.store.list('run'), repos = [...(this.desk.store.config().repositories || []), ...(this.desk.store.list('repository') || [])];
    const mine = runs.filter(run => (runId && run.id === runId) || (roomId && (run.roomId === roomId || run.roomOf === roomId || this.desk.store.list('task').some(task => task.roomWork?.roomId === roomId && run.taskIds?.includes(task.id)))));
    mine.sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
    const own = mine.flatMap(run => [run.worktree, repos.find(repo => repo.id === run.repositoryId)?.path, run.projectPath]);
    return [...new Set([...own, ...repos.map(repo => repo.path), this.desk.memory?.directory].filter(Boolean).map(base => path.resolve(base)))];
  }
  tracked(base) {
    this.cache ||= new Map(); const hit = this.cache.get(base);
    if (hit && Date.now() - hit.at < 60000) return hit.files;
    let files = [];
    try { files = execFileSync('git', ['-C', base, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 15000 }).split('\n').filter(Boolean); } catch {}
    this.cache.set(base, { at: Date.now(), files }); return files;
  }
  resolve(input, runId = '', roomId = '') {
    let text = String(input || '').trim().replace(/^file:\/\/\/?/i, '').replace(/^["'`]|["'`]$/g, ''), line = 0, endLine = 0;
    try { text = decodeURIComponent(text); } catch {}
    const hash = text.match(/#L(\d+)(?:-L?(\d+))?$/); if (hash) { line = Number(hash[1]); endLine = Number(hash[2] || 0); text = text.slice(0, hash.index); }
    const colon = text.match(/:(\d+)(?:-(\d+)|:\d+)?$/); if (colon && !/^[A-Za-z]:$/.test(text.slice(0, colon.index))) { line = Number(colon[1]); endLine = Number(colon[2] || 0); text = text.slice(0, colon.index); }
    endLine = endLine > line ? endLine : 0;
    if (!text) throw new Error('Name a file to open.');
    const upload = text.match(/^\/api\/uploads\/file\?path=(.+)$/); if (upload) text = upload[1];
    const sharedLink = text.match(/^\/artifacts\/([\w-]+)\/([^/\\]+)$/);
    if (sharedLink) return { file: this.check(path.join(this.desk.store.media('artifacts'), sharedLink[1], sharedLink[2])), line, endLine };
    if (path.isAbsolute(text)) return { file: this.check(text), line, endLine };
    const bases = this.bases(runId, roomId);
    for (const base of bases) { const full = path.resolve(base, text); if (existsSync(full)) return { file: this.check(full), line, endLine }; }
    const tail = `/${text.replace(/\\/g, '/').replace(/^\.?\//, '')}`;
    for (const base of bases) {
      const found = this.tracked(base).filter(file => `/${file}`.endsWith(tail));
      if (found.length) return { file: this.check(path.join(base, found.sort((left, right) => left.length - right.length)[0])), line, endLine };
    }
    throw new Error(`No file named ${text} in this chat's worktrees or your projects.`);
  }
  restoreShared(file) {
    const root = path.join(this.desk.store.media('artifacts')) + path.sep, full = path.resolve(file);
    if (!full.toLowerCase().startsWith(root.toLowerCase())) return;
    const [runId, name] = path.relative(root, full).split(path.sep); if (!runId || !name) return;
    try { this.desk.peers.restoreEvidence(runId, name); } catch {}
  }
  async fetchMissing(file) {
    if (existsSync(file)) return true;
    this.restoreShared(file); if (existsSync(file)) return true;
    const full = path.resolve(file);
    for (const folder of ['artifacts', 'uploads', 'room-images']) {
      const root = path.resolve(this.desk.store.media(folder));
      if (!inside(full, root) || full === root) continue;
      const key = `data/${folder}/${path.relative(root, full).split(path.sep).join('/')}`;
      await this.desk.store.cloud?.files?.fetchOne?.(key).catch(() => false);
      if (!existsSync(file)) await this.desk.peerFiles?.keep(key).catch(() => false);
      return existsSync(file);
    }
    return false;
  }
  // A missing file another computer named: its chat runs there, or the drive it names is not on this computer. Never show that computer's raw path.
  elsewhere(file, runId = '') {
    const run = runId ? this.desk.store.get('run', runId) : null;
    if (run?.computer && run.computer !== thisComputer()) return true;
    if (this.fromElsewhere(file)) return true;
    try { return !existsSync(path.parse(path.resolve(file)).root); } catch { return false; }
  }
  fromElsewhere(file) { const full = path.resolve(file); return ['artifacts', 'uploads', 'room-images'].some(folder => inside(full, path.resolve(this.desk.store.media(folder)))); }
  async openFetched(input, runId, roomId) {
    const { file, line, endLine } = this.resolve(input, runId, roomId);
    if (!existsSync(file) && !(await this.fetchMissing(file)) && this.fromElsewhere(file)) {
      const key = dataKey(this.desk.store, file), kind = kindOf(file), peers = this.desk.peerFiles;
      const there = key && peers && ['image', 'video', 'audio', 'pdf'].includes(kind) && path.extname(file).toLowerCase() !== '.svg' ? await peers.peek(key).catch(() => null) : null;
      if (there) return { path: file, name: path.basename(file), ext: path.extname(file).toLowerCase(), kind, size: there.size, mtime: 0, line, endLine, formattable: false, editable: false, remote: true };
      throw new Error((key && peers?.say(key, path.basename(file))) || `${path.basename(file)} was made on your other computer and could not be fetched. Open it there, or try again when that computer is on and backed up.`);
    }
    return this.open(input, runId, roomId);
  }
  open(input, runId, roomId) {
    const { file, line, endLine } = this.resolve(input, runId, roomId);
    if (!existsSync(file)) this.restoreShared(file);
    if (!existsSync(file)) throw new Error(this.elsewhere(file, runId) ? `This file is on another computer. ${path.basename(file)} is not on this one; open it on the computer that made it.` : `${file} does not exist.`);
    const stat = statSync(file); if (stat.isDirectory()) throw new Error(`${file} is a folder. Name a file in it.`);
    const head = Buffer.alloc(Math.min(stat.size, 8192)); if (head.length) { const fd = openSync(file, 'r'); try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); } }
    const kind = kindOf(file, head), ext = path.extname(file).toLowerCase(), textual = ['text', 'markdown', 'html', 'csv'].includes(kind) || (kind === 'image' && ext === '.svg');
    const result = { path: file, name: path.basename(file), ext, kind, size: stat.size, mtime: stat.mtimeMs, line, endLine, formattable: PRETTIER.includes(ext), editable: textual && stat.size <= TEXT_MAX };
    if (result.editable) result.text = readFileSync(file, 'utf8');
    return result;
  }
  save(input, { text, mtime, force = false } = {}) {
    const file = this.check(input);
    if (typeof text !== 'string') throw new Error('Send the text to save.');
    if (Buffer.byteLength(text) > TEXT_MAX) throw new Error('That file is too big to save from here.');
    if (/[\\/]\.git([\\/]|$)/.test(file)) throw new Error('Files inside .git are not edited here.');
    if (existsSync(file) && !force && mtime && Math.abs(statSync(file).mtimeMs - Number(mtime)) > 1) { const error = new Error('Someone else changed this file after you opened it. Reload it, or save anyway.'); error.status = 409; throw error; }
    writeFileSync(file, withItsLineEnds(file, text));
    return { saved: true, mtime: statSync(file).mtimeMs };
  }
  async format(input, text) {
    const file = this.check(input), prettier = await import('prettier');
    if (!PRETTIER.includes(path.extname(file).toLowerCase())) throw new Error('Prettier does not format this kind of file.');
    const options = await prettier.resolveConfig(file).catch(() => null) || {};
    return { text: await prettier.format(String(text ?? readFileSync(file, 'utf8')), { ...options, filepath: file }) };
  }
  async sheet(input, { rows = 1000, cols = 60 } = {}) {
    const file = this.check(input), XLSX = (await import('xlsx')).default;
    const book = XLSX.read(readFileSync(file), { type: 'buffer', cellDates: true, sheetRows: rows + 1 });
    return { sheets: book.SheetNames.map(name => {
      const all = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
      return { name, rows: all.slice(0, rows).map(row => row.slice(0, cols).map(cell => String(cell))), more: all.length > rows || all.some(row => row.length > cols) };
    }) };
  }
  async doc(input) {
    const file = this.check(input), mammoth = (await import('mammoth')).default;
    const { value } = await mammoth.convertToHtml({ path: file });
    return `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.6 system-ui,sans-serif;max-width:820px;margin:24px auto;padding:0 20px;color:#1d2228}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccd;padding:4px 8px}@media (prefers-color-scheme:dark){body{background:#16191d;color:#e6e8eb}}</style>${value}`;
  }
  reveal(input, how = 'app') {
    const file = this.check(input); if (!existsSync(file)) throw new Error(`${file} does not exist.`);
    // Opening in its program never goes through cmd.exe: a & in the file name must stay part of the name (see open-default.js).
    if (how !== 'folder') return openDefault(file);
    return showInFolder(file);
  }
}
