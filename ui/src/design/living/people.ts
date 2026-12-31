import type { Act } from '../../classic/rows';
import type { Seat, Team } from '../../classic/desks';
import type { Mood } from '../../lib/desks';
import type { BoardAgent } from '../../side/types';

// Who stands on the living page: the names every example of ours uses.
const STATE: Record<Mood, string> = { working: 'busy', waiting: 'waiting', stopped: 'online', here: 'online', asleep: 'idle', away: 'offline' };
const agent = (id: string, name: string, mood: Mood, picture: number): BoardAgent => ({ id, name, avatar: `a:${picture}`, status: { state: STATE[mood], label: '' } });
export const APP = agent('app', 'App Agent', 'working', 17), REVIEWER = agent('review', 'Code Reviewer', 'waiting', 46), RELEASE = agent('release', 'Release Agent', 'asleep', 71);
const DESIGNER = agent('design', 'Designer', 'working', 30), WRITER = agent('write', 'Writer', 'asleep', 95);

const seat = (one: BoardAgent, mood: Mood, text: string, unread = 0): Seat => ({
  id: one.id, name: one.name, agent: one, mood, text, dot: '', unread, active: one === APP, apart: '', hidden: false, warm: '', ttl: 0, clones: [],
});
export const TEAMS: Team[] = [
  { key: 'team-notes', kind: 'team', id: 'notes', name: 'Notes app',
    list: [seat(APP, 'working', 'Replying…'), seat(REVIEWER, 'waiting', 'Waits for your answer', 1), seat(RELEASE, 'asleep', 'Asleep')] },
  { key: 'team-site', kind: 'team', id: 'site', name: 'Website', list: [seat(DESIGNER, 'working', 'Replying…'), seat(WRITER, 'asleep', 'Asleep')] },
];
const nothing = () => undefined;
export const ACT: Act = { open: nothing, front: nothing, pin: nothing };
/** By their short names, for the kit. */
export const FACES: Record<string, BoardAgent> = { app: APP, reviewer: REVIEWER, release: RELEASE, designer: DESIGNER, writer: WRITER };
