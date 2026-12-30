import '../styles/side-board.css';
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import type { Snapshot } from '../lib/types';
import { useUi } from '../lib/ui-store';
import { kindOf, nameOf } from './blocks';
import { Icon } from './icons';
import { infoOf } from './side';
import type { BoardRun, BoardSnap, Gift } from './types';

// The widgets that were given to a group chat, below what its right side has always shown. Each one shows the work of the agent it comes from.
const say = (error: unknown) => useUi.getState().say(error instanceof Error ? error.message : t('That did not work. Try again.'), true);
const fresh = () => queryClient.refetchQueries({ queryKey: ['state'] });

type Shown = { data: unknown; block: Gift['block']; open: () => void; goTo: () => void };
const none = () => undefined;
/** What its agent works on, as far as the group chat knows it. */
function infoFor(snap: BoardSnap, id: string) {
  const main = id === 'main', agent = main ? snap.mainAgent : snap.specialists?.find(one => one.id === id); if (!agent) return null;
  const run = (snap.runs || []).find(one => one.id === agent.runId) || { id: agent.runId || id, state: 'idle' };
  return infoOf({ snap, run: run as BoardRun, agent: { ...agent, main }, events: [], shells: [], close: none });
}
function Given({ snap, gift, off }: { snap: BoardSnap; gift: Gift; off: () => void }) {
  const { block } = gift, kind = kindOf(block.type), name = nameOf(block), info = infoFor(snap, gift.agentId);
  if (!info) return null;
  const Body = kind?.Body as ((props: Shown) => ReactNode) | undefined;
  return (
    <section className={`b ${block.size === 's' ? 'm' : block.size} t-${block.type} look-${block.look} c-${block.colour}`} aria-label={name}>
      <header>{kind?.face?.(info, block) || <Icon type={block.type} />}<h3>{name}</h3>
        <button type="button" className="b-open" data-room-off={gift.id} aria-label={`${t('Remove')}: ${name}`} onClick={off}>{t('Remove')}</button>
      </header>
      <div className="b-body">
        {kind && Body ? <Body data={kind.data(info, block)} block={block} open={none} goTo={none} /> : <p className="b-none">{t('This one comes with a newer Rex Desk.')}</p>}
      </div>
    </section>
  );
}
export function RoomBoard({ snap: from, room }: { snap: Snapshot; room: string }) {
  const snap: BoardSnap = from, [undo, setUndo] = useState<{ name: string; before: unknown } | null>(null);
  const gifts = (snap.sideGifts || []).filter(gift => gift.who.kind === 'room' && gift.who.id === room);
  const off = async (gift: Gift) => {
    try {
      const before = await api(`/side-gifts?id=${encodeURIComponent(gift.id)}`, { method: 'DELETE' });
      setUndo({ name: nameOf(gift.block), before }); await fresh();
    } catch (error) { say(error); }
  };
  const back = async () => { try { await api('/side-gifts', { method: 'PATCH', data: undo?.before }); setUndo(null); await fresh(); } catch (error) { say(error); } };
  if (!gifts.length && !undo) return null;
  return (
    <>
      <h3>{t('Widgets')} <span>{gifts.length}</span></h3>
      <div className="side info wk b-room">
        <div className="b-board">{gifts.map(gift => <Given key={gift.id} snap={snap} gift={gift} off={() => void off(gift)} />)}</div>
        {undo ? (
          <p className="b-room-off" role="status"><span>{t`${undo.name} is off this group chat`}</span>
            <button type="button" className="wk-word" onClick={() => void back()}>{t('Undo')}</button>
          </p>
        ) : null}
      </div>
    </>
  );
}
