import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverProfiles } from '../agents.js';
import { accountId } from './read.js';

const WHERE = {
  claude: (profile, home) => [profile ? path.join(profile, '.claude.json') : path.join(home, '.claude.json'), data => data.oauthAccount?.accountUuid],
  codex: (profile, home) => [path.join(profile || path.join(home, '.codex'), 'auth.json'), data => data.tokens?.account_id],
};

// A file is opened again only when it has changed: the page asks every few seconds while older chats are counted.
const known = new Map();
async function idIn(file, take) {
  const { mtimeNs, size } = await stat(file, { bigint: true }), mark = `${mtimeNs}:${size}`;
  if (known.get(file)?.mark !== mark) known.set(file, { mark, id: accountId(take(JSON.parse(await readFile(file, 'utf8')))) });
  return known.get(file).id;
}

// Which account folders of this computer belong to an account in the sums: "claude|<short hash>" to its folders ('' is the default one).
// Only the hash leaves this function, never what else stands in those files.
export async function accountsHere({ home = os.homedir(), profiles = discoverProfiles } = {}) {
  const found = {};
  for (const [ai, where] of Object.entries(WHERE)) for (const { profile } of profiles(ai)) {
    const [file, take] = where(profile, home);
    try { const id = await idIn(file, take); if (id) (found[`${ai}|${id}`] ||= []).push(profile); } catch { /* not signed in */ }
  }
  return found;
}
