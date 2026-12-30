import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { language } from '../../lib/i18n';

// What Rex Desk itself says to the person (src/news.js): banners and small notes.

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

interface Known { list: News[]; /** When it was asked. */ at: number }
/** All of them, newest first; null while they are not known. stamp: `news` of the desk. */
export function useNews(stamp: string): Known | null {
  const lang = language(), closed = useHere(state => state.closed);
  const queryFn = async () => ({ ...await api<{ list: News[] }>(`/news?lang=${lang}`), at: Date.now() });
  const { data } = useQuery({ queryKey: ['news', stamp, lang], queryFn, staleTime: Infinity, gcTime: 0, placeholderData: keepPreviousData });
  return useMemo(() => {
    const marked = (item: News) => (item.id in closed ? { ...item, closedAt: Math.max(closed[item.id], item.closedAt ?? 0) } : item);
    return data ? { at: data.at, list: data.list.map(marked) } : null;
  }, [data, closed]);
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
const startsAt = ({ from }: News) => (from ? Date.parse(from) : 0);
export const isOver = ({ until }: News, now: number) => until !== null && Date.parse(until) <= now;
export const hasBegun = (item: News, now: number) => startsAt(item) <= now;
export const wasClosed = ({ closedAt, again }: News) => closedAt !== null && closedAt >= again;

/** The banner that pops up next: the newest. An older one only when the owner shows it again to those who closed it. */
export function nextOf(list: News[], now: number) {
  return list.filter(item => item.banner && startsAt(item) - AHEAD <= now && !isOver(item, now)).find((item, at) => (item.closedAt === null ? at === 0 : !wasClosed(item))) || null;
}
/** When the list has to be looked at again, or Infinity. */
export const nextLook = (list: News[], now: number) => Math.min(...list.map(item => startsAt(item) - AHEAD).filter(at => at > now));
// Two clocks are never quite the same: our server may drop one a moment before it ends here.
const CLOCKS = 5 * 60_000;
/** The banner on the screen as it is now. Changed: the new one. Closed on another device or taken back by the owner: null. Its end passed: it stays until the X. */
export function stillOf(open: News, { list, at }: Known, closed: Here['closed']) {
  // Closed here: also when it is on the list no more.
  if (closed[open.id] >= open.again) return null;
  const found = list.find(item => item.id === open.id);
  if (found) return wasClosed(found) ? null : found;
  return isOver(open, at + CLOCKS) ? open : null;
}
