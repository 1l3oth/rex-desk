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
      look: oneOf(BOARD.looks, block.look, 'glass'), colour: oneOf(BOARD.colours, block.colour, 'grey'), ...(data ? { data } : {}),
    };
  });
  if (Buffer.byteLength(JSON.stringify(board)) > BOARD.bytes) throw new Error('This board holds too much text.');
  return board;
}

/** The board Rex Desk brings. ui/src/side/boards.ts draws the same one (test/side-board.test.js compares them). */
export const BUILT_IN = [['now', 'm', 'line'], ['messages', 'm', 'talks'], ['files', 's', 'names'], ['terminal', 's', 'last'], ['about', 'm', 'short']]
  .map(([type, size, view]) => ({ id: type, type, size, view, look: 'glass', colour: 'grey' }));

/** The board for every agent without one of its own; null is the one Rex Desk brings. */
export const boardForAll = store => store.get(KIND, ALL)?.board || null;

const agentsWithBoard = store => store.list('specialist').filter(agent => agent.board);

/** A new block on the agent's own board, which begins as the one it shows today: second when the first one is Now, else in front. */
export function putOnBoard(store, agentId, block) {
  const agent = store.get('specialist', agentId); if (!agent) throw new Error('That agent is gone.');
  const next = [...agent.board || boardForAll(store) || BUILT_IN];
  if (next.length >= BOARD.blocks) throw new Error(`The board is full (${BOARD.blocks} blocks). Ask the person to remove one first.`);
  next.splice(next[0]?.type === 'now' ? 1 : 0, 0, block);
  store.put('specialist', agentId, { ...agent, board: cleanBoard(next) });
}

/** Every board there is: the agents' own ones and the one for all. */
export const allBoards = store => [boardForAll(store), ...agentsWithBoard(store).map(agent => agent.board)].filter(Boolean);

/** Makes one board the default. The agents' own boards go, except those in `own` (Undo gives back what this returned). */
export function setBoardForAll(store, { board = null, own = {} }) {
  const next = cleanBoard(board), before = { board: boardForAll(store), own: Object.fromEntries(agentsWithBoard(store).map(agent => [agent.id, agent.board])) };
  const back = new Map(Object.entries(own || {}).map(([id, list]) => [id, cleanBoard(list)]));
  // All or nothing: a stop in the middle would take boards away without an Undo.
  store.transaction(() => {
    store.put(KIND, ALL, { id: ALL, board: next });
    const changed = new Set([...Object.keys(before.own), ...back.keys()]);
    for (const id of changed) {
      const agent = store.get('specialist', id); if (!agent) continue;
      const { board: had, ...rest } = agent, to = back.get(id) || null;
      if (JSON.stringify(had || null) !== JSON.stringify(to)) store.put('specialist', id, to ? { ...rest, board: to } : rest);
    }
  });
  return before;
}
