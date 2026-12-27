import { motion } from 'motion/react';
import { SOFT } from './motion';

export const SQUARES = [1, 2, 3, 4];
/** Our logo as moving parts. Its four squares count the steps, grow with "On it." and then become the four parts of the desk: every
 * place that shows the logo or one of its squares uses the same layoutId, so one turns into the other. */
export function LogoTile({ lit = 4, big = false, label }: { lit?: number; big?: boolean; label?: string }) {
  return (
    <motion.div layoutId="wlc-tile" className={`wlc-logo${big ? ' big' : ''}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} transition={SOFT} layoutCrossfade={false}>
      {SQUARES.map(index => <motion.i key={index} layoutId={`wlc-sq${index}`} initial={false} layoutCrossfade={false} animate={{ opacity: index <= lit ? 1 : 0.28 }} style={{ borderRadius: big ? 16 : 4 }} transition={SOFT} />)}
    </motion.div>
  );
}
