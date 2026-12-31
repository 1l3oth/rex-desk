import '../styles/side.css';
import '../styles/side-board.css';
import './design.css';
import type { PointerEvent, ReactNode } from 'react';
import { t } from '../lib/i18n';

/** The light on the glass goes with the pointer. */
function shine(event: PointerEvent<HTMLElement>) {
  const block = event.target instanceof Element ? event.target.closest<HTMLElement>('.b') : null; if (!block || event.pointerType !== 'mouse') return;
  const { left, top } = block.getBoundingClientRect();
  block.style.setProperty('--mx', `${event.clientX - left}px`); block.style.setProperty('--my', `${event.clientY - top}px`);
}

/** Puts blocks on a page, in the glass of the app. On the right side of a chat the board does this already. */
export function Blocks({ children }: { children: ReactNode }) {
  return <div className="side info wk ds-blocks" onPointerMove={shine}><div className="b-board">{children}</div></div>;
}

export type BlockProps = {
  /** One or two words. */ title?: string; /** A small picture before the title. */ icon?: ReactNode; /** Shows the word Open at the right. */ onOpen?: () => void;
  /** Something short at the right of the title, like a number. */ end?: ReactNode; /** Lights the edge while something in it works. */ busy?: boolean;
  /** Half as wide: two of them stand beside each other. */ half?: boolean; children: ReactNode;
};
/** One pane of glass with a title; in Calm a flat block. Every group of things on a page or on the right side is one. */
export function Block({ title, icon, onOpen, end, busy = false, half = false, children }: BlockProps) {
  return (
    <section className={`b ${half ? 's' : 'm'} ds-b look-glass c-grey${busy ? ' busy' : ''}`} aria-label={title}>
      <i className="b-busy" aria-hidden="true" />
      {title ? (
        <header>{icon ? <span className="b-icon ds-icon">{icon}</span> : null}<h3>{title}</h3>{end ? <span className="ds-end">{end}</span> : null}
          {onOpen ? <button type="button" className="b-open" aria-label={t`Open ${title}`} onClick={onOpen}>{t('Open')}</button> : null}
        </header>
      ) : null}
      <div className="b-body">{children}</div>
    </section>
  );
}
