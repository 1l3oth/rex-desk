import type { ReactNode } from 'react';
import type { Doing } from '../classic/side-frame';
import type { TermEntry } from '../components/chat/activity';
import type { Pin } from '../components/chat/pins';
import type { SharedArtifact } from '../components/files/shared';
import type { AiUsage } from '../lib/ai-levels';
import type { HeadTask, Plan } from '../lib/chat-head';
import type { ChatEvent } from '../lib/chat';
import type { Agent, Run, Snapshot } from '../lib/types';

// The board on the right side of a chat (docs/MAP.md, "The right side"). A board is a list of blocks in the order they stand.
export type Size = 's' | 'm' | 'l';
export type Look = 'glass' | 'solid' | 'none';
export type Colour = 'grey' | 'blue' | 'green' | 'amber' | 'coral' | 'violet';
export type Block = { id: string; type: string; size: Size; view: string; look: Look; colour: Colour; /** Stands on top and stays in sight. */ pinned?: boolean; data?: Record<string, unknown> };

export type BoardAgent = Agent & {
  main?: boolean; effort?: string; profile?: string; lessons?: unknown[]; board?: Block[]; pinned?: boolean; node?: string;
  /** Gifts the person took off this one board. */ boardOff?: string[]; device?: string;
};
export type BoardRun = Run & {
  activity?: { at?: string; wait?: string } | null; workNotes?: { at?: string; plan?: { at?: number; changedAt?: string; steps?: unknown[] } } | null; waitingOn?: unknown;
};
export type BoardTask = HeadTask & { title?: string; titleEn?: string };
export type TeamTask = {
  id: string; title: string; state: string; managerId: string; workerId?: string; workerName?: string; managerName?: string;
  startedAt?: string; endedAt?: string; createdAt?: string; question?: string; answer?: string;
};
/** A live widget an agent made (src/widgets.js), without its page. `allowed`: what the person let it control on this computer. */
export type Made = {
  id: string; agentId: string; title: string; wants: string[]; does: string[]; wish?: string; createdAt: string; changedAt: string; valuesAt?: string;
  bytes: number; allowed: string[]; /** Which one of Rex Desk's own it is a copy of. */ ready?: string;
};
/** A running web page of this computer an agent shows (src/live-pages.js). `answer`: what the person said, '' when nothing yet. */
export type LivePage = { id: string; agentId: string; title: string; address: string; answer: '' | 'yes' | 'no' };
/** Who has a widget: one agent, a desk of the left side, a group chat or everyone (public/side-gifts.js). */
export type Who = { kind: 'agent' | 'group' | 'pinned' | 'team' | 'computer' | 'room' | 'all'; id: string; agents?: string[]; not?: string[] };
export type Gift = { id: string; agentId: string; block: Block; who: Who; at: string };
export type BoardSnap = Snapshot & {
  sideGifts?: Gift[]; sidebar?: { groups?: { id: string; name: string; agents?: string[] }[] };
  artifacts?: SharedArtifact[]; pins?: Pin[];
  livePages?: LivePage[]; widgets?: Made[]; sideBoard?: Block[] | null; mainAgent?: BoardAgent; specialists?: BoardAgent[]; teamTasks?: TeamTask[]; usage?: AiUsage[];
  config?: { agentProfiles?: Record<string, string | null>; shadowClone?: boolean };
};

/** Everything a block may look at. */
export type SideInfo = {
  snap: BoardSnap; run: BoardRun; agent: BoardAgent; events: ChatEvent[]; shells: TermEntry[]; task: BoardTask | null;
  working: boolean; stopped: boolean; title: string; plan?: Plan | null; doing: Doing; face: ReactNode;
};
export type BodyProps<Data> = { data: Data; block: Block; open: () => void; goTo: (page: string) => void };
export type View = { id: string; name: () => string };

/**
 * One kind of block; a file in blocks/ holds all of it. `data` picks what the block needs: it is asked at every change of the
 * desk, so it only looks things up, and the block draws again only when the answer is another one.
 */
export type BlockKind<Data> = {
  type: string; name: (block?: Block) => string; views: View[]; page?: string;
  /** Stands in front of the name. */
  face?: (info: SideInfo, block: Block) => ReactNode;
  /** Something in it works at this moment: a light burns on its edge. */
  busy?: (info: SideInfo) => boolean;
  data: (info: SideInfo, block: Block) => Data;
  Body: (props: BodyProps<Data>) => ReactNode;
};
export type AnyKind = Omit<BlockKind<unknown>, 'Body'> & { Body: (props: BodyProps<never>) => ReactNode };
