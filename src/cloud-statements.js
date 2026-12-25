// Every statement that changes an entry of the cloud copy: as it goes to an open copy, and what goes to a locked one in its place.
// A change waits on this computer in its open form (src/upload-queue.js). It is locked only when it is sent, so a line an older version left goes up locked too.
import { shared as isShared } from './store.js';
import { NONCE, cloudId, isBytes, sealEntry, sealRecord } from './cloud-lock.js';

// The newer stamp stays, whichever computer sends its copy and in whatever order they arrive.
const stampIn = side => `CASE WHEN json_valid(${side}) THEN json_extract(${side},'$._v') END`;
const sharedUp = count => `INSERT INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES${Array(count).fill('(?,?,?,?,?,?,?)').join(',')} ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value,deleted=excluded.deleted,v=excluded.v,node=excluded.node,workspace=excluded.workspace WHERE excluded.v > rex_shared.v`;
const marks = list => list.map(() => '?').join(',');

export const SHARED_UP = sharedUp(1);
export const DROP_RECORD = 'DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=?';
export const open = {
  shared: sharedUp,
  newer: `INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value WHERE ${stampIn('excluded.value')} IS NULL OR ${stampIn('rex_records.value')} IS NULL OR ${stampIn('excluded.value')}>=${stampIn('rex_records.value')}`,
  add: 'INSERT OR IGNORE INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?)',
  record: 'INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET value=excluded.value',
  dropRecords: ids => `DELETE FROM rex_records WHERE workspace=? AND kind=? AND id IN (${marks(ids)})`,
  dropShared: 'DELETE FROM rex_shared WHERE (workspace=? OR workspace IS NULL) AND kind=? AND id=?',
  takeRecord: `DELETE FROM rex_records WHERE workspace=? AND kind=? AND id=? AND COALESCE(${stampIn('value')},'')<=?`,
  takeShared: 'DELETE FROM rex_shared WHERE (workspace=? OR workspace IS NULL) AND kind=? AND id=? AND deleted=0 AND v<=?',
  chat: 'INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,0) ON CONFLICT(workspace,uid) DO UPDATE SET run_id=excluded.run_id,kind=excluded.kind,visible=excluded.visible,value=excluded.value,created_at=excluded.created_at,v=excluded.v,node=excluded.node,deleted=0',
  chatGone: 'INSERT INTO rex_chat(workspace,uid,run_id,v,node,deleted) VALUES(?,?,?,?,?,1) ON CONFLICT(workspace,uid) DO UPDATE SET deleted=1,v=excluded.v,value=NULL',
  event: 'INSERT INTO rex_events(workspace,sequence,run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,sequence) DO UPDATE SET run_id=excluded.run_id,kind=excluded.kind,visible=excluded.visible,value=excluded.value,created_at=excluded.created_at',
  dropEvent: 'DELETE FROM rex_events WHERE workspace=? AND sequence=?',
  // Only the words of one agent leave the babysitters: their settings in the cloud can be newer than the ones here.
  unheard: "UPDATE rex_records SET value=json_set(value,'$.open',json((SELECT json_group_array(json(e.value)) FROM json_each(rex_records.value,'$.open') e WHERE json_extract(e.value,'$.agent') IS NOT ?))) WHERE workspace=? AND kind='babysit' AND json_array_length(value,'$.open')>0",
};

// A locked copy lets an entry go only after it was marked for it. An older version does not know that, so it can remove nothing there.
const GONE = '-', MARKED_IN = { rex_records: 'v', rex_shared: 'v', rex_chat: 'v', rex_events: 'kind' };
// What tells one entry from another without reading it: its first bytes, which hold the number made fresh for each.
const HEAD = 1 + NONCE;
export const headOf = value => (value == null ? null : isBytes(value) ? Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).subarray(0, HEAD) : [...String(value)].slice(0, HEAD).join(''));
// The rows of an INSERT, by the names of its columns, or null when it is not one.
function rowsOf(sql, args) {
  const [, table, names, values] = /^INSERT (?:OR IGNORE )?INTO (rex_\w+)\(([\w,]+)\) VALUES((?:\([?,\d]+\),?)+)/.exec(sql) || []; if (!table) return null;
  const columns = names.split(','); let at = 0;
  return { table, rows: values.match(/\([^)]*\)/g).map(one => Object.fromEntries(one.slice(1, -1).split(',').map((mark, n) => [columns[n], mark === '?' ? args[at++] : Number(mark)]))) };
}

export class LockedWriter {
  // here(kind, id): the text of a record as this computer has it now, '' when it is not to be in the cloud, null when it is gone. unread(table, kind, id): an entry up there that did not open, as { v, head }.
  // sitters(agent): the babysitters up there that hold words of this agent, without them.
  // made(kind, id): the version a change made here was given, for a kind without a stamp of its own.
  // gone(kind, id, v): told the version a removal goes up with, so the same record made again later is newer than that.
  constructor({ store, workspace, keys, here, unread = () => null, sitters = async () => [], made = () => '', gone = () => {} }) { Object.assign(this, { store, workspace, keys, here, unread, sitters, made, gone }); }
  versionOf(kind, id, text) { return JSON.parse(text)?._v || this.made(kind, id) || this.store.stamp(); }
  name(kind, id) { return cloudId(this.keys.id, kind, id); }
  // An entry that does not open is written over by the next change of the same record, but only while it is still that one.
  over(table, kind, id) { const bad = this.unread(table, kind, id); return bad ? { sql: ` OR (${table}.v=? AND substr(${table}.value,1,${HEAD}) IS ?)`, args: [bad.v, bad.head] } : { sql: '', args: [] }; }
  // rows: { kind, id, v, text, deleted }. once: a removal that is known up there already, with nothing left to remove, is not written again.
  shared(rows, { once = false } = {}) {
    const known = `${sharedUp(1)}${once ? ' AND (rex_shared.deleted=0 OR EXISTS (SELECT 1 FROM rex_records r WHERE r.workspace=excluded.workspace AND r.kind=excluded.kind AND r.id=excluded.id))' : ''}`, plain = [], out = [];
    for (const row of rows) {
      const id = this.name(row.kind, row.id), deleted = row.deleted ? 1 : 0, over = this.over('rex_shared', row.kind, id);
      const args = [row.kind, id, sealRecord(this.keys, 'rex_shared', this.workspace, { ...row, deleted }, deleted ? '' : row.text), deleted, row.v, this.store.nodeId, this.workspace];
      if (over.sql) out.push({ sql: `${known}${over.sql}`, args: [...args, ...over.args] }); else plain.push(args);
    }
    if (plain.length) out.unshift({ sql: known.replace('VALUES(?,?,?,?,?,?,?)', `VALUES${plain.map(() => '(?,?,?,?,?,?,?)').join(',')}`), args: plain.flat() });
    return out;
  }
  // A record that was removed later than this stays away.
  // unless: the removals up there that keep it away, from this version on. '' is any of them, null none.
  record(kind, id, text, v, { add = false, unless = isShared(kind, id) ? v : null } = {}) {
    const name = this.name(kind, id), over = this.over('rex_records', kind, name), sent = [this.workspace, kind, name, sealRecord(this.keys, 'rex_records', this.workspace, { kind, id, v }, text), v];
    const removed = unless !== null ? { sql: 'NOT EXISTS (SELECT 1 FROM rex_shared WHERE kind=? AND id=? AND deleted=1 AND v>=?)', args: [kind, name, unless] } : { sql: 'true', args: [] };
    const change = add && !over.sql ? 'DO NOTHING' : `DO UPDATE SET value=excluded.value,v=excluded.v WHERE ${add ? 'false' : 'excluded.v>=rex_records.v'}${over.sql}`;
    return { sql: `INSERT INTO rex_records(workspace,kind,id,value,v) SELECT ?,?,?,?,? WHERE ${removed.sql} ON CONFLICT(workspace,kind,id) ${change}`, args: [...sent, ...removed.args, ...over.args] };
  }
  // Marked and deleted in the same batch. name: how the entries are found, when: which of them go.
  away(table, name, nameArgs, when = '', whenArgs = []) {
    const mark = MARKED_IN[table];
    return [{ sql: `UPDATE ${table} SET ${mark}='${GONE}',value=x'' WHERE ${name}${when}`, args: [...nameArgs, ...whenArgs] }, { sql: `DELETE FROM ${table} WHERE ${name} AND ${mark}='${GONE}'`, args: nameArgs }];
  }
  recordAway(kind, id, v = null) {
    const name = this.name(kind, id), over = this.over('rex_records', kind, name);
    return this.away('rex_records', 'workspace=? AND kind=? AND id=?', [this.workspace, kind, name], v === null ? '' : ` AND (v<=?${over.sql})`, v === null ? [] : [v, ...over.args]);
  }
  // Those of a shared kind go where the removal stands up there, so a copy that was made again meanwhile stays.
  removedAway(kind, ids) {
    const names = ids.map(id => this.name(kind, id)), bad = names.flatMap(name => { const over = this.over('rex_records', kind, name); return over.sql ? [{ sql: over.sql.replace(' OR (', ' OR (rex_records.id=? AND '), args: [name, ...over.args] }] : []; });
    return this.away('rex_records', `workspace=? AND kind=? AND id IN (${marks(ids)})`, [this.workspace, kind, ...names],
      ` AND (EXISTS (SELECT 1 FROM rex_shared s WHERE s.kind=rex_records.kind AND s.id=rex_records.id AND s.deleted=1 AND s.v>=rex_records.v)${bad.map(one => one.sql).join('')})`, bad.flatMap(one => one.args));
  }
  // The same record or removal (text null) once more, with the version it has here. known: false when that version was only made now: then it goes only where there is nothing.
  onceMore(kind, id, text, v, { known = true } = {}) {
    if (text === null) return [...this.shared([{ kind, id, v, deleted: true }]), ...this.recordAway(kind, id, v)];
    return isShared(kind, id) ? [...this.shared([{ kind, id, text, v }]), this.record(kind, id, text, v)] : [this.record(kind, id, text, v, { add: !known, unless: known ? v : '' })];
  }
  // A removal is always two things: the locked entry that says so, for every kind, and the record itself out of the copy.
  removal(kind, ids) {
    const both = ids.filter(id => !isShared(kind, id)); // For a shared one that entry waits in a line of its own.
    return [...(both.length ? this.shared(both.map(id => { const v = this.store.stamp(); this.gone(kind, id, v); return { kind, id, v, deleted: true }; }), { once: true }) : []), ...this.removedAway(kind, ids)];
  }

  // What goes up for one waiting line, made from what this computer has now: { statements, said }. said: what the other computers can be told straight away.
  // Null for a line this version does not know: that one never goes up.
  write({ sql, args: given }) {
    const args = Array.isArray(given) ? given : JSON.parse(given), said = { records: [], rows: [] }, nothing = { statements: [], said };
    const insert = rowsOf(sql, args);
    if (insert?.table === 'rex_shared') return this.writeShared(insert.rows, said);
    if (insert?.table === 'rex_records') {
      const [{ kind, id }] = insert.rows, text = this.here(kind, id); if (text === '') return nothing;
      return { statements: text === null ? this.removal(kind, [id]) : [this.record(kind, id, text, this.versionOf(kind, id, text), { add: /^INSERT OR IGNORE/.test(sql) })], said };
    }
    if (insert?.table === 'rex_chat') return this.writeChat(insert.rows[0], said);
    if (insert?.table === 'rex_events') {
      const [row] = insert.rows, value = sealEntry(this.keys.entry, 'rex_events', this.workspace, row, row.value ?? '');
      return { statements: [{ sql: open.event, args: [this.workspace, Number(row.sequence), row.run_id, row.kind, row.visible, value, row.created_at] }], said };
    }
    if (sql === DROP_RECORD) {
      const [, kind, id] = args, text = this.here(kind, id);
      // Still here but out of the cloud: no removal. Back again meanwhile: as it is now.
      if (text === '') return { statements: this.recordAway(kind, id), said };
      return { statements: text === null ? this.removal(kind, [id]) : [this.record(kind, id, text, this.versionOf(kind, id, text))], said };
    }
    if (/^DELETE FROM rex_records WHERE workspace=\? AND kind=\? AND id IN \([?,]+\)$/.test(sql)) return { statements: this.removal(args[1], args.slice(2)), said };
    if (sql === open.takeRecord) { const [, kind, id, v] = args; return { statements: this.recordAway(kind, id, isShared(kind, id) ? v : null), said }; }
    if (sql === open.dropShared || sql === open.takeShared) {
      const [, kind, id, v] = args, name = '(workspace=? OR workspace IS NULL) AND kind=? AND id=?';
      return { statements: this.away('rex_shared', name, [this.workspace, kind, this.name(kind, id)], ...(sql === open.takeShared ? [' AND deleted=0 AND v<=?', [v]] : [])), said };
    }
    if (sql === open.dropEvent) return { statements: this.away('rex_events', 'workspace=? AND sequence=?', [this.workspace, Number(args[1])]), said };
    if (sql === open.unheard) return this.withoutWords(args[0], said);
    return null;
  }
  // Nothing can be changed inside a locked entry: it is read, and written again without those words while it is still the same one.
  async withoutWords(agent, said) {
    const rows = await this.sitters(agent), v = rows.length ? this.store.stamp() : '';
    return { statements: rows.map(({ id, text, read }) => ({ sql: "UPDATE rex_records SET value=?,v=? WHERE workspace=? AND kind='babysit' AND id=? AND v=?", args: [sealRecord(this.keys, 'rex_records', this.workspace, { kind: 'babysit', id, v }, text), v, this.workspace, this.name('babysit', id), read] })), said };
  }
  writeShared(rows, said) {
    const up = [];
    for (const { kind, id, deleted, v } of rows) {
      const text = this.here(kind, id); if (text === '') continue;
      if (text === null) up.push({ kind, id, v: String(v), deleted: true });
      else if (isShared(kind, id)) up.push({ kind, id, v: String(JSON.parse(text)?._v || v), text });
      else if (Number(deleted)) up.push({ kind, id, v: String(v), deleted: true });
    }
    for (const row of up) said.records.push({ kind: row.kind, id: row.id, value: row.deleted ? null : JSON.parse(row.text), deleted: Boolean(row.deleted), v: row.v });
    if (!up.length) return { statements: [], said };
    const gone = Map.groupBy(up.filter(row => row.deleted), row => row.kind);
    return { statements: [...this.shared(up), ...[...gone].flatMap(([kind, list]) => this.removedAway(kind, list.map(row => row.id)))], said };
  }
  // Every column that is sealed in is written again with the entry.
  writeChat(row, said) {
    const deleted = Number(row.deleted) ? 1 : 0, full = { kind: null, visible: null, created_at: null, ...row, deleted }, over = this.over('rex_chat', '', row.uid);
    said.rows.push({ uid: row.uid, run_id: row.run_id, kind: full.kind, visible: full.visible, value: deleted ? null : row.value, created_at: full.created_at, v: row.v, deleted });
    const set = ['run_id', 'value', 'v', 'node', 'deleted', ...(deleted ? [] : ['kind', 'visible', 'created_at'])].map(name => `${name}=excluded.${name}`).join(',');
    return { statements: [{ sql: `INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace,uid) DO UPDATE SET ${set} WHERE excluded.v>=rex_chat.v${over.sql}`,
      args: [this.workspace, row.uid, row.run_id, full.kind, full.visible, sealEntry(this.keys.entry, 'rex_chat', this.workspace, full, deleted ? '' : row.value ?? ''), full.created_at, row.v, row.node ?? this.store.nodeId, deleted, ...over.args] }], said };
  }
  // One stretch of a clean-up that goes through a whole table. Null for a table that is not locked.
  sweep(table, where, args, from, to) {
    const mark = MARKED_IN[table]; if (!mark) return null;
    return [{ sql: `UPDATE ${table} NOT INDEXED SET ${mark}='${GONE}',value=x'' WHERE rowid>? AND rowid<=? AND (${where})`, args: [from, to, ...args] },
      { sql: `DELETE FROM ${table} NOT INDEXED WHERE rowid>? AND rowid<=? AND (workspace=? OR workspace IS NULL) AND ${mark}='${GONE}'`, args: [from, to, this.workspace] }];
  }
}
