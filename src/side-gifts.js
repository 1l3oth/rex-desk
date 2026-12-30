import { createHash } from 'node:crypto';
import { reaches, thingOf } from '../public/side-gifts.js';
import { boardOf, cleanBoard, withBoard } from './side-board.js';

// "Who has it": gives widgets of one board to an agent, a desk, a group chat or everyone, and takes them back.
const KIND = 'sidegift', ID = /^[A-Za-z0-9_-]{1,80}$/, WHO = new Set(['agent', 'group', 'pinned', 'team', 'computer', 'room', 'all']);
const missing = text => Object.assign(new Error(text), { status: 404 });
const idsOf = list => [...new Set((Array.isArray(list) ? list : []).map(String).filter(one => ID.test(one)))].slice(0, 500);
const here = store => store.nodeId || '';

/** The members of a desk as this computer has them now; null: that desk is gone. */
function membersNow(store, who) {
  const { agents = {}, groups = [] } = store.get('sidebar', 'main') || {};
  if (who.kind === 'pinned') return { agents: idsOf(agents.pins) };
  if (who.kind === 'team') return { not: idsOf(groups.flatMap(group => group.agents || [])) };
  if (who.kind !== 'group') return {};
  const group = groups.find(one => one.id === who.id);
  return group ? { agents: idsOf(group.agents) } : null;
}
function whoFor(store, given) {
  const kind = String(given?.kind || ''), id = String(given?.id || '');
  if (!WHO.has(kind) || (id && !/^[^\p{Cc}<>"]{1,120}$/u.test(id))) throw new Error('Say who gets it: an agent, a desk, a group chat or everyone.');
  if (kind === 'agent' && !store.get('specialist', id)) throw missing('That agent is gone.');
  if (kind === 'room' && !store.get('room', id)) throw missing('That group chat is gone.');
  const members = membersNow(store, { kind, id }); if (!members) throw missing('That group is gone.');
  const at = ['group', 'pinned', 'team'].includes(kind) ? { at: here(store) } : {};
  return { kind, id: kind === 'all' ? '' : id, ...at, ...members };
}
const idFor = (from, block) => `g-${createHash('sha256').update(`${from}|${thingOf(block)}`).digest('hex').slice(0, 16)}`;
/** Its first agent and its name stay when somebody who was given it gives it on. */
function giftOf(store, from, block) {
  const had = block.data?.given ? store.get(KIND, block.data.given) : null; if (had) return had;
  const { given: _given, ...data } = block.data || {}, { pinned: _pinned, ...rest } = block, plain = { ...rest };
  if (Object.keys(data).length) plain.data = data; else delete plain.data;
  return { id: idFor(from, block), agentId: from, block: plain };
}
const everyAgent = store => store.list('specialist').filter(agent => !agent.shadowOf);
const agentAsWas = agent => ({ id: agent.id, board: boardOf(agent), off: agent.boardOff || [] });
function putAgent(store, id, board, off) {
  const agent = store.get('specialist', id); if (!agent) return;
  const { boardOff: _was, ...next } = withBoard(agent, board);
  store.put('specialist', id, off.length ? { ...next, boardOff: off } : next);
}
function putGift(store, gift, who) {
  if (who.kind === 'agent' && who.id === gift.agentId) { store.delete(KIND, gift.id); return; }
  const { _v, node, ...rest } = gift;
  store.put(KIND, gift.id, { ...rest, who, at: rest.at || new Date().toISOString() });
}
/** The blocks as they stand on the board of somebody who gets the whole board. */
const handed = (board, gifts) => board.map((block, at) => {
  const { pinned, ...rest } = gifts[at].block, own = pinned || block.pinned ? { ...rest, pinned: true } : rest;
  return block.data?.widget || block.data?.page ? { ...own, id: gifts[at].id, data: { ...own.data, given: gifts[at].id } } : { ...own, id: block.id };
});

/**
 * Gives `blocks` of the board of `from` to `who`; with `whole` everybody it reaches gets that board. Answers with how it was,
 * for Undo. Giving it to the agent it comes from takes it back from the others.
 */
export function give(store, { from, who: given, blocks, whole = false }) {
  const agent = store.get('specialist', String(from || '')); if (!agent) throw missing('That agent is gone.');
  const who = whoFor(store, given), board = cleanBoard(blocks) || [], owner = agent.shadowOf || agent.id, gifts = board.map(block => giftOf(store, owner, block));
  const copies = whole && who.kind !== 'room', ids = new Set(gifts.map(gift => gift.id)), meant = copies ? gifts.filter(gift => gift.block.data?.widget || gift.block.data?.page) : gifts;
  const reached = everyAgent(store).filter(one => reaches(who, one)), others = copies ? reached.filter(one => one.id !== owner) : [];
  const wantsBack = reached.filter(one => (one.boardOff || []).some(id => ids.has(id))), touched = [...new Map([...others, ...wantsBack].map(one => [one.id, one])).values()];
  const before = { gifts: meant.map(gift => ({ id: gift.id, gift: store.get(KIND, gift.id) || null })), agents: touched.map(agentAsWas) };
  store.transaction(() => {
    for (const gift of meant) putGift(store, gift, who);
    for (const one of touched) {
      const off = (one.boardOff || []).filter(id => !ids.has(id));
      putAgent(store, one.id, others.includes(one) ? cleanBoard(handed(board, gifts)) : one.board && boardOf(one), off);
    }
  });
  return before;
}
/** Puts back how it was before `give`. */
export function takeBack(store, before) {
  const gifts = (Array.isArray(before?.gifts) ? before.gifts : []).slice(0, 20), agents = (Array.isArray(before?.agents) ? before.agents : []).slice(0, 500);
  store.transaction(() => {
    for (const { id, gift } of gifts) {
      if (!/^g-[a-f0-9]{16}$/.test(id || '')) continue;
      if (!gift) { store.delete(KIND, id); continue; }
      const [block] = cleanBoard([gift.block]), owner = store.get('specialist', String(gift.agentId || ''));
      if (owner) putGift(store, { id, agentId: owner.id, block, at: String(gift.at || '').slice(0, 40) }, whoFor(store, gift.who));
    }
    for (const { id, board, off } of agents) putAgent(store, String(id), cleanBoard(board ?? null), idsOf(off));
  });
  return {};
}
/** Takes one off the right side of a group chat. */
export function takeFromRoom(store, id) {
  const gift = store.get(KIND, String(id)); if (gift?.who?.kind !== 'room') throw missing('That widget is gone.');
  store.delete(KIND, gift.id); return { gifts: [{ id: gift.id, gift }], agents: [] };
}
/** After somebody changed the desks of the left side here: who joined one has its widgets, who left has them no longer. */
export function desksChanged(store) {
  for (const gift of store.list(KIND)) {
    const { who } = gift; if (who?.at === undefined || (who.at && who.at !== here(store))) continue;
    const members = membersNow(store, who);
    if (!members) store.delete(KIND, gift.id);
    else if (JSON.stringify({ ...who, ...members }) !== JSON.stringify(who)) putGift(store, gift, { ...who, ...members });
  }
}
/** What the page needs: PUT gives, PATCH puts back, DELETE takes one off a group chat. */
export async function giftRoute(store, request, { url, json, body, response }) {
  if (request.method === 'PUT') return json(response, 200, give(store, await body(request)));
  if (request.method === 'PATCH') return json(response, 200, takeBack(store, await body(request)));
  if (request.method === 'DELETE') return json(response, 200, takeFromRoom(store, url.searchParams.get('id') || ''));
  return json(response, 405, { error: 'Not found.' });
}

