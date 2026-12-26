// Desks with files in front of the pretend account, for the tests of the hidden names of a locked copy.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { MARKER, deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { cloudKey, idKey, openRecord } from '../src/cloud-lock.js';
import { openFile } from '../src/file-names.js';
import { WORKSPACE } from './locked-desk.js';
import { temporary } from './helpers.js';

export const MINE = `${WORKSPACE}/`, HIDDEN = new RegExp(`^${WORKSPACE}/(data|memory)/[\\w-]{43}/[\\w-]{43}(\\.[\\w-]{22})?$`), DAY = 86400000, keysOf = one => ({ entry: cloudKey(one.cloud.copyKey), id: idKey(one.cloud.copyKey) });
// Real name and content of every file of the desk as it is at the start.
export const FILES = {
  [`data/uploads/${MARKER}.png`]: `a picture ${MARKER}`, 'data/uploads/plan.pdf': 'the plan', [`data/artifacts/run-1/${MARKER}.html`]: 'a page of the run', 'data/artifacts/run-1/shot.png': 'a shot',
  [`memory/projects/${MARKER.toLowerCase()}.md`]: 'about the project', 'memory/agents/home/app-agent/notes.md': `the notes ${MARKER}`,
};
export const placeOf = (one, key) => (key.startsWith('memory/') ? path.join(one.cloud.files.memoryDirectory, key.slice(7)) : path.join(one.store.media(key.split('/')[1]), ...key.split('/').slice(2)));
export const save = (one, key, text) => { const file = placeOf(one, key); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
export const textAt = (one, key) => (existsSync(placeOf(one, key)) ? readFileSync(placeOf(one, key), 'utf8') : null);
export const backUp = async one => { await one.cloud.files.run(); await one.cloud.flush(); assert.equal(one.cloud.files.error || '', ''); };
export const sent = (account, does = 'put') => account.asked.filter(call => call.does === does).map(call => call.name);

export async function desk(t, names, files = FILES) {
  const account = pretendAccount(), list = [];
  for (const name of names) {
    const one = await deskAt(t, account, name); one.memory = one.cloud.files.memoryDirectory = temporary('names-memory'); list.push(one);
    if (list.length === 1) { fill(one.store); for (const [key, text] of Object.entries(files)) save(one, key, text); await backUp(one); }
  }
  for (const one of list) { await one.beat(); await one.cloud.flush(); } return { account, list };
}
export const settle = async (list, turns = 3) => { for (let n = 0; n < turns; n++) for (const one of list) { await one.tick(); await one.cloud.files.run(); await one.cloud.flush(); } };
export const lock = async (one, list = [one]) => { await (await lockIt(one)).done; await settle(list); };
export const locked = async (t, names, files) => { const made = await desk(t, names, files); made.account.since = made.account.asked.length; await lock(made.list[0], made.list); assert.equal(made.account.row.locked, true); return made; };
// Closed at once and opened again on the same folders.
export const restart = async one => { const next = await one.again(); next.memory = next.cloud.files.memoryDirectory = one.memory; return next; };

// A computer that never saw this desk, with the copy key.
export async function fresh(t, account, from) {
  const one = await deskAt(t, account, 'New', { open: false }); one.memory = one.cloud.files.memoryDirectory = temporary('names-memory'); one.cloud.keepCopyKey(from.cloud.copyKey); const place = account.where();
  one.cloud.account.save({ token: 'n', user: { id: 'u-1' } }, { url: place.url }); one.store.fresh = true; await one.cloud.connect({ url: place.url, authToken: place.authToken }); return one;
}
// The word stands nowhere: not in the folder, not in the copy, and not in anything that was sent since.
export function hidden(account) {
  for (const [name, { bytes }] of account.folder) { assert.match(name, HIDDEN); assert.equal(bytes.includes(MARKER), false); }
  const everything = JSON.stringify(account.copy.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({ name }) => account.copy.prepare(`SELECT * FROM ${name}`).all().map(row => Object.values(row).map(value => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value)))));
  assert.equal(new RegExp(MARKER, 'i').test(everything), false, 'the word is in the copy');
  for (const { url, sql, args } of account.sent) if (url === account.row.url) assert.equal(new RegExp(MARKER, 'i').test(`${sql} ${args.map(value => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value)).join(' ')}`), false, 'the word was sent');
  for (const { name, bytes = '', does } of account.asked.slice(account.since || 0)) if (does === 'put') assert.equal(name.includes(MARKER) || bytes.includes(MARKER), false);
}
// Everything as it should be: one file in the folder for each, and a new computer gets them all.
// What stands up there, opened with the copy key alone: the text of each file by its real name. The list and the folder have to fit.
export function upThere(account, one) {
  const out = {}, keys = keysOf(one), named = new Set();
  for (const row of account.copy.prepare("SELECT kind,id,v,value FROM rex_records WHERE kind='filename'").all()) {
    const { id, value } = openRecord(keys, 'rex_records', WORKSPACE, row), entry = JSON.parse(value), there = account.folder.get(MINE + entry.at); named.add(MINE + entry.at);
    if (!there) { out[id] = null; continue; } if (entry.sum) assert.equal(entry.sum, createHash('md5').update(there.bytes).digest('hex'));
    out[id] = (entry.sum ? one.store.decryptBytes(there.bytes.toString('base64')) : openFile(Buffer.from(entry.key, 'base64url'), WORKSPACE, entry.at, there.bytes)).toString();
  }
  return { files: out, left: [...account.folder.keys()].filter(name => name.startsWith(MINE) && !named.has(name)) };
}
export function right(account, one, files = FILES) { hidden(account); const { files: there, left } = upThere(account, one); assert.deepEqual(there, files); assert.deepEqual(left, [], 'nothing else lies there'); }
export async function whole(t, account, from, files = FILES) {
  right(account, from, files); const one = await fresh(t, account, from); await one.cloud.files.running; await one.cloud.files.run();
  for (const [key, text] of Object.entries(files)) assert.equal(textAt(one, key), text, `the new computer has ${key.replace(MARKER, 'x')}`); await one.close();
}

// Every step of `go` in turn: the computer stops there (or only loses its connection) and goes on afterwards, or `during` happens there first.
// A step is a call for the folder, one for the copy, before and after it, or a list written to the disk. from: the step it begins at.
export async function everyStep(t, { start, go, check, during = null, from = () => true, odd = 1 }) {
  let steps = Infinity;
  for (let at = 1; at <= steps; at++) {
    const made = await start(), { account, list: [one] } = made, dies = !during && at % 2 === odd, places = []; let step = 0, on = false, now = one;
    const stop = (what, { still = false } = {}) => {
      if (during && still) return undefined; on ||= from(what); if (!on || one.who.down || made.busy) return undefined; step += 1; places.push(what); if (step !== at) return undefined;
      if (during) { made.busy = true; return during(made); } one.who.down = true; throw new Error('fetch failed');
    };
    for (const does of ['list', 'get', 'put', 'delete', 'move', 'put:done', 'move:half']) account.points[`files:${does}`] = async (name, who) => { if (who === one.session) await stop(does); };
    one.who.hook = async (when, sqls) => { await stop(`${when} ${sqls[0].slice(0, 40)}`); };
    const { files } = one.cloud, written = files.saveIndex.bind(files); files.saveIndex = index => { stop('before the list is written', { still: true }); written(index); stop('after the list is written', { still: true }); };
    await go(made).catch(error => { if (!/fetch failed|not open/.test(error.message)) throw error; });
    if (step < at) steps = at - 1; for (const name of Object.keys(account.points)) delete account.points[name]; one.who.hook = null; files.saveIndex = written;
    if (dies) { await one.die(); now = made.list[0] = await restart(one); } else one.who.down = false;
    if (during && !made.busy) { for (const each of made.list) await each.close(); break; }
    // What could not be renamed is tried again after ten minutes.
    for (const each of made.list) each.cloud.files.names.lookAt = 0; await settle(made.list); try { await check(made, now); } catch (error) { throw new Error(`step ${at}, ${places[at - 1]} (${during ? 'at once' : dies ? 'closed' : 'away'})`, { cause: error }); }
    for (const each of made.list) await each.close();
  }
  t.diagnostic(`${steps} steps`); return steps;
}
