import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api, ApiError } from '../../lib/api';
import { dateText, t } from '../../lib/i18n';
import { queryClient, useSnapshot } from '../../lib/query';
import type { NetWaiting, Snapshot } from '../../lib/task-types';
import { useUi } from '../../lib/ui-store';
import { nav } from '../../classic/open';

// What the Agents online page reads and sends. The rules live in src/net.js; this only asks and shows.
export type Mode = 'first' | 'each' | 'auto';
export type Reach = 'private' | 'contacts' | 'public';
export type Mine = { agentId: string; name: string; on: boolean; handle: string; visibility: Reach; description: string; mode: Mode; rules: string; repliesPerDay: number; folder: string; repliesToday: number };
export type Peer = { name: string; handle: string; owner?: string; sameOwner?: boolean };
export type State = 'active' | 'waiting-owner' | 'paused' | 'ended';
export type Talk = { id: string; agentId: string; agent: string; peer: Peer; direction: 'in' | 'out'; state: State; reason: string; last: string; end: { text: string; theirs: boolean } | null; messages: number; updatedAt: string };
export type Asking = NetWaiting & { pending: string };
export type Net = { signedIn: boolean; agents: Mine[]; threads: Talk[]; waiting: Asking[] };
export type Message = { from: 'them' | 'us' | 'owner' | 'owner-note' | 'system'; text: string; at: string; id?: string; held?: boolean; refused?: boolean };
export type Detail = { id: string; agentId: string; agent: string; peer: Peer; direction: 'in' | 'out'; state: State; reason: string; about?: string; risk?: string; pending?: string; question?: string; messages: Message[] };
export type Link = { id: string; status: 'active' | 'pending' | 'blocked'; mine?: 'host' | 'guest'; sameOwner?: boolean; agent: Peer };
export type Found = { name: string; handle: string; online?: boolean; description?: string };
export type A2a = { enabled: boolean; token: string; addresses: string[]; public: string; signedIn: boolean; relayError: string };

const OUT: Record<string, () => string> = {
  'That conversation has ended.': () => t('That conversation has ended.'), 'This was already answered. Nothing was sent.': () => t('This was already answered. Nothing was sent.'),
  'That is already on its way.': () => t('That is already on its way.'), 'A new message came in. Read it first.': () => t('A new message came in. Read it first.'), 'That code is wrong or has run out. Ask for a new one.': () => t('That code is wrong or has run out. Ask for a new one.'),
};
export const say = (text: string, bad = false) => useUi.getState().say(text, bad);
export const wrong = (error: unknown) => say(OUT[(error as Error).message]?.() || (error as Error).message, true);
export const post = <T = unknown>(path: string, data: unknown = {}) => api<T>(path, { method: 'POST', data });
export const agentPath = (agentId: string) => `/net/agents/${encodeURIComponent(agentId)}`;
export const reload = () => Promise.all([['net'], ['net-talk'], ['net-links'], ['state']].map(queryKey => queryClient.invalidateQueries({ queryKey })));

export function useNet() {
  // The desk tells at once that something new waits; the rest of the page follows every few seconds.
  const waits = ((useSnapshot().data as Snapshot | undefined)?.netWaiting || []).map(item => `${item.id}:${item.reason}:${item.at}`).join();
  const seen = useRef(waits), query = useQuery({ queryKey: ['net'], queryFn: () => api<Net>('/net'), refetchInterval: 5000, staleTime: 1000, retry: 1 }), { refetch } = query;
  useEffect(() => { if (seen.current !== waits) { seen.current = waits; void refetch(); } }, [waits, refetch]);
  return query;
}
export const useTalk = (id: string) => useQuery({ queryKey: ['net-talk', id], queryFn: () => api<Detail>(`/net/threads/${encodeURIComponent(id)}`), refetchInterval: 3000, staleTime: 500, enabled: Boolean(id), retry: (count, error) => count < 2 && (error as ApiError).quiet });
export const useLinks = (agentId: string, on: boolean) => useQuery({ queryKey: ['net-links', agentId], queryFn: () => api<{ links: Link[] }>(`${agentPath(agentId)}/links`).then(answer => answer.links || []), enabled: on && Boolean(agentId), staleTime: 2000 });

/** One press does one thing: a second press on anything that shares this is ignored until the first is done. */
export function useOnce() {
  const running = useRef(false), [busy, setBusy] = useState(false);
  const once = async (job: () => Promise<unknown>) => {
    if (running.current) return; running.current = true; setBusy(true);
    try { await job(); } catch (error) { wrong(error); await reload().catch(() => {}); } finally { running.current = false; setBusy(false); }
  };
  return { busy, once };
}
export const talkAct = async (id: string, action: string, text = '', seen: string[] = []) => { const next = await post<Detail>(`/net/threads/${encodeURIComponent(id)}`, { action, text, seen }); queryClient.setQueryData(['net-talk', id], next); await reload(); return next; };
export const linkAct = async (agentId: string, link: string, action: 'approve' | 'remove' | 'block') => { await post(`${agentPath(agentId)}/links`, { link, action }); await reload(); };
export const save = async (agentId: string, data: Partial<Mine>) => { await post(agentPath(agentId), data); await reload(); };
export const copy = async (text: string) => { await navigator.clipboard.writeText(text); say(t('Copied.')); };

export async function signIn() {
  const { url } = await post<{ url: string }>('/net/sign-in'); if (url) window.open(url, '_blank', 'noopener');
  say(t('Finish signing in in the browser, then come back.'));
  const until = Date.now() + 5 * 60_000, wait = setInterval(async () => {
    if (Date.now() > until) return clearInterval(wait);
    if ((await api<Net>('/net').catch(() => null))?.signedIn) { clearInterval(wait); await reload(); say(t('Signed in.')); }
  }, 2500);
}

export const openTalk = (id: string) => nav.open?.('net', id);
export const goHome = () => nav.open?.('net');
export const online = (net: Net) => { const count = (id: string) => net.waiting.filter(item => item.agentId === id).length; return net.agents.filter(item => item.on).sort((a, b) => count(b.agentId) - count(a.agentId)); };
/** Agents that were online at least once: they have a name others know, and a switch in the panel. */
export const known = (net: Net) => [...online(net), ...net.agents.filter(item => !item.on && item.handle)];
export const openTalks = (net: Net, agentId: string) => net.threads.filter(item => item.agentId === agentId && item.state !== 'ended').length;

export const age = (at: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  return !Number.isFinite(minutes) ? '' : minutes < 1 ? t('just now') : minutes < 60 ? t`${minutes} min` : minutes < 1440 ? t`${Math.round(minutes / 60)} h` : dateText(new Date(at), { month: 'short', day: 'numeric' });
};
const ENDS: [string, (agent: string) => string][] = [
  ['The agent was taken offline.', agent => t`${agent} went offline`], ['The link was closed.', () => t('The link was closed')], ['The owner refused', () => t('You refused')],
  ['The owner ended', () => t('You stopped it')], ['This agent has reached its limit', agent => t`${agent} used all its replies for the day`], ['This agent is busy', () => t('Too busy to talk')],
];
/** Why a talk ended, from the server's fixed English lines. */
export const endText = (end: { text: string; theirs: boolean } | null, agent: string) => !end ? '' : end.theirs ? t('They ended it') : ENDS.find(([start]) => end.text.startsWith(start))?.[1](agent) || '';

/** What the person typed and did not send yet, kept while they look around. */
type Drafts = { texts: Record<string, string>; to: Record<string, 'say' | 'note'>; set: (patch: Partial<Pick<Drafts, 'texts' | 'to'>>) => void };
export const useDrafts = create<Drafts>(set => ({ texts: {}, to: {}, set: patch => set(patch) }));
export const draft = (id: string, text?: string) => { const { texts, set } = useDrafts.getState(), next = { ...texts }; if (text === undefined) delete next[id]; else next[id] = text; set({ texts: next }); };
/** Which panel of the page is open, so a button anywhere on it can open "Put an agent online". */
export const usePanel = create<{ view: string; open: (view: string) => void }>(set => ({ view: '', open: view => set({ view }) }));
