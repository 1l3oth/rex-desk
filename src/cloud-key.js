// The keys of a locked cloud copy: its own key, how it gets to the other computers of the desk, and the recovery key.
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const NONCE = 12, TAG = 16, KEY = 32;
const derive = (key, salt, info) => Buffer.from(hkdfSync('sha256', key, salt, info, KEY));
// What a key stands for (place) is sealed in with it: for another desk, computer or number it does not open.
export function sealSmall(key, place, bytes) {
  const nonce = randomBytes(NONCE), cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG }); cipher.setAAD(Buffer.from(JSON.stringify(place)));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]); return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url');
}
export function openSmall(key, place, sealed) {
  try {
    const bytes = Buffer.from(String(sealed), 'base64url'), cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, NONCE), { authTagLength: TAG });
    cipher.setAAD(Buffer.from(JSON.stringify(place))); cipher.setAuthTag(bytes.subarray(NONCE, NONCE + TAG));
    return Buffer.concat([cipher.update(bytes.subarray(NONCE + TAG)), cipher.final()]);
  } catch { return null; }
}

// Made from nothing, so nothing that was in the cloud before leads to it.
export const newCopyKey = () => randomBytes(KEY);
// What only a computer with the copy key can say, and what everybody may know of it: word and print, as text. print is the SHA-256 of the bytes of word.
export const copyWord = copyKey => derive(copyKey, '', 'rexdesk-copy-key-word-1').toString('base64url');
export function printOf(word) { const bytes = Buffer.from(String(word ?? ''), 'base64url'); return bytes.length === KEY ? createHash('sha256').update(bytes).digest('base64url') : ''; }
export const copyPrint = copyKey => printOf(copyWord(copyKey));
// Is this the copy key the account knows? Without a print nothing fits.
export const isCopyKey = (copyKey, print) => copyKey?.length === KEY && Boolean(print) && copyPrint(copyKey) === print;

// A pair for handing over a key, as text: { private, public }. The public half may be seen by everybody.
export function newHandPair() { const { d, x } = generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' }); return { private: d, public: x }; }
// What two pairs have in common. Throws for a public half that is none.
export function commonSecret(pair, otherPublic) {
  const half = more => ({ format: 'jwk', key: { kty: 'OKP', crv: 'X25519', ...more } });
  return diffieHellman({ privateKey: createPrivateKey(half({ d: pair.private, x: pair.public })), publicKey: createPublicKey(half({ x: String(otherPublic) })) });
}

// Shows that a public half was put there by a computer that has the desk.
export const handProof = (deskKey, desk, node, publicHalf) => createHmac('sha256', derive(deskKey, '', 'rexdesk-hand-1')).update(JSON.stringify([desk, node, publicHalf])).digest('base64url');
export function isHandProof(deskKey, desk, node, publicHalf, proof) {
  const right = Buffer.from(handProof(deskKey, desk, node, publicHalf)), given = Buffer.from(String(proof ?? '')); return right.length === given.length && timingSafeEqual(right, given);
}

// The copy key for one computer. It takes the private half of that computer and the desk key to open it.
const handPlace = (desk, node, theirs, once) => ['rexdesk-copy-key', 1, desk, node, theirs, once];
const handKey = (secret, deskKey) => derive(Buffer.concat([secret, deskKey]), '', 'rexdesk-copy-key-1');
export function sealCopyKey(copyKey, { deskKey, desk, node, publicHalf }) {
  const once = newHandPair(); return `${once.public}.${sealSmall(handKey(commonSecret(once, publicHalf), deskKey), handPlace(desk, node, publicHalf, once.public), copyKey)}`;
}
export function openCopyKey(sealed, { deskKey, desk, node, pair }) {
  const [once, rest] = String(sealed ?? '').split('.'); let secret; try { secret = commonSecret(pair, once); } catch { return null; }
  const key = openSmall(handKey(secret, deskKey), handPlace(desk, node, pair.public, once), rest); return key?.length === KEY ? key : null;
}

// The recovery key: 30 random signs and 2 that show a typing mistake, without letters that look like another one.
const SIGNS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', RANDOM = 30;
const twice = value => (value & 16 ? (value << 1) ^ 0b100101 : value << 1);
// Any two wrong signs are noticed, so two that changed places too.
function checkSigns(signs) {
  let sum = 0, weighted = 0; for (const sign of signs) { const value = SIGNS.indexOf(sign); sum ^= value; weighted = twice(weighted) ^ value; }
  return SIGNS[sum] + SIGNS[twice(weighted)];
}
export function newRecoveryKey() { const signs = [...randomBytes(RANDOM)].map(byte => SIGNS[byte & 31]).join(''); return (signs + checkSigns(signs)).match(/.{4}/g).join('-'); }
// Signs as they are meant: small letters, spaces and dashes do not matter, O is 0, I and L are 1.
const meant = typed => String(typed ?? '').normalize('NFKC').toUpperCase().replace(/[\s\p{Pd}\p{Cf}_.]/gu, '').replaceAll('O', '0').replace(/[IL]/g, '1');
// The 32 signs of a key that was typed, or null when there is a typing mistake in it.
export function readRecoveryKey(typed) {
  const signs = meant(typed); if (signs.length !== RANDOM + 2 || [...signs].some(sign => !SIGNS.includes(sign))) return null;
  return checkSigns(signs.slice(0, RANDOM)) === signs.slice(RANDOM) ? signs : null;
}
export const endsWithTyped = (key, typed) => { const signs = meant(typed); return signs.length === 4 && signs === readRecoveryKey(key)?.slice(-4); };

// The lock of the recovery key, number n: { n, lock }. It holds the desk key and the copy key.
const recoveryPlace = (desk, n) => ['rexdesk-recovery', 1, desk, n];
const recoveryKey = (signs, desk) => derive(signs.slice(0, RANDOM), desk, 'rexdesk-recovery-1');
export function lockWithRecovery(key, { desk, n, deskKey, copyKey }) {
  const signs = readRecoveryKey(key); if (!signs || !Number.isSafeInteger(n) || n < 1 || deskKey?.length !== KEY || copyKey?.length !== KEY) throw new Error('The recovery key could not be used.');
  return { n, lock: sealSmall(recoveryKey(signs, desk), recoveryPlace(desk, n), Buffer.concat([deskKey, copyKey])) };
}
// { deskKey, copyKey }, or null when this key does not open it.
export function openWithRecovery(key, desk, recovery) {
  const signs = readRecoveryKey(key), both = signs && recovery ? openSmall(recoveryKey(signs, desk), recoveryPlace(desk, recovery.n), recovery.lock) : null;
  return both?.length === 2 * KEY ? { deskKey: both.subarray(0, KEY), copyKey: both.subarray(KEY) } : null;
}
// The same lock where a line of rex_workspaces has the one of the password, and as one text for the account.
export const RECOVERY_KDF = 'recovery-1';
export const recoveryAsLine = ({ n, lock }) => ({ kdf: JSON.stringify({ name: RECOVERY_KDF, n }), sealedKey: lock });
export function recoveryFromLine(kdf, sealedKey) {
  let read = kdf; if (typeof kdf === 'string') try { read = JSON.parse(kdf); } catch { return null; }
  return read?.name === RECOVERY_KDF && Number.isSafeInteger(read.n) && read.n > 0 && typeof sealedKey === 'string' && sealedKey ? { n: read.n, lock: sealedKey } : null;
}
export const recoveryAsText = ({ n, lock }) => `${n}.${lock}`;
export function recoveryFromText(text) { const [, n, lock] = /^([1-9]\d{0,8})\.([\w-]{1,380})$/.exec(String(text ?? '')) || []; return lock ? { n: Number(n), lock } : null; }
