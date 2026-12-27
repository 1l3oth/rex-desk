import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { t } from '../../lib/i18n';
import { AIS, hasRoom, type AiId } from '../../lib/ai-levels';
import { ICONS } from '../../components/controls';
import type { Desk } from './acts';
import { KEY_FIELD } from './detail';
import { Face, Mark, Num, SOFT, SPRING } from './bits';
import { leftText, money, nameOf, planOf, when, type Seat } from './data';

// ---- The logo as glass: four squares, each filled with what is left on that AI. Pressed, a square becomes one glass for each account. ----
const WAVE = 'M0 6C25 1 25 1 50 6S75 11 100 6 125 1 150 6 175 11 200 6V14H0Z';
const Wave = ({ far = false }: { far?: boolean }) => <svg className={`ais-wave${far ? ' far' : ''}`} viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path d={WAVE} /></svg>;
const Door = () => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H4M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>;

function Liquid({ seat }: { seat: Seat }) {
  if (!seat.level) return seat.state === 'in' || seat.state === 'check' ? <span className="ais-mist" /> : null;
  const live = seat.level.left > 0 && seat.crew.some(rider => rider.busy);
  return <motion.span className={`ais-liquid${live ? ' live' : ''}`} initial={{ y: '106%' }} animate={{ y: seat.level.left ? `${100 - seat.level.left}%` : '106%' }} transition={SOFT}><Wave far /><Wave /><span className="ais-body" /></motion.span>;
}

// OpenRouter tells the credit only to some keys, so a key without one is ready, not waiting to be known.
const here = (seat: Seat) => seat.state === 'check' ? t('Checking…') : seat.ai === 'openrouter' ? t('Ready') : t('Not known yet');
const saysOf = (seat: Seat) => seat.item.credit ? t`${seat.name}, ${money(seat.item.credit.left)} left` : seat.level ? t`${seat.name}, ${seat.level.left}% left` : `${seat.name}, ${seat.state === 'out' ? t('Not signed in') : seat.state === 'same' ? t('Same account') : here(seat)}`;

function Tank({ seat, open, on, press }: { seat: Seat; open: boolean; on: boolean; press: () => void }) {
  const { level, state, item } = seat, size = !open ? 24 : seat.crew.length > 3 ? 26 : 30;
  return <button type="button" className={`ais-tank${on ? ' on' : ''}${seat.use ? ' use' : ''}`} aria-pressed={on} aria-label={saysOf(seat)} onClick={press}>
    <span className="ais-glass"><Liquid seat={seat} /></span>
    <motion.span className="ais-crew" initial={false} animate={{ top: `${Math.min(open ? 58 : 56, Math.max(open ? 30 : 38, 100 - (level?.left ?? 50)))}%` }} transition={SOFT}>
      {seat.crew.slice(0, open ? 4 : 3).map((rider, index) => <motion.span key={rider.id} layoutId={`ais-${rider.id}`} transition={{ ...SPRING, delay: index * 0.07 }} className={`ais-rider${rider.busy ? ' busy' : ''}`} title={rider.name}><Face rider={rider} size={size} /></motion.span>)}
    </motion.span>
    <AnimatePresence>{open ? <motion.span key="text" className="ais-tank-text" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.18 } }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
      <span><b>{seat.name}</b><small>{planOf(seat)}</small></span>
      {state === 'in' || state === 'check' ? <span>{level || item.credit ? <strong>{item.credit ? leftText(seat) : <><Num value={level!.left} as={value => String(Math.round(value))} />%</>}</strong> : <strong className="word">{here(seat)}</strong>}
        {level || item.credit ? <small>{level?.left === 0 ? t('empty') : t('left')}</small> : null}{level?.back ? <small className="ais-back">{t('full again')}<br />{when(level.back)}</small> : null}</span>
        : <span>{seat.ai === 'openrouter' ? null : <Door />}<small>{seat.ai === 'openrouter' ? t('Paste a new key') : state === 'same' ? t('Sign in again') : t('Sign in')}</small></span>}
    </motion.span> : null}</AnimatePresence>
  </button>;
}

// More glasses than fit: the row scrolls, and fades out on each side where there is more.
function useFades(open: boolean, count: number) {
  const row = useRef<HTMLDivElement>(null), [fades, setFades] = useState('');
  useEffect(() => {
    const box = row.current; if (!open || !box) return;
    const look = () => { const after = box.scrollWidth - box.clientWidth - box.scrollLeft; setFades(`${box.scrollLeft > 4 ? ' before' : ''}${after > 4 ? ' after' : ''}`); };
    look(); box.addEventListener('scroll', look, { passive: true }); const watch = new ResizeObserver(look); watch.observe(box);
    return () => { box.removeEventListener('scroll', look); watch.disconnect(); };
  }, [open, count]);
  return { row, fades: open ? fades : '' };
}

const SPOT: Record<AiId, [number, number]> = { claude: [0, 0], codex: [1, 0], gemini: [0, 1], openrouter: [1, 1] };
function Tile({ ai, desk, pick, row, setRow, add, open, away }: { ai: AiId; desk: Desk; pick: (ai: AiId) => void; row: string; setRow: (id: string) => void; add: (from: HTMLElement) => void; open: boolean; away: boolean }) {
  const [x, y] = SPOT[ai], seats = desk.seats.filter(seat => seat.ai === ai), on = seats.filter(seat => seat.state === 'in' || seat.state === 'check'), main = on.find(seat => seat.use) || on[0], router = ai === 'openrouter';
  const ready = on.filter(seat => seat !== main && hasRoom(seat.level)).length, tanks = open ? seats : on, { row: line, fades } = useFades(open, seats.length);
  const connect = () => { pick(ai); if (!router && seats.length <= 1) desk.signIn(ai, seats[0]?.item.profile || ''); };
  return <motion.div className={`ais-tile${open ? ' open' : ''}`} data-ai={ai} initial={false} transition={SPRING} style={{ zIndex: open ? 3 : 1 }} inert={away}
    animate={open ? { left: '0%', top: '0%', width: '100%', height: '100%', opacity: 1 } : { left: `${x * 51.2}%`, top: `${y * 51.2}%`, width: '48.8%', height: '48.8%', opacity: away ? 0 : 1 }}>
    <div ref={line} className={`ais-tanks${fades}`} inert={!open}>{tanks.map(seat => <Tank key={seat.id} seat={seat} open={open} on={open && row === seat.id} press={() => row !== seat.id || seat.state === 'in' || seat.state === 'check' ? setRow(seat.id) : router ? document.getElementById(KEY_FIELD)?.focus() : desk.waiting === ai ? undefined : desk.signIn(ai, seat.item.profile)} />)}
      {open && desk.ready && !seats.length ? <span className="ais-tank none"><Mark ai={ai} size={36} /><b>{nameOf(ai)}</b><small>{router ? t('No key yet.') : t('Not signed in')}</small></span> : null}
      {open && !router && on.length > 0 && seats.length < 4 ? <motion.button type="button" className="ais-tank plus" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.25 } }} aria-label={t`Add a ${nameOf(ai)} account`} onClick={event => add(event.currentTarget)}>{ICONS.plus}<small>{t('Add')}</small></motion.button> : null}</div>
    {open || main ? null : <button type="button" className="ais-face-of none" onClick={connect} disabled={!desk.ready}><span className="ais-tile-name"><Mark ai={ai} /><b>{nameOf(ai)}</b></span>{desk.ready ? <span className="ais-join">{ICONS.plus}{router ? t('Add your key') : t('Sign in')}</span> : null}</button>}
    <AnimatePresence>{open || !main ? null : <motion.button key="face" type="button" className="ais-face-of" onClick={() => pick(ai)} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.12 } }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
      <span className="ais-tile-name"><Mark ai={ai} /><b>{nameOf(ai)}</b></span>
      <span className="ais-tile-left">{main.level || main.item.credit ? <><strong>{main.item.credit ? leftText(main) : <><Num value={main.level!.left} as={value => String(Math.round(value))} />%</>}</strong> <em>{t('left')}</em></> : router ? null : <small>{main.state === 'check' && !main.item.plan ? t('Checking…') : t('Not known yet')}</small>}
        {router ? <small>{t('pay as you go')}</small> : ready ? <small>{t`${ready} more ready`}</small> : null}</span>
    </motion.button>}</AnimatePresence>
  </motion.div>;
}

export function Slab({ desk, ai, pick, row, setRow, add }: { desk: Desk; ai: AiId | ''; pick: (ai: AiId) => void; row: string; setRow: (id: string) => void; add: (from: HTMLElement) => void }) {
  return <div className={`ais-slab${ai ? ' one' : ''}`}><div className="ais-tiles">{AIS.map(id => <Tile key={id} ai={id} desk={desk} pick={pick} row={row} setRow={setRow} add={add} open={ai === id} away={Boolean(ai) && ai !== id} />)}</div></div>;
}
