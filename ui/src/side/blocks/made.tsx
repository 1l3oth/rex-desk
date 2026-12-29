import type { Block, BlockKind, BoardSnap, BodyProps, Made } from '../types';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { Av } from '../../classic/av';
import { idOf } from '../arrange';
import { MadeFrame } from '../made-frame';

// A live widget the agent made when the person asked for one (src/widgets.js). Its title is its own; what it shows runs in made-frame.tsx.
type Data = { widget: Made | null; runId: string; agentId: string; name: string };
const inSnap = (snap: BoardSnap | undefined, block: Block) => snap?.widgets?.find(one => one.id === block.data?.widget) || null;
export const widgetOf = (block: Block) => inSnap(queryClient.getQueryData<BoardSnap>(['state']), block);

function Body({ data, block }: BodyProps<Data>) {
  const { widget, ...rest } = data;
  return widget ? <MadeFrame widget={widget} {...rest} size={block.size} colour={block.colour} /> : <p className="b-none">{t('This widget is not on this computer.')}</p>;
}

export const made: BlockKind<Data> = {
  type: 'made', views: [], name: block => (block && widgetOf(block)?.title) || t('Widget'),
  // Who made it: on a board for all agents that can be another one.
  face: ({ snap }, block) => { const maker = snap.specialists?.find(one => one.id === inSnap(snap, block)?.agentId); return maker ? <Av name={maker.name} agent={maker} size="xs" /> : null; },
  data: ({ snap, run, agent }, block) => {
    const widget = inSnap(snap, block), maker = snap.specialists?.find(one => one.id === widget?.agentId);
    return { widget, runId: maker?.runId || run.id, agentId: idOf(agent), name: maker?.name || agent.name };
  },
  Body,
};
