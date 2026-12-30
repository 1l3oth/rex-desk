import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { detachedHere } from '../../lib/detach';
import { language } from '../../lib/i18n';
import { queryClient, stateQuery } from '../../lib/query';

// What Rex Desk itself says to the person (src/news.js): banners and small notes.

/** Not a chat in a window of its own, nor the desk inside another page. */
export const isMainWindow = () => !detachedHere && !document.documentElement.classList.contains('embed');

const AWAY = 60_000;
/** The person can see this window now. */
export const inSight = () => document.visibilityState === 'visible' && !(globalThis as { __rexOutOfSight?: boolean }).__rexOutOfSight;
/** bell: the person opened Notifications. The desk decides whether our server is asked again: at most once a minute. */
export const askAgain = (bell = false) => { api('/news/look', { method: 'POST', data: { bell } }).catch(() => { /* asked again by itself within 15 minutes */ }); };

/** A window that opens, is loaded again or comes back after more than a minute gets what is new at once. */
export function askWhenBack() {
  let since = 0;
  const turn = () => {
    if (!inSight()) { since ||= Date.now(); return; }
    if (since && Date.now() - since > AWAY) askAgain();
    since = 0;
  };
  askAgain(); addEventListener('rex-sight', turn); document.addEventListener('visibilitychange', turn);
  return () => { removeEventListener('rex-sight', turn); document.removeEventListener('visibilitychange', turn); };
}

export interface News {
  id: string; rev: number; again: number; kind: 'update' | 'news' | 'guide' | 'offer'; trying?: boolean;
  sent: string; from: string | null; until: string | null; title: string; text: string; lang: string;
  banner: { size: 's' | 'm' | 'l'; place: 'middle' | 'corner' } | null;
  read: boolean; /** The number `again` had when it was closed; null for not closed. */ closedAt: number | null;
}
interface Here {
  /** Closed in this window: `again` by id, so it is gone at once and stays gone while the desk cannot be told. */
  closed: Record<string, number>;
  /** Opened by the person from Notifications. */
  asked: string;
}
export const useHere = create<Here>(() => ({ closed: {}, asked: '' }));

interface Known { list: News[]; /** The person wants to see offers. */ offers: boolean; /** When it was asked. */ at: number }
/** `news` of the desk; '' while there is nothing, or only the last desk of this browser is known. */
export const useStamp = () => useQuery({ ...stateQuery, select: desk => (desk?.kept ? '' : desk?.news || '') }).data || '';
/** All of them, newest first; null while they are not known. enabled: not even asked for without it. */
export function useNews(stamp: string, enabled = true): Known | null {
  const lang = language(), closed = useHere(state => state.closed);
  const queryFn = async () => ({ ...await api<{ list: News[]; offers: boolean }>(`/news?lang=${lang}`), at: Date.now() });
  const { data } = useQuery({ queryKey: ['news', stamp, lang], queryFn, enabled, staleTime: Infinity, gcTime: 0, placeholderData: keepPreviousData });
  return useMemo(() => {
    const marked = (item: News) => (item.id in closed ? { ...item, closedAt: Math.max(closed[item.id], item.closedAt ?? 0) } : item);
    return data ? { ...data, list: data.list.map(marked) } : null;
  }, [data, closed]);
}

const LONGEST_WAIT = 60_000, HOUR = 60 * LONGEST_WAIT;
/** The time, moved on when one of these moments passes. A computer that sleeps stops its timers, so near one it looks at the clock every minute. */
export function useMoment(moments: number[]) {
  const [now, setNow] = useState(() => Date.now()), next = Math.min(...moments.filter(at => at > now));
  useEffect(() => {
    if (next === Infinity) return;
    const wait = Math.max(next - Date.now(), 0), timer = setTimeout(() => setNow(Date.now()), Math.min(wait + 20, wait > HOUR ? HOUR / 2 : LONGEST_WAIT));
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}

const NONE: News[] = [];
/** Those the person may see now, for Notifications and the dot on the bell. While there is nothing, nothing is asked. */
export function useNewsNow(): News[] {
  const stamp = useStamp(), list = useNews(stamp, stamp !== '')?.list || NONE, now = useMoment(list.flatMap(item => [startsAt(item), endsAt(item)]));
  return stamp ? list.filter(item => hasBegun(item, now) && !isOver(item, now)) : NONE;
}

const refresh = () => queryClient.refetchQueries({ queryKey: stateQuery.queryKey });
/** Opened in Notifications: the dot goes, on every computer and phone of this account. */
export const markRead = (id: string) => api(`/news/${id}/mark`, { method: 'POST', data: { read: true } }).then(refresh, () => { /* the dot stays, and the next press tries again */ });
export const markAllRead = () => api('/news/read', { method: 'POST', data: {} });
/** Offers of ours on or off, for every computer and phone of this account. Our server is not told. */
export async function wantOffers(on: boolean) {
  await api('/news/offers', { method: 'POST', data: { on } }); await refresh();
  // While no offer is out nothing else changes, so the list has to be asked by itself.
  await queryClient.invalidateQueries({ queryKey: ['news'] });
}

const TRIES = [0, 5_000, 30_000, 120_000];
/** Closed with the X. The desk keeps it for every computer and phone of this account. */
export async function close({ id, again }: News) {
  useHere.setState(({ closed }) => ({ closed: { ...closed, [id]: again }, asked: '' }));
  for (const wait of TRIES) {
    await new Promise(resolve => { setTimeout(resolve, wait); });
    try { await api(`/news/${id}/mark`, { method: 'POST', data: { closed: again } }); return; } catch { /* the desk is away for a moment: tried again */ }
  }
}

// So long before its minute a planned banner is made ready out of sight, so it opens on the minute with its pictures.
export const AHEAD = 15_000;
const startsAt = ({ from }: News) => (from ? Date.parse(from) : 0), endsAt = ({ until }: News) => (until ? Date.parse(until) : Infinity);
export const isOver = (item: News, now: number) => endsAt(item) <= now;
export const hasBegun = (item: News, now: number) => startsAt(item) <= now;
export const wasClosed = ({ closedAt, again }: News) => closedAt !== null && closedAt >= again;

/** The banner that pops up next: the newest. An older one only when the owner shows it again to those who closed it. */
export function nextOf(list: News[], now: number) {
  return list.filter(item => item.banner && startsAt(item) - AHEAD <= now && !isOver(item, now)).find((item, at) => (item.closedAt === null ? at === 0 : !wasClosed(item))) || null;
}
/** When a banner has to be made ready. */
export const looksAt = (list: News[]) => list.map(item => startsAt(item) - AHEAD);
// Two clocks are never quite the same: our server may drop one a moment before it ends here.
const CLOCKS = 5 * 60_000;
/** The banner on the screen as it is now. Changed: the new one. Closed on another device or taken back by the owner: null. Its end passed: it stays until the X. */
export function stillOf(open: News, { list, at }: Pick<Known, 'list' | 'at'>, closed: Here['closed']) {
  // Closed here: also when it is on the list no more.
  if (closed[open.id] >= open.again) return null;
  const found = list.find(item => item.id === open.id);
  if (found) return wasClosed(found) ? null : found;
  return isOver(open, at + CLOCKS) ? open : null;
}
