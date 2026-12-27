import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { t } from '../../lib/i18n';
import { LogoTile, SQUARES } from './logo';
import { SOFT } from './motion';
import { spotBox, type Spot } from './spots';
import { deskNow } from './store';
import './opening.css';

// The logo's four squares, in order, become these four places.
const PLACES: [Spot, number][] = [['list', 16], ['chat', 16], ['say', 12], ['week', 12]];
const measure = () => PLACES.map(([spot]) => { const box = spotBox(spot); return box && { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) }; });
const FLY = { ...SOFT, stiffness: 95 };
// Milliseconds: the desk starts to be painted, the logo stands, then waits this long at most for the desk to stop moving.
const PAINT = 400, STANDS = 1200, PATIENCE = 2500;
// From the moment the squares leave: the desk starts to fade in under them. They fade out only after it is there, never sooner than LANDED.
const DESK = 700, LANDED = 1100, FADE = 400;

/** The gate hides the desk while the welcome covers it. Held all but invisible, it is painted before anything moves, so its fade has no hitch. */
function deskUnder() {
  const shell = document.querySelector('.chat-shell'), held = shell?.animate({ opacity: [0.01, 0.01] }, { fill: 'forwards' });
  document.documentElement.classList.remove('wlc-on');
  const show = () => { const fade = shell?.animate({ opacity: [0.01, 1] }, { duration: FADE, easing: 'ease-out' }); held?.cancel(); return fade?.finished; };
  return { show, drop: () => held?.cancel() };
}
// The first job opens its chat a moment after the questions, and the side panel with it: the opening waits for that, or the jobs to pick from would show for a moment.
const settling = () => { const desk = deskNow(); return Boolean(desk?.welcome?.job && !desk.runs?.length); };

/** "On it.": the logo grows, stands a moment, and its four squares fly to the desk. With less motion, and on a phone, it only fades into the desk. */
export default function Opening({ next }: { next: () => void }) {
  const less = useReducedMotion(), [simple] = useState(() => Boolean(less) || matchMedia('(max-width:760px)').matches);
  const [step, setStep] = useState<'logo' | 'fly' | 'land' | 'fade'>('logo'), [places, setPlaces] = useState<ReturnType<typeof measure>>([]), then = useRef(next);
  then.current = next;
  useEffect(() => {
    const began = Date.now(), timers: number[] = [];
    let desk: ReturnType<typeof deskUnder> | undefined, was = '';
    const after = (wait: number, run: () => void) => timers.push(window.setTimeout(run, wait));
    const leave = () => {
      const found = measure(), now = JSON.stringify(found), moving = now !== was || found.some(box => !box) || settling();
      was = now;
      if ((simple ? settling() : moving) && Date.now() - began < STANDS + PATIENCE) return after(250, leave);
      // A phone shows the list or the chat: the first job is in the chat.
      if (simple) { if (matchMedia('(max-width:760px)').matches) document.querySelector('.chat-shell')?.classList.remove('show-rail'); void desk?.show(); setStep('fade'); return after(FADE, () => then.current()); }
      setPlaces(found); setStep('fly');
      const landed = new Promise(done => after(LANDED, () => done(null))), there = new Promise(done => after(DESK, () => done(desk?.show())));
      void Promise.all([landed, there]).then(() => { setStep('land'); after(FADE, () => then.current()); });
    };
    after(PAINT, () => { desk = deskUnder(); was = JSON.stringify(measure()); });
    after(STANDS, leave);
    return () => { timers.forEach(clearTimeout); desk?.drop(); };
  }, [simple]);
  // The window may change its size, and the message box moves down when the first message lands: the squares follow.
  useEffect(() => {
    if (step !== 'fly' && step !== 'land') return;
    const look = () => setPlaces(old => { const now = measure(); return JSON.stringify(now) === JSON.stringify(old) ? old : now; });
    const timer = setInterval(look, 150);
    addEventListener('resize', look);
    return () => { clearInterval(timer); removeEventListener('resize', look); };
  }, [step]);
  const fly = step === 'fly' || step === 'land';
  return (
    <motion.div className="wlc wlc-open" data-feature="welcome" exit={{ opacity: 0 }}>
      <motion.div className="wlc-open-logo" initial={false} animate={{ opacity: step === 'logo' ? 1 : 0 }} transition={{ duration: 0.4 }}>
        {fly ? <div className="wlc-logo big" aria-hidden="true">{SQUARES.map((index, at) => <i key={index} style={{ borderRadius: 16, visibility: places[at] ? 'hidden' : undefined }} />)}</div> : <LogoTile big />}
      </motion.div>
      <motion.h1 initial={{ opacity: 0 }} animate={{ opacity: step === 'logo' ? 1 : 0 }} transition={{ delay: step === 'logo' ? 0.35 : 0, duration: 0.3 }}>{t('On it.')}</motion.h1>
      {fly ? places.map((box, at) => box ? (
        <motion.div key={PLACES[at][0]} layoutId={`wlc-sq${at + 1}`} className={`wlc-part ${PLACES[at][0]}`} style={{ ...box, borderRadius: PLACES[at][1] }} aria-hidden="true"
          initial={{ opacity: 1 }} animate={{ opacity: step === 'land' ? 0 : 1 }} transition={{ layout: { ...FLY, delay: at * 0.06 }, opacity: { duration: FADE / 1000 } }}>
          <i />
          {[['mid', 0.65], ['light', 0.4], ['white', 0.15]].map(([tone, delay]) => <motion.i key={tone} className={String(tone)} initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ delay: Number(delay), duration: 0.3 }} />)}
        </motion.div>
      ) : null) : null}
    </motion.div>
  );
}
