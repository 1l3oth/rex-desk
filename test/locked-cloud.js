// Makes a locked cloud copy for the tests. The app itself only reads one (src/cloud-lock.js).
import { createCipheriv, randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { LOCK_METHOD, NONCE, UPDATE_FIRST, cloudKey, placeOf } from '../src/cloud-lock.js';

export function sealEntry(key, table, workspace, row, text) {
  const nonce = randomBytes(NONCE), cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(placeOf(table, workspace, row));
  const data = Buffer.concat([cipher.update(deflateRawSync(Buffer.from(text))), cipher.final()]);
  return Buffer.concat([Buffer.from([LOCK_METHOD]), nonce, cipher.getAuthTag(), data]);
}

const LOCKED = 'EXISTS (SELECT 1 FROM rex_workspaces WHERE lock IS NOT NULL AND (workspace=NEW.workspace OR NEW.workspace IS NULL))';
const refuse = `BEGIN SELECT RAISE(ABORT,'${UPDATE_FIRST}'); END`;
// The two columns, and what refuses an entry that is not locked.
export const COLUMNS = ["ALTER TABLE rex_records ADD COLUMN v TEXT NOT NULL DEFAULT ''", 'ALTER TABLE rex_workspaces ADD COLUMN lock INTEGER'];
export const GUARDS = [
  ...['rex_records', 'rex_shared', 'rex_chat', 'rex_events'].flatMap(table => ['INSERT', 'UPDATE OF value'].map(when =>
    `CREATE TRIGGER IF NOT EXISTS ${table}_locked_${when.slice(0, 6).toLowerCase()} BEFORE ${when} ON ${table} WHEN typeof(NEW.value)<>'blob' AND ${LOCKED} ${refuse}`)),
  `CREATE TRIGGER IF NOT EXISTS rex_presence_locked BEFORE INSERT ON rex_presence WHEN typeof(NEW.agents)<>'blob' AND ${LOCKED} ${refuse}`,
  `CREATE TRIGGER IF NOT EXISTS rex_workspaces_locked BEFORE INSERT ON rex_workspaces WHEN NEW.lock IS NULL AND ${LOCKED} ${refuse}`,
];

export function lockCopy(remote, store, { method = LOCK_METHOD, guards = true } = {}) {
  const workspace = store.cloud.workspace, key = cloudKey(store.key);
  remote.exec('BEGIN');
  for (const sql of COLUMNS) remote.exec(sql);
  for (const row of remote.prepare('SELECT kind,id,value FROM rex_records WHERE workspace=?').all(workspace)) {
    const v = JSON.parse(row.value)?._v || '';
    remote.prepare('UPDATE rex_records SET value=?,v=? WHERE workspace=? AND kind=? AND id=?').run(sealEntry(key, 'rex_records', workspace, { ...row, v }, row.value), v, workspace, row.kind, row.id);
  }
  for (const [table, id] of [['rex_shared', 'kind,id'], ['rex_chat', 'uid'], ['rex_events', 'sequence']]) for (const row of remote.prepare(`SELECT * FROM ${table} WHERE workspace=?`).all(workspace)) {
    const names = id.split(',');
    remote.prepare(`UPDATE ${table} SET value=? WHERE workspace=? AND ${names.map(name => `${name}=?`).join(' AND ')}`).run(sealEntry(key, table, workspace, row, row.value || ''), workspace, ...names.map(name => row[name]));
  }
  remote.prepare('DELETE FROM rex_presence WHERE workspace=?').run(workspace);
  remote.prepare('UPDATE rex_workspaces SET lock=? WHERE workspace=?').run(method, workspace);
  if (guards) for (const sql of GUARDS) remote.exec(sql);
  remote.exec('COMMIT');
}

// What a computer that can write a locked copy sends for a changed record, a removed one, a chat message and its presence.
export function writeLocked(remote, store, kind, id, value, { deleted = false, v = value?._v || store.stamp(), node = store.nodeId, shared = true } = {}) {
  const workspace = store.cloud.workspace, key = cloudKey(store.key), text = deleted ? '' : JSON.stringify(value);
  if (deleted) remote.prepare('DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?').run(workspace, kind, id);
  else remote.prepare('INSERT INTO rex_records(workspace,kind,id,value,v) VALUES(?,?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value,v=excluded.v WHERE excluded.v>=rex_records.v').run(workspace, kind, id, sealEntry(key, 'rex_records', workspace, { kind, id, v }, text), v);
  if (shared) remote.prepare('INSERT INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES(?,?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value,deleted=excluded.deleted,v=excluded.v,node=excluded.node,workspace=excluded.workspace WHERE excluded.v>rex_shared.v')
    .run(kind, id, sealEntry(key, 'rex_shared', workspace, { kind, id, v, deleted }, text), deleted ? 1 : 0, v, node, workspace);
}
export function sayLocked(remote, store, row, text) {
  const workspace = store.cloud.workspace, full = { node: store.nodeId, v: store.stamp(), kind: 'human-message', visible: 1, created_at: new Date().toISOString(), deleted: 0, ...row };
  remote.prepare('INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace,uid) DO UPDATE SET value=excluded.value,v=excluded.v,deleted=excluded.deleted')
    .run(workspace, full.uid, full.run_id, full.kind, full.visible, sealEntry(cloudKey(store.key), 'rex_chat', workspace, full, text), full.created_at, full.v, full.node, full.deleted);
}
export function presenceLocked(remote, store, name, agents) {
  const workspace = store.cloud.workspace, node = store.nodeId;
  remote.prepare('INSERT INTO rex_presence(node,name,at,agents,workspace) VALUES(?,?,?,?,?) ON CONFLICT(node) DO UPDATE SET at=excluded.at,agents=excluded.agents').run(node, '', Date.now(), sealEntry(cloudKey(store.key), 'rex_presence', workspace, { node }, JSON.stringify({ name, agents })), workspace);
}
