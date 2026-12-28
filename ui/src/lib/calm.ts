import { useSyncExternalStore } from 'react';

type Calm = { value: boolean; set: (on: boolean) => void };
const saved = () => (window as { rexCalm?: Calm }).rexCalm;
const tell = (redraw: () => void) => { addEventListener('rex-calm', redraw); return () => removeEventListener('rex-calm', redraw); };

/** Calm, picked by the person in Settings: plain lists, and nothing moves. A computer that asks for less motion does not turn it on (public/theme.js). */
export const calm = (): boolean => typeof window !== 'undefined' && Boolean(saved()?.value);
export const useCalm = (): boolean => useSyncExternalStore(tell, calm);
