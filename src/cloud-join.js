// A computer comes into a desk whose cloud copy is locked: with a yes on a computer that is in it already, or with the recovery key.
// The two talk through one line in the copy, and whoever holds the database can read and change that line. So the new one is bound to its key before it
// sees the one of the other (commitment), both show the same number, and what is handed over counts only with the fingerprint our server has.
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { LOCK_ID, LOCK_KIND, LOCK_METHOD, cloudId, cloudKey, idKey, openRecord } from './cloud-lock.js';
import { commonSecret, isCopyKey, newHandPair, openSmall, openWithRecovery, readRecoveryKey, recoveryFromLine, sealSmall } from './cloud-key.js';
import { withLimit } from './upload-queue.js';

export const JOIN_MS = 10 * 60000, JOIN_MOST = 5;
const REQUEST_MS = 30000, REVEAL_MS = 60000, KEY = 32;
export const JOIN_TABLE = 'CREATE TABLE IF NOT EXISTS rex_join (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, device TEXT NOT NULL, commitment TEXT NOT NULL, at INTEGER NOT NULL, host_key TEXT, host_node TEXT, guest_key TEXT, once TEXT, answer TEXT, sealed TEXT)';
// By the clock of the database: the clocks of the two computers may be wrong.
const NOW = 'unixepoch()*1000', LIVE = `(at>${NOW}-${JOIN_MS} AND at<=${NOW}+60000)`;
const MISSING = /no such (column|table)/i, REFUSED = /HTTP status 40[14]\b/;

const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest();
// line: { desk, id, device, key: the public half of the new computer, once }, host: the public half of the one that says yes.
export const commitmentOf = ({ desk, id, device, key, once }) => digest(['rexdesk-join-1', desk, id, device, key, once]).toString('base64url');
export const numberOf = ({ desk, id, device, key, once }, host) => String(digest(['rexdesk-join-number-1', desk, id, device, key, host, once]).readUInt32BE(0) % 1000000).padStart(6, '0');
const keyOf = (pair, other, line, host) => Buffer.from(hkdfSync('sha256', commonSecret(pair, other), digest(['rexdesk-join-all-1', line.desk, line.id, line.device, commitmentOf(line), line.key, host, line.once]), 'rexdesk-join-key-1', KEY));
const handedAt = line => ['rexdesk-join', 1, line.desk, line.id];
export const handOver = (pair, line, { deskKey, copyKey, recovery }) => sealSmall(keyOf(pair, line.key, line, pair.public), handedAt(line), Buffer.from(JSON.stringify({ desk: deskKey.toString('base64url'), copy: copyKey.toString('base64url'), recovery: recovery || null })));
export function takeOver(pair, line, host, sealed) {
  try {
    const { desk, copy, recovery } = JSON.parse(openSmall(keyOf(pair, host, line, host), handedAt(line), sealed)), deskKey = Buffer.from(desk, 'base64url'), copyKey = Buffer.from(copy, 'base64url');
    return deskKey.length === KEY && copyKey.length === KEY ? { deskKey, copyKey, recovery } : null;
  } catch { return null; }
}
const spaced = number => `${number.slice(0, 3)} ${number.slice(3)}`;
const no = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
const ask = async (client, sql, args = []) => (await withLimit(REQUEST_MS, () => client.execute({ sql, args }))).rows;

// The new computer. account: place, key and computers of src/rexdesk-account.js. deskKey and desk: only on a computer that has the desk and just not the key of its copy.
// step: ask (number, by: who shows it, others: who could, busy: somebody else asks right now), same (did you press yes there?), no, in, many (until: nobody is asked before), open (the copy is not locked), out (the sign-in ended).
export class JoinAsk {
  constructor({ account, clientFor, desk = '', deskKey = null, now = Date.now, tries = { at: [] } }) { Object.assign(this, { account, clientFor, desk, deskKey, now, tries }); this.own = desk; this.line = null; this.got = null; this.state = { step: 'ask', number: '', others: [] }; }
  say(state) { this.state = state; return state; }
  // One step further. The page asks for it every few seconds.
  look() { return this.looking ||= this.turn().catch(error => this.trouble(error)).finally(() => { this.looking = null; }); }
  trouble(error) {
    if (error.status === 401) return this.say({ step: 'out' });
    // The key of the copy ended, or the copy is somewhere else now.
    if (REFUSED.test(String(error?.message))) { this.leaveClient(); this.line = null; }
    return { ...this.state, offline: true };
  }
  leaveClient() { this.client?.close?.(); this.client = null; }
  async connect() {
    if (this.client) return true;
    const at = await this.account.key(); if (!at.locked) return false;
    const list = await this.account.computers(), me = list.find(one => one.this); if (!me) throw no('signed_out', 'Your sign-in ended. Sign in again.', 401);
    const client = this.clientFor(at), rows = await ask(client, 'SELECT workspace,name,kdf,sealed_key FROM rex_workspaces ORDER BY lock IS NULL').catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; });
    // Which desk it is stands in the copy, and the computers that are in it told our server too.
    this.desks = [...new Set([this.own, ...rows.map(row => String(row.workspace)), ...list.map(one => one.desk)].filter(Boolean))].slice(0, this.own ? 1 : 5);
    if (this.closed) { client.close?.(); return false; }
    Object.assign(this, { client, at, list, device: me.id, desk: this.desks[0] || '', locks: rows.map(row => recoveryFromLine(row.kdf, row.sealed_key)).filter(Boolean) }); return true;
  }
  get others() { return [...new Set(this.list.filter(one => !one.this && one.node && one.key).map(one => one.name))].filter(Boolean).slice(0, 3); }
  async turn() {
    if (this.closed || this.got || ['same', 'no'].includes(this.state.step)) return this.state;
    if (!await this.connect()) return this.closed ? this.state : this.say({ step: 'open' });
    if (this.line) {
      const { line } = this, [row] = await ask(this.client, `SELECT *,${LIVE} AS live FROM rex_join WHERE id=?`, [line.id]).catch(error => { if (MISSING.test(String(error?.message))) return []; throw error; });
      if (this.closed || this.line !== line) return this.state;
      if (row?.answer === 'no') { await this.leave(); this.leaveClient(); return this.say({ step: 'no' }); }
      // Gone, too old, or somebody put another key where the first one was: a new line with a new number.
      if (!row?.live || (line.host && row.host_key !== line.host)) await this.leave();
      else {
        if (!line.host && row.host_key) {
          const shown = await ask(this.client, 'UPDATE rex_join SET guest_key=?,once=? WHERE id=? AND host_key=? AND guest_key IS NULL RETURNING id', [line.key, line.once, line.id, row.host_key]); if (this.line !== line) return this.state;
          if (!shown.length) { await this.leave(); return this.say({ step: 'ask', number: '', others: this.others }); }
          Object.assign(line, { host: String(row.host_key), number: numberOf(line, String(row.host_key)), by: this.list.find(one => one.node && one.node === row.host_node)?.name || '' });
        }
        if (line.host && row.answer === 'yes' && row.sealed) { line.sealed = String(row.sealed); return this.say({ step: 'same', number: spaced(line.number), by: line.by }); }
        return this.say({ step: 'ask', number: line.number ? spaced(line.number) : '', by: line.by || '', others: this.others });
      }
    }
    // The other computers do not ask about a sixth one either.
    const { tries } = this; tries.at = tries.at.filter(at => at > this.now() - JOIN_MS); if (tries.at.length >= JOIN_MOST) return this.say({ step: 'many', until: tries.at[0] + JOIN_MS });
    const put = await this.put(); return this.closed ? this.state : this.say({ step: 'ask', number: '', others: this.others, ...(put ? {} : { busy: true }) });
  }
  // One open line at a time. A line this sign-in left behind goes first.
  async put() {
    if (!this.desk) throw no('no_copy', 'Your cloud copy could not be read.');
    const pair = newHandPair(), line = { desk: this.desk, id: randomBytes(16).toString('base64url'), device: this.device, key: pair.public, once: randomBytes(16).toString('base64url'), pair };
    await withLimit(REQUEST_MS, () => this.client.batch([JOIN_TABLE, { sql: `DELETE FROM rex_join WHERE device=? OR NOT ${LIVE}`, args: [this.device] }], 'write'));
    if (this.closed) return false;
    const rows = await ask(this.client, `INSERT INTO rex_join(id,workspace,device,commitment,at) SELECT ?,?,?,?,${NOW} WHERE NOT EXISTS (SELECT 1 FROM rex_join WHERE workspace=? AND answer IS NULL AND ${LIVE}) RETURNING id`, [line.id, line.desk, line.device, commitmentOf(line), line.desk]);
    if (!rows.length) return false; this.line = line; this.tries.at.push(this.now()); if (this.closed) await this.leave(); return true;
  }
  async leave() { const { line, client } = this; this.line = null; if (line && client) await ask(client, 'DELETE FROM rex_join WHERE id=? RETURNING id', [line.id]).catch(() => {}); }
  // Did the person press yes over there? Only then anything is opened.
  async same(yes) {
    const { line } = this, token = this.account.saved?.token; if (this.state.step !== 'same' || !line?.sealed) return this.state;
    if (!yes) { await this.leave(); return this.say({ step: 'ask', number: '', others: this.others, said: 'stopped' }); }
    const handed = takeOver(line.pair, line, line.host, line.sealed), got = handed && await this.fits(line.desk, handed); if (this.line !== line) return this.state;
    if (!got) { await this.leave(); return this.say({ step: 'ask', number: '', others: this.others, said: 'broken' }); }
    return this.take(got, token);
  }
  // { why: typing } for a mistake while typing, { why: wrong } for a key that does not open this desk.
  async withKey(typed) {
    const token = this.account.saved?.token; if (!readRecoveryKey(typed)) return { why: 'typing' };
    if (!await this.connect()) return this.say({ step: 'open' });
    const { recovery = [] } = await this.account.place();
    for (const lock of [...recovery, ...this.locks]) for (const desk of this.desks) {
      const both = openWithRecovery(typed, desk, lock), got = both && await this.fits(desk, { ...both, recovery: lock }); if (got) return this.take(got, token);
    }
    return { why: 'wrong' };
  }
  // The fingerprint our server gives has to be the one of this copy key, and the entry that says "locked" has to open with it. Null for anything else.
  async fits(desk, { deskKey, copyKey, recovery }) {
    if (this.deskKey && !this.deskKey.equals(deskKey)) return null;
    const at = await this.account.place(); if (!at.locked || at.url !== this.at.url || !isCopyKey(copyKey, at.print)) return null;
    const keys = { entry: cloudKey(copyKey), id: idKey(copyKey) }, [mark] = await ask(this.client, 'SELECT kind,id,v,value FROM rex_records WHERE workspace=? AND kind=? AND id=?', [desk, LOCK_KIND, cloudId(keys.id, LOCK_KIND, LOCK_ID)]), opened = mark && openRecord(keys, 'rex_records', desk, mark);
    let said = null; try { said = JSON.parse(opened.value); } catch { return null; }
    return said?.method === LOCK_METHOD ? { desk, deskKey, copyKey, recovery: said.recovery || recovery || null, url: at.url, authToken: this.at.authToken, expiresAt: this.at.expiresAt, no: Number(at.no) || 1 } : null;
  }
  // token: the sign-in that asked for it. The key can stay here for a while, and somebody else may sign in before it is used.
  async take(got, token = '') { this.got = { ...got, token }; await this.leave(); return this.say({ step: 'in' }); }
  // The account is asked once more: after a no the sign-in may have ended.
  async again() { await this.looking; await this.leave(); this.leaveClient(); this.say({ step: 'ask', number: '', others: this.list ? this.others : [] }); return this.look(); }
  async stop() { this.closed = true; await this.looking; await this.leave(); this.leaveClient(); this.got = null; }
}

// A computer that is in the desk: looks for a line, checks it and asks the person in its window. sync: TursoSync.
export class JoinAnswer {
  constructor(sync, { now = Date.now, everyMs = 20000, onAsk = () => {} } = {}) { Object.assign(this, { sync, now, everyMs, onAsk }); this.seen = new Map(); this.held = new Map(); this.asks = null; }
  get account() { return this.sync.account; }
  get can() { const { sync } = this; return Boolean(sync.ready && sync.lock && !sync.shut && !sync.closed && sync.copyKey); }
  start() { this.timer ||= setInterval(() => void this.look(), this.everyMs); this.timer.unref?.(); }
  stop() { clearInterval(this.timer); this.timer = null; this.stopped = true; }
  say(asks) { if (this.asks?.id === asks?.id) return; this.asks = asks; this.onAsk(asks); }
  look() { return this.looking ||= this.turn().catch(() => { /* looked for again at the next turn */ }).finally(() => { this.looking = null; }); }
  // What the window shows, only while it still counts.
  get question() { return this.asks && this.now() < this.asks.until ? this.asks : null; }
  async rows() {
    const { sync } = this, sql = `SELECT *,${LIVE} AS live FROM rex_join WHERE workspace=? ORDER BY at,id LIMIT 50`;
    try { return await ask(sync.client, sql, [sync.workspace]); } catch (error) { if (!MISSING.test(String(error?.message))) throw error; await withLimit(REQUEST_MS, () => sync.client.batch([JOIN_TABLE], 'write')); return []; }
  }
  async remove(id) { this.held.delete(id); await ask(this.sync.client, 'DELETE FROM rex_join WHERE id=? RETURNING id', [id]); }
  async turn() {
    if (this.stopped) return; if (!this.can) { this.held.clear(); this.say(null); return; }
    await this.signOutLeft(); const { sync } = this, rows = await this.rows(), time = this.now(), live = rows.filter(row => Number(row.live));
    if (live.length < rows.length) await ask(sync.client, `DELETE FROM rex_join WHERE NOT ${LIVE} RETURNING id`);
    for (const [id, at] of this.seen) if (time - at >= JOIN_MS) { this.seen.delete(id); this.held.delete(id); }
    for (const { id } of live) if (!this.seen.has(id)) this.seen.set(id, time);
    const first = new Set([...this.seen.keys()].slice(0, JOIN_MOST)), open = live.filter(row => !row.answer); let asks = null;
    for (const row of open) { if (this.stopped || !this.can) return; const found = await this.meet(row, first, time); if (found && open.length === 1 && this.seen.size <= JOIN_MOST) asks = found; }
    this.say(asks);
  }
  // One line: gives it a key of its own, and gives the question once the new computer has shown what it was bound to.
  async meet(row, first, time) {
    const { sync } = this, mine = this.held.get(row.id);
    if (!mine) {
      // Taken by another computer, or by this one before it started again: the other half of that key is gone.
      if (row.host_key) { if (row.host_node === this.sync.store.nodeId) await this.remove(row.id); return null; }
      if (!first.has(row.id)) return null; const pair = newHandPair();
      if ((await ask(sync.client, 'UPDATE rex_join SET host_key=?,host_node=? WHERE id=? AND host_key IS NULL AND commitment=? AND device=? RETURNING id', [pair.public, sync.store.nodeId, row.id, row.commitment, row.device])).length) this.held.set(row.id, { pair, at: time, id: String(row.id), device: String(row.device), commitment: String(row.commitment) });
      return null;
    }
    if (mine.asks) return row.guest_key === mine.line.key && row.host_key === mine.pair.public ? mine.asks : (await this.remove(row.id), null);
    if (row.host_key !== mine.pair.public || (!row.guest_key && time - mine.at > REVEAL_MS)) { await this.remove(row.id); return null; }
    if (!row.guest_key) return null;
    // It was bound to this key before it saw ours. What stood in the line then counts, not what stands there now.
    const line = { desk: sync.workspace, id: mine.id, device: mine.device, key: String(row.guest_key), once: String(row.once) };
    const one = commitmentOf(line) === mine.commitment && await this.signedIn(mine.device); if (!one) { await this.remove(row.id); return null; }
    // What our server knows of that sign-in, never a word the one who asks chose.
    const number = numberOf(line, mine.pair.public);
    return Object.assign(mine, { line, number, asks: { id: mine.id, number: spaced(number), name: one.what || '', kind: one.kind || '', place: one.place || '', since: one.since || 0, until: mine.at + JOIN_MS } }).asks;
  }
  async signedIn(device) { return (await this.account.computers()).find(one => one.id === device && !one.this && one.kind !== 'phone'); }
  // Only for a press in the window of this computer. The number is the one that was on the question.
  async answer({ id, yes, number }) {
    const asks = this.question, mine = asks && this.held.get(asks.id), over = () => { this.say(null); return no('not_found', 'That request is over. Look at the number on the other computer again.', 404); };
    if (!mine || asks.id !== id || (yes && String(number ?? '').replace(/\D/g, '') !== mine.number)) throw no('not_found', 'That request is over. Look at the number on the other computer again.', 404);
    const { sync } = this, { line, pair } = mine;
    if (!yes) {
      this.held.delete(id); this.leftOut(mine.device, true); this.say(null);
      await ask(sync.client, "UPDATE rex_join SET answer='no',sealed=NULL WHERE id=? RETURNING id", [id]).catch(() => {}); await this.signOutLeft(); return { ok: true, out: !this.left.includes(mine.device) };
    }
    if (!await this.signedIn(mine.device)) { await this.remove(id); throw over(); }
    const sealed = handOver(pair, line, { deskKey: sync.store.key, copyKey: sync.copyKey, recovery: sync.lockHere?.recovery });
    const done = await ask(sync.client, `UPDATE rex_join SET answer='yes',sealed=? WHERE id=? AND workspace=? AND answer IS NULL AND host_key=? AND guest_key=? AND once=? AND device=? AND ${LIVE} RETURNING id`, [sealed, id, line.desk, pair.public, line.key, line.once, line.device]);
    this.held.delete(id); if (!done.length) throw over(); this.say(null); return { ok: true };
  }
  // Sign-ins that were told no and that our server has not ended yet, also after a restart.
  get left() { return this.sync.store.get('meta', 'join-out')?.ids || []; }
  leftOut(device, add) { const ids = this.left.filter(id => id !== device); this.sync.store.put('meta', 'join-out', { ids: add ? [...ids, device].slice(-50) : ids }); }
  async signOutLeft() { for (const id of this.left) { try { await this.account.signOutDevice(id); } catch { return; } this.leftOut(id, false); } }
}
