import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { BlockKind, BodyProps, SideInfo } from '../types';
import { useSideTab } from '../../classic/side-tab';
import { PinnedList, chatPinsOf, pinChatKey } from '../../components/chat/pins';
import { SharedList, collectShared, isSaid, withChatLinks, type ChatLink } from '../../components/files/shared';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';

// Gallery: the pictures, files and links of this chat, and what the person pinned. "Open" shows it over the whole panel.
type Found = ReturnType<typeof collectShared>;
type Data = { runId: string; chat: string; name: string; mark: string; found: Found; pinned: number };

// An agent at work changes the desk all the time. Its messages are read again only when there is a new one, or a new shared file.
let last: { mark: string; found: Found } | null = null;
function foundIn({ snap, run, agent, events }: SideInfo) {
  const said = events.filter(isSaid), files = (snap.artifacts || []).filter(item => item.runId === run.id);
  const newest = files.reduce((at, item) => (item.createdAt || '') > at ? item.createdAt || '' : at, '');
  const mark = [run.id, agent.name, said.length, said.at(-1)?.sequence || 0, files.length, newest].join(' ');
  if (last?.mark !== mark) last = { mark, found: collectShared(said, agent.name, files.map(item => ({ ...item, from: agent.name }))) };
  return last;
}
function dataOf(info: SideInfo): Data {
  const chat = pinChatKey('agent', info.agent.id);
  return { runId: info.run.id, chat, name: info.agent.name, ...foundIn(info), pinned: chatPinsOf(info.snap, chat).length };
}

/** With the links of the whole chat: the page holds only its last messages. */
function useAll({ runId, name, mark, found }: Data) {
  const { data: links } = useQuery({
    queryKey: ['chat-links', runId, mark], queryFn: () => api<ChatLink[]>(`/runs/${encodeURIComponent(runId)}/links`), staleTime: Infinity,
    gcTime: 5000, // Every new message has its own mark: the copies before it are of no use to anybody.
    placeholderData: (previous, query) => query?.queryKey[1] === runId ? previous : undefined,
  });
  return useMemo(() => withChatLinks(found, links, name), [found, links, name]);
}

const TABS = () => [['media', t('Media')], ['files', t('Files')], ['links', t('Links')], ['pinned', t('Pinned')]] as const;
function Tabs({ data }: { data: Data }) {
  const all = useAll(data), part = useSideTab(state => state.part), setPart = useSideTab(state => state.setPart);
  const tab = TABS().find(([id]) => id === part)?.[0] || 'media';
  const counts = { media: all.media.length, files: all.files.length, links: all.links.length, pinned: data.pinned };
  return (
    <div data-feature="gallery" className="b-gal">
      <div className="b-gal-tabs" role="group" aria-label={t('Gallery')}>
        {TABS().map(([id, label]) => (
          <button key={id} type="button" data-gallery={id} data-pin-tab={id === 'pinned' ? '' : undefined} aria-pressed={tab === id} onClick={() => setPart(id)}>
            {label}{counts[id] ? <span className="tcount">{counts[id] > 99 ? '99+' : counts[id]}</span> : null}
          </button>
        ))}
      </div>
      <div className="b-gal-in" key={tab}>{tab === 'pinned' ? <PinnedList chat={data.chat} /> : <SharedList shared={all} tab={tab} pinChat={data.chat} rows />}</div>
    </div>
  );
}
/** The small block: one row of the newest pictures. */
function Newest({ found }: { found: Found }) {
  if (!found.media.length) return <p className="b-none">{t('No pictures yet.')}</p>;
  return <div data-feature="gallery" className="b-gal-row" data-pin-tab=""><SharedList shared={found} tab="media" most={12} /></div>;
}

export const GalleryPage = ({ info }: { info: SideInfo }) => <div className="side-body b-gal-page"><Tabs data={dataOf(info)} /></div>;

export const gallery: BlockKind<Data> = {
  type: 'gallery', page: 'gallery', name: () => t('Gallery'),
  views: [{ id: 'tabs', name: () => t('Gallery') }],
  data: dataOf,
  Body: ({ data, block }: BodyProps<Data>) => block.size === 's' ? <Newest found={data.found} /> : <Tabs data={data} />,
};
