// The two springs and the one curve of the welcome. Parts that belong together share them, so the whole moves as one.
export const SPRING = { type: 'spring', stiffness: 230, damping: 27 } as const;
export const SOFT = { type: 'spring', stiffness: 120, damping: 21 } as const;
export const EASE = [0.22, 1, 0.36, 1] as const;
// Cards come in one after the other: use as variants with custom={index}, initial="hidden", animate="shown".
export const RISE = { hidden: { opacity: 0, y: 14, scale: 0.97 }, shown: (index: number) => ({ opacity: 1, y: 0, scale: 1, transition: { ...SPRING, delay: 0.08 + index * 0.028 } }) };
