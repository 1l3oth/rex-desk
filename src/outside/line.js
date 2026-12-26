// The live line to our server as outside AIs use it: "I am the home computer", calls down, answers up.
import { lock } from './box.js';

export const AI = { LINE: 0x50, CALL: 0x51, GOT: 0x52, ANSWER: 0x53, SECRET: 0x55, SECRET_IS: 0x56, STATE: 0x57, NO: 0x58 };
const ANSWER_MS = 40_000;

export class OutsideLine {
  constructor(outside) { this.outside = outside; this.ai = null; this.waits = new Set(); this.unsent = []; this.opening = false; }
  get relay() { return this.outside.desk.phoneRelay; }
  send(op, value) {
    if (this.relay?.socket?.readyState !== 1) return false;
    this.relay.send(op, 0, Buffer.isBuffer(value) || value instanceof Uint8Array ? Buffer.from(value) : Buffer.from(JSON.stringify(value)));
    return true;
  }

  // The server's time and its nonce come with every new line. The clock in between is one nobody can set.
  welcome(ai) {
    this.ai = ai?.on && ai.nonce ? { nonce: ai.nonce, now: Number(ai.now), at: performance.now() } : null;
    if (this.outside.wanted()) this.prove();
    this.woke();
  }
  lost() { this.ai = null; }
  time() { return this.ai ? this.ai.now + (performance.now() - this.ai.at) : NaN; }
  prove() {
    if (!this.ai) return;
    const key = this.outside.homeKey(), { home, account } = this.outside;
    this.send(AI.LINE, { v: 1, home, sig: key.sign(`rexdesk ai line 1|${this.ai.nonce}|${account}|${home}`) });
  }
  woke(told) { for (const wait of this.waits) wait(told); }
  until(check, ms) {
    return new Promise(resolve => {
      const done = found => { clearTimeout(timer); this.waits.delete(look); resolve(found); };
      const look = told => { if (check(told)) done(true); };
      const timer = setTimeout(() => done(false), ms);
      this.waits.add(look);
    });
  }
  // A line with outside AIs switched on, dialled now if there is none.
  async ready(ms = this.outside.waitMs) {
    if (this.ai) return true;
    if (!this.relay) return false;
    const found = this.until(() => this.ai, ms);
    this.opening = true;
    try { this.relay.dialForAi(); return await found; } finally { this.opening = false; }
  }
  named(cn, ms) { return this.until(told => told?.list?.some(each => each.cn === cn), ms); }

  frame(op, payload) {
    if (op === AI.CALL) return void this.call(Buffer.from(payload)).catch(error => this.outside.calls.failed(error));
    let said; try { said = JSON.parse(Buffer.from(payload).toString('utf8')); } catch { return; }
    if (op === AI.SECRET) {
      const secret = this.outside.secretAsked(said || {});
      if (secret) this.send(AI.SECRET_IS, { ask: said.ask, secret });
    } else if (op === AI.STATE) {
      this.outside.stated(said || {}); this.woke(said); this.flush();
    }
  }
  async call(bytes) {
    const taken = await this.outside.take(bytes), id = taken.head?.id;
    if (!id) return;
    if (taken.no) {
      this.send(AI.NO, { id, why: taken.no });
      // Our clock is off: a new line brings the server's time again.
      if (taken.no === 'time') this.relay.redial();
      return;
    }
    this.send(AI.GOT, { id });
    const body = await this.outside.run(taken.connection, taken);
    const box = await lock(taken.secret, 'up', { v: 1, id, cn: taken.head.cn }, body);
    this.answer({ box, cn: taken.head.cn, until: taken.head.at + ANSWER_MS, refusal: Boolean(body.refuse) });
  }
  // Off and Pause are looked at once more as the answer leaves. A line cut in the middle gets it on the next one.
  answer(each) {
    const connection = this.outside.get(each.cn);
    if (!each.refusal && (this.outside.settings().off || connection?.state === 'off' || connection?.state === 'paused')) return;
    if (!this.send(AI.ANSWER, each.box)) this.unsent.push(each);
  }
  flush() { for (const each of this.unsent.splice(0)) if (each.until > this.time()) this.answer(each); }
  close() { this.waits.clear(); this.unsent = []; }
}
