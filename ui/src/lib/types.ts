import type { Interaction } from './chat';
import type { Welcomed } from '../features/welcome/store';

// The parts of /api/state the new UI reads so far. Pages add fields here as they are ported.
export type Agent = {
  id: string;
  name: string;
  provider?: string;
  model?: string;
  kind?: string;
  status?: { state?: string; label?: string };
  avatar?: string;
  purpose?: string;
  device?: string;
  remote?: boolean;
  shadowOf?: string;
  runId?: string;
  handle?: string;
  move?: { state?: string };
  projectSlug?: string;
  updatedAt?: string;
};

export type Run = {
  id: string;
  state: string;
  specialistId?: string;
  title?: string;
  createdAt?: string;
  role?: string;
  main?: boolean;
  roomAgent?: boolean;
  computer?: string;
  provider?: string;
  model?: string;
  remote?: boolean;
  inApp?: boolean;
  external?: boolean;
  stuckStopped?: boolean;
  contextUsed?: number;
  contextWindow?: number;
  updatedAt?: string;
};

export type Room = { id: string; name: string; image?: string; members: { id?: string; state?: string; writing?: boolean }[]; endedAt?: string; createdAt?: string };
export type RoomMessage = { roomId: string; text?: string; at?: string; from?: { type?: string; id?: string; name?: string } };

export type Snapshot = {
  welcome?: Welcomed | null; // what a new person said in the welcome of this computer
  news?: string; // another text whenever Rex Desk itself has something new to say, '' while it has nothing (features/news)
  lockFirst?: boolean; // a new desk that gets the lock of its cloud copy before anything is in it
  computer?: string;
  elsewhere?: boolean; // this page is on a phone or another computer, not on the one it shows
  person?: string;
  mainAgent?: Agent;
  specialists?: Agent[];
  runs?: Run[];
  rooms?: Room[];
  messages?: RoomMessage[];
  notices?: { unread?: number; byKey?: Record<string, number> };
  database?: { account?: { name?: string; email?: string; image?: string }; space?: { paid?: boolean } };
  update?: { current?: string; ready?: boolean; available?: boolean };
  taskCounts?: { open?: number; waiting?: number; done?: number };
  tasks?: { id: string; title: string; status?: string; taskNumber?: string; externalId?: string }[];
  interactions?: Interaction[];
  account?: { id?: string; email?: string; role?: string };
  flags?: Record<string, boolean>;
  code?: string;
  build?: string;
  // The last desk this browser kept, shown until the computer answers (lib/last-desk.ts).
  kept?: boolean;
};
