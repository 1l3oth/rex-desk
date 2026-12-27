import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react';
import { t } from '../../lib/i18n';
import type { AiId } from '../../lib/ai-levels';
import { Stage } from '../../classic/stage';
import { ICONS, usePhone } from '../../components/controls';
import { useDesk } from './acts';
import { AddPanel } from './add';
import { SPRING } from './bits';
import { isAi, newsOf, reportQuery, sumOf, type RangeId } from './data';
import { Left } from './left';
import { Used } from './used';
import './ais.css';

// The page "Your AIs": what is left on every account at the left, what was used at the right. The open AI is in the address (?id=claude).
export function AisPage() {
  const desk = useDesk(), phone = usePhone(), go = useNavigate(), { id } = useSearch({ strict: false }) as { id?: string }, ai = isAi(id) ? id : '';
  const [range, setRange] = useState<RangeId>('30'), [picked, setPicked] = useState(''), [adding, setAdding] = useState<AiId | '' | null>(null), from = useRef<HTMLElement | null>(null);
  const seats = desk.seats.filter(item => item.ai === ai), using = seats.find(item => item.use), seat = seats.find(item => item.id === picked) || using || seats[0];
  const report = useQuery(reportQuery).data, news = newsOf(desk.seats);
  // Another AI, or another account in use (a person's pick, or the switch when one ran empty): the card follows it.
  useEffect(() => { setPicked(''); }, [ai, using?.id]);
  const pick = (next: AiId | '') => void go({ to: '/$section', params: { section: 'ais' }, search: next ? { id: next } : {}, replace: Boolean(ai && next) });
  const add = (button: HTMLElement, given: AiId | '' = '') => { from.current = button; setAdding(adding === null ? given : null); };
  const line = <AnimatePresence>{news ? <motion.em key={news} className="ais-news" role="status" title={news} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={SPRING}>{news}</motion.em> : null}</AnimatePresence>;
  const actions = <>{phone ? null : <span className="ais-news-place">{line}</span>}
    <button type="button" className={`ctl icon${desk.checking ? ' ais-checking' : ''}`} aria-label={desk.checking ? t('Checking…') : t('Check again')} title={desk.checking ? t('Checking…') : t('Check again')} disabled={desk.checking} onClick={desk.check}>{ICONS.again}</button>
    <button type="button" className={phone ? 'ctl icon' : 'ctl'} aria-label={t('Add an account')} aria-haspopup="dialog" aria-expanded={adding === ''} onClick={event => add(event.currentTarget)}>{ICONS.plus}{phone ? null : t('Add an account')}</button></>;
  return <MotionConfig reducedMotion="user"><LayoutGroup id="ais"><div className="md-in"><Stage title={t('Your AIs')} actions={actions} up={ai ? () => pick('') : undefined} top>
    <div data-feature="your-ais" className="page ais">
      {phone ? line : null}
      <Left desk={desk} ai={ai} seat={seat} pick={pick} setRow={setPicked} add={button => add(button, ai)} local={report ? sumOf(report.ranges[range], 'local').tokens : null} />
      <Used desk={desk} ai={ai} row={seat?.id || ''} setRow={setPicked} pick={pick} range={range} setRange={setRange} />
    </div>
  </Stage></div>
    {adding === null ? null : <AddPanel key={adding} desk={desk} from={from} given={adding} close={() => setAdding(null)} pick={pick} />}
  </LayoutGroup></MotionConfig>;
}
