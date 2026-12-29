import '../styles/side-board.css';
import { memo, useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { openSide } from '../classic/side-tab';
import { kindOf } from './blocks';
import { same } from './same';
import type { AnyKind, Block, SideInfo } from './types';

// The board: blocks in the order of the list. A block draws again only when its own data changed, and one out of sight waits
// until it can be seen again.
type BodyProps = { kind: AnyKind; data: unknown; block: Block; seen: boolean };

const BlockBody = memo(function BlockBody({ kind, data, block }: BodyProps) {
  const Body = kind.Body as (props: { data: unknown; block: Block; open: () => void; goTo: (page: string) => void }) => React.ReactNode;
  return <Body data={data} block={block} open={() => openSide(kind.page || '')} goTo={openSide} />;
}, (before, next) => before.kind === next.kind && same(before.block, next.block) && (!next.seen || same(before.data, next.data)));

/** Whether a block is in sight, or close to it. */
function useSeen() {
  const box = useRef<HTMLElement>(null), [seen, setSeen] = useState(true);
  useEffect(() => {
    const node = box.current; if (!node) return;
    const watch = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), { root: node.closest('.b-scroll'), rootMargin: '120px' });
    watch.observe(node); return () => watch.disconnect();
  }, []);
  return [box, seen] as const;
}

function BlockFrame({ block, info, wide }: { block: Block; info: SideInfo; wide: boolean }) {
  const [box, seen] = useSeen(), kind = kindOf(block.type), name = kind?.name() || t('New block'), page = kind?.page;
  return (
    <section ref={box} className={`b ${block.size}${wide ? ' wide' : ''} t-${block.type} look-${block.look} c-${block.colour}`} data-block={block.id} aria-label={name}>
      <header><i className="b-dot" aria-hidden="true" /><h3>{name}</h3>
        {page ? <button type="button" className="b-open" data-block-open={block.type} aria-label={t`Open ${name}`} onClick={() => openSide(page)}>{t('Open')}</button> : null}
      </header>
      <div className="b-body">{kind ? <BlockBody kind={kind} data={kind.data(info, block)} block={block} seen={seen} /> : <p className="b-none">{t('This one comes with a newer Rex Desk.')}</p>}</div>
    </section>
  );
}

export function Board({ board, info }: { board: Block[]; info: SideInfo }) {
  // Small blocks stand in twos; one that is left over takes the whole width.
  const small = board.filter(block => block.size === 's'), lone = small.length % 2 ? small.at(-1) : null;
  return (
    <div className="b-scroll">
      <div className="b-board">
        {board.map(block => <BlockFrame key={block.id} block={block} info={info} wide={block === lone} />)}
        {board.length ? null : <p className="b-empty">{t('This board is empty.')}</p>}
      </div>
    </div>
  );
}
