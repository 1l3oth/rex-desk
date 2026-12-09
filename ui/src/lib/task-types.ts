import type { Agent as BaseAgent, Run as BaseRun, Snapshot as BaseSnapshot } from './types';

// The /api/state fields the Tasks and Needs you pages read, kept here so the shared types stay small.
export type Agent = BaseAgent & { projectSlug?: string; shadowOf?: string; shadowTask?: string };
export type Run = BaseRun & { taskId?: string; roomAgent?: string; projectSlug?: string; main?: boolean; role?: string };

export type Comment = { by?: string; author?: string; name?: string; text?: string; content?: string; body?: string; at?: string; createdAt?: string; date?: string };
export type CheckItem = { text: string; done: boolean };
export type Criterion = { id: string; text: string; status: 'NOT TESTED' | 'PASS' | 'FAIL' | 'BLOCKED'; evidence?: string[]; note?: string; by?: string; at?: string };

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
  criteria?: Criterion[];
  tags?: string[];
  dueDate?: string;
  description?: string;
  comments?: Comment[];
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  step?: string;
  stepRound?: number;
  playbook?: string;
  url?: string;
  waitingOn?: { kind?: string; label?: string };
};

export type Field = { type?: string; title?: string; description?: string; enum?: string[]; options?: { label: string; description?: string }[]; multiSelect?: boolean };
export type Picture = { url?: string; title?: string; type?: string; note?: string; page?: boolean };
export type Interaction = {
  id: string;
  runId?: string;
  kind?: string;
  state?: string;
  title?: string;
  createdAt?: string;
  request?: { command?: unknown; input?: unknown; allowAlways?: boolean; questions?: unknown[]; pictures?: Picture[]; requestedSchema?: { properties?: Record<string, Field>; required?: string[] } };
};
export type Wake = { id: string; runId?: string; roomId?: string; from?: string; text?: string; at?: string; createdAt?: string };
export type PhoneAsk = { id: string; name: string; code?: string; createdAt?: string };
export type Expired = { id: string; name: string; label?: string; at?: string; elsewhere?: boolean };
export type TelegramRow = { id: string; chatName?: string; text?: string; at?: string; read?: boolean; roomId?: string; agentId?: string; runId?: string };
export type TeamTask = { deskTaskId?: string; workerName?: string; managerName?: string; createdAt?: string; startedAt?: string; limitAt?: string; limitResumeAt?: string; endedAt?: string; state?: string };
export type Artifact = { id?: string; runId: string; taskId?: string; file: string; title?: string; note?: string; type?: string; result?: string; page?: boolean; from?: string; createdAt?: string };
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
  telegramInbox?: TelegramRow[];
  mcpExpired?: Expired[];
};

export type PlaybookStep = { id?: string; name: string; owner?: string; doneWhen?: string; signal?: string };
export type Playbook = { slug?: string; kind?: string; source?: string; steps: PlaybookStep[] };
