import type { MemoryCheckItem } from './chat';
import type { LostWait, SignInAsk } from './signing';
import type { OutsideAsk } from './outside';
import type { WaitsThere } from './waits-there';
import type { Agent as BaseAgent, Run as BaseRun, Snapshot as BaseSnapshot } from './types';

// The /api/state fields the Tasks and Needs you pages read, kept here so the shared types stay small.
export type Agent = BaseAgent & { projectSlug?: string; shadowOf?: string; shadowTask?: string };
export type Run = BaseRun & { taskId?: string; roomAgent?: string; projectSlug?: string; main?: boolean; role?: string };

export type Comment = { by?: string; author?: string; name?: string; text?: string; content?: string; body?: string; at?: string; createdAt?: string; date?: string };
export type CheckItem = { text: string; done: boolean };

export type Task = {
  id: string;
  title: string;
  titleEn?: string;
  local?: boolean;
  demo?: boolean;
  active?: boolean;
  taskNumber?: string;
  externalId?: string;
  status?: string;
  statusName?: string;
  priority?: string;
  projectSlug?: string;
  projectName?: string;
  source?: string;
  sourceId?: string;
  sourceName?: string;
  assignee?: string;
  assignees?: string[];
  reporter?: string;
  parentTaskId?: string;
  blockedBy?: string[];
  checklist?: CheckItem[];
  tags?: string[];
  dueDate?: string;
  description?: string;
  comments?: Comment[];
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  step?: string;
  stepRound?: number;
  stepHistory?: { to: string; at?: string; by?: string }[];
  playbook?: string;
  url?: string;
  waitingOn?: { kind?: string; label?: string };
};

export type Field = { type?: string; title?: string; description?: string; enum?: string[]; options?: { label: string; description?: string }[]; multiSelect?: boolean };
export type Picture = { url?: string; title?: string; type?: string; note?: string; page?: boolean };
export type Interaction = {
  id: string;
  heldBy?: string;
  runId?: string;
  kind?: string;
  method?: string;
  state?: string;
  title?: string;
  createdAt?: string;
  memoryCheck?: { items: MemoryCheckItem[] };
  answer?: { action?: string; content?: Record<string, unknown> };
  request?: { command?: unknown; purpose?: unknown; input?: unknown; allowAlways?: boolean; questions?: unknown[]; pictures?: Picture[]; requestedSchema?: { properties?: Record<string, Field>; required?: string[] } };
};
export type Wake = { id: string; runId?: string; roomId?: string; from?: string; text?: string; at?: string; createdAt?: string };
export type PhoneAsk = { id: string; name: string; place?: string; code?: string; createdAt?: string; /** In use here before phones needed a yes. */ known?: boolean; since?: string };
/** A computer that asks an old one for the key of the locked cloud copy. number: six digits that stand on its screen. */
export type ComputerAsk = { id: string; name: string; place?: string; number: string; at?: string };
export type Expired = { id: string; name: string; label?: string; at?: string; elsewhere?: boolean };
export type TelegramRow = { id: string; chatName?: string; text?: string; at?: string; read?: boolean; roomId?: string; agentId?: string; runId?: string };
/** Someone online who waits for the person: a talk of one of our agents, or an agent that asks to link. */
export type NetWaiting = { id: string; kind: 'talk' | 'link'; link?: string; agentId: string; agent: string; peer: { name: string; handle: string; owner?: string }; reason: 'first' | 'risky' | 'risky-reply' | 'reply' | 'agent-asked' | 'failed' | 'link'; about: string; text: string; question: string; at: string };
export type TeamTask = { deskTaskId?: string; workerName?: string; managerName?: string; createdAt?: string; startedAt?: string; limitAt?: string; limitResumeAt?: string; endedAt?: string; state?: string };
export type Artifact = { runId: string; taskId?: string; file: string; title?: string; note?: string; type?: string; result?: string; page?: boolean; from?: string; createdAt?: string };
export type Source = { id: string; type: string; name: string };

export type Snapshot = Omit<BaseSnapshot, 'tasks' | 'interactions' | 'specialists' | 'runs' | 'mainAgent'> & {
  mainAgent?: Agent;
  specialists?: Agent[];
  runs?: Run[];
  tasks?: Task[];
  interactions?: Interaction[];
  lanes?: Record<string, string[]>;
  taskSteps?: Record<string, [number, number, number, string]>;
  teamTasks?: TeamTask[];
  artifacts?: Artifact[];
  rooms?: { id: string; name: string; members?: unknown[] }[];
  config?: { sources?: Source[] };
  sync?: { sourceId: string; at?: string; error?: string }[];
  wakes?: Wake[];
  phones?: { pending?: PhoneAsk[] } | null;
  signing?: { asks: SignInAsk[]; waits: LostWait[] } | null;
  computerAsks?: ComputerAsk[];
  telegramInbox?: TelegramRow[];
  mcpExpired?: Expired[];
  netWaiting?: NetWaiting[];
  /** What the person's other AIs, or a chat that read outside words, wait for (lib/outside.ts adds it). */
  outside?: OutsideAsk[];
  /** The same on a phone without a yes from the computer, which gets no words of it. */
  waitsThere?: WaitsThere | null;
  /** The person's other computers. outsideWaiting: a question waits there that only that computer can take an answer for. */
  devices?: { peers?: { id: string; name: string; online?: boolean; outsideWaiting?: boolean }[] };
  /** Our agents that other people can reach now. */
  netOnline?: string[];
};

export type PlaybookStep = { id?: string; name: string; owner?: string; doneWhen?: string; signal?: string };
export type Playbook = { slug?: string; kind?: string; source?: string; steps: PlaybookStep[] };
