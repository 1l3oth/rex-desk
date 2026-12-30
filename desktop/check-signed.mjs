// Fails unless every Windows file of the build has a valid signature. signtool's own words stay out of the public log: they
// name the certificate.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ENGINE } from '../src/engine.js';
import { findSigntool } from './build.mjs';

const verify = file => spawnSync(findSigntool(), ['verify', '/pa', file], { stdio: 'ignore' }).status;

export function checkSigned(files, { run = verify, say = console.log } = {}) {
  if (!files.length) throw new Error('No files to check.');
  const unsigned = files.filter(file => { const signed = run(file) === 0; say(`${signed ? 'Signed' : 'NOT signed'}: ${path.basename(file)}`); return !signed; });
  if (unsigned.length) throw new Error(`Not signed: ${unsigned.map(file => path.basename(file)).join(', ')}`);
}

// The program the server runs in, and the native part of the terminals; a build without those would open none.
function stagedFiles(payload) {
  const prebuilds = path.join(payload, 'app', 'node_modules', 'node-pty', 'prebuilds');
  const native = readdirSync(prebuilds, { recursive: true }).filter(name => name.endsWith('.node')).map(name => path.join(prebuilds, name));
  if (!native.length) throw new Error('No terminal files in the payload.');
  return [path.join(payload, ENGINE), ...native];
}

export function builtFiles(release, payload = '') {
  const list = (folder, ending) => {
    const dir = path.join(release, 'bundle', folder), found = existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith(ending)) : [];
    if (!found.length) throw new Error(`No ${ending} in bundle/${folder}.`);
    return found.map(name => path.join(dir, name));
  };
  return [path.join(release, 'rex-desk.exe'), ...(payload ? stagedFiles(payload) : []), ...list('nsis', '.exe'), ...list('msi', '.msi')];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { checkSigned(builtFiles(process.argv[2], process.argv[3])); } catch (error) { console.error(`::error::${error.message}`); process.exit(1); }
}
