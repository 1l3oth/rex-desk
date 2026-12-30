import type { Block, BlockKind, BoardSnap, BodyProps, LivePage } from '../types';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { Av } from '../../classic/av';
import { LivePageFrame } from '../live-page';

// A web page that runs on this computer, shown live (src/live-pages.js). What stands in the block: live-page.tsx.
type Data = { page: LivePage | null; name: string };
const inSnap = (snap: BoardSnap | undefined, block?: Block) => snap?.livePages?.find(one => one.id === block?.data?.page) || null;
export const pageOf = (block: Block) => inSnap(queryClient.getQueryData<BoardSnap>(['state']), block);
const makerOf = (snap: BoardSnap, block: Block) => { const id = inSnap(snap, block)?.agentId; return id === 'main' ? snap.mainAgent : snap.specialists?.find(one => one.id === id); };
// The board goes to the person's other computers, the page does not: there only its title is known.
const titleOf = (block?: Block) => (block && pageOf(block)?.title) || (typeof block?.data?.title === 'string' ? block.data.title : '');

const Body = ({ data, block }: BodyProps<Data>) => <LivePageFrame page={data.page} name={data.name} size={block.size} colour={block.colour} />;

export const page: BlockKind<Data> = {
  type: 'page', views: [], name: block => titleOf(block) || t('Live page'),
  face: ({ snap }, block) => { const maker = makerOf(snap, block); return maker ? <Av name={maker.name} agent={maker} size="xs" /> : null; },
  data: ({ snap, agent }, block) => ({ page: inSnap(snap, block), name: makerOf(snap, block)?.name || agent.name }),
  Body,
};
