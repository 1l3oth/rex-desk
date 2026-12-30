import { reaches, thingOf } from '../../../public/side-gifts.js';
import { api } from '../lib/api';
import { still } from '../lib/calm';
import { teamName } from '../lib/desks';
import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { useSeated } from '../lib/seated';
import { useUi } from '../lib/ui-store';
import { boardNow, hush, idOf, tell } from './arrange';
import { nameOf } from './blocks';
import { holdPlaces } from './glide';
import { forEveryone } from './sheet';
import type { Block, BoardAgent, BoardSnap, Gift, Who } from './types';

// Who has a widget, and giving it to others: one agent, a desk of the left side, a group chat or everyone (src/side-gifts.js).
type Before = { gifts: unknown[]; agents: unknown[] };
const desk = () => queryClient.getQueryData<BoardSnap>(['state']);
const people = (snap: BoardSnap): BoardAgent[] => [...(snap.mainAgent ? [{ ...snap.mainAgent, id: 'main', main: true }] : []), ...(snap.specialists || []).filter(agent => !agent.shadowOf)];
/** A clone gives in the name of its agent. */
const ownerOf = (agent: BoardAgent) => agent.shadowOf || idOf(agent);

/** The gift this block came with, or the one its agent made of it. */
export function giftOf(snap: BoardSnap, agent: BoardAgent, block: Block): Gift | undefined {
  const given = block.data?.given, owner = ownerOf(agent);
  return snap.sideGifts?.find(gift => given ? gift.id === given : gift.agentId === owner && thingOf(gift.block) === thingOf(block));
}
/** What the desk or the chat is called in a sentence; `many` when it is several people. */
export function nameOfWho(snap: BoardSnap, { kind, id }: Who): { name: string; many: boolean } {
  const one = (name: string) => ({ name, many: false }), team = (name: string) => /agents$/i.test(name) ? { name, many: true } : one(t`The ${name} team`);
  if (kind === 'all') return one(t('Everyone'));
  if (kind === 'agent') return one(people(snap).find(agent => idOf(agent) === id)?.name || t('Agent'));
  if (kind === 'room') return one(snap.rooms?.find(room => room.id === id)?.name || t('Group chat'));
  if (kind === 'group') return team(snap.sidebar?.groups?.find(group => group.id === id)?.name || t('Group'));
  if (kind === 'pinned') return { name: t('The pinned agents'), many: true };
  if (kind === 'computer') return { name: t`The agents on ${people(snap).find(agent => agent.node === id)?.device || t('another computer')}`, many: true };
  return id ? team(teamName(id)) : { name: t('The other agents'), many: true };
}
/** Everybody who has it through this, as they sit on the left side. */
export function whoHas(snap: BoardSnap, who: Who): BoardAgent[] {
  if (who.kind !== 'room') return people(snap).filter(agent => reaches(who, { ...agent, id: idOf(agent) }));
  const members = new Set((snap.rooms?.find(room => room.id === who.id)?.members || []).map(member => typeof member === 'string' ? member : member.id));
  return people(snap).filter(agent => members.has(idOf(agent)));
}
export const hasNow = ({ name, many }: { name: string; many: boolean }, thing: string) => many ? t`${name} have ${thing} now` : t`${name} has ${thing} now`;

/** Those who get it jump a little on the left side, one after the other. */
function hop(list: BoardAgent[]) {
  if (still()) return;
  for (const [at, agent] of list.entries()) {
    for (const face of document.querySelectorAll<HTMLElement>(`#rail [data-drag-id="${CSS.escape(idOf(agent))}"] :is(.face, .avwrap)`)) {
      if (face.classList.contains('avwrap') && face.closest('.face')) continue;
      face.animate([{ translate: '0 0' }, { translate: '0 -10px', offset: 0.35 }, { translate: '0 0' }], { duration: 640, delay: at * 90, easing: 'cubic-bezier(.3,1.32,.45,1)' });
    }
  }
}
const say = (error: unknown) => useUi.getState().say(error instanceof Error ? error.message : t('That did not work. Try again.'), true);
const fresh = async () => { holdPlaces(); await queryClient.refetchQueries({ queryKey: ['state'] }); };
/** The way back of something that was given or taken. */
async function back(before: Before) {
  hush(); try { await api('/side-gifts', { method: 'PATCH', data: before }); await fresh(); } catch (error) { say(error); }
}
const giveBack = (before: Before) => () => { void back(before); };

/** Gives one widget, or without a block the whole board, to `who`. */
export async function give(agent: BoardAgent, who: Who, block?: Block) {
  const snap = desk(), id = idOf(agent), owner = ownerOf(agent); if (!snap) return;
  if (!block && who.kind === 'all') { await forEveryone(id); return; }
  const gift = block && giftOf(snap, agent, block), first = gift?.agentId || owner, alone = who.kind === 'agent' && who.id === first;
  const thing = block ? nameOf(block) : t('this board'), name = nameOfWho(snap, who), blocks = block ? [block] : boardNow(id);
  try {
    const before = await api<Before>('/side-gifts', { method: 'PUT', data: { from: id, who: { kind: who.kind, id: who.id }, blocks, whole: !block } });
    await fresh(); hop(whoHas(snap, who)); tell(alone ? t`Only ${name.name} has ${thing}` : hasNow(name, thing), giveBack(before));
  } catch (error) { say(error); }
}

/** Who sits at a desk of the left side, as the desk of Rex Desk keeps it. */
export function whoAt(key: string): Who | null {
  const one = useSeated.getState().desks.find(item => item.key === key), agents = one?.list.map(seat => seat.id) || []; if (!one) return null;
  if (one.kind === 'group' || one.kind === 'pinned') return { kind: one.kind, id: one.id, agents };
  if (one.kind === 'away') return { kind: 'computer', id: (one.list[0]?.agent as BoardAgent | undefined)?.node || '' };
  const elsewhere = (desk()?.sidebar?.groups || []).flatMap(group => group.agents || []);
  return { kind: 'team', id: one.id, not: elsewhere };
}
