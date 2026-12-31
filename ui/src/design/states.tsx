import './design.css';
import type { ReactNode } from 'react';
import { t } from '../lib/i18n';
import { Button } from './controls';

/** Nothing there yet: what will stand here, and the one thing to do. whole: it is all that stands on a page, on a pane of its own. */
export function Empty({ title, children, action, whole = false }: { title: string; children?: ReactNode; action?: ReactNode; whole?: boolean }) {
  const words = <div className={`ds-none${whole ? ' whole' : ''}`}><b>{title}</b>{children ? <p>{children}</p> : null}{action}</div>;
  return whole ? <section className="b m look-glass c-grey ds-whole" aria-label={title}>{words}</section> : words;
}
const WIDTHS = ['72%', '54%', '63%', '48%', '58%'];
/** On its way. It has the shape of the rows that come, and never a spinner. plain: the rows have no face. */
export const Loading = ({ rows = 3, plain = false }: { rows?: number; plain?: boolean }) => (
  <div className={`ds-wait${plain ? ' plain' : ''}`} role="status" aria-label={t('Loading')}>
    {WIDTHS.slice(0, rows).map(width => <span key={width}>{plain ? null : <i />}<i style={{ width }} /></span>)}
  </div>
);
/** It went wrong: what happened in plain words, what is safe, and a way on. */
export function Problem({ title, children, onRetry }: { title: string; children?: ReactNode; onRetry: () => void }) {
  return <div className="ds-none" role="alert"><b>{title}</b>{children ? <p>{children}</p> : null}<Button onClick={onRetry}>{t('Try again')}</Button></div>;
}
