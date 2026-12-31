// The one place that takes a yes (CONTRACT section 7): whatever widens what an outside AI, or an agent that read
// outside words, may do. Only the person's own press counts, from this computer's window or a phone it said yes to.
import { createHash, randomBytes } from 'node:crypto';

const HOUR = 3_600_000, LONG = 300, HANDS_MS = 15_000;
// The only words that leave this file for a place that may not show the question itself.
export const TITLE = 'Something waits for you';

const hashOf = item => createHash('sha256').update(JSON.stringify([item.action, item.from, item.facts, item.details, item.choices, item.until])).digest('hex');
const cut = text => { const letters = [...text]; return letters.length > LONG ? `${letters.slice(0, LONG).join('')}… and ${letters.length - LONG} more letters` : text; };
const isLong = item => [...item.facts, ...item.details].some(text => [...text].length > LONG);

export class Question {
  constructor(desk, { now = Date.now } = {}) {
    // codes: the one-use code of each open question. Never stored: after a restart the window gets a new one.
    // running: the questions whose press is being carried out, so that closing reaches them too.
    // hands: how many agent actions with the mouse or keyboard run right now; handsAt: when the last one ended.
    Object.assign(this, { desk, now, handlers: new Map(), made: new WeakSet(), codes: new Map(), running: new Map(), hands: 0, handsAt: -Infinity });
  }
  // Said by whoever moves the mouse or types for an agent (src/mcp.js). Call what comes back when the action ended.
  agentHands() {
    this.hands++;
    let over = false;
    return () => { if (!over) { over = true; this.hands--; this.handsAt = this.now(); } };
  }
  // A press in the window can be an agent's mouse while it works, and for a moment after.
  agentAtWork(after = HANDS_MS) { return this.hands > 0 || this.now() - this.handsAt < after; }
  // What a press does is signed up by name at the start, so a question still works after a restart.
  signUp(name, handler) { this.handlers.set(name, handler); }
  words() { return `Answer this in Rex Desk on ${this.desk.peers?.self?.name || 'this computer'}`; }
  // by is what the server saw of the connection a press came in on, never what a message says.
  person(by) { return by?.window === true || Boolean(by?.phone && this.desk.phoneRelay?.approved(by.phone)); }

  // Parked, so a restart does not end it; sealed, so it never leaves this computer.
  async askPerson({ action, from = {}, facts = [], details = [], choices, hours = 1 / 6, then }) {
    const at = this.now(), item = {
      id: `oq_${randomBytes(12).toString('hex')}`, kind: 'outside', runId: '', action, from: { cn: from.cn || '', name: from.name || '', ...(from.owner ? { agent: from.agent, owner: from.owner } : {}) }, facts: facts.map(String), details: details.map(String), choices,
      until: new Date(at + hours * HOUR).toISOString(), home: this.desk.store.nodeId, then, title: TITLE, state: 'pending', parked: true, sealed: true, createdAt: new Date(at).toISOString(),
    };
    this.desk.store.put('interaction', item.id, item);
    void this.desk.telegram?.onOutside(item).catch(() => {});
    return this.shown(item);
  }

  pending() {
    const open = [];
    for (const item of this.desk.store.list('interaction')) {
      if (item.kind !== 'outside' || item.state !== 'pending') continue;
      if (Date.parse(item.until) > this.now()) open.push(item); else this.end(item);
    }
    return open;
  }
  find(id) { return this.pending().find(item => item.id === id); }
  end(item) { this.codes.delete(item.id); this.desk.store.put('interaction', item.id, { ...item, state: 'expired' }); }

  shown(item, whole = false) {
    const { id, action, from, facts, details, choices, until, home, createdAt: at, then } = item;
    // runId: the chat of the person's own agent that asks, so its card has the face of that agent.
    return { id, action, ...(then?.number ? { number: then.number } : {}), ...(action.startsWith('marked.') ? { runId: then?.runId } : {}), at, from, facts: whole ? facts : facts.map(cut), details: whole ? details : details.map(cut), choices, until, home, ...(isLong(item) ? { long: true } : {}) };
  }
  // The question with its code, for the person's own screen only.
  hand(id, by) {
    const item = this.person(by) && this.find(id);
    if (!item) return null;
    const hash = hashOf(item);
    let code = this.codes.get(id);
    if (code?.hash !== hash) this.codes.set(id, code = { once: randomBytes(24).toString('base64url'), hash });
    if (by.window) code.shown = true;
    return { ...this.shown(item), once: code.once };
  }
  waiting(by) { return this.pending().map(item => (by ? this.hand(item.id, by) : null) || this.shown(item)); }
  // A long text is shown cut; a yes counts only after the whole of it was opened on that screen.
  read(id, by) {
    const handed = this.hand(id, by);
    if (!handed) return null;
    const code = this.codes.get(id);
    (code.opened ||= new Set()).add(by.window ? 'window' : by.phone);
    return { ...this.shown(this.find(id), true), once: handed.once };
  }

  async press({ id, once, choice, by } = {}) {
    const item = this.person(by) && this.find(id), code = item && this.codes.get(id);
    if (!code || code.once !== once || code.hash !== hashOf(item) || !item.choices.some(each => each.id === choice)) return { refused: this.words() };
    if (choice !== 'no' && isLong(item) && !code.opened?.has(by.window ? 'window' : by.phone)) return { refused: 'Open the whole text first' };
    // Answered before anything runs, so a second press finds nothing.
    this.codes.delete(id);
    this.desk.store.put('interaction', id, { ...item, state: 'answered', answer: { action: choice === 'no' ? 'decline' : 'accept', choice }, answeredAt: new Date(this.now()).toISOString(), answeredBy: by.window ? 'window' : 'phone' });
    const pressed = Object.freeze({ action: item.action, cn: item.then.cn, values: { ...item.then, choice }, by, at: this.now() });
    this.made.add(pressed);
    const handler = this.handlers.get(item.then.do);
    if (!handler) return { why: 'failed' };
    let result, closed;
    this.running.set(id, item);
    try { result = await handler(pressed); }
    catch (error) { this.desk.store.event('', 'error', { message: `A yes could not be carried out: ${error.message}` }, false); return { why: 'failed' }; }
    finally { closed = !this.running.delete(id); }
    // "Show once more that it is you" comes first: then the same press is sent again, unless all off or Off closed it meanwhile.
    if (result?.why === 'confirm_needed') {
      if (closed) { this.end(item); return { why: 'failed' }; }
      this.codes.set(id, code); this.desk.store.put('interaction', id, item);
    }
    return result;
  }
  // A press that is itself the yes: nothing waits and nothing is stored. It counts like the press on a question, only from a person.
  straight({ action, cn = '', values = {}, by } = {}) {
    const handler = this.handlers.get(action);
    if (!this.person(by) || !handler) return { refused: this.words() };
    if (by.window && this.agentAtWork()) return { why: 'agent_hands' };
    const pressed = Object.freeze({ action, cn, values: Object.freeze({ ...values }), by, at: this.now() });
    this.made.add(pressed);
    return handler(pressed);
  }
  // Questions of the old way in: they mean nothing any more.
  forget(actions) { for (const item of this.desk ? this.pending() : []) if (actions.includes(item.action)) this.end(item); }
  isPressed(pressed, action, cn) { return Boolean(pressed) && this.made.has(pressed) && pressed.action === action && pressed.cn === cn; }

  // No cn: every question of any connection; what a marked chat or a tool asks stays open, and so does "Take it in":
  // nothing of that leaves this computer.
  close(cn, number) {
    const meant = item => (cn === undefined ? item.from.cn && item.action !== 'task.take-in' : item.from.cn === cn) && (number === undefined || item.then.number === number);
    for (const item of this.pending()) if (meant(item)) this.end(item);
    for (const [id, item] of this.running) if (meant(item)) this.running.delete(id);
  }
  // Is one on this computer's screen, where a moved mouse could answer it?
  onScreen() { return this.pending().some(item => this.codes.get(item.id)?.shown); }
  someoneWaits() { return this.pending().length > 0; }
}
