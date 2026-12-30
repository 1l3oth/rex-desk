import { create } from 'zustand';
import type { Mood } from './desks';

// How every agent feels, worked out once by the left side (classic/rail.tsx) and read by the right one, so a face wakes up and
// falls asleep on both sides in the same moment.
type Moods = Record<string, Mood>;
export const useMoods = create<{ of: Moods }>(() => ({ of: {} }));
export function tellMoods(next: Moods) {
  const { of } = useMoods.getState(), ids = Object.keys(next);
  if (ids.length !== Object.keys(of).length || ids.some(id => of[id] !== next[id])) useMoods.setState({ of: next });
}

const PLAIN: Record<string, Mood> = { busy: 'working', replying: 'working', waiting: 'waiting', offline: 'away' };
/** For a window without the left side (a chat of its own). */
export const plainMood = (state = ''): Mood => PLAIN[state] || (state && state !== 'idle' ? 'here' : 'asleep');
