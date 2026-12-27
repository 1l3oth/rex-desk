import { motion } from 'motion/react';
import { t } from '../../lib/i18n';
import { Tick } from '../../classic/tour-ai';
import { SOFT, SPRING } from './motion';
import type { Job } from './work';

const item = (index: number) => ({ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { ...SPRING, delay: 0.12 + index * 0.07 } });
export const Play = () => <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>;

// What comes out of a job: one small picture for each kind of result.
export function Result({ job }: { job: Job }) {
  const rows = job.rows as (string | number)[][], lines = job.rows as string[];
  const body = {
    posts: () => rows.map(([when, text], index) => <motion.div key={index} className="wlq-post" {...item(index)}><i>{when}</i><span>{text}</span></motion.div>),
    table: () => rows.map(([name, meta, state, tone], index) => <motion.div key={index} className="wlq-line" {...item(index)}><b>{name}</b><span>{meta}</span><em className={String(tone || '')}>{state}</em></motion.div>),
    bars: () => rows.map(([name, width, note], index) => <motion.div key={index} className="wlq-bar" {...item(index)}><span>{name}</span><i><motion.b style={{ width: `${width}%`, originX: 0 }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ ...SOFT, delay: 0.25 + index * 0.08 }} /></i><em>{note}</em></motion.div>),
    doc: () => lines.map((text, index) => <motion.div key={index} className="wlq-point" {...item(index)}><Tick /><span>{text}</span></motion.div>),
    page: () => <motion.div className="wlq-page" {...item(0)}><div className="wlq-page-bar"><i /><i /><i /></div><div className="wlq-hero"><b>{lines[0]}</b><small /><u>{lines[1]}</u></div><div className="wlq-cols"><i /><i /><i /></div></motion.div>,
    looks: () => <div className="wlq-looks">{lines.map((name, index) => <motion.div key={index} className={`wlq-look${index}`} {...item(index)}><i /><i /><b>{name}</b></motion.div>)}</div>,
    quiz: () => <><motion.p className="wlq-quiz" {...item(0)}>{lines[0]}</motion.p>{lines.slice(1).map((text, index) => <motion.div key={index} className={`wlq-opt${index === 1 ? ' on' : ''}`} {...item(index + 1)}><span>{text}</span>{index === 1 ? <Tick /> : null}</motion.div>)}</>,
    code: () => <div className="wlq-code">{rows.map(([sign, text], index) => <motion.div key={index} className={sign === '+' ? 'add' : sign === '-' ? 'del' : 'say'} {...item(index)}><i>{sign}</i><span>{text}</span></motion.div>)}</div>,
    video: () => <motion.div {...item(0)}><div className="wlq-screen"><span><Play /></span><small>0:15</small></div><div className="wlq-strip">{lines.map((name, index) => <i key={index}>{name}</i>)}</div></motion.div>,
  }[job.kind];
  return <div className="wlq-res"><div className="wlq-res-head"><b>{job.title}</b><span>{t('Ready')}</span></div>{body()}</div>;
}
