// A pretend account service with its cloud databases, for the tests of locking the cloud copy. Its rules for a try are the ones of the real one:
// every end of a try begins with one change of the row, only where it is still what was read before.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { Peers } from '../src/peers.js';
import { printOf } from '../src/cloud-key.js';
import { temporary } from './helpers.js';
import { KEY, WORKSPACE, auth } from './locked-desk.js';

const refuse = (code, status = 409, more = {}) => Object.assign(new Error(`The account said ${code}.`), { status, code, ...more });
const HELD = ['rex_records', 'rex_shared', 'rex_chat', 'rex_events', 'rex_numbers', 'rex_files'];
const FROZEN = [...HELD.flatMap(table => ['insert', 'update', 'delete'].map(when => `${table}_frozen_${when}`)), 'rex_presence_frozen_insert', 'rex_presence_frozen_update', 'rex_workspaces_frozen_insert'].sort();

export function pretendAccount() {
  const dbs = new Map(), sent = [], gone = [], mails = [], sessions = [], points = {}, log = []; let made = 0, signIns = 0, clock = Date.now();
  const make = () => { const url = `libsql://copy-${++made}-${randomBytes(3).toString('hex')}.example.invalid`; dbs.set(url, { remote: new DatabaseSync(':memory:'), keys: new Set() }); return url; };
  const row = { url: make(), locked: false, print: '', recovery: [], no: 0, id: '', by: null, next: null, nextAt: 0, nextPrint: '', nextRecovery: '', nextAgain: false, nextFor: [], goneBy: '' };
  const key = url => { const token = `key-${randomBytes(6).toString('hex')}`; dbs.get(url)?.keys.add(token); return token; };
  const at = async name => { log.push(name); await points[name]?.(); };
  const all = (url, sql, ...args) => dbs.get(url).remote.prepare(sql).all(...args), number = (url, sql) => Number(Object.values(all(url, sql)[0])[0]);
  const alarms = [], over = id => gone.find(one => one.id === id);
  // Right before every deletion: does any line still have that name?
  const sweep = () => { for (const one of gone) if (!one.goneAt && !state.stuck) { if (one.url === row.url || one.url === row.next) { alarms.push(one.url); continue; } dbs.delete(one.url); one.goneAt = clock; } };
  // What the account says no to: no plan, not open for it, too many entries, and the tries left (a number of seconds in wait: none).
  const state = { stuck: false, paid: true, offered: true, big: false, wait: 0, stopped: null };
  const counted = () => { if (state.wait) throw refuse('wait', 429, { retryAfter: state.wait }); };
  const stopped = () => state.stopped && clock - state.stopped.at < 86400000 ? { ...state.stopped, id: sessions.some(one => one.id === state.stopped.id) ? state.stopped.id : '' } : null;
  // The one rule. False: somebody was faster, and nothing was changed.
  const change = (read, next, out, was) => { if (row.id !== read.id || row.next !== read.next) return false; Object.assign(row, next); if (out) gone.push({ url: out, id: read.id, was, goneAt: null }); return true; };
  const open = { next: null, nextPrint: '', nextRecovery: '', nextAgain: false, nextFor: [] };
  const place = () => ({ locked: row.locked, url: row.url, no: row.no, print: row.print, recovery: [...row.recovery], goneBy: row.goneBy, stopped: stopped(), locking: row.next ? { id: row.id, print: row.nextPrint, at: row.nextAt, by: row.by, again: row.nextAgain } : null });
  const where = () => { row.url ||= make(); const authToken = key(row.url); return { ...place(), authToken }; };

  function look(url, old, again) {
    const tables = one => all(one, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map(one => one.name);
    if (!again) {
      const desk = all(old, 'SELECT * FROM rex_workspaces').find(one => one.lock !== null && one.lock !== undefined), guards = all(old, "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE '%frozen%' ORDER BY name").map(one => one.name);
      if (Number(desk?.lock) !== 99 || desk.lock_id !== row.id || String(guards) !== String(FROZEN)) return 'old_open';
      if (tables(old).some(name => ![...HELD, 'rex_presence', 'rex_workspaces'].includes(name))) return 'table';
      if (number(old, 'SELECT count(*) FROM rex_files')) return 'rows';
    }
    const desks = all(url, 'SELECT * FROM rex_workspaces'); if (desks.length !== 1) return 'desk'; if (Number(desks[0].lock) !== 1 || desks[0].lock_id !== row.id || !number(url, "SELECT count(*) FROM rex_records WHERE kind='cloud-lock'")) return 'open_rows';
    for (const [table, column] of [['rex_records', 'value'], ['rex_shared', 'value'], ['rex_chat', 'value'], ['rex_events', 'value'], ['rex_presence', 'agents']]) if (number(url, `SELECT count(*) FROM ${table} WHERE typeof(${column})<>'blob'`)) return 'open_rows';
    if (!again) for (const table of HELD) if (number(url, `SELECT count(*) FROM ${table}${table === 'rex_records' ? " WHERE kind<>'cloud-lock'" : ''}`) < number(old, `SELECT count(*) FROM ${table}`)) return 'rows';
    return '';
  }
  // The folder with the files. asked: every call for it, with what was sent, in order.
  const folder = new Map(), asked = [], HIDDEN = /^[\w-]{1,64}\/(data|memory)\/[\w-]{43}\/[\w-]{43}(\.[\w-]{22})?$/;
  const lie = (name, bytes) => folder.set(name, { bytes: Buffer.from(bytes), uploaded: clock, sum: createHash('md5').update(bytes).digest('hex') });
  const file = async (who, does, name, more = {}) => { asked.push({ who: who.name, does, name, ...more }); await points[`files:${does}`]?.(name, who); };
  // What one signed-in computer can ask. fresh: it has just shown who it is.
  const calls = session => ({
    async place() { await at('place'); return place(); },
    async key() { await at('key'); session.had = true; return where(); },
    async computers() { return sessions.map(({ id, name, hand, since, kind = 'computer', what = 'Rex Desk app' }) => ({ id, name, kind, what, place: 'Phnom Penh', since, at: clock, this: id === session.id, ...(hand || { node: '', key: '', proof: '' }) })); },
    async tellHandKey({ desk, node, key: half, proof }) { session.hand = { desk, node, key: half, proof }; },
    async lockStart({ id, print, recovery, again = false, computers = [] }) {
      await at('start');
      if (id === row.id && row.next) { if (row.by.id !== session.id && !row.nextFor.includes(session.id)) throw refuse('not_on_the_page', 403); if (!state.paid) throw refuse('needs_plan', 402); counted(); row.nextAt = clock; return { url: row.next, authToken: key(row.next) }; }
      if (over(id)) throw refuse(over(id).was === 'turned' ? 'already_locked' : 'taken_back'); if (!print) throw refuse('taken_back');
      if (!row.url) throw refuse('no_copy'); if (!row.locked && again) throw refuse('not_locked');
      if (row.locked && !again) throw refuse('already_locked'); if (!state.offered) throw refuse('not_offered', 403); if (!state.paid) throw refuse('needs_plan', 402); if (!session.fresh) throw refuse('confirm_needed', 403, { ways: ['code'] });
      const read = { ...row };
      if (read.next) { let held = null; try { held = all(row.url, 'SELECT lock,lock_id FROM rex_workspaces').find(one => Number(one.lock) === 99 && one.lock_id === read.id); } catch { /* No such column: nothing stands still. */ } if (held || clock - read.nextAt < (read.nextAgain ? 300000 : 120000)) throw refuse('already_locking', 409, { by: read.by }); }
      if (state.big && !again) throw refuse('too_big'); counted(); const url = make(); if (!change(read, { id, by: { id: session.id, name: session.name }, next: url, nextAt: clock, nextPrint: print, nextRecovery: recovery, nextAgain: again, nextFor: computers }, read.next, 'taken_back')) { dbs.delete(url); throw refuse('already_locking', 409, { by: row.by }); }
      await at('started'); if (row.next !== url) { if (row.url === url) throw refuse('already_locked'); throw refuse('taken_back'); } return { url, authToken: key(url) };
    },
    async lockUndo(id) {
      const read = { ...row }; await at('undo:read');
      if (id !== read.id || !read.next) { if (over(id)?.was === 'turned') throw refuse('already_locked'); return where(); }
      if (!change(read, open, read.next, 'taken_back')) return this.lockUndo(id); state.stopped = { id: session.id, name: session.name, kind: 'app', place: 'Phnom Penh', at: clock, since: new Date(session.since).toISOString(), ended: !state.paid };
      await at('undo:changed'); sweep(); await at('undo:done'); counted(); return where();
    },
    async lockDone({ id, word }) {
      const read = { ...row }; await at('done:read'); const answer = () => ({ ...where(), goneBy: row.goneBy });
      if (id !== read.id || !read.next) { if (over(id)?.was === 'turned' && row.locked) return answer(); throw refuse('taken_back'); }
      if (!printOf(word) || printOf(word) !== read.nextPrint) throw refuse('not_locked', 409, { why: 'desk' });
      const why = look(read.next, read.url, read.nextAgain); await at('done:looked'); if (why) throw refuse('not_locked', 409, { why });
      if (!change(read, { ...open, url: read.next, locked: true, print: read.nextPrint, recovery: [read.nextRecovery], no: read.no + 1, goneBy: '2027-01-06' }, read.url, 'turned')) return this.lockDone({ id, word }); state.stopped = null;
      await at('done:changed'); dbs.get(read.url)?.keys.clear(); await at('done:keys'); sweep(); await at('done:gone'); mails.push(`locked by ${session.name}`); return answer();
    },
    async listFiles({ sums = false } = {}) { await file(session, 'list', '', sums ? { sums } : {}); return [...folder].map(([path, one]) => ({ path, size: one.bytes.length, uploaded: new Date(one.uploaded).toISOString(), ...(sums ? { sum: one.sum } : {}) })); },
    async getFile(name) { await file(session, 'get', name); return folder.has(name) ? Buffer.from(folder.get(name).bytes) : null; },
    async putFile(name, bytes) {
      await file(session, 'put', name, { bytes }); if (!HIDDEN.test(name)) { if (row.locked) throw refuse('update_first'); if (row.next && !row.nextAgain) throw refuse('being_locked'); }
      lie(name, bytes); await points['files:put:done']?.(name, session);
    },
    async answers() { return true; },
    async deleteFile(name) { await file(session, 'delete', name); folder.delete(name); },
    async moveFiles(files) {
      if (!row.locked) throw refuse('not_locked'); if (!files.length || files.length > 20) throw refuse('bad_request', 400); const done = [];
      for (const { from, to, sum } of files) {
        await file(session, 'move', from, { to }); if (HIDDEN.test(from) || !HIDDEN.test(to)) throw refuse('bad_path', 400);
        const there = folder.get(from); if (!there) { done.push(folder.get(to)?.sum === sum ? 'moved' : 'gone'); continue; } if (there.sum !== sum) { done.push('other'); continue; }
        lie(to, there.bytes); await points['files:move:half']?.(from, session); folder.delete(from); done.push('moved');
      }
      return done;
    },
    async keepRecovery({ n, lock, word, only = false }) {
      await at(only ? 'recovery:only' : 'recovery'); if (!row.locked || printOf(word) !== row.print) throw refuse('refused', 403); if (row.next) throw refuse('already_locking', 409, { by: row.by });
      if (n < Math.max(0, ...row.recovery.map(one => one.n))) throw refuse('older'); row.recovery = only ? [{ n, lock }] : [...row.recovery.filter(one => one.lock !== lock), { n, lock }].slice(-2);
    },
  });
  const clientFactory = who => ({ url, authToken }) => {
    const there = () => { const one = dbs.get(url); if (who.down) throw new Error('fetch failed'); if (!one) throw new Error('SERVER_ERROR: Server returned HTTP status 404'); if (!one.keys.has(authToken)) throw new Error('SERVER_ERROR: Server returned HTTP status 401'); return one.remote; };
    const texts = statements => statements.map(one => (typeof one === 'string' ? one : one.sql));
    return {
      url, close() {},
      async batch(statements) {
        const remote = there(); sent.push(...statements.map(one => ({ who: who.name, url, sql: one.sql || one, args: one.args || [] }))); await who.hook?.('before', texts(statements), url); if (!dbs.has(url)) throw new Error('SERVER_ERROR: Server returned HTTP status 404'); remote.exec('BEGIN');
        try { for (const one of statements) typeof one === 'string' ? remote.exec(one) : remote.prepare(one.sql)[/^\s*select/i.test(one.sql) ? 'all' : 'run'](...one.args); remote.exec('COMMIT'); } catch (error) { remote.exec('ROLLBACK'); throw error; }
        await who.hook?.('after', texts(statements), url);
      },
      async execute({ sql, args }) { const remote = there(); sent.push({ who: who.name, url, sql, args }); await who.hook?.('before', [sql], url); if (!dbs.has(url)) throw new Error('SERVER_ERROR: Server returned HTTP status 404'); const rows = remote.prepare(sql).all(...args); await who.hook?.('after', [sql], url); return { rows }; },
    };
  };
  const signIn = name => { const session = { id: `s-${++signIns}`, name, since: clock, fresh: true, hand: null }; sessions.push(session); return session; };
  // had: this sign-in was given a key of the copy once, so all keys end with it.
  const signOut = id => { const one = sessions.findIndex(each => each.id === id); if (one >= 0 && sessions.splice(one, 1)[0].had) for (const { keys } of dbs.values()) keys.clear(); };
  // The person turned the cloud copy off: it and its keys go, and the next one starts from nothing.
  const remove = () => { dbs.delete(row.url); Object.assign(row, open, { url: '', locked: false, print: '', recovery: [], no: 0, id: '', by: null, goneBy: '' }); };
  return { remove, signOut, dbs, row, sent, gone, alarms, mails, sessions, points, log, state, place, where, calls, clientFactory, signIn, sweep, all, make, key, folder, asked, lie,
    // The regular job: what is left to delete, and a try nobody ended within 7 days.
    job() { if (row.next && clock - row.nextAt > 7 * 86400000) change({ ...row }, open, row.next, 'taken_back'); sweep(); },
    get now() { return clock; }, later(ms) { clock += ms; }, get copy() { return dbs.get(row.url)?.remote; } };
}

// A computer of the desk, signed in to the pretend account. Closing it in the middle and opening it again on the same folder is a restart.
export async function deskAt(t, account, name, { directory = temporary('switch'), session = account.signIn(name), offers = true, key = KEY, workspace = WORKSPACE, open = true, locking = {}, after = shut => t.after(shut) } = {}) {
  writeFileSync(path.join(directory, 'workspace.id'), workspace); const store = new Store(directory, { key, auth }); store.cloud.closed = true;
  const who = { name, down: false, hook: null }, lines = [], said = [], calls = account.calls(session);
  const cloud = new TursoSync(store, { clientFactory: account.clientFactory(who), retryMs: 3600000, queue: { log: line => lines.push(line) }, accountFetcher: async () => { throw new Error('no network in a test'); }, locking: { now: () => account.now, ...locking } }); store.cloud = cloud;
  for (const [call, does] of Object.entries(calls)) cloud.account[call] = async (...given) => { if (who.down) throw new Error('fetch failed'); return does.apply(calls, given); };
  cloud.account.due = () => false; cloud.offersLock = () => offers; cloud.onLock = text => said.push(text);
  const peers = new Peers({ store, rooms: { tasksIn: () => [], async deliver() {} }, vaultCopies: null });
  if (open) {
    session.had = true; if (!cloud.enabled) { const place = account.where(); cloud.account.save({ token: `token-${session.id}`, user: { id: 'u-1' } }, { url: place.url }); await cloud.connect({ url: place.url, authToken: place.authToken }); } else await cloud.open();
    await cloud.switcher.going;
  }
  let shut = false; const close = async () => { if (shut) return; shut = true; await cloud.close(); store.close(); }; after(close);
  const one = { name, store, cloud, switcher: cloud.switcher, peers, lines, said, who, session, directory, close,
    // What its timer does every half minute.
    async tick() { await this.beat(); await cloud.switcher.going; await cloud.retry(); await cloud.switcher.turn(); await cloud.opening; await cloud.flushing; },
    async beat() { await cloud.presence(name, []).catch(() => {}); },
    async pull() { const rows = await cloud.pullShared(''); await peers.applyAll(rows, { cloud: true }); cloud.tookIn(rows); },
    // Gone at once: nothing is said or sent any more, and the files stay as they are.
    async die() { who.down = true; cloud.closing = 1; cloud.closed = true; clearInterval(cloud.retryTimer); clearInterval(cloud.spaceTimer); clearInterval(cloud.filesTimer); clearTimeout(cloud.timer); await cloud.switcher.going; shut = true; store.close(); },
    again: more => deskAt(t, account, name, { directory, session, offers, key, workspace, locking, after, ...more }) };
  return one;
}
// The person turns it on: looks, saves the key, types its end.
export async function lockIt(one) {
  const look = await one.switcher.prepare(); if (!look.ready) return { look };
  const answer = await one.switcher.confirm(look.key.slice(-4)); return { look, key: look.key, answer, done: one.switcher.going };
}
// A desk with one of each, and a word in all of them that can be looked for afterwards.
export const MARKER = 'Pfefferminztee';
export function fill(store) {
  store.put('specialist', 'app-agent', { id: 'app-agent', name: `App Agent ${MARKER}`, runId: 'run-1', node: store.nodeId });
  store.put('run', 'run-1', { id: 'run-1', state: 'finished', specialistId: 'app-agent', createdAt: '2027-01-01T00:00:00.000Z' });
  for (const n of [1, 2, 3]) store.put('task', `local:${n}`, { id: `local:${n}`, title: `Task ${n} ${MARKER}`, status: 'todo' });
  store.put('memnote', `user::${MARKER}`, { id: `user::${MARKER}`, name: MARKER, body: `Short answers ${MARKER}`, version: 1 });
  store.put('room', 'room-1', { id: 'room-1', name: `Room ${MARKER}` });
  store.event('run-1', 'human-message', { text: `Build the page ${MARKER}` }, true); store.event('run-1', 'assistant-message', { text: `It is built ${MARKER}` }, true);
}
