// The keys of a locked cloud copy. Nothing here needs a desk or a cloud.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { commonSecret, copyPrint, copyWord, endsWithTyped, handProof, isCopyKey, isHandProof, lockWithRecovery, newCopyKey, newHandPair, newRecoveryKey, openCopyKey, openWithRecovery, printOf, readRecoveryKey, recoveryAsLine, recoveryAsText, recoveryFromLine, recoveryFromText, sealCopyKey } from '../src/cloud-key.js';

const SIGNS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', desk = 'desk-1', deskKey = Buffer.alloc(32, 7), copyKey = Buffer.alloc(32, 9);

test('a recovery key is 8 groups of 4, and is read however it was typed', () => {
  const keys = Array.from({ length: 300 }, newRecoveryKey); assert.equal(new Set(keys).size, 300);
  for (const key of keys) { assert.match(key, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/); assert.equal(readRecoveryKey(key), key.replaceAll('-', '')); }
  assert.equal(new Set(keys.join('').replaceAll('-', '')).size, 32, 'every sign comes up');
  const key = keys.find(one => /0/.test(one) && /1/.test(one)), signs = key.replaceAll('-', '');
  for (const typed of [key.toLowerCase(), ` ${signs} `, key.replaceAll('-', ' '), key.replaceAll('-', ' – '), key.replaceAll('-', '\r\n'), signs.replaceAll('0', 'O').replaceAll('1', 'l'), signs.replaceAll('0', 'o').replaceAll('1', 'I'), signs.replace(/\d/g, digit => String.fromCharCode(0xff10 + Number(digit))), `\u200b${key}\u00a0`]) assert.equal(readRecoveryKey(typed), signs, typed);
  for (const typed of ['', null, undefined, signs.slice(1), `${signs}0`, `U${signs.slice(1)}`, `é${signs.slice(1)}`, {}]) assert.equal(readRecoveryKey(typed), null);
});

test('one or two wrong signs and two that changed places are always a typing mistake', () => {
  const signs = readRecoveryKey(newRecoveryKey()), put = (at, sign, text = signs) => text.slice(0, at) + sign + text.slice(at + 1);
  for (let at = 0; at < 32; at++) for (const sign of SIGNS) if (sign !== signs[at]) {
    assert.equal(readRecoveryKey(put(at, sign)), null, `${at} ${sign}`);
    for (let other = at + 1; other < 32; other++) { const second = SIGNS[(SIGNS.indexOf(signs[other]) + 1 + (at + other) % 31) % 32]; assert.equal(readRecoveryKey(put(other, second, put(at, sign))), null, `${at} ${other}`); }
  }
  for (let at = 0; at < 32; at++) for (let other = at + 1; other < 32; other++) if (signs[at] !== signs[other]) assert.equal(readRecoveryKey(put(at, signs[other], put(other, signs[at]))), null, `${at} for ${other}`);
});

test('the last 4 signs are typed back', () => {
  const key = newRecoveryKey(), end = key.slice(-4); for (const typed of [end, end.toLowerCase(), ` ${end.slice(0, 2)} ${end.slice(2)} `]) assert.equal(endsWithTyped(key, typed), true);
  for (const typed of ['', end.slice(1), `${end}${end}`, key, key.slice(0, 4) === end ? '' : key.slice(0, 4), null]) assert.equal(endsWithTyped(key, typed), false);
});

test('the recovery key opens its lock, and only that one', () => {
  const key = newRecoveryKey(), recovery = lockWithRecovery(key, { desk, n: 3, deskKey, copyKey }), opened = openWithRecovery(key.toLowerCase().replaceAll('-', ' '), desk, recovery);
  assert.deepEqual([opened.deskKey, opened.copyKey, recovery.n], [deskKey, copyKey, 3]);
  const bytes = Buffer.from(recovery.lock, 'base64url'); for (const at of [0, 13, 30, bytes.length - 1]) { const bad = Buffer.from(bytes); bad[at] ^= 1; assert.equal(openWithRecovery(key, desk, { n: 3, lock: bad.toString('base64url') }), null); }
  for (const [typed, where, one] of [[newRecoveryKey(), desk, recovery], [key, 'desk-2', recovery], [key, desk, { ...recovery, n: 4 }], [key.slice(1), desk, recovery], [key, desk, null], [key, desk, { n: 3, lock: '' }], [key, desk, { n: 3, lock: 'rubbish' }]]) assert.equal(openWithRecovery(typed, where, one), null);
  for (const wrong of [{ n: 0 }, { n: 1.5 }, { n: '1' }, { copyKey: Buffer.alloc(5) }, { deskKey: null }]) assert.throws(() => lockWithRecovery(key, { desk, n: 1, deskKey, copyKey, ...wrong }), error => !error.message.includes(key) && /could not be used/.test(error.message));
  assert.throws(() => lockWithRecovery('no key', { desk, n: 1, deskKey, copyKey }), /could not be used/);
});

test('the lock of the recovery key travels as a line of the desk and as one text', () => {
  const recovery = lockWithRecovery(newRecoveryKey(), { desk, n: 12, deskKey, copyKey }), line = recoveryAsLine(recovery);
  assert.deepEqual(JSON.parse(line.kdf), { name: 'recovery-1', n: 12 }); assert.deepEqual([recoveryFromLine(line.kdf, line.sealedKey), recoveryFromLine(JSON.parse(line.kdf), line.sealedKey), recoveryFromText(recoveryAsText(recovery))], [recovery, recovery, recovery]);
  assert.ok(recoveryAsText(recovery).length <= 400);
  for (const [kdf, sealed] of [['{"name":"scrypt","N":32768}', 'x'], ['no json', 'x'], ['null', 'x'], [null, 'x'], ['{"name":"recovery-1"}', 'x'], ['{"name":"recovery-1","n":"1"}', 'x'], ['{"name":"recovery-1","n":1}', ''], ['{"name":"recovery-1","n":1}', null]]) assert.equal(recoveryFromLine(kdf, sealed), null);
  for (const text of ['', null, 'x', '1.', '0.abc', '-1.abc', `1.${'a'.repeat(381)}`, '1.a b', '1.a\n']) assert.equal(recoveryFromText(text), null);
});

test('the copy key opens on the computer it was sealed for, with the desk key', () => {
  const pair = newHandPair(), for1 = { deskKey, desk, node: 'node-1', publicHalf: pair.public }, sealed = sealCopyKey(copyKey, for1), here = { deskKey, desk, node: 'node-1', pair };
  assert.deepEqual(openCopyKey(sealed, here), copyKey); assert.notEqual(sealCopyKey(copyKey, for1), sealed);
  for (const wrong of [{ deskKey: randomBytes(32) }, { desk: 'desk-2' }, { node: 'node-2' }, { pair: newHandPair() }]) assert.equal(openCopyKey(sealed, { ...here, ...wrong }), null);
  const [once, rest] = sealed.split('.'); for (const bad of ['', null, undefined, once, `${once}.`, `${newHandPair().public}.${rest}`, `.${rest}`, `${once}.${rest.slice(4)}`, 'a.b']) assert.equal(openCopyKey(bad, here), null);
  assert.equal(newCopyKey().length, 32); assert.notDeepEqual(newCopyKey(), newCopyKey());
});

test('two pairs have one secret, and a public half that is none is refused', () => {
  const one = newHandPair(), two = newHandPair(); assert.deepEqual(commonSecret(one, two.public), commonSecret(two, one.public)); assert.notDeepEqual(commonSecret(one, two.public), commonSecret(one, newHandPair().public));
  for (const bad of ['', 'rubbish', null, Buffer.alloc(32).toString('base64url')]) assert.throws(() => commonSecret(one, bad));
});

test('a public half counts only with the proof of a computer that has the desk', () => {
  const { public: half } = newHandPair(), proof = handProof(deskKey, desk, 'node-1', half); assert.equal(isHandProof(deskKey, desk, 'node-1', half, proof), true);
  for (const [key, where, node, publicHalf, given] of [[copyKey, desk, 'node-1', half, proof], [deskKey, 'desk-2', 'node-1', half, proof], [deskKey, desk, 'node-2', half, proof], [deskKey, desk, 'node-1', newHandPair().public, proof], [deskKey, desk, 'node-1', half, ''], [deskKey, desk, 'node-1', half, null], [deskKey, desk, 'node-1', half, `${proof}a`]]) assert.equal(isHandProof(key, where, node, publicHalf, given), false);
});

test('the word and the print of a copy key: always the same for it, and different for every other', () => {
  const key = Buffer.alloc(32, 5), word = copyWord(key), print = copyPrint(key);
  // Written down: the account and the app count the same.
  assert.deepEqual([word, print], ['r61RGv2i4P6iHywBwWTagmXNr-uB1bNaYOWJ7dbw66M', 'bs4-6hAZTBBEfp6OznzFpgYSUVW2fOiljyYbn4_C1C8']);
  assert.equal(printOf(word), print); assert.equal(isCopyKey(key, print), true); assert.doesNotMatch(word + print, new RegExp(key.toString('base64url')));
  for (const [other, given] of [[newCopyKey(), print], [key, ''], [key, undefined], [key, word], [null, print], [Buffer.alloc(31, 5), print]]) assert.equal(isCopyKey(other, given), false);
  for (const wrong of [print, '', null, word.slice(1), `${word}AAAA`]) assert.notEqual(printOf(wrong), print);
});
