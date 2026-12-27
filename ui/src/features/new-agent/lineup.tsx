import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion, useTransform, type MotionValue } from 'motion/react';
import { EASE, SPRING } from '../welcome/motion';
import { SQUARES } from '../welcome/logo';
import { helperFor, type Helper } from './team';
import { kindOf } from './own-words';

export const SIZE = 148;
export const mod = (value: number, count: number) => ((value % count) + count) % count;
/** The shorter way round the ring: from -count/2 to count/2. */
export const wrap = (value: number, count: number) => { const rest = mod(value, count); return rest > count / 2 ? rest - count : rest; };

// Where they stand, by how far they are from the middle: to the side, up, size and how clear. names: how many beside the middle show theirs.
interface Spots { step: number; x: number[]; y: number[]; size: number[]; clear: number[]; names: number }
export const SPOTS: Record<'wide' | 'phone', Spots> = {
  wide: { step: 150, x: [0, 158, 274, 370, 448], y: [0, -8, -22, -40, -60], size: [1, 0.66, 0.52, 0.42, 0.3], clear: [1, 0.96, 0.74, 0.46, 0], names: 9 },
  phone: { step: 118, x: [0, 124, 206, 268], y: [0, -6, -18, -28], size: [0.94, 0.58, 0.42, 0.32], clear: [1, 0.8, 0.36, 0], names: 1 },
};
// A smooth line through those places. odd: the far side mirrors it (to the side), else both sides are the same.
const along = (list: number[], far: number, odd = false) => {
  const from = Math.min(Math.abs(far), list.length - 1), at = Math.min(Math.floor(from), list.length - 2), part = from - at;
  const before = at ? list[at - 1]! : odd ? -list[1]! : list[1]!, here = list[at]!, next = list[at + 1]!, after = list[at + 2] ?? next;
  return 0.5 * (2 * here + (next - before) * part + (2 * before - 5 * here + 4 * next - after) * part * part + (3 * here - before - 3 * next + after) * part ** 3);
};
const within = (value: number) => Math.max(0, Math.min(1, value));

export interface Lean { x: MotionValue<number>; y: MotionValue<number> }
interface PersonProps { name: string; src: string; tint: string; index: number; count: number; at: MotionValue<number>; aside: MotionValue<number>; spots: Spots; lean: Lean; pick: (index: number) => void; away: boolean; delay: number }

/** One of the team. Its place comes from one number for all of them, so a drag, a key and a press move the ring the same way. */
export const Person = memo(function Person({ name, src, tint, index, count, at, aside, spots, lean, pick, away, delay }: PersonProps) {
  const far = useTransform(at, value => wrap(index - value, count)), near = () => Math.max(0, 1 - Math.abs(far.get()));
  const x = useTransform(() => Math.sign(far.get()) * along(spots.x, far.get(), true) * (1 + aside.get() * 0.07));
  const y = useTransform(() => along(spots.y, far.get()) - aside.get() * 34 * near());
  const scale = useTransform(() => along(spots.size, far.get()) * (1 - aside.get() * 0.45 * near()));
  const opacity = useTransform(() => within(along(spots.clear, far.get())) * (1 - aside.get() * (0.55 + 0.45 * near())));
  const zIndex = useTransform(far, value => 20 - Math.round(Math.abs(value))), visibility = useTransform(far, value => Math.abs(value) > spots.x.length - 1.2 ? 'hidden' : 'visible');
  const rotateY = useTransform(() => lean.x.get() * near()), rotateX = useTransform(() => lean.y.get() * near()), light = useTransform(() => near() ** 1.5 * (1 - aside.get()) * 0.5);
  const words = useTransform(() => within((Math.abs(far.get()) - 0.45) / 0.45) * within((spots.names + 0.6 - Math.abs(far.get())) / 0.4) * opacity.get()), wordsY = useTransform(() => y.get() + scale.get() * SIZE / 2 + 9);
  return (
    <div className="na-one" style={{ '--tint': tint } as CSSProperties}>
      <motion.i className="na-glow" style={{ x, y, opacity: light, visibility }} />
      <motion.button type="button" className={`na-who${away ? ' na-away' : ''}`} tabIndex={-1} aria-label={name} style={{ x, y, scale, opacity, zIndex, visibility, rotateX, rotateY, transformPerspective: 700 }} onClick={() => pick(index)}>
        <motion.span initial={{ opacity: 0, y: 46, scale: 0.7 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...SPRING, stiffness: 150, damping: 17, delay }}><i style={{ animationDelay: `${index * -0.83}s` }}><img className="na-face" src={src} width={SIZE} height={SIZE} alt="" draggable={false} /></i></motion.span>
      </motion.button>
      <motion.span className="na-name-of" aria-hidden="true" style={{ x, y: wordsY, opacity: words, visibility }}>{name}</motion.span>
    </div>
  );
});

// Loose: the four squares come closer with every letter. Join: they are our logo. Face: somebody new.
type Phase = 'loose' | 'join' | 'face';
export interface Own { on: boolean; words: string; guess: Helper | null; phase: Phase; near: number }
/** Who the typed words ask for. The last guess stays while the person goes on typing, so its face does not come and go. */
export function useOwn(text: string): Own {
  const words = text.trim(), found = useMemo(() => kindOf(words), [words]), [now, setNow] = useState<{ guess: Helper | null; phase: Phase }>({ guess: null, phase: 'loose' }), { guess } = now;
  useEffect(() => {
    const think = (next: Helper | null) => setNow(was => was.guess === next ? was : { guess: next, phase: next ? 'join' : 'loose' });
    if (words.length < 2) { think(null); return; }
    if (found) { think(helperFor(found)); return; }
    // Words no rule knows: the general helper, once the person stops typing.
    const timer = setTimeout(() => think(helperFor('')), 700);
    return () => clearTimeout(timer);
  }, [words, found]);
  useEffect(() => {
    if (!guess) return;
    const timer = setTimeout(() => setNow(was => ({ ...was, phase: 'face' })), 330);
    return () => clearTimeout(timer);
  }, [guess]);
  return { on: words.length > 0, words, guess, phase: now.phase, near: Math.min(1, words.length / 12) };
}

const HALF = SIZE / 2, SIDES = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const, all = (value: number) => `${value}px ${value}px ${value}px ${value}px`;
const QUARTER = [`${HALF}px 0px 0px 0px`, `0px ${HALF}px 0px 0px`, `0px 0px 0px ${HALF}px`, `0px 0px ${HALF}px 0px`];
/** The four squares of our logo leave the field and become the face of the one the words ask for. home: where the field's logo is. */
export function Maker({ own, src, tint, home, size, away }: { own: Own; src: string; tint: string; home: { x: number; y: number }; size: number; away: boolean }) {
  const { phase, guess, near } = own;
  return (
    <motion.div className={`na-maker${away ? ' na-away' : ''}`} style={{ scale: size, '--tint': guess ? tint : 'var(--accent)' } as CSSProperties} aria-hidden="true">
      <motion.i className="na-glow" initial={{ opacity: 0 }} animate={{ opacity: phase === 'face' ? 0.5 : 0.2 }} exit={{ opacity: 0 }} />
      <motion.b initial={{ opacity: 0, scale: 0.7 }} animate={phase === 'join' ? { opacity: 1, scale: 1 } : { opacity: 0, scale: phase === 'face' ? 0.9 : 0.7 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.2, ease: EASE }} />
      {SQUARES.map((square, index) => {
        const [sx, sy] = SIDES[index]!, apart = 96 - 50 * near, start = { x: home.x + sx * 4, y: home.y + sy * 4, scale: 0.09, rotate: 0, borderRadius: all(19) };
        const place = phase === 'face' ? { x: sx * HALF / 2, y: sy * HALF / 2, rotate: 0, scale: 1.01, borderRadius: QUARTER[index]! }
          : phase === 'join' ? { x: sx * 27, y: sy * 27, rotate: 0, scale: 0.62, borderRadius: all(17) }
            : { x: sx * apart, y: sy * apart * 0.72, rotate: sx * sy * (1 - near) * 34, scale: 0.44 + 0.12 * near, borderRadius: all(19) };
        return <motion.i key={square} className="na-square" initial={start} animate={place} exit={{ ...start, transition: { duration: 0.34, ease: EASE } }} transition={{ type: 'spring', stiffness: phase === 'loose' ? 130 : 240, damping: phase === 'loose' ? 17 : 24, delay: phase === 'loose' ? index * 0.035 : 0, borderRadius: { duration: 0.24 } }}>
          <motion.i initial={{ opacity: 0 }} animate={{ opacity: phase === 'face' ? 1 : 0 }} transition={{ duration: 0.24 }} /></motion.i>;
      })}
      <AnimatePresence>{phase === 'face' && guess ? <motion.img key={guess.id} className="na-face" src={src} width={SIZE} height={SIZE} alt="" draggable={false} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.1 } }} transition={{ opacity: { delay: 0.13, duration: 0.18 }, scale: { ...SPRING, damping: 13, delay: 0.13 } }} /> : null}</AnimatePresence>
    </motion.div>
  );
}
