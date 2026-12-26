// The lock of the cloud copy, for the page in the app window (/api/lock/<name>): what a person may look at and press there, in the shape the page shows it.
// The recovery key goes to that window alone. A phone, an agent, a log or the desk's database never get it.
import { openWithRecovery, readRecoveryKey } from './cloud-key.js';

// What our server calls a sign-in that is not a browser.
const APP = 'Rex Desk app';
const KNOWN_MS = 10 * 60000, PAUSE_MS = 60000, TRIES = 5;
const no = (code, message, status = 409, more = {}) => Object.assign(new Error(message), { code, status, ...more });
// The account wants to see once more who it is: the page opens its box for that, and the same call goes again.
const proved = answer => { if (answer.why === 'confirm_needed') throw no('confirm_needed', 'Show once more that it is you.', 403, { by: answer.ways || answer.by || [] }); return answer; };
const AWAY = 'The cloud does not answer. Try again in a moment.';

export class LockCalls {
  // signOut ends one sign-in of the account; accounts knows the password of this computer.
  constructor({ sessionOf, accounts, signOut: endSignIn, look = async () => ({}), now = Date.now }) { Object.assign(this, { sessionOf, accounts, endSignIn, look, now, known: null, wrong: 0, waitUntil: 0, join: null, reconnect: () => {} }); }
  get cloud() { const cloud = this.sessionOf()?.store.cloud; if (!cloud) throw no('not_connected', AWAY); return cloud; }
  get switcher() { return this.cloud.switcher; }
  async run(name, input = {}) {
    try { return await this[name](input); }
    // What the cloud database says goes no further than here.
    catch (error) { throw error.code && (error.status || error.code === 'wrong') || error.reason ? error : no('unreached', AWAY, 503); }
  }

  // Before a recovery key is made the person at this computer types its password once; that holds for ten minutes.
  async password({ passphrase }) {
    const { id } = this.sessionOf() || {}; if (!this.accounts || !id) throw no('not_connected', AWAY);
    const { entry } = this.accounts.openEntry(this.accounts.find(id), String(passphrase ?? '')); if (entry.id !== id) throw no('wrong', 'That password is not right.', 400);
    this.known = { id, until: this.now() + KNOWN_MS }; return { ok: true };
  }
  // Typed a moment ago, when the desk was made.
  knows(id) { this.known = { id, until: this.now() + KNOWN_MS }; }
  hasPassword() { const { known } = this; if (!known || known.id !== this.sessionOf()?.id || known.until <= this.now()) throw no('password_needed', 'Type the password of this computer first.', 403); }

  // The set-up. The answer has a key only when every computer is ready.
  // A new desk may still be without its cloud copy: then that is tried once more.
  async setup() { this.hasPassword(); if (!this.cloud.enabled) this.reconnect(); return this.shown(await this.switcher.prepare()); }
  async drop() { this.switcher.forget(); return { ok: true }; }
  async confirm({ typed }) {
    const { ok, look, ...answer } = proved(await this.switcher.confirm(typed));
    // A new desk waits for its lock. Where the account gives none, it opens without.
    if (ok || ['needs_plan', 'not_offered'].includes(answer.why)) this.sessionOf()?.store.delete('meta', 'lock-first');
    return { ok, ...answer, ...(look ? { look: await this.shown(look) } : {}) };
  }
  async shown({ ready, why, computers = [], old = [], twice = [], stray = [], desks = [], tables = [], key }) {
    const one = ({ id, name, what = '', place = '', since = '', mine, this: here }) => ({ id, name, what, place, since, this: Boolean(mine && here !== false) });
    const pairs = twice.map(({ node, name, signIns }) => ({ name: name || signIns[0]?.name || '', signIns: signIns.map(each => ({ ...one(each), this: Boolean(each.this) })).sort((a, b) => Number(b.this) - Number(a.this) || String(a.since).localeCompare(String(b.since), 'en', { numeric: true })), here: node === this.cloud.store.nodeId }));
    // What stops a stranger for good goes by what the account has.
    const account = pairs.length ? await this.look().catch(() => ({})) : null;
    return { ready, why, computers: computers.map(one), old, twice: pairs, stray: stray.map(one), desks, unknown: tables.length > 0, ...(account ? { then: account.accounts?.some(each => each.provider === 'password') ? 'password' : account.on === false ? 'step' : '' } : {}), ...(key ? { key } : {}) };
  }

  // Which sign-in is that computer? One that did not say who it is goes by its name, and only when nothing else could be meant.
  // None: it is signed out already. That is so when every other one belongs to another line, or is a phone or a browser.
  signInOf(is, names, computers, look) {
    const others = computers.filter(one => !one.this), said = others.filter(is); if (said.length) return said.map(one => one.id);
    const silent = others.filter(one => !one.node && one.kind !== 'phone' && one.what === APP), named = silent.filter(one => names.includes(one.name));
    const elsewhere = [...look.old.map(one => one.name), ...look.desks.flatMap(one => one.computers)].filter(name => !names.includes(name));
    if (named.length !== 1 && silent.some(one => !elsewhere.includes(one.name))) throw no('which', 'Rex Desk cannot tell which sign-in that computer has. Sign it out in Devices, then come back.');
    return named.map(one => one.id);
  }
  // The key of this computer can end with it, so the next one is fetched before the cloud is asked for more.
  async signOut(...ids) { const { cloud } = this; for (const id of ids) await this.endSignIn(id); if (ids.length) await cloud.renewKey(); }
  // Its sign-in ends first: what goes afterwards does not come back.
  async remove({ node }) {
    const { switcher } = this, look = await switcher.check(), one = look.old.find(each => each.node === node); if (!one) return this.shown(look);
    await this.signOut(...this.signInOf(each => each.node === node, [one.name], await switcher.account.computers(), look));
    await switcher.dropComputer(node); return { ok: true };
  }
  async takeOut({ workspace }) {
    const { switcher } = this, look = await switcher.check(), one = look.desks.find(each => each.workspace === workspace); if (!one) return this.shown(look);
    await this.signOut(...this.signInOf(each => each.desk === workspace, one.computers, await switcher.account.computers(), look));
    await switcher.dropDesk(workspace); return { ok: true };
  }
  async end({ id }) { const one = (await this.switcher.account.computers()).find(each => each.id === id); if (one?.this) throw no('here', 'That is this computer.'); if (one) await this.signOut(id); if (this.switcher.stoppedBy?.id === id) await this.switcher.place().catch(() => {}); return { ok: true }; }

  // While it goes on.
  async turn() { void this.switcher.turn(); return { ok: true }; }
  async undo() { return this.switcher.undo(); }

  // Once it is locked.
  async manage() {
    const { cloud } = this, { since = '', recovery } = cloud.lockHere || {}, place = await this.switcher.account.place();
    return { since, made: recovery?.at || '', goneBy: place.goneBy || '', busy: place.locking ? place.locking.by?.name || '-' : '', computers: await this.switcher.openers() };
  }
  // Tells only whether the key opens the copy. Nothing changes.
  async check({ key }) {
    const wait = this.waitUntil - this.now(); if (wait > 0) throw no('wait', 'Too many tries. Wait a little and try again.', 429, { retryAfter: Math.ceil(wait / 1000) });
    const { cloud } = this, recovery = cloud.lockHere?.recovery; if (!recovery) throw no('not_connected', AWAY);
    const why = !readRecoveryKey(key) ? 'typed' : openWithRecovery(key, cloud.workspace, recovery) ? '' : 'other';
    if (!why) { this.wrong = 0; return { ok: true }; }
    if (++this.wrong >= TRIES) { this.wrong = 0; this.waitUntil = this.now() + PAUSE_MS; } return { ok: false, why };
  }
  async newKey() { this.hasPassword(); return this.switcher.prepareRecovery(); }
  async confirmNew({ typed }) { return proved(await this.switcher.confirmRecovery(typed)); }
  // A copy this computer cannot open: once more from the desk here. It keeps the recovery key when it is known here, else a new one is shown first.
  async again({ sure }) {
    this.hasPassword(); if (sure !== true) return { ok: false, why: this.cloud.copyKey && this.cloud.lockHere?.recovery ? 'same' : 'key' };
    const { ok, ...answer } = proved(await this.switcher.startAgain());
    return answer.why === 'key' ? this.shown(await this.switcher.prepare({ again: true })) : { ok, ...answer };
  }

  // A computer that asks to come in. join: { asks, answer, knock }, set by what lets it in.
  waiting() { return this.join?.asks() || []; }
  async letIn({ id, number, yes }) { if (!this.join) throw no('gone', 'That is not there any more.'); return this.join.answer({ id, number, yes: yes === true }); }
  async knock() { if (!this.join) throw no('gone', 'That is not there any more.'); return this.join.knock(); }
}
export const LOCK_CALLS = new Set(['password', 'setup', 'drop', 'confirm', 'remove', 'takeOut', 'end', 'turn', 'undo', 'manage', 'check', 'newKey', 'confirmNew', 'again', 'letIn', 'knock']);
