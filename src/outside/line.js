// The live line to our server as outside AIs use it: "I am the home computer", calls down, answers up.
import { lock } from './box.js';

export const AI = { LINE: 0x50, CALL: 0x51, GOT: 0x52, ANSWER: 0x53, STATE: 0x57, NO: 0x58 };
const ANSWER_MS = 40_000, PROOF_MS = 5000, AGAIN_MS = 2000, PROOFS = 6;

export class OutsideLine {
  constructor(outside) { this.outside = outside; this.ai = null; this.unsent = []; this.tries = 0; this.timer = null; }
  get relay() { return this.outside.desk.phoneRelay; }
  send(op, value) {
    if (this.relay?.socket?.readyState !== 1) return false;
    this.relay.send(op, 0, Buffer.isBuffer(value) || value instanceof Uint8Array ? Buffer.from(value) : Buffer.from(JSON.stringify(value)));
    return true;
  }

  // The server's time and its nonce come with every new line. The clock in between is one nobody can set.
  welcome(ai) {
    this.lost();
    this.ai = ai?.on && ai.nonce ? { nonce: ai.nonce, now: Number(ai.now), at: performance.now() } : null;
    this.outside.welcomed();
    if (this.outside.wanted()) this.prove();
  }
  lost() { this.ai = null; this.quiet(); }
  quiet() { clearTimeout(this.timer); this.timer = null; }
  time() { return this.ai ? this.ai.now + (performance.now() - this.ai.at) : NaN; }
  // "I am the home computer", said again while no word comes back: six times on one line, then no more.
  prove() { this.tries = 0; this.proof(); }
  proof() {
    this.quiet();
    if (!this.ai || this.tries >= PROOFS) return;
    this.tries++;
    const key = this.outside.homeKey(), { home, account } = this.outside;
    this.send(AI.LINE, { v: 1, home, sig: key.sign(`rexdesk ai line 1|${this.ai.nonce}|${account}|${home}`) });
    this.later(PROOF_MS);
  }
  later(ms) { this.quiet(); this.timer = setTimeout(() => this.proof(), ms); this.timer.unref?.(); }
  // The line is dialled, or proves itself again. Nobody waits for it.
  start() { if (this.ai) this.prove(); else this.relay?.dialForAi(); }

  frame(op, payload) {
    if (op === AI.CALL) return void this.call(Buffer.from(payload)).catch(error => this.outside.calls.failed(error));
    let said; try { said = JSON.parse(Buffer.from(payload).toString('utf8')); } catch { return; }
    if (op !== AI.STATE) return;
    // The server could not take the proof: once more in a moment.
    if (said?.error === true) return this.later(AGAIN_MS);
    this.quiet();
    this.outside.stated(said || {}); this.flush();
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
  close() { this.quiet(); this.unsent = []; }
}
