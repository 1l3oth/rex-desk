import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ApiError, api } from '../../lib/api';
import { locale, t } from '../../lib/i18n';
import { queryClient, unseen, useSnapshot } from '../../lib/query';

// Pages of an agent that a person shared with people outside Rex Desk: what our server told the engine (src/shares.js).
export type Device = 'phone' | 'tablet' | 'laptop';
type Someone = { device: Device; country: string; at: string };
export type Share = {
  id: string; url: string; title: string; people: number | null; made: string; until: string; state: string; source: { run: string; file: string };
  came: Someone[]; count: number; knocks: (Someone & { id: string })[];
};
export type Page = { run: string; file: string; title: string };
/** shares: null while nobody is signed in or sharing is switched off for the account. */
type Kept = { shares?: Share[] | null } | undefined;

const NONE: Share[] = [];
export function useShares() {
  const kept = useSnapshot().data as Kept;
  return { on: Array.isArray(kept?.shares), shares: kept?.shares || NONE };
}
const PAGE = /^\/artifacts\/([a-f0-9-]+)\/([^/?#]+\.html?)$/i;
/** The page behind an address of the chat; nothing for any other file. */
export function pageOf(address: string, title: string): Page | null {
  const [, run, file] = PAGE.exec(address) || []; if (!run) return null;
  try { return { run, file: decodeURIComponent(file), title }; } catch { return null; }
}
export const addressOf = ({ source: { run, file } }: Share) => `/artifacts/${run}/${encodeURIComponent(file)}`;
export const shareOf = (shares: Share[], page: Page) => shares.find(one => one.source.run === page.run && one.source.file === page.file);
/** What a page is called where it is shown: "Explanation: Weekly report" above its button. */
export function headingBy(button: Element) {
  const heading = button.closest('.md-in, .msg, li')?.querySelector('strong')?.textContent?.replace(/^Explanation(?: of #\S+)?:\s*/, '').trim();
  return heading || button.closest('.md-page-bar, li')?.querySelector('.md-page')?.textContent?.trim() || button.textContent?.trim() || '';
}

/** The small window: at which page, and from which button it opened. */
export const useShareWindow = create<{ page: Page | null; from: HTMLElement | null }>(() => ({ page: null, from: null }));
export const openShare = (page: Page, from: HTMLElement | null) => useShareWindow.setState(now => now.page && now.from === from ? { page: null, from: null } : { page, from });
export const closeShare = () => useShareWindow.setState({ page: null, from: null });
/** From the bell: a link opens its own small window there. */
export function openShareById(id: string) {
  const share = (queryClient.getQueryData(['state']) as Kept)?.shares?.find(one => one.id === id);
  const bell = [...document.querySelectorAll<HTMLElement>('[data-action="nt-panel"]')].find(one => one.getClientRects().length);
  if (share) openShare({ ...share.source, title: share.title }, bell || null);
}

const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
async function change<T>(way: string, method: string, data?: unknown) { const answer = await api<T>(`/shares${way}`, { method, ...(data ? { data } : {}) }); await refresh(); return answer; }
export const makeLink = ({ run, file, title }: Page, people: number | null, days: number) => change('', 'POST', { run, file, title, people, days });
export const letIn = (share: Share, knock: string) => change(`/${share.id}/let-in`, 'POST', { knock });
export const stopSharing = (share: Share) => change(`/${share.id}`, 'DELETE');
/** Why it did not work, in words for a person. */
export function whyNot(error: unknown) {
  const code = error instanceof ApiError ? error.told.code || '' : '';
  const words: Record<string, () => string> = {
    holds_key: () => t('This page holds a key or a password, so it can\'t be shared.'),
    asks_password: () => t('This page asks for a password. Browsers could take it for a fake sign-in page, so it can\'t be shared.'),
    too_big: () => t('This page is bigger than 5 MB, so it can\'t be shared.'),
    too_many: () => t('You have shared too many pages. Stop one, or try again tomorrow.'),
    share_off: () => t('Sharing is not switched on for your account.'), not_here: () => t('This page is not on this computer right now.'),
    gone: () => t('This link is closed.'), not_yours: () => t('This link is closed.'), here_only: () => t('Do this on your computer.'),
    offline: () => t('Rex Desk can\'t reach its server. Check the internet connection.'),
  };
  return (words[code] || (() => t('That did not work. Try again.')))();
}

// Many browsers know no names in Khmer and would take the language of the computer: English then, and our own word for Cambodia.
const countryOf = (code: string) => {
  if (code === 'KH') return t('Cambodia');
  try { return new Intl.DisplayNames([locale(), 'en'], { type: 'region' }).of(code) || code; } catch { return ''; }
};
/** "Phone in Cambodia". */
export function someone({ device, country }: { device: Device; country: string }) {
  const place = /^[A-Z]{2}$/.test(country) && country !== 'XX' ? countryOf(country) : '';
  if (device === 'laptop') return place ? t`Laptop in ${place}` : t('A laptop');
  if (device === 'tablet') return place ? t`Tablet in ${place}` : t('A tablet');
  return place ? t`Phone in ${place}` : t('A phone');
}
export function timeLeft(share: Share) {
  const hours = Math.max(1, Math.ceil((Date.parse(share.until) - Date.now()) / 3600000)), days = Math.round(hours / 24);
  if (hours < 24) return hours === 1 ? t('Open for 1 more hour') : t`Open for ${hours} more hours`;
  return days === 1 ? t('Open for 1 day') : t`Open for ${days} more days`;
}
export const isFull = (share: Share) => share.people !== null && share.count >= share.people;

/** Asks how it stands: every 10 seconds while the small window is open, every minute while a link is full. The engine does the rest. */
export function useShareNews(open: boolean) {
  const { on, shares } = useShares(), waits = shares.some(isFull);
  useEffect(() => {
    if (!on || !(open || waits)) return undefined;
    const ask = (way: string) => { if (!unseen()) void api(way).catch(() => { /* offline: asked again at the next turn */ }); };
    if (open) ask('/shares?open');
    const timer = setInterval(() => ask(open ? '/shares' : '/shares?every'), open ? 10000 : 60000);
    return () => clearInterval(timer);
  }, [on, open, waits]);
}
/** Copies the link and says so for a moment. A page that did not come over https has no clipboard: then the link is shown to copy by hand. */
export function useCopied() {
  const [copied, setCopied] = useState('');
  useEffect(() => { if (!copied) return undefined; const timer = setTimeout(() => setCopied(''), 2000); return () => clearTimeout(timer); }, [copied]);
  return { copied, copy: async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(text); return true; } catch { return false; } } };
}
