import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { holdsKey, plainPart } from './text.js';

const BIG = 20 * 1024 * 1024;
const FOLDERS = /^(\.git|git~\d|\.ssh|\.aws|\.gnupg|\.rexdesk|\.env.*|\.docker|\.kube|\.azure)$/i;
const KEY_FILES = /^(\.env.*|.*\.env|\.npmrc|\.yarnrc\.yml|\.pypirc|\.netrc|_netrc|\.git-credentials|\.htpasswd|\.pgpass|\.my\.cnf|\.dockercfg|kubeconfig|\.vault-token|\.s3cfg|\.boto|auth\.json|\.?credentials(\.(json|csv))?|secrets?\.(json|ya?ml|toml)|service[-_]?account.*\.json|id_(rsa|dsa|ecdsa|ed25519).*|desk\.sqlite.*|turso\.connection|.*\.tfstate(\..*)?|.*\.tfvars(\.json)?|.*\.(pem|key|p12|pfx|pkcs12|p8|ppk|jks|keystore|keytab|kdbx|crt|cert|cer|der|gpg|asc))$/is;
const COPY_END = /(\.(bak|old|orig|save|backup|copy)|~)$/i;
// Looked for in the last letters only: one pattern for a whole row of endings takes minutes on a long one.
function unbacked(name) {
  let end = name.length, found;
  while ((found = COPY_END.exec(name.slice(Math.max(0, end - 7), end)))) end -= found[0].length;
  return name.slice(0, end);
}
export const keyName = parts => parts.some(part => FOLDERS.test(part)) || /(^|\/)\.config\/gcloud\//i.test(parts.join('/')) || KEY_FILES.test(unbacked(parts.at(-1)));

const noGit = () => Object.assign(new Error('This project has no saved Git commit yet, so there is no clean copy of it.'), { code: 'no_git' });

function git(cwd, args, { input = '', ok = [0], onData } = {}) {
  return new Promise((resolve, reject) => {
    // The app may itself have been started from a git hook, which points git at another project.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^git_/i.test(name)));
    const child = spawn('git', ['-C', cwd, ...args], { windowsHide: true, env });
    const out = [], err = [];
    let failed = null, pending = Promise.resolve();
    child.stdout.on('data', chunk => {
      if (!onData) return out.push(chunk);
      child.stdout.pause();
      pending = pending.then(() => (failed ? null : onData(chunk))).then(() => child.stdout.resume(), error => { failed = error; child.kill(); child.stdout.resume(); });
    });
    child.stderr.on('data', chunk => err.push(chunk));
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => pending.then(() => {
      if (failed) return reject(failed);
      if (!ok.includes(code)) return reject(Object.assign(new Error(Buffer.concat(err).toString().trim() || `git stopped with ${code}`), { status: code }));
      resolve(Buffer.concat(out).toString());
    }));
    child.stdin.end(input);
  });
}

async function lastCommit(project) {
  try { return (await git(project, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim(); }
  catch (error) {
    if (error.code === 'ENOENT' || /not a git repository|Needed a single revision|cannot change to/i.test(error.message)) throw noGit();
    throw error;
  }
}

// `git cat-file --batch` answers "<sha> blob <size>\n<bytes>\n" for each name asked, in order.
function batchReader(each) {
  let chunks = [], length = 0, size = -1;
  return async chunk => {
    chunks.push(chunk); length += chunk.length;
    if (size >= 0 && length <= size) return;
    let rest = Buffer.concat(chunks);
    for (;;) {
      if (size < 0) {
        const end = rest.indexOf(10);
        if (end < 0) break;
        const head = rest.subarray(0, end).toString().split(' ');
        if (head[1] !== 'blob') throw new Error(`Git could not give a file of this project (${head[1] || 'no answer'}).`);
        size = Number(head[2]); rest = rest.subarray(end + 1);
      }
      if (rest.length <= size) break;
      await each(rest.subarray(0, size));
      rest = rest.subarray(size + 1); size = -1;
    }
    chunks = [rest]; length = rest.length;
  };
}

function linkedFolders(project) {
  const known = new Map();
  const linked = folder => {
    if (!known.has(folder)) { try { known.set(folder, lstatSync(path.join(project, folder)).isSymbolicLink()); } catch { known.set(folder, false); } }
    return known.get(folder);
  };
  return parts => parts.slice(0, -1).some((_, index) => linked(parts.slice(0, index + 1).join('/')));
}

// The files of the last commit are written out one by one: no checkout runs, so no hook, filter or link of the project has a part in it.
export async function cleanCopy(project, { for: purpose = 'question', into = os.tmpdir() } = {}) {
  const from = await lastCommit(project);
  const listed = (await git(project, ['ls-tree', '-r', '-z', '-l', from])).split('\0').filter(Boolean);
  if (!listed.length && (await git(project, ['rev-parse', '--show-prefix'])).trim()) throw noGit();

  const leftOut = [], wanted = [], throughLink = linkedFolders(project);
  for (const entry of listed) {
    const tab = entry.indexOf('\t'), [mode, type, sha, size] = entry.slice(0, tab).split(/ +/), name = entry.slice(tab + 1), parts = name.split('/');
    if (type !== 'blob' || mode === '120000' || Number(size) > BIG || !parts.every(plainPart) || name.includes('\ufffd') || keyName(parts) || throughLink(parts)) leftOut.push(name);
    else wanted.push({ name, parts, sha });
  }
  const ignored = new Set(wanted.length ? (await git(project, ['check-ignore', '--no-index', '--stdin', '-z'], { input: wanted.map(file => `${file.name}\0`).join(''), ok: [0, 1] })).split('\0') : []);
  const files = wanted.filter(file => !ignored.has(file.name));
  leftOut.push(...wanted.filter(file => ignored.has(file.name)).map(file => file.name));

  const folder = await mkdtemp(path.join(into, `rex-outside-${purpose === 'task' ? 'task' : 'question'}-`));
  try {
    let next = 0;
    const write = async bytes => {
      const file = files[next++];
      const text = bytes.toString('latin1');
      // Without the zero bytes, a key in a UTF-16 file reads like any other.
      if (holdsKey(text.includes('\0') ? text.replaceAll('\0', '') : text)) return void leftOut.push(file.name);
      const target = path.join(folder, ...file.parts);
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, bytes, { flag: 'wx' });
      } catch (error) {
        // Two names that differ only in capital letters are one file on Windows and Mac.
        if (!['EEXIST', 'ENOTDIR', 'EISDIR', 'ENAMETOOLONG'].includes(error.code)) throw error;
        leftOut.push(file.name);
      }
    };
    if (files.length) await git(project, ['cat-file', '--batch'], { input: files.map(file => `${file.sha}\n`).join(''), onData: batchReader(write) });
    if (next !== files.length) throw new Error('Git gave only part of this project.');
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
  return { folder, from, leftOut: leftOut.sort() };
}
