import './share.css';
import { useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { openShare, stopSharing, useCopied, useShares, whyNot, type Share } from './data';
import { SHARE } from './icons';

// Gallery, "Shared": every link that is open, of all chats.
function Line({ share }: { share: Share }) {
  const { copied, copy } = useCopied(), row = useRef<HTMLButtonElement>(null), [wrong, setWrong] = useState('');
  const open = () => openShare({ ...share.source, title: share.title }, row.current);
  const came = () => { if (share.people !== null) return t`${share.count} of ${share.people} came in`; return share.count === 1 ? t('1 person came in') : t`${share.count} people came in`; };
  const stop = async () => { try { await stopSharing(share); } catch (error) { setWrong(whyNot(error)); } };
  const says = wrong || (share.knocks.length ? t('Someone is at the door') : came());
  return (
    <li>
      <button ref={row} type="button" className="pin-open" title={share.url} aria-haspopup="dialog" onClick={open}>
        <span className="sh-icon link" aria-hidden="true">{SHARE}</span>
        <span className="sh-text">
          <b>{share.title}</b>
          <small className={wrong ? 'shp-wrong' : ''} role={wrong ? 'alert' : undefined}>{says}</small>
        </span>
        {share.knocks.length ? <i className="shp-dot" /> : null}
      </button>
      <span className="shp-acts">
        <button type="button" onClick={() => void copy(share.url).then(done => { if (!done) open(); })}>{copied ? t('Copied') : t('Copy')}</button>
        <button type="button" className="bad" onClick={() => void stop()}>{t('Stop')}</button>
      </span>
    </li>
  );
}
export function SharedLinks() {
  const { shares } = useShares();
  if (!shares.length) return <p className="sh-empty">{t('No shared pages yet. Press Share under a page an agent made.')}</p>;
  return <ul className="sh-list shp-list">{shares.map(share => <Line key={share.id} share={share} />)}</ul>;
}
