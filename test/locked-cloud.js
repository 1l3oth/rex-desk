// Makes a locked cloud copy for the tests, by itself and not with the app's own code (src/cloud-lock.js), so the two check each other.
import os from 'node:os';
import { createCipheriv, randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { LOCK_ID, LOCK_KIND, LOCK_METHOD, NONCE, UPDATE_FIRST, cloudId, cloudKey, idKey, placeOf, withId } from '../src/cloud-lock.js';

// The key of the copy the test desks have.
export const COPY = Buffer.alloc(32, 5);
const copyKeyOf = store => store.copyKey || COPY;
export function sealEntry(key, table, workspace, row, text) {
  const nonce = randomBytes(NONCE), cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(placeOf(table, workspace, row));
  const data = Buffer.concat([cipher.update(deflateRawSync(Buffer.from(text))), cipher.final()]);
  return Buffer.concat([Buffer.from([LOCK_METHOD]), nonce, cipher.getAuthTag(), data]);
}
export const nameUpThere = (store, kind, id) => cloudId(idKey(copyKeyOf(store)), kind, id);
// A record or a shared one: what stands in its id column, and the entry with the real id inside.
export function sealRecord(store, table, row, text) {
  const id = nameUpThere(store, row.kind, row.id);
  return { id, value: sealEntry(cloudKey(copyKeyOf(store)), table, store.cloud.workspace, { ...row, id }, withId(row.id, text)) };
}

// One locked desk is enough: the copy is for that one, and nothing open goes in, of whichever desk.
const locked = 'EXISTS (SELECT 1 FROM rex_workspaces WHERE lock IS NOT NULL)';
const refuse = `BEGIN SELECT RAISE(ABORT,'${UPDATE_FIRST}'); END`;
// The two columns, and what refuses an entry that is not locked, and the removal of one that was not marked for it first.
export const COLUMNS = ["ALTER TABLE rex_records ADD COLUMN v TEXT NOT NULL DEFAULT ''", 'ALTER TABLE rex_workspaces ADD COLUMN lock INTEGER'];
export const GONE = '-', MARKED_IN = { rex_records: 'v', rex_shared: 'v', rex_chat: 'v', rex_events: 'kind' };
export const GUARDS = [
  ...Object.entries(MARKED_IN).flatMap(([table, column]) => [
    ...['INSERT', 'UPDATE'].map(when => `CREATE TRIGGER IF NOT EXISTS ${table}_locked_${when.toLowerCase()} BEFORE ${when} ON ${table} WHEN typeof(NEW.value)<>'blob' AND ${locked} ${refuse}`),
    `CREATE TRIGGER IF NOT EXISTS ${table}_locked_delete BEFORE DELETE ON ${table} WHEN OLD.${column} IS NOT '${GONE}' AND ${locked} ${refuse}`]),
  `CREATE TRIGGER IF NOT EXISTS rex_presence_locked BEFORE INSERT ON rex_presence WHEN typeof(NEW.agents)<>'blob' AND ${locked} ${refuse}`,
  `CREATE TRIGGER IF NOT EXISTS rex_workspaces_locked BEFORE INSERT ON rex_workspaces WHEN (NEW.lock IS NULL AND ${locked}) OR EXISTS (SELECT 1 FROM rex_workspaces WHERE lock IS NOT NULL AND workspace<>NEW.workspace) ${refuse}`,
];
// Removes entries of a locked copy: marked first, then deleted, in one transaction.
export function deleteLocked(remote, table, where, args) {
  const own = !remote.isTransaction; if (own) remote.exec('BEGIN');
  remote.prepare(`UPDATE ${table} SET ${MARKED_IN[table]}='${GONE}' WHERE ${where}`).run(...args); remote.prepare(`DELETE FROM ${table} WHERE ${MARKED_IN[table]}='${GONE}'`).run();
  if (own) remote.exec('COMMIT');
}

// hint: the number in rex_workspaces, when it is to say something else than the locked entry.
export function lockCopy(remote, store, { method = LOCK_METHOD, hint = method, guards = true, recovery } = {}) {
  const workspace = store.cloud.workspace, key = cloudKey(copyKeyOf(store));
  remote.exec('BEGIN');
  for (const sql of COLUMNS) remote.exec(sql);
  for (const row of remote.prepare('SELECT kind,id,value FROM rex_records WHERE workspace=?').all(workspace)) {
    const v = JSON.parse(row.value)?._v || '', sealed = sealRecord(store, 'rex_records', { ...row, v }, row.value);
    remote.prepare('UPDATE rex_records SET id=?,value=?,v=? WHERE workspace=? AND kind=? AND id=?').run(sealed.id, sealed.value, v, workspace, row.kind, row.id);
  }
  for (const row of remote.prepare('SELECT * FROM rex_shared WHERE workspace=?').all(workspace)) {
    const sealed = sealRecord(store, 'rex_shared', row, row.value || ''); remote.prepare('UPDATE rex_shared SET id=?,value=? WHERE kind=? AND id=?').run(sealed.id, sealed.value, row.kind, row.id);
  }
  for (const [table, name] of [['rex_chat', 'uid'], ['rex_events', 'sequence']]) for (const row of remote.prepare(`SELECT * FROM ${table} WHERE workspace=?`).all(workspace))
    remote.prepare(`UPDATE ${table} SET value=? WHERE workspace=? AND ${name}=?`).run(sealEntry(key, table, workspace, row, row.value || ''), workspace, row[name]);
  for (const row of remote.prepare('SELECT kind,number,id FROM rex_numbers WHERE workspace=?').all(workspace)) remote.prepare('UPDATE rex_numbers SET id=? WHERE workspace=? AND kind=? AND number=?').run(nameUpThere(store, row.kind, row.id), workspace, row.kind, row.number);
  remote.prepare('DELETE FROM rex_presence WHERE workspace=?').run(workspace);
  const v = store.stamp?.() || '0', mark = sealRecord(store, 'rex_records', { kind: LOCK_KIND, id: LOCK_ID, v }, JSON.stringify({ method, at: new Date().toISOString(), recovery }));
  remote.prepare('INSERT INTO rex_records(workspace,kind,id,value,v) VALUES(?,?,?,?,?)').run(workspace, LOCK_KIND, mark.id, mark.value, v);
  remote.prepare('UPDATE rex_workspaces SET lock=? WHERE workspace=?').run(hint, workspace);
  if (recovery) remote.prepare('UPDATE rex_workspaces SET kdf=?,sealed_key=? WHERE workspace=?').run(JSON.stringify({ name: 'recovery-1', n: recovery.n }), recovery.lock, workspace);
  if (guards) for (const sql of GUARDS) remote.exec(sql);
  remote.exec('COMMIT');
}

// What a computer that can write a locked copy sends for a changed record, a removed one, a chat message and its presence.
export function writeLocked(remote, store, kind, id, value, { deleted = false, v = value?._v || store.stamp(), node = store.nodeId, shared = true } = {}) {
  const workspace = store.cloud.workspace, text = deleted ? '' : JSON.stringify(value), record = sealRecord(store, 'rex_records', { kind, id, v }, text);
  if (deleted) deleteLocked(remote, 'rex_records', 'workspace=? AND kind=? AND id=?', [workspace, kind, record.id]);
  else remote.prepare('INSERT INTO rex_records(workspace,kind,id,value,v) VALUES(?,?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value,v=excluded.v WHERE excluded.v>=rex_records.v').run(workspace, kind, record.id, record.value, v);
  if (!shared) return;
  const sent = sealRecord(store, 'rex_shared', { kind, id, v, deleted }, text);
  remote.prepare('INSERT INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES(?,?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value,deleted=excluded.deleted,v=excluded.v,node=excluded.node,workspace=excluded.workspace WHERE excluded.v>rex_shared.v')
    .run(kind, sent.id, sent.value, deleted ? 1 : 0, v, node, workspace);
}
// Every column that is sealed in is written again with the entry.
export function sayLocked(remote, store, row, text) {
  const workspace = store.cloud.workspace, full = { node: store.nodeId, v: store.stamp(), kind: 'human-message', visible: 1, created_at: new Date().toISOString(), deleted: 0, ...row };
  remote.prepare(`INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace,uid) DO UPDATE SET
    run_id=excluded.run_id,kind=excluded.kind,visible=excluded.visible,value=excluded.value,created_at=excluded.created_at,v=excluded.v,node=excluded.node,deleted=excluded.deleted WHERE excluded.v>=rex_chat.v`)
    .run(workspace, full.uid, full.run_id, full.kind, full.visible, sealEntry(cloudKey(copyKeyOf(store)), 'rex_chat', workspace, full, text), full.created_at, full.v, full.node, full.deleted);
}
export function presenceLocked(remote, store, name, agents, host = os.hostname()) {
  const workspace = store.cloud.workspace, node = store.nodeId;
  remote.prepare('INSERT INTO rex_presence(node,name,at,agents,workspace) VALUES(?,?,?,?,?) ON CONFLICT(node) DO UPDATE SET name=excluded.name,at=excluded.at,agents=excluded.agents,host=NULL,workspace=excluded.workspace').run(node, '', Date.now(), sealEntry(cloudKey(copyKeyOf(store)), 'rex_presence', workspace, { node }, JSON.stringify({ name, host, agents })), workspace);
}
