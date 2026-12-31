import { useEffect, useState } from 'react';
import { t } from '../../lib/i18n';
import { beforeAfter } from '../../lib/desk-line';
import { whenHere } from '../../lib/late-picture';
import type { Picture } from '../../lib/task-types';
import { openImage, openPage } from '../chat/viewer';

const isImage = (picture: Picture) => String(picture.type).startsWith('image/');
const ARROW = (left: boolean) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={left ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} /></svg>;

const Full = ({ onOpen }: { onOpen: () => void }) => <button type="button" className="yd-tag full" onClick={onOpen}>{t('Full size')}</button>;

// Before and after lie on top of each other; the line between them is dragged, or moved with the arrow keys.
function Compare({ pair }: { pair: [Picture, Picture] }) {
  const [cut, setCut] = useState(50), [before, after] = pair, list = pair.map(picture => ({ src: picture.url || '', alt: picture.title || '' }));
  return (
    <div className="yd-paper yd-compare" style={{ '--yd-cut': `${cut}%` } as React.CSSProperties}>
      <img src={before.url} alt={before.title || t('Before')} draggable={false} /><img className="after" src={after.url} alt={after.title || t('After')} draggable={false} /><i aria-hidden="true" />
      <input type="range" min="0" max="100" value={cut} aria-label={t('Compare before and after')} onChange={event => setCut(Number(event.target.value))} />
      <button type="button" className="yd-tag" onClick={() => openImage(list[0].src, list)} title={t('Open picture')}>{t('Before')}</button>
      <button type="button" className="yd-tag right" onClick={() => openImage(list[1].src, list)} title={t('Open picture')}>{t('After')}</button>
      <Full onOpen={() => openImage(list[1].src, list)} />
    </div>
  );
}

function One({ picture }: { picture: Picture }) {
  const title = picture.title || '', own = picture.url || '', [gone, setGone] = useState(false), [url, setUrl] = useState(own);
  useEffect(() => (gone ? whenHere(own, here => { setUrl(here); setGone(false); }) : undefined), [gone, own]);
  if (isImage(picture) && gone) return <p className="yd-gone">{t('Not on this computer yet')}</p>;
  if (isImage(picture)) return <img className="md-media" src={url} alt={title || t('Picture')} onError={() => setGone(true)} />;
  if (String(picture.type).startsWith('video/')) return <video src={url} controls preload="metadata" aria-label={title} />;
  return <button type="button" className="btn" onClick={() => { if (picture.page) openPage(url, title || undefined); else window.open(url, '_blank', 'noopener'); }}>{t('Open')} {title}</button>;
}

export function PicturesPaper({ pictures }: { pictures: Picture[] }) {
  const [at, setAt] = useState(0), pair = beforeAfter(pictures);
  if (pair) return <Compare pair={pair} />;
  const picture = pictures[Math.min(at, pictures.length - 1)]; if (!picture) return null;
  const turn = (by: number) => setAt((at + by + pictures.length) % pictures.length);
  return (
    <figure className="yd-paper yd-shot">
      <div className="yd-look"><One key={picture.url} picture={picture} />{isImage(picture) ? <Full onOpen={() => openImage(picture.url || '', pictures.filter(isImage).map(one => ({ src: one.url || '', alt: one.title || '' })))} /> : null}</div>
      <figcaption>
        <span><b>{picture.title}</b>{picture.note ? <small>{picture.note}</small> : null}</span>
        {pictures.length > 1 ? <span className="yd-turn"><button type="button" aria-label={t('Previous')} onClick={() => turn(-1)}>{ARROW(true)}</button>{t`${at + 1} of ${pictures.length}`}<button type="button" aria-label={t('Next')} onClick={() => turn(1)}>{ARROW(false)}</button></span> : null}
      </figcaption>
    </figure>
  );
}
