// A computer that comes into a locked desk, for the sign-in page (/api/auth/join/<name>), and what the window of a computer that is in it is asked.
// The keys stay in here: the page gets the number, a name, and which step comes next.
import { createClient } from '@libsql/client';
import { JoinAnswer, JoinAsk } from './cloud-join.js';
import { DoorCalls } from './rexdesk-account.js';

const no = (code, message, status) => Object.assign(new Error(message), { code, status });
const AWAY = 'The cloud does not answer. Try again in a moment.';

export class JoinCalls {
  // foundOf: the sign-in that stands at the door of a locked desk, or null. sessionOf: the desk that is open.
  constructor({ foundOf, sessionOf, options = {}, clientFactory = createClient, onAsk = () => {} }) { Object.assign(this, { foundOf, sessionOf, options, clientFactory, onAsk, who: '', join: null, host: null, knocked: false, tries: { at: [] } }); }
  // Who comes in: a new computer, or one of this desk that only lacks the key of its cloud copy.
  get comer() {
    const found = this.foundOf(), cloud = this.sessionOf()?.store.cloud;
    if (found) return { id: `new ${found.session.token}`, make: () => new JoinAsk({ account: new DoorCalls(found.session.token, this.options, found.database), clientFor: ({ url, authToken }) => this.clientFactory({ url, authToken }), tries: this.tries }) };
    return cloud?.keyless ? { id: `desk ${cloud.workspace}`, cloud, make: () => new JoinAsk({ account: cloud.account, clientFor: at => cloud.clientFor(at), desk: cloud.workspace, deskKey: cloud.store.key, tries: this.tries }) } : null;
  }
  drop() { const { join } = this; this.join = null; this.who = ''; void join?.stop(); }
  // What was handed over to a new computer, until its desk is made. Null for anybody else than the one who asked.
  get got() { return this.foundOf() && this.who === this.comer.id ? this.join?.got || null : null; }

  async run(name, input = {}) {
    const { comer } = this; if (this.who !== (comer?.id || '')) this.drop();
    if (!comer) { this.knocked = false; if (this.sessionOf()) return { step: 'done' }; throw no('signed_out', 'Your sign-in ended. Sign in again.', 401); }
    if (name === 'leave') { this.drop(); this.knocked = false; return { step: 'done' }; }
    this.who = comer.id; const join = this.join ||= comer.make(), token = comer.cloud?.account.saved?.token;
    let state; try { state = await { look: () => join.look(), again: () => join.again(), same: () => join.same(input.yes === true), key: () => join.withKey(String(input.key ?? '').slice(0, 400)) }[name](); }
    // What the cloud database says goes no further than here.
    catch (error) { throw error.code && error.status ? error : no('unreached', AWAY, 503); }
    if (this.join !== join) return { step: 'done' };
    return { ...(comer.cloud && join.got ? await this.moveIn(comer.cloud, join, token) : state), ...(comer.cloud ? { desk: true } : {}) };
  }
  // It keeps its desk and what waits in its line, and takes only the key of the copy.
  async moveIn(cloud, join, token) {
    const { url, authToken, no: number, expiresAt, copyKey, recovery } = join.got, { switcher } = cloud; switcher.say(null);
    let there; try { there = await switcher.moveIn({ url, authToken, no: number, expiresAt }, copyKey, { recovery, token }); } catch { switcher.say({ is: 'closed' }); throw no('unreached', AWAY, 503); }
    this.drop(); if (there) { this.knocked = false; return { step: 'done' }; } switcher.say({ is: 'closed' }); return { step: 'ask', number: '', others: [], said: 'broken' };
  }
  // "Let this computer in" in Settings: the pages of the door, over the desk that is open.
  async knock() { if (!this.comer?.cloud) return { step: 'done' }; this.knocked = true; return { at: '/signin' }; }

  // The desk of this computer looks for others that want to come in.
  attach(cloud) { this.detach(); this.host = new JoinAnswer(cloud, { onAsk: this.onAsk }); this.host.start(); }
  detach() { this.host?.stop(); this.host = null; this.knocked = false; }
  asks() { const { question } = this.host || {}; return question ? [question] : []; }
  async answer(input) { if (!this.host) throw no('not_found', 'That request is over. Look at the number on the other computer again.', 404); return this.host.answer(input); }
}
export const JOIN_CALLS = new Set(['look', 'again', 'same', 'key', 'leave']);
// "Is it you?" at the door, before the locked copy is deleted.
export const DOOR_PROOF = new Set(['confirm', 'confirmMail', 'confirmBrowser', 'confirmWait', 'confirmStop']);
