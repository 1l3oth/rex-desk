import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { doorFolder, makeDoorKey, proofOf } from '../src/door-key.js';

const win = process.platform === 'win32', ONE = 5001, OTHER = 5002;
// Stands for the desktop program, which on Windows writes the file and sets who may read it.
const write = async (file, key) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, key); };
const make = (folder, port = ONE) => makeDoorKey({ folder, port, ...(win ? { write } : {}) });
const fileOf = (folder, port = ONE) => path.join(folder, `terminal-${port}.key`), read = (...of) => readFileSync(fileOf(...of), 'utf8').trim();

test('the folder is the person\'s own, on each system', () => {
  assert.equal(doorFolder({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'win32', 'C:\\Users\\a'), path.join('C:\\Users\\a\\AppData\\Local', 'Rex Desk Door'));
  assert.equal(doorFolder({ HOME: '/Users/a' }, 'darwin', '/x'), path.join('/Users/a', 'Library', 'Application Support', 'Rex Desk Door'));
  assert.equal(doorFolder({ XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/a' }, 'linux', '/x'), path.join('/run/user/1000', 'rex-desk-door'));
  assert.equal(doorFolder({ HOME: '/home/a' }, 'linux', '/x'), path.join('/home/a', '.local', 'state', 'rex-desk-door'));
});

test('a new key at every start, with the port in the name of its file', async () => {
  const folder = path.join(temporary('door'), 'own'), first = await make(folder), one = read(folder), other = await make(folder, OTHER);
  assert.ok(one.length >= 43); assert.equal(read(folder), one, 'a desk on another port leaves it alone');
  const again = await make(folder);
  assert.notEqual(read(folder), one); assert.notEqual(again.page, first.page);
  assert.deepEqual(readdirSync(folder).sort(), [`terminal-${ONE}.key`, `terminal-${OTHER}.key`], 'nothing half written is left');
  first.close(); assert.ok(existsSync(fileOf(folder)), 'an older server never removes the key of a newer one');
  again.close(); other.close(); assert.deepEqual(readdirSync(folder), []);
});

test('the server proves itself with the key of the file; the page gets another one that proves nothing', async () => {
  const folder = path.join(temporary('door'), 'own'), door = await make(folder), nonce = randomBytes(32), key = read(folder);
  const { pid, proof } = door.prove(nonce);
  assert.equal(pid, process.pid);
  assert.equal(proof, createHmac('sha256', key).update(`rexdesk door 1|prove|${nonce.toString('base64url')}|${ONE}|${process.pid}`).digest('base64url'));
  assert.equal(door.page, createHmac('sha256', key).update('rexdesk door 1|page').digest('base64url'));
  assert.notEqual(proofOf(door.page, nonce, ONE, process.pid), proof);
  assert.notEqual(proofOf(key, nonce, OTHER, process.pid), proof, 'the port counts');
  door.close(); assert.equal(door.page, ''); assert.equal(door.prove(nonce), null, 'after closing there is nothing to prove with');
});

test('where the rights cannot be set there is no key, and it says why', { skip: win && 'the desktop program does it on Windows' }, async () => {
  const root = temporary('door'), folder = path.join(root, 'own'), mode = file => statSync(file).mode & 0o777, door = await make(folder);
  assert.equal(mode(folder), 0o700); assert.equal(mode(fileOf(folder)), 0o600); door.close();
  // Open to others before: closed again, and the key in it is a new file.
  chmodSync(folder, 0o777); writeFileSync(fileOf(folder), 'planted'); chmodSync(fileOf(folder), 0o666);
  const closed = await make(folder); assert.notEqual(read(folder), 'planted'); assert.equal(mode(folder), 0o700); assert.equal(mode(fileOf(folder)), 0o600); closed.close();
  // A link in place of the folder is somebody else's idea of where the key goes.
  const elsewhere = path.join(root, 'elsewhere'), link = path.join(root, 'link'); mkdirSync(elsewhere); symlinkSync(elsewhere, link);
  const refused = await make(link); assert.equal(refused.why, 'rights'); assert.equal(refused.page, ''); assert.equal(refused.prove(randomBytes(32)), null); assert.deepEqual(readdirSync(elsewhere), []);
  // A link in place of the file is replaced, never followed.
  const target = path.join(root, 'target'); writeFileSync(target, 'untouched'); symlinkSync(target, fileOf(folder));
  const replaced = await make(folder); assert.equal(readFileSync(target, 'utf8'), 'untouched'); assert.ok(replaced.page); replaced.close();
});

test('on Windows the desktop program writes the file; without it, or when it refuses, there is no key', async () => {
  const folder = path.join(temporary('door'), 'own'), wrote = [], said = [], on = more => makeDoorKey({ folder, port: ONE, platform: 'win32', ...more });
  const door = await on({ write: async (file, key) => { wrote.push([file, key.length]); } });
  assert.deepEqual(wrote, [[fileOf(folder), 43]]); assert.ok(door.page);
  assert.equal((await on({ write: null })).why, 'no_app');
  const refused = await on({ write: async () => { throw new Error('others can read it'); }, log: text => said.push(text) });
  assert.equal(refused.why, 'rights'); assert.equal(refused.page, ''); assert.match(said.join(), /others can read it/);
});
