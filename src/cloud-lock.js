// What an entry of a locked cloud copy looks like, and how it is opened. This version only reads one.
import { createDecipheriv, hkdfSync } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export const LOCK_METHOD = 1;
// The cloud answers this when something not locked is sent to a locked copy.
export const UPDATE_FIRST = 'Update Rex Desk to use your cloud copy';
export const refusedAsOpen = error => String(error?.message || error).includes(UPDATE_FIRST);

export const NONCE = 12, TAG = 16;
export const cloudKey = deskKey => Buffer.from(hkdfSync('sha256', deskKey, '', 'rexdesk-cloud-copy-1', 32));

const text = value => String(value ?? '');
// The columns that say what an entry is, for each table. All of them are sealed in with it.
const COLUMNS = {
  rex_records: row => [text(row.kind), text(row.id), text(row.v)],
  rex_shared: row => [text(row.kind), text(row.id), text(row.v), Number(row.deleted) ? 1 : 0],
  // A removed message keeps only its name, its chat and its version.
  rex_chat: row => (Number(row.deleted) ? [text(row.uid), text(row.v), text(row.run_id), 1] : [text(row.uid), text(row.v), text(row.run_id), 0, text(row.kind), Number(row.visible) ? 1 : 0, text(row.created_at)]),
  rex_events: row => [Number(row.sequence), text(row.run_id), text(row.kind), Number(row.visible) ? 1 : 0, text(row.created_at)],
  rex_presence: row => [text(row.node)],
};
export const placeOf = (table, workspace, row) => Buffer.from(JSON.stringify(['rexdesk-cloud-entry', LOCK_METHOD, table, workspace, ...COLUMNS[table](row)]));

export const isBytes = value => value instanceof ArrayBuffer || ArrayBuffer.isView(value);
const bytesOf = value => (value instanceof ArrayBuffer ? Buffer.from(value) : Buffer.from(value.buffer, value.byteOffset, value.byteLength));

// The text of an entry, or null when it is not one of this desk, not at its place, changed, or not locked at all.
export function openEntry(key, table, workspace, row, value = row.value) {
  if (!isBytes(value)) return null;
  const bytes = bytesOf(value); if (bytes.length < 1 + NONCE + TAG || bytes[0] !== LOCK_METHOD) return null;
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(1, 1 + NONCE), { authTagLength: TAG });
    cipher.setAAD(placeOf(table, workspace, row)); cipher.setAuthTag(bytes.subarray(1 + NONCE, 1 + NONCE + TAG));
    return inflateRawSync(Buffer.concat([cipher.update(bytes.subarray(1 + NONCE + TAG)), cipher.final()])).toString('utf8');
  } catch { return null; }
}
