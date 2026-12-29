import { useSyncExternalStore } from 'react';

type Calm = { value: boolean; set: (on: boolean) => void };
const saved = () => (window as { rexCalm?: Calm }).rexCalm;
const tell = (redraw: () => void) => { addEventListener('rex-calm', redraw); return () => removeEventListener('rex-calm', redraw); };

/** Calm, picked by the person in Settings: plain lists and a still background. What loads or works keeps moving. A computer that asks for less motion does not turn it on (public/theme.js). */
export const calm = (): boolean => typeof window !== 'undefined' && Boolean(saved()?.value);
export const useCalm = (): boolean => useSyncExternalStore(tell, calm);

const LESS = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
/** The computer asks for less motion. */
export const less = (): boolean => Boolean(LESS?.matches);
/** Nothing may move for show: Calm is on, or the computer asks for less motion. */
export const still = (): boolean => calm() || less();
/** Runs when that changes; gives back what ends it. */
export const onStill = (run: () => void) => { const end = tell(run); LESS?.addEventListener('change', run); return () => { end(); LESS?.removeEventListener('change', run); }; };
