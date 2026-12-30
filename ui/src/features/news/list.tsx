import { useEffect } from 'react';
import { firstLine } from '../../../../public/news/notice-text.js';
import { t } from '../../lib/i18n';
import { when } from '../../lib/notices';
import { markRead, useNewsNow, type News } from './data';
import { OffersOff, OffersSwitch } from './offers';
import { Words } from './words';
import './list.css';

const KINDS: Record<News['kind'], () => string> = { update: () => t('Update'), news: () => t('News'), guide: () => t('Guide'), offer: () => t('Offer') };
export const Kind = ({ kind }: { kind: News['kind'] }) => <span className={`nt-kind news-${kind}`}>{KINDS[kind]()}</span>;

/** One of ours among the notices of the agents. A banner has no words of its own here: it opens. */
export function NewsRow({ item, open }: { item: News; open: (item: News) => void }) {
  return (
    <li className={`nt-row${item.read ? '' : ' unread'}`}><button type="button" className="nt-open" onClick={() => open(item)}>
      <img className="news-logo" src="/favicon.svg" alt="" width="34" height="34" />
      <span className="nt-text"><span className="nt-top"><b>{item.title}</b><Kind kind={item.kind} /></span><small>{firstLine(item.text) || t('Press to open it.')}</small></span>
      <span className="nt-when">{when(item.sent)}{item.read ? null : <i className="nt-dot" />}</span></button></li>
  );
}

function Note({ item }: { item: News }) {
  useEffect(() => { if (!item.read) void markRead(item.id); }, [item.id, item.read]);
  return (
    <article className="news-note">
      <p className="news-meta"><img src="/favicon.svg" alt="" width="22" height="22" /><span>{t('Rex Desk')}</span><Kind kind={item.kind} /><time dateTime={item.sent}>{when(item.sent)}</time></p>
      <h3 lang={item.lang}>{item.title}</h3><div lang={item.lang}><Words text={item.text} /></div>{item.kind === 'offer' ? <OffersSwitch /> : null}
    </article>
  );
}

/** The tab "Rex Desk". The note that was picked, or the newest one, stands open on top; banners open over the app. */
export function NewsTab({ list, picked, open }: { list: News[]; picked: string; open: (item: News) => void }) {
  if (!list.length) return <><OffersOff /><div className="nt-empty"><b>{t('Nothing yet')}</b><small>{t('News, updates and guides from Rex Desk show here.')}</small></div></>;
  const first = list.find(item => item.id === picked) || list[0], note = first.banner ? null : first, rest = list.filter(item => item !== note);
  return (
    <div className="news-body"><OffersOff />
      {note ? <Note key={note.id} item={note} /> : null}
      {note && rest.length ? <h4 className="news-more">{t('More from Rex Desk')}</h4> : null}
      {rest.length ? <ul className="nt-list">{rest.map(item => <NewsRow key={item.id} item={item} open={open} />)}</ul> : null}
    </div>
  );
}

/** On the bell while it shows no number: something new from Rex Desk itself. */
export function NewsDot() {
  return useNewsNow().some(item => !item.read) ? <i className="news-dot" aria-hidden="true" /> : null;
}
