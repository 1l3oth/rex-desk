import { t } from '../../lib/i18n';
import { firstLine } from '../../../../public/news/notice-text.js';
import { close, isMainWindow, useNewsNow, wasClosed } from './data';
import { Kind } from './list';

/** A note without a banner: one small line over the page until it is read or closed. Only the newest; no older one takes its place. */
export function NewsLine({ read }: { read: (id: string) => void }) {
  const item = useNewsNow()[0];
  if (!item || item.banner || item.read || wasClosed(item) || !isMainWindow()) return null;
  return (
    <section data-feature="news-line" className="news-line" aria-label={t('From Rex Desk')}>
      <img src="/favicon.svg" alt="" width="26" height="26" />
      <p lang={item.lang}><Kind kind={item.kind} /><b>{item.title}</b><small>{firstLine(item.text)}</small></p>
      <button type="button" className="btn small primary" onClick={() => read(item.id)}>{t('Read')}</button>
      <button type="button" className="news-x" aria-label={t('Close')} title={t('Close')} onClick={() => { void close(item); }}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </section>
  );
}
