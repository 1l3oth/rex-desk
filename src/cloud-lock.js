// What an entry of a locked cloud copy looks like, how it is made and how it is opened.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

export const LOCK_METHOD = 1;
// In rex_workspaces.lock while the copy is being locked: every other computer waits and looks again.
export const BEING_LOCKED = 99;
// The entry that says how the copy is locked and since when. Only the key makes one, so it counts, and the number in rex_workspaces is a hint.
export const LOCK_KIND = 'cloud-lock', LOCK_ID = 'main';
// The cloud answers this when something not locked is sent to a locked copy.
export const UPDATE_FIRST = 'Update Rex Desk to use your cloud copy';
export const refusedAsOpen = error => String(error?.message || error).includes(UPDATE_FIRST);

export const NONCE = 12, TAG = 16;
const text = value => String(value ?? '');
// Both come from the copy key (src/cloud-key.js), which is made from nothing: whoever has the desk key alone opens no entry.
export const cloudKey = copyKey => Buffer.from(hkdfSync('sha256', copyKey, '', 'rexdesk-cloud-copy-1', 32));
export const idKey = copyKey => Buffer.from(hkdfSync('sha256', copyKey, '', 'rexdesk-cloud-ids-1', 32));
// The name of a record in the id column. The real id is locked inside, with the text.
export const cloudId = (key, kind, id) => createHmac('sha256', key).update(JSON.stringify([text(kind), text(id)])).digest('base64url');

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

// An entry, for one place: moved to another one it does not open.
export function sealEntry(key, table, workspace, row, value) {
  const nonce = randomBytes(NONCE), cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG }); cipher.setAAD(placeOf(table, workspace, row));
  const data = Buffer.concat([cipher.update(deflateRawSync(Buffer.from(value))), cipher.final()]); return Buffer.concat([Buffer.from([LOCK_METHOD]), nonce, cipher.getAuthTag(), data]);
}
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
// A record: its real id in the first line, then its text. The id has to be the one of the column.
export const withId = (id, value) => `${JSON.stringify(String(id))}\n${value}`;
// row has the real id; the entry is made for the name that stands in the id column.
export const sealRecord = (keys, table, workspace, row, value) => sealEntry(keys.entry, table, workspace, { ...row, id: cloudId(keys.id, row.kind, row.id) }, withId(row.id, value));
export function openRecord(keys, table, workspace, row) {
  const opened = openEntry(keys.entry, table, workspace, row); if (opened === null) return null;
  const end = opened.indexOf('\n'); let id; try { id = JSON.parse(opened.slice(0, end)); } catch { return null; }
  return typeof id === 'string' && cloudId(keys.id, row.kind, id) === row.id ? { id, value: opened.slice(end + 1) } : null;
}
