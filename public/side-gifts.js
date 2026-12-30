// What a person gave to others: one widget for an agent, a desk of the left side, a group chat or everyone. The desk
// (src/side-gifts.js) and the page (ui/src/side) both ask here, so they always show the same board.
// who: { kind, id, agents, not }. A desk the person made (a group, the pinned ones) has its members in `agents`; a team is
// everybody of a project, without those in `not`, who sit at another desk.
const MOST = 20;
const HAS = {
  all: () => true,
  agent: (who, agent) => agent.id === who.id,
  group: (who, agent) => (who.agents || []).includes(agent.id),
  pinned: (who, agent) => (who.agents || []).includes(agent.id),
  team: (who, agent) => agent.id !== 'main' && (agent.projectSlug || '') === who.id && !(who.not || []).includes(agent.id),
  computer: (who, agent) => agent.id !== 'main' && (agent.node || '') === who.id,
};
/** Whether this agent has it. A group chat has its own right side, so nobody has it through one. */
export const reaches = (who, agent) => Boolean(HAS[who?.kind]?.(who, agent));
/**
 * What makes two blocks the same thing: the widget, the page, or the kind.
 * @param {{ type: string, data?: Record<string, unknown> }} block
 * @returns {string}
 */
export const thingOf = ({ type, data }) => [data?.widget, data?.page].find(one => typeof one === 'string' && one) || type;

/** The board with what was given to its agent. `off`: what the person took off this one board. */
export function withGifts(board, gifts, off = []) {
  const here = new Set(gifts.map(gift => gift.id)), next = board.filter(block => !block.data?.given || here.has(block.data.given)), has = new Set(next.map(thingOf));
  for (const { id, block } of [...gifts].sort((left, right) => String(left.at).localeCompare(String(right.at)))) {
    if (off.includes(id) || has.has(thingOf(block)) || next.length >= MOST) continue;
    has.add(thingOf(block));
    const pins = next.filter(one => one.pinned).length, place = next[0]?.type === 'now' ? 1 : 0;
    next.splice(Math.max(pins, place), 0, { ...block, id, data: { ...block.data, given: id } });
  }
  return next;
}
/** The gifts of an agent, and what it took off. A clone has what its agent has, until it has a board of its own. */
export function giftsFor(gifts, agent, parent) {
  const own = parent && !agent.board ? parent : agent;
  return { gifts: gifts.filter(gift => reaches(gift.who, parent || agent)), off: own.boardOff || [] };
}
