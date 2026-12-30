import { randomUUID } from 'node:crypto';
import { brainOf } from './shadow-clone.js';
import { readyWidget } from './ready-widgets.js';
import { allBoards, putOnBoard } from './side-board.js';
import { colourHint } from './widget-colours.js';
import { WANTS, readAnew, widgetData } from './widget-data.js';

// Small live widgets an agent makes for the right side of a chat (docs/MAP.md, "Widgets"). A widget is a page in a locked frame
// (src/widget-page.js), names of live data (src/widget-data.js) and names of switches. It is saved with its agent, so it is on
// every computer of the person; the person's yes to its switches stays on the computer it was given on.
export const WIDGET = { page: 60000, title: 40, wish: 300, values: 4096, each: 40, troubles: 5, spare: 14 * 86400000 };
const KIND = 'widget', YES = 'widgetyes', WORD = /^w-[0-9a-f]{8}$/;
const REST = 400, MINUTE = 60000, ORDERS = 30;
// A browser counts one press for about 5 seconds. In that time only the same big switch works again (off, and on again), never a second one.
const PRESS = 5000;

const yes = value => value === true || value === 'true' || value === 'on';
const act = (id, params) => (desk, value) => desk.computer.run(id, params(value));
// here: only from the computer itself, or the person would cut the line they come through. free: needs no yes, a real press is enough.
// big: one press is for one of them.
const SWITCHES = {
  quiet: { says: 'Do not disturb for so many minutes (0 = off)', free: true, run: (desk, value) => { desk.notifier.setPrefs({ dndMinutes: Math.min(720, Math.max(0, Number(value) || 0)) }); } },
  volume: { says: 'the volume, 0 to 100', computer: true, run: act('volume_set', value => ({ level: Number(value) || 0 })) },
  mute: { says: 'sound off (true) or on (false)', computer: true, run: (desk, value) => desk.computer.run(yes(value) ? 'mute' : 'unmute') },
  media: { says: 'play_pause, next or previous', computer: true, run: act('media', value => ({ key: String(value || 'play_pause') })) },
  dark_mode: { says: 'dark (true) or light (false)', computer: true, big: true, run: act('dark_mode', value => ({ on: yes(value) })) },
  battery_saver: { says: 'on (true) or off (false)', computer: true, big: true, run: act('battery_saver', value => ({ on: yes(value) })) },
  wifi: { says: 'on (true) or off (false); only at the computer itself', computer: true, here: true, big: true, run: act('wifi', value => ({ on: yes(value) })) },
  bluetooth: { says: 'on (true) or off (false); only at the computer itself', computer: true, here: true, big: true, run: act('bluetooth', value => ({ on: yes(value) })) },
};
export const DOES = Object.keys(SWITCHES);
export const doesText = () => DOES.map(name => `- ${name}: ${SWITCHES[name].says}`).join('\n');

const line = (value, size) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, size);
function names(given, known, what) {
  const list = [...new Set([].concat(given || []).map(String))], strange = list.filter(name => !known.includes(name));
  if (strange.length) throw new Error(`There is no ${what} "${strange.join('", "')}". There is: ${known.join(', ')}.`);
  return list;
}
// None of these work in the locked frame; told at once, the agent does not have to find out.
const LOCKED = [[/<(iframe|frame|frameset|fencedframe|object|embed|portal)\b/i, 'a frame inside it'], [/<base\b/i, 'a base address'],
  [/<link\b/i, 'a style or font from elsewhere: put the styles into the page'],
  [/<script(?!\s*>|\s+type=["']?(?:module|text\/javascript)["']?\s*>)/i, 'any script but a plain <script> in the page itself'], [/http-equiv/i, 'rules of its own']];
const ONLINE = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|localStorage|indexedDB)\b/;
function pageOf(given) {
  const page = String(given ?? '');
  if (!page.trim()) throw new Error('A widget needs its page: a piece of HTML with its own styles and script.');
  if (Buffer.byteLength(page) > WIDGET.page) throw new Error(`The page is too big: ${WIDGET.page / 1000} KB at most.`);
  for (const [shape, what] of LOCKED) if (shape.test(page)) throw new Error(`A widget cannot have ${what}.`);
  return page;
}
function valuesOf(given) {
  const values = given && typeof given === 'object' && !Array.isArray(given) ? given : null, text = values && JSON.stringify(values);
  if (!values) throw new Error('Give the values as names with their numbers or texts.');
  if (Buffer.byteLength(text) > WIDGET.values) throw new Error(`Too many values: ${WIDGET.values / 1024} KB at most.`);
  return JSON.parse(text);
}
const LOOK = 'Wait a few seconds, then call desk_widget with action "read" and this id: when shown has a time and wentWrong is empty, it works. Repair what stands in wentWrong.';
const hints = page => [...(ONLINE.test(page) ? ['It cannot reach the web or save anything itself. Look numbers up yourself and hand them over with do: "values".'] : []), ...colourHint(page)];

export class Widgets {
  constructor(desk) { Object.assign(this, { desk, troubles: new Map(), orders: new Map(), shownAt: new Map() }); }
  get store() { return this.desk.store; }
  get(id) {
    const widget = WORD.test(id || '') ? this.store.get(KIND, id) : null;
    if (!widget) throw Object.assign(new Error('That widget is gone.'), { status: 404 });
    return widget;
  }
  allowed(id) { return this.store.get(YES, id)?.does || []; }
  /** For the page: everything but the widget's own page and values. */
  view() { return this.store.list(KIND).map(({ page, values, ...rest }) => ({ ...rest, bytes: page.length, allowed: this.allowed(rest.id) })); }

  // What an agent may do: make its own, change its own. A clone's widgets belong to the agent it is a clone of.
  own(agentId, id) {
    const widget = this.get(id);
    if (widget.agentId !== brainOf(this.store, agentId)) throw new Error('That widget belongs to another agent.');
    return widget;
  }
  /** Its page and what it needs; put: keeps it, together with the place it gets. */
  create(owner, input, put = () => {}) {
    const title = line(input.title, WIDGET.title), page = pageOf(input.page);
    if (!title) throw new Error('Give the widget a short title, like "Tokens today".');
    this.tidy(owner);
    const mine = this.store.list(KIND).filter(widget => widget.agentId === owner).length;
    if (mine >= WIDGET.each) throw new Error(`You have ${WIDGET.each} widgets already. Change one of them, or ask the person to remove some.`);
    const at = new Date().toISOString(), id = `w-${randomUUID().slice(0, 8)}`;
    const widget = {
      id, agentId: owner, title, page, wants: names(input.wants, WANTS, 'live data'), does: names(input.does, DOES, 'switch'), wish: line(input.wish, WIDGET.wish),
      ...(input.values ? { values: valuesOf(input.values), valuesAt: at } : {}), ...(input.ready ? { ready: input.ready } : {}), createdAt: at, changedAt: at,
    };
    this.store.transaction(() => { this.store.put(KIND, id, widget); put(id); }); return widget;
  }
  make(agentId, input) {
    const owner = brainOf(this.store, agentId);
    // A clone shows the board of its agent until it has its own.
    const board = this.store.get('specialist', agentId)?.board ? agentId : owner;
    const { id, title, page } = this.create(owner, { ...input, ready: '' }, made => putOnBoard(this.store, board, { id: made, type: 'made', size: input.size || 'm', data: { widget: made } }));
    return { id, title, hints: hints(page), next: `It is on the board at the right side of your chat now. ${LOOK}` };
  }
  /** One that comes with Rex Desk, as the agent's own. The page puts it on the board; one the person removed before comes back. */
  take(id, { agent, title }) {
    const ready = readyWidget(id), owner = this.store.get('specialist', agent || '') && brainOf(this.store, agent);
    if (!ready || !owner) throw Object.assign(new Error('That widget is gone.'), { status: 404 });
    const had = this.store.list(KIND).find(widget => widget.agentId === owner && widget.ready === ready.ready && !this.onBoard(widget.id));
    return { id: (had || this.create(owner, { ...ready, title })).id };
  }
  change(agentId, input) {
    const widget = this.own(agentId, input.id), next = { ...widget, changedAt: new Date().toISOString() };
    if (input.title !== undefined) next.title = line(input.title, WIDGET.title) || widget.title;
    // With another page it is the agent's own work, no longer the one that came with Rex Desk.
    if (input.page !== undefined) { next.page = pageOf(input.page); delete next.ready; }
    if (input.wants !== undefined) next.wants = names(input.wants, WANTS, 'live data');
    if (input.does !== undefined) next.does = names(input.does, DOES, 'switch');
    if (input.wish !== undefined) next.wish = line(input.wish, WIDGET.wish);
    this.store.put(KIND, widget.id, next); this.troubles.delete(widget.id); this.shownAt.delete(widget.id);
    return { id: widget.id, title: next.title, hints: hints(next.page), next: LOOK };
  }
  values(agentId, input) {
    const widget = this.own(agentId, input.id);
    this.store.put(KIND, widget.id, { ...widget, values: valuesOf(input.values), valuesAt: new Date().toISOString() });
    return { id: widget.id, title: widget.title };
  }
  /** How it went on the board since its last change; shown is empty until somebody had it in sight. */
  went(id) { return { onBoard: this.onBoard(id), shown: this.shownAt.get(id) || '', wentWrong: this.troubles.get(id) || [] }; }
  read(agentId, id) {
    if (id) { const { _v, node, ...widget } = this.own(agentId, id); return { ...widget, ...this.went(id) }; }
    const owner = brainOf(this.store, agentId), mine = this.store.list(KIND).filter(widget => widget.agentId === owner);
    return { widgets: mine.map(({ id: one, title, wants, does }) => ({ id: one, title, wants, does, ...this.went(one) })) };
  }
  onBoard(id) { return allBoards(this.store).some(board => board.some(block => block.data?.widget === id)); }
  // One the person removed stays for a while (Undo, another board), then it goes: from the computer it was made on, which knows its boards best.
  // off: since when it stands on no board.
  tidy(agentId) {
    const owner = brainOf(this.store, agentId), now = new Date().toISOString(), old = new Date(Date.now() - WIDGET.spare).toISOString();
    for (const widget of this.store.list(KIND)) {
      if (widget.agentId !== owner || (widget.node || '') !== (this.store.nodeId || '')) continue;
      const { off, ...rest } = widget, on = this.onBoard(widget.id);
      if (on && off) this.store.put(KIND, widget.id, rest);
      if (!on && !off) this.store.put(KIND, widget.id, { ...rest, off: now });
      if (!on && off < old) this.drop(widget.id);
    }
  }
  drop(id) { this.store.delete(KIND, id); this.store.delete(YES, id); for (const kept of [this.troubles, this.orders, this.shownAt]) kept.delete(id); }
  /** After its agent was removed. One that also stands on another agent's board stays. */
  dropAgent(agentId) { for (const widget of this.store.list(KIND)) if (widget.agentId === agentId && !this.onBoard(widget.id)) this.drop(widget.id); }

  // What the page asks for.
  /** What runs under this id: one an agent made, or one that comes with Rex Desk. */
  running(id) { return readyWidget(id) || this.get(id); }
  data(id, agentId) {
    const widget = this.running(id), agent = this.store.get('specialist', agentId || '') || this.store.get('specialist', widget.agentId);
    if (!agent) throw Object.assign(new Error('That agent is gone.'), { status: 404 });
    this.shownAt.set(id, new Date().toISOString());
    return widgetData(this.desk, widget, agent);
  }
  /** does: the switches the question named. Only for those counts the yes: the agent may have changed the widget meanwhile. */
  allow(id, { yes: given, does: shown }) {
    const widget = this.get(id), does = widget.does.filter(name => Array.isArray(shown) && shown.includes(name));
    if (given === true && does.length) this.store.put(YES, id, { id, does, at: new Date().toISOString() }); else this.store.delete(YES, id);
    return { allowed: this.allowed(id) };
  }
  // here: the person sits at this computer. Answers with a reason the page has words for.
  async order(id, { what, value }, { here = false } = {}) {
    const widget = this.get(id), one = SWITCHES[what];
    if (!one || !widget.does.includes(what)) return { ok: false, why: 'unknown' };
    if (one.here && !here) return { ok: false, why: 'here' };
    if (one.computer && (!this.desk.computer || this.store.config().control?.enabled === false)) return { ok: false, why: 'off' };
    if (!one.free && !this.allowed(id).includes(what)) return { ok: false, why: 'ask', ask: widget.does.filter(name => SWITCHES[name] && !SWITCHES[name].free) };
    if (this.tooMany(id, one.big ? what : '')) return { ok: false, why: 'often' };
    try { await one.run(this.desk, value); } catch (error) { return { ok: false, why: 'failed', text: line(error.message, 200) }; }
    readAnew(this.desk); return { ok: true };
  }
  tooMany(id, big) {
    const now = Date.now(), list = (this.orders.get(id) || []).filter(order => now - order.at < MINUTE), last = list.at(-1)?.at || 0;
    const other = big && list.some(order => order.big && order.big !== big && now - order.at < PRESS);
    if (list.length >= ORDERS || now - last < REST || other) return true;
    this.orders.set(id, [...list, { at: now, big }]); return false;
  }
  trouble(id, { text }) {
    const said = line(text, 300), list = (this.troubles.get(this.get(id).id) || []).filter(item => item.text !== said);
    if (said) this.troubles.set(id, [...list, { text: said, at: new Date().toISOString() }].slice(-WIDGET.troubles));
    return { ok: true };
  }
}
