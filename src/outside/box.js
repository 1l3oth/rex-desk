// The locked call and the locked answer of "Connect any AI". The same file for the server and the app: it only uses WebCrypto.
// A call or an answer = 2 bytes length of the head, the head (JSON, readable, needed to find the way), 12 random bytes, the locked text.
// The key is made from the secret of the connection, which only the caller brings along, and the number of this one call.
// down = from the server to the computer, up = back. The head is sealed in: change one letter of it and the box does not open.
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
export const HEAD_MAX = 1024, BOX_MAX = 256 * 1024;

async function keyOf(secret, id, way) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32 || !/^cl_[0-9a-f]{32}$/.test(id) || (way !== 'down' && way !== 'up')) throw new Error('bad box');
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(id), info: enc.encode(`rexdesk ai 1 ${way}`) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// number is only given by the test samples; everybody else lets it be random.
export async function lock(secret, way, head, body, number = crypto.getRandomValues(new Uint8Array(12))) {
  const top = enc.encode(JSON.stringify(head)), text = enc.encode(JSON.stringify(body));
  if (top.length > HEAD_MAX || text.length > BOX_MAX) throw new Error('too big');
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: number, additionalData: top }, await keyOf(secret, head.id, way), text));
  const out = new Uint8Array(2 + top.length + 12 + locked.length);
  out[0] = top.length >> 8; out[1] = top.length & 255; out.set(top, 2); out.set(number, 2 + top.length); out.set(locked, 14 + top.length);
  return out;
}

// Only the head, to find the connection. Nothing in it is proven until open() has said yes.
export function headOf(bytes) {
  const size = bytes.length > 2 ? (bytes[0] << 8) | bytes[1] : 0;
  if (!size || size > HEAD_MAX || bytes.length < size + 30 || bytes.length > HEAD_MAX + BOX_MAX + 30) return null;
  try { const head = JSON.parse(dec.decode(bytes.subarray(2, 2 + size))); return head && typeof head === 'object' && !Array.isArray(head) ? head : null; } catch { return null; }
}

// want: { id, cn } of the call the opener waits for. Two calls of one connection share the secret, so without it the answer of the other call would open too.
export async function open(secret, way, bytes, want = null) {
  const head = headOf(bytes); if (!head || (want && (head.id !== want.id || head.cn !== want.cn))) return null;
  const size = (bytes[0] << 8) | bytes[1], top = bytes.subarray(2, 2 + size), number = bytes.subarray(2 + size, 14 + size);
  try {
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: number, additionalData: top }, await keyOf(secret, head.id, way), bytes.subarray(14 + size));
    return { head, body: JSON.parse(dec.decode(text)) };
  } catch { return null; }
}
