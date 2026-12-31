import './design.css';
import type { ReactNode } from 'react';
import { Lit, useWide } from '../side/alive';
import { Rolling } from '../side/rolling';
import { t } from '../lib/i18n';

/** What is being done right now, in a few words. It moves in both moods: a light over the words in Lively, a slow point in Calm. */
export const Working = ({ words }: { words: string }) => <p className="act ds-act" role="status"><i /><Lit words={words} /></p>;
/** Three dots while somebody writes. */
export const Typing = () => <span className="tw3 ds-dots" aria-hidden="true"><i /><i /><i /></span>;

export function Steps({ at, of }: { at: number; of: number }) {
  const words = t`Step ${at} of ${of}`;
  return (
    <div className="ds-steps"><span>{words}</span>
      <span className="trk ds-trk" role="progressbar" aria-label={words} aria-valuemin={0} aria-valuemax={of} aria-valuenow={at}>
        <i style={{ transform: `translateX(${at / of * 100 - 100}%)` }} />
      </span>
    </div>
  );
}
/** One number that counts. In Lively its digits roll, in Calm it is there. */
export function BigNumber({ value, words }: { value: string; words?: ReactNode }) {
  const wide = useWide();
  return <p className="ds-big">{wide ? <Rolling text={value} /> : <span>{value}</span>}{words ? <small>{words}</small> : null}</p>;
}
