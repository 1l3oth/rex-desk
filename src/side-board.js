import { giftsFor, thingOf, withGifts } from '../public/side-gifts.js';

// The board on the right side of an agent's chat: a list of blocks, in the order they stand. An agent's own board is on the
// agent, the one for all agents is a shared record, so both are the same on every computer of the person.
export const BOARD = { blocks: 20, bytes: 8192, text: 2000, sizes: ['s', 'm', 'l'], looks: ['glass', 'solid', 'none'], colours: ['grey', 'blue', 'green', 'amber', 'coral', 'violet'] };
const KIND = 'sideboard', ALL = 'all', WORD = /^[a-z][a-z0-9-]{0,29}$/, NAME = /^[A-Za-z0-9_-]{1,40}$/, UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const oneOf = (list, value, first) => list.includes(value) ? value : first;

// What a block keeps for itself is plain data: texts, numbers, yes and no, lists of them.
function plain(value, depth = 0) {
  if (typeof value === 'string') return value.slice(0, BOARD.text);
  if (typeof value === 'boolean' || Number.isFinite(value)) return value;
  if (!value || typeof value !== 'object' || depth > 3) return null;
  if (Array.isArray(value)) return value.slice(0, 40).map(item => plain(item, depth + 1));
  const known = Object.entries(value).filter(([key]) => NAME.test(key) && !UNSAFE.has(key)).slice(0, 40);
  return Object.fromEntries(known.map(([key, item]) => [key, plain(item, depth + 1)]));
}

/** A board as it is kept. A block or view of a newer Rex Desk stays as it is; null means: no own board. */
export function cleanBoard(given) {
  if (given === null) return null;
  if (!Array.isArray(given)) throw new Error('A board is a list of blocks.');
  if (given.length > BOARD.blocks) throw new Error(`A board holds at most ${BOARD.blocks} blocks.`);
  const taken = new Set();
  const board = given.map((block, index) => {
    if (!WORD.test(block?.type || '')) throw new Error('A block needs a type.');
    let id = NAME.test(block.id || '') ? block.id : `b${index}`;
    while (taken.has(id)) id = `${id.slice(0, 36)}-${index}`;
    taken.add(id);
    const data = block.data && typeof block.data === 'object' && !Array.isArray(block.data) ? plain(block.data) : null;
    return {
      id, type: block.type, size: oneOf(BOARD.sizes, block.size, 'm'), view: WORD.test(block.view || '') ? block.view : '',
      look: oneOf(BOARD.looks, block.look, 'glass'), colour: oneOf(BOARD.colours, block.colour, 'grey'), ...(block.pinned === true ? { pinned: true } : {}), ...(data ? { data } : {}),
    };
  }).sort((left, right) => Number(right.pinned || false) - Number(left.pinned || false));
  if (Buffer.byteLength(JSON.stringify(board)) > BOARD.bytes) throw new Error('This board holds too much text.');
  return board;
}

/** The board Rex Desk brings. ui/src/side/boards.ts draws the same one (test/side-board.test.js compares them). */
export const BUILT_IN = [['now', 'm', 'line'], ['messages', 'm', 'talks'], ['gallery', 'm', 'tabs'], ['files', 's', 'names'], ['terminal', 's', 'last'], ['about', 'm', 'short']]
  .map(([type, size, view]) => ({ id: type, type, size, view, look: 'glass', colour: 'grey' }));

// A board that was saved before the Gallery was a block gets it by itself, after Messages. Every save from then on says so with
// this number, so a Gallery the person took off stays off, on each of their computers.
const VERSION = 2, GALLERY = BUILT_IN.find(block => block.type === 'gallery');
/** The board of a record (an agent, or the one for all) as it is shown; null: it has none. */
export function boardOf(record) {
  const board = record?.board || null;
  if (!board || record.boardVersion >= VERSION || board.some(block => block.type === 'gallery')) return board;
  const talks = board.findIndex(block => block.type === 'messages'), next = [...board];
  next.splice(talks < 0 ? Number(board[0]?.type === 'now') : talks + 1, 0, GALLERY);
  // One that is full stays as it is: with one more block the person could not save it any more.
  try { return cleanBoard(next); } catch { return board; }
}
/** The agent with this board as its own; null: with none. */
export function withBoard({ board: _old, boardVersion: _was, ...agent }, board) { return board ? { ...agent, board, boardVersion: VERSION } : agent; }

/** The board for every agent without one of its own; null is the one Rex Desk brings. */
export const boardForAll = store => boardOf(store.get(KIND, ALL));

const agentsWithBoard = store => store.list('specialist').filter(agent => agent.board);

/** What this agent shows when it has no board of its own; a clone shows the one of its agent. */
const restOf = (store, agent) => (agent.shadowOf && boardOf(store.get('specialist', agent.shadowOf))) || boardForAll(store) || BUILT_IN;

/** What was given to somebody who is still there, as far as this computer has the widget or page (src/side-gifts.js). */
export function giftsHere(store) {
  const there = ({ block: { data } = {}, who = {} }) => (!data?.widget || store.get('widget', data.widget)) && (!data?.page || store.get('livepage', data.page))
    && (who.kind !== 'room' || store.get('room', who.id)) && (who.kind !== 'agent' || store.get('specialist', who.id));
  return store.list('sidegift').filter(gift => gift.block && there(gift));
}
const giftsAt = (store, agent) => giftsFor(giftsHere(store), agent, agent.shadowOf ? store.get('specialist', agent.shadowOf) : null);
/** The board an agent shows: its own or the one it has without, and what was given to it. */
export function shownOn(store, agent) { const { gifts, off } = giftsAt(store, agent); return withGifts(boardOf(agent) || restOf(store, agent), gifts, off); }

// The blocks that keep their order between two boards: the longest row that stands the same way in both. The others were moved.
function steady(before, after) {
  const place = new Map(before.map((id, at) => [id, at])), row = after.filter(id => place.has(id)), best = [];
  row.forEach((id, at) => {
    const ahead = best.filter((one, index) => index < at && place.get(one.at(-1)) < place.get(id));
    best.push([...ahead.reduce((long, one) => one.length > long.length ? one : long, []), id]);
  });
  return new Set(best.reduce((long, one) => one.length > long.length ? one : long, []));
}
/** What a window changed, from `base` to `mine`, put onto the board as it is `now`: another window can have changed it meanwhile. */
export function mergeBoard(base, mine, now) {
  const before = new Map(base.map(block => [block.id, block])), after = new Map(mine.map(block => [block.id, block])), stays = steady([...before.keys()], [...after.keys()]);
  const changed = block => {
    const old = before.get(block.id), own = after.get(block.id); if (!old || !own) return block;
    const next = { ...block };
    for (const key of new Set([...Object.keys(old), ...Object.keys(own)])) if (JSON.stringify(old[key]) !== JSON.stringify(own[key])) next[key] = own[key];
    return next;
  };
  const there = new Map(now.filter(block => after.has(block.id) || !before.has(block.id)).map(block => [block.id, changed(block)]));
  const next = [...there.values()].filter(block => stays.has(block.id) || !after.has(block.id));
  mine.forEach((block, at) => {
    // One the other window took away stays away.
    if (stays.has(block.id) || (before.has(block.id) && !there.has(block.id))) return;
    const known = one => next.findIndex(({ id }) => id === one.id), left = mine.slice(0, at).map(known).filter(index => index >= 0), right = mine.slice(at + 1).map(known).find(index => index >= 0);
    next.splice(left.length ? left.at(-1) + 1 : right ?? 0, 0, there.get(block.id) || block);
  });
  return next;
}
/** The board to keep after a window changed it; `base` is what that window showed before. null: no own board. */
export function boardAfter(store, agent, { board, base }, rest = restOf(store, agent)) {
  const next = cleanBoard(board); if (!Array.isArray(base)) return next;
  const from = cleanBoard(base), now = cleanBoard(shownOn(store, agent));
  return JSON.stringify(from) === JSON.stringify(now) ? next : cleanBoard(mergeBoard(from, next || rest, now));
}

const OFF_MOST = 100;
/** `updated` with the board after a change. A gift that stood on the board and does so no more was taken off, only here. */
export function saveBoard(store, agent, updated, change) {
  const had = new Set(shownOn(store, agent).map(thingOf)), board = boardAfter(store, agent, change), has = new Set((board || restOf(store, agent)).map(thingOf));
  const { gifts, off: was } = giftsAt(store, agent), things = new Map(gifts.map(gift => [gift.id, thingOf(gift.block)]));
  // One this computer has no word of stays off: running pages are never sent here, and a gift can come later than the board.
  const still = was.filter(id => !has.has(things.get(id))), taken = [...things].filter(([, thing]) => had.has(thing) && !has.has(thing)).map(([id]) => id);
  const { boardOff: _was, ...next } = withBoard(updated, board), off = [...new Set([...still, ...taken])].slice(-OFF_MOST);
  return off.length ? { ...next, boardOff: off } : next;
}

/** A new block on the agent's own board, which begins as the one it shows today: second when the first one is Now, else in front. */
export function putOnBoard(store, agentId, block) {
  const agent = store.get('specialist', agentId); if (!agent) throw new Error('That agent is gone.');
  const next = [...shownOn(store, agent)];
  if (next.length >= BOARD.blocks) throw new Error(`The board is full (${BOARD.blocks} blocks). Ask the person to remove one first.`);
  next.splice(next[0]?.type === 'now' ? 1 : 0, 0, block);
  store.put('specialist', agentId, withBoard(agent, cleanBoard(next)));
}

/** Every board there is: the agents' own ones, the one for all, and what was given to others. */
export const allBoards = store => [boardForAll(store), giftsHere(store).map(gift => gift.block), ...agentsWithBoard(store).map(agent => shownOn(store, agent))].filter(Boolean);

// For everybody it is nobody's gift any more.
const ungiven = board => board && board.map(({ data, ...block }) => { const { given: _given, ...rest } = data || {}; return Object.keys(rest).length ? { ...block, data: rest } : block; });

/** Makes one board the default; `of` is the agent it was arranged at. The agents' own boards go, except those in `own` (Undo gives back what this returned). */
export function setBoardForAll(store, { board = null, own = {}, base, of = '' }) {
  const from = store.get('specialist', String(of)), next = ungiven(from ? boardAfter(store, from, { board, base }, BUILT_IN) : cleanBoard(board));
  const before = { board: boardForAll(store), own: Object.fromEntries(agentsWithBoard(store).map(agent => [agent.id, boardOf(agent)])) };
  const back = new Map(Object.entries(own || {}).map(([id, list]) => [id, cleanBoard(list)]));
  // All or nothing: a stop in the middle would take boards away without an Undo.
  store.transaction(() => {
    store.put(KIND, ALL, withBoard({ id: ALL, board: null }, next));
    const changed = new Set([...Object.keys(before.own), ...back.keys()]);
    for (const id of changed) {
      const agent = store.get('specialist', id); if (!agent) continue;
      const to = back.get(id) || null;
      if (JSON.stringify(boardOf(agent)) !== JSON.stringify(to)) store.put('specialist', id, withBoard(agent, to));
    }
  });
  return before;
}
