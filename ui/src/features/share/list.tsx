import './share.css';
import { useRef } from 'react';
import { t } from '../../lib/i18n';
import { opened, openShare, useShares, type Share } from './data';
import { SHARE } from './icons';
import { wantsIn } from './words';

// Gallery, "Shared": every link that is open, of all chats. A press opens the small window; everything else is done there.
function Line({ share }: { share: Share }) {
  const row = useRef<HTMLButtonElement>(null), knocks = share.knocks.length > 0;
  return (
    <li>
      <button ref={row} type="button" className="pin-open" title={share.url} aria-haspopup="dialog" onClick={() => openShare({ ...share.source, title: share.title }, row.current)}>
        <span className="sh-icon link" aria-hidden="true">{SHARE}</span>
        <span className="sh-text">
          <b>{share.title}</b>
          <small>{knocks ? wantsIn(share.count + 1) : opened(share)}</small>
        </span>
        {knocks ? <i className="shp-dot" /> : null}
      </button>
    </li>
  );
}
export function SharedLinks() {
  const { shares } = useShares();
  if (!shares.length) return <p className="sh-empty">{t('No shared pages yet. Press Share under a page an agent made.')}</p>;
  return <ul className="sh-list shp-list">{shares.map(share => <Line key={share.id} share={share} />)}</ul>;
}
