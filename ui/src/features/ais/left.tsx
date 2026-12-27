import { AnimatePresence, motion } from 'motion/react';
import { t } from '../../lib/i18n';
import { roomOf, type AiId } from '../../lib/ai-levels';
import { nav } from '../../classic/open';
import { AiMini } from '../../components/ai-mini';
import { ICONS, usePhone } from '../../components/controls';
import type { Desk } from './acts';
import { Mark, Switch } from './bits';
import { Detail, Lines, NoKey } from './detail';
import { Slab } from './slab';
import { nameOf, tokensText, type Seat } from './data';

// What is left: the glasses, the card of the one that is picked, and the two switches.
type Props = { desk: Desk; ai: AiId | ''; seat?: Seat; pick: (ai: AiId | '') => void; setRow: (id: string) => void; add: (from: HTMLElement) => void; local: number | null };
export function Left({ desk, ai, seat, pick, setRow, add, local }: Props) {
  const phone = usePhone(), signedIn = desk.seats.filter(item => item.state === 'in'), room = roomOf(signedIn.map(item => item.level));
  const says = desk.failed && !desk.ready ? '' : !desk.ready || !signedIn.length && desk.seats.some(item => item.state === 'check') ? t('Checking your AI accounts…') : room ? t`${room.room} of ${room.known} accounts have room` : signedIn.length === 1 ? t('Sign in to one more: when one runs empty, your agents go on') : '';
  const starts = Boolean(ai) && desk.first === ai, ready = signedIn.some(item => item.ai === ai);
  return <section className="ais-left" aria-label={t('What is left')}>
    <header className="ais-half">{ai ? <><h2>{phone ? null : <button type="button" className="ctl icon" onClick={() => pick('')} aria-label={t('Back to all four')} title={t('Back to all four')}>{ICONS.back}</button>}{nameOf(ai)}</h2><AiMini levels={desk.levels} size={30} on={ai} pick={pick} name={nameOf} /></>
      : <><h2>{t('What is left')}</h2>{says ? <small>{says}</small> : null}</>}</header>
    <Slab desk={desk} ai={ai} pick={pick} row={seat?.id || ''} setRow={setRow} add={add} />
    <div className="ais-under">
      <Lines desk={desk} />
      <AnimatePresence mode="wait" initial={false}>
        {ai ? <motion.div key="one" exit={{ opacity: 0, transition: { duration: 0.1 } }}>{seat ? <Detail key={seat.id} desk={desk} seat={seat} /> : ai === 'openrouter' && desk.ready ? <NoKey desk={desk} /> : null}</motion.div>
          : <motion.button key="local" type="button" className="ais-card ais-local" onClick={() => nav.open?.('settings', 'ai')} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.2 }}><Mark ai="local" size={22} /><span><b>{t('On this computer')}</b><small>{t('Free, never runs out')}</small></span>{local === null ? null : <em>{t`${tokensText(local)} tokens`}</em>}</motion.button>}
      </AnimatePresence>
      <div className="ais-switches">
        {ai === 'openrouter' ? null : <Switch on={desk.auto} set={desk.setAuto}>{t('When one runs empty, go on with the next')}</Switch>}
        {ai ? <Switch on={starts} disabled={!starts && !ready} set={() => starts ? desk.setNote({ text: t('To change it, open another AI and switch it on there.'), bad: false }) : desk.startOn(ai)}>{t`New agents start on ${nameOf(ai)}`}</Switch> : null}
      </div>
    </div>
  </section>;
}
