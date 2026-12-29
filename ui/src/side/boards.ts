import type { Block, BoardAgent, BoardSnap, Size } from './types';

// Which board an agent shows: its own, the person's default, or the one Rex Desk brings.
type Spec = [type: string, size: Size, view: string];
const DEFAULT: Spec[] = [['now', 'm', 'line'], ['messages', 'm', 'talks'], ['files', 's', 'names'], ['terminal', 's', 'last'], ['about', 'm', 'short']];

const boardOf = (list: Spec[]): Block[] => list.map(([type, size, view]) => ({ id: type, type, size, view, look: 'glass', colour: 'grey' }));
const BUILT_IN = boardOf(DEFAULT);

export const boardFor = (snap: BoardSnap, agent: BoardAgent): Block[] => agent.board || snap.sideBoard || BUILT_IN;
