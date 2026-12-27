import { useEffect } from 'react';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { RexCore } from '../../classic/av';
import { AiLogo } from '../../components/ai-logo';
import { t } from '../../lib/i18n';
import { EASE, SOFT, SPRING } from './motion';
import { Result } from './result';
import type { Job } from './work';

// The picture beside the questions: what happens on the desk for the choice under the pointer. It leans a little with the pointer.
export function Preview({ job, me, ai, fast, status }: { job: Job; me: string; ai: string; fast: boolean; status: string }) {
  const still = useReducedMotion(), x = useMotionValue(0), y = useMotionValue(0), spring = { stiffness: 80, damping: 18 };
  const rotateY = useSpring(useTransform(x, [-1, 1], [-7, 1]), spring), rotateX = useSpring(useTransform(y, [-1, 1], [3.5, -3.5]), spring);
  useEffect(() => {
    if (still) return undefined;
    const move = (event: PointerEvent) => { x.set(event.clientX / innerWidth * 2 - 1); y.set(event.clientY / innerHeight * 2 - 1); };
    addEventListener('pointermove', move);
    return () => removeEventListener('pointermove', move);
  }, [still, x, y]);
  return (
    <div className="wlq-room" aria-hidden="true">
      <motion.div className="wlq-pv" style={still ? undefined : { rotateY, rotateX }} initial={{ opacity: 0, x: 60, scale: 0.96 }} animate={{ opacity: 1, x: 0, scale: 1 }} transition={{ ...SOFT, delay: 0.2 }}>
        <div className={`wlq-pv-head${fast ? ' fast' : ''}`}><RexCore /><div><b>{t('Rex Agent')}</b><small>{status}</small></div>
          <AnimatePresence>{ai ? <motion.span key={ai} className="wlq-pv-ai" initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={SPRING}><AiLogo id={ai} size={22} /></motion.span> : null}</AnimatePresence>
        </div>
        <AnimatePresence mode="wait">
          <motion.div key={job.label} className="wlq-pv-body" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.22, ease: EASE }}>
            {me ? <span className="wlq-tag">{me}</span> : null}<p className="wlq-mine">{job.say}</p><Result job={job} />
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
