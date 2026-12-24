import { queryOptions, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { dateText, language, t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { nav } from '../../classic/open';

// The first month offer, as the account service sends it (`offer` in /api/billing). Every price comes from there.
export type Offer = { state: 'off' } | { state: 'paid'; paid: number; paidAt: string }
  | { state: 'open' | 'full' | 'used'; last: { state: string; reason: string; at: string } | null; code: string; first: number; month: number; off: number; nextBill: string; closed: boolean };
export type Priced = Extract<Offer, { code: string }>;
export type Billing = { signedIn: boolean; space?: { paid?: boolean; offer?: { launch: { month: number } } } | null; offer?: Offer | null; error?: string };

export const money = (value: number) => `$${value.toFixed(2).replace(/\.00$/, '')}`;
// The day of a bill is the day Stripe counts, the same one its page and the reminder name, wherever the person is.
export const billDay = (value: string | number, year = true) => { const at = new Date(value); return longDay(new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()).getTime(), year); };
export const longDay = (value: string | number, year = true) => {
  const day = new Date(value), form: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) };
  return language() === 'en' ? day.toLocaleDateString('en-GB', form) : dateText(day, form);
};
// The two halves of the line about the next month: its day, and its price.
export const nextMonths = (offer: Pick<Priced, 'nextBill' | 'month'>) => t`From ${billDay(offer.nextBill)}${'\u0000'}${money(offer.month)} a month`.split('\u0000');
export const priced = (offer?: Offer | null): Priced | null => offer && 'code' in offer ? offer : null;

export const billingQuery = queryOptions({ queryKey: ['billing'], queryFn: () => api<Billing>('/billing'), staleTime: 10 * 60_000, refetchInterval: 30 * 60_000 });
export const useBilling = () => useQuery(billingQuery).data;

// still: there was no room when the person asked again.
type Claim = { at: string; url: string; busy: boolean; error: string; still: boolean };
export const useClaim = create<Claim>(() => ({ at: '', url: '', busy: false, error: '', still: false }));

// An answer without the account (its service is out of reach) never replaces what is on screen.
const reload = async (fresh = false) => { const data = await api<Billing>(fresh ? '/billing?fresh=1' : '/billing').catch(() => null); if (data && !(data.error && !data.space)) queryClient.setQueryData(['billing'], data); return data; };

export async function again() { useClaim.setState({ busy: true, error: '', still: false }); const data = await reload(true); useClaim.setState({ busy: false, still: data?.offer?.state === 'full' }); }

export async function claim() {
  if (useClaim.getState().busy) return;
  useClaim.setState({ busy: true, error: '', still: false });
  try {
    const { url, at } = await api<{ url: string; at: string }>('/billing/offer', { method: 'POST', data: { lang: language() } });
    useClaim.setState({ at, url }); window.open(url, '_blank', 'noopener');
    const until = Date.now() + 20 * 60_000;
    const look = async () => {
      if (useClaim.getState().at !== at) return;
      const data = await reload();
      if (useClaim.getState().at !== at) return;
      if (data?.space?.paid) { useClaim.setState({ at: '', url: '' }); nav.open?.('settings', 'plan'); return; }
      const last = priced(data?.offer)?.last;
      if (data?.offer?.state === 'off') { useClaim.setState({ at: '', url: '' }); return; }
      // "twice" is asked on: the plan this account has shows up in a moment.
      if (last?.at === at && ['refused', 'failed'].includes(last.state) && last.reason !== 'twice' || Date.now() > until) { useClaim.setState({ at: '', url: '' }); return; }
      setTimeout(look, 5000);
    };
    setTimeout(look, 5000);
  } catch (error) {
    useClaim.setState({ error: (error as Error).message });
    await reload();
  }
  finally { useClaim.setState({ busy: false }); }
}

export const openClaim = () => void import('./claim').then(module => module.showClaim()).catch((error: Error) => useUi.getState().say(error.message, true));

// Closed for good, on every computer of this account.
export function closeOffer() {
  queryClient.setQueryData<Billing>(['billing'], data => { const offer = priced(data?.offer); return data && offer ? { ...data, offer: { ...offer, closed: true } } : data; });
  void api('/billing/offer/close', { method: 'POST' }).catch((error: Error) => { useUi.getState().say(error.message, true); void reload(); });
}

const DAY = 86_400_000;
type Asked = { runId: string; kind: string; state: string; createdAt: string; answeredAt?: string; answeredBy?: string };
type Desk = { interactions?: Asked[]; runs?: { id: string; main?: boolean; specialistId?: string }[]; specialists?: { id: string; name: string; kind?: string }[] };
// The longest an agent really waited for the person in the last week: who it was, how long, and if it was for a yes or an answer.
export function longestWait(desk: Desk, now = Date.now()) {
  const found = (desk.interactions || []).flatMap(item => {
    const ended = Date.parse(item.answeredAt || ''), ms = ended - Date.parse(item.createdAt);
    return item.state === 'answered' && !item.answeredBy && ms >= 10 * 60_000 && now - ended < 7 * DAY ? [{ item, ms }] : [];
  }).sort((a, b) => b.ms - a.ms);
  for (const { item, ms } of found) {
    const run = desk.runs?.find(each => each.id === item.runId), agent = desk.specialists?.find(each => each.id === run?.specialistId);
    const name = run?.main || agent?.kind === 'main' ? t('Rex Agent') : agent?.name;
    if (name) return { name, ms, ok: item.kind === 'approval' };
  }
  return null;
}
export function howLong(ms: number) {
  const minutes = Math.floor(ms / 60_000), hours = Math.floor(minutes / 60);
  if (hours < 1) return t`${minutes} minutes`;
  if (hours < 48) return hours === 1 ? t('1 hour') : t`${hours} hours`;
  return t`${Math.floor(hours / 24)} days`;
}
