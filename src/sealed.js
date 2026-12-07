import { createCipheriv, createDecipheriv, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, constants } from 'node:crypto';

// The cloud database only carries text locked with a one-time key that stays in this computer's memory.
export function makeLock() {
  return generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
}
const OAEP = key => ({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' });
export function seal(publicKey, values) {
  const secret = randomBytes(32), nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, nonce);
  const data = Buffer.concat([cipher.update(JSON.stringify(values), 'utf8'), cipher.final()]);
  return { key: publicEncrypt(OAEP(publicKey), secret).toString('base64'), nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
export function unseal(privateKey, sealed = {}) {
  const secret = privateDecrypt(OAEP(privateKey), Buffer.from(String(sealed.key || ''), 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(String(sealed.nonce || ''), 'base64'));
  decipher.setAuthTag(Buffer.from(String(sealed.tag || ''), 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(String(sealed.data || ''), 'base64')), decipher.final()]).toString('utf8'));
}
export function setEnvValues(content, values = {}) {
  const lines = String(content || '').split('\n'), done = new Set();
  const quoted = value => /[\s#"'=]/.test(value) ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : value;
  for (let index = 0; index < lines.length; index++) {
    const match = /^(\s*(?:export\s+)?)([A-Za-z_][\w.-]*)(\s*=\s*)(.*)$/.exec(lines[index]);
    if (match && Object.hasOwn(values, match[2]) && !done.has(match[2])) { lines[index] = `${match[1]}${match[2]}${match[3]}${quoted(String(values[match[2]]))}`; done.add(match[2]); }
  }
  const added = Object.entries(values).filter(([key]) => !done.has(key)).map(([key, value]) => `${key}=${quoted(String(value))}`);
  let text = lines.join('\n');
  if (added.length) text = `${text}${text && !text.endsWith('\n') ? '\n' : ''}${added.join('\n')}\n`;
  return text;
}
