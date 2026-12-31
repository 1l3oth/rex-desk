import { QueryObserver, queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { t } from './i18n';
import type { Snapshot } from './task-types';
import { besideTheDesk, putAway } from './waits-there';

// The person's other AIs (ChatGPT, Claude, Codex) that may talk with the agents here. The rules live in src/outside; this only asks and shows.
export type Rights = { ask: boolean; task: boolean; project: string | null };
export type OutsideAsk = { id: string; action: string; number?: string; from?: { cn: string; name: string; /** The person that agent belongs to. */ owner?: string; agent?: string }; /** The chat of an own agent that asks. */ runId?: string; facts?: string[]; details?: string[]; choices?: { id: string; label: string }[]; once?: string; until: string; home: string; long?: boolean; at?: string };
export type LogLine = { at: string; number: string; kind: 'question' | 'task'; agent: string; state: string; in?: string; out?: string };
export type OutsideAi = { id: string; app: string; name: string; back: string; known: boolean; state: 'live' | 'paused'; why?: string; agents: { id: string; name: string }[]; rights: Rights; today: { questions: number; tasks: number; share: number }; lastAt: string; log: LogLine[] };
// address, open and lines come only to the window here or a phone with a yes. step: how setting up a program here goes.
export type Door = { id: string; app: string; state: 'door'; until: string; step: '' | 'busy' | 'failed'; /** The address was offered before: the other app may have it already. */ again?: boolean; address?: string; open?: string; lines?: string[] };
/** tasks: whether it can also take a task (a project here, and an AI that can be held to one folder). */
export type OutsideAgent = { id: string; name: string; ready: boolean; why?: string; tasks?: boolean; answers: string };
/** What an agent did for another AI, on its own version of the project. moved: the project's own file changed since. */
export type LookFile = { name: string; what: 'added' | 'changed' | 'deleted'; runs: boolean; hidden?: boolean; moved?: boolean; before: string | null; after: string | null };
export type Look = { number: string; agent: string; task: string; answer: string; asks: string; limit: boolean; files: LookFile[]; notTaken: string[]; leftOut: string[] };
export type Outside = {
  on: boolean; home: { id: string; name: string; here: boolean }; locked?: boolean; /** This phone is in without a yes and can ask for it: its row in Devices. */ mayAsk?: string;
  waiting: OutsideAsk[]; mine: OutsideAi[]; door: Door | null;
  /** Why a row is back to Connect, by app, said for a while. */ ended?: Record<string, 'late' | 'restarted' | 'said_no'>;
  news?: { id: string; app: string; name: string; agent: string }; programs?: Record<'claude-code' | 'codex', boolean>; phone?: boolean;
  limit: { usd: number; used: number; questions: [number, number]; tasks: [number, number]; share: number } | null;
  agents: OutsideAgent[]; projects: { id: string; name: string }[];
};
export type Answer = { ok?: boolean; address?: string; open?: string; ask?: OutsideAsk; look?: Look; files?: string[]; refused?: string; why?: string; by?: string[]; cn?: string; app?: string; computer?: string };

// Another computer's page and a phone without a yes get fewer fields.
const whole = (told: Partial<Outside>): Outside => ({ waiting: [], mine: [], door: null, limit: null, agents: [], projects: [], ...told } as Outside);
export const outsideQuery = queryOptions({ queryKey: ['outside'], queryFn: () => api<Partial<Outside>>('/outside').then(whole), staleTime: 1000, retry: 1 });
export const useOutside = (every: number | false = 5000) => useQuery({ ...outsideQuery, refetchInterval: every });

// What waits stands beside the desk's own questions, so every count and list has it. In memory only: the copy of the desk
// that this device keeps is written before this is added.
export function watchOutside(client: QueryClient) {
  return new QueryObserver(client, outsideQuery).subscribe(({ data }) => {
    if (data) lay(client, data);
  });
}
const lay = (client: QueryClient, data: Outside) => client.setQueryData<Snapshot>(['state'], snap => (snap ? { ...snap, ...besideTheDesk(data) } : snap));
/** "Later" on a phone that cannot answer: what waits now leaves the line here until something new waits. */
export function later(client: QueryClient, ids: string[]) {
  putAway(ids); const data = client.getQueryData(outsideQuery.queryKey); if (data) lay(client, data);
}

/** One call. "Is it you?" comes back as the error the box for it knows (components/prove.tsx). */
export async function outside(what: string, data: unknown = {}): Promise<Answer> {
  const answer = await api<Answer>(`/outside/${what}`, { method: 'POST', data });
  if (answer.why === 'confirm_needed') throw new ApiError(t('First show that it is you.'), 0, false, { code: 'confirm_needed', by: answer.by });
  return answer;
}
