import { create } from 'zustand';
import type { Desk, SeatLook } from './desks';
import type { Agent } from './types';

// The desks as the left side shows them at this moment, for "Who has it" on the right side: it draws the same ones.
type Seated = Desk<SeatLook<Agent>>[];
export const useSeated = create<{ desks: Seated }>(() => ({ desks: [] }));
export const tellDesks = (desks: Seated) => useSeated.setState({ desks });
