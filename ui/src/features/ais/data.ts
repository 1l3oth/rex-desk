import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { dateText, language, locale, t } from '../../lib/i18n';
import { AIS, creditLevel, levelOf, limitLevel, usageOf, type AiId, type AiUsage, type AiWindow, type Level } from '../../lib/ai-levels';
import type { Agent, Snapshot } from '../../lib/types';
import type { ModelChoice } from '../../components/model-pick';

// What the page "Your AIs" reads: the accounts and their limits on the left, what was used on the right.
export type Profile = { profile: string; label: string; account?: string; loggedIn?: boolean; plan?: string; method?: string; removable?: boolean; hasKey?: boolean; error?: string; checking?: boolean; sameAs?: { profile?: string; account?: string; label?: string } | null; credit?: { left: number; of: number } | null };
export type List = { profiles: Profile[]; selected?: string; savedMissing?: boolean };
export type Accounts = Record<string, List | undefined>;
export type Snap = Snapshot & { usage?: AiUsage[]; config?: { provider?: string; models?: Record<string, string>; agentProfiles?: Record<string, string | null> }; choices?: { providers?: Record<string, { models?: ModelChoice[]; modelsError?: string } | undefined> } };
export type Any = AiId | 'local';
export const ALL: Any[] = [...AIS, 'local'];
export const isAi = (value?: string): value is AiId => AIS.includes(value as AiId);
export const aiOf = (value?: string): AiId => isAi(value) ? value : 'claude';
export const nameOf = (ai: string) => ({ claude: t('Claude'), codex: t('ChatGPT'), gemini: t('Gemini'), openrouter: t('OpenRouter'), local: t('On this computer') } as Record<string, string>)[ai] || ai;

export const ACCOUNTS = ['agents-accounts'];
export const AUTO = ['accounts-auto'];

// ---- The agents and the account each of them works on ----
export type Rider = { id: string; name: string; agent: Partial<Agent>; busy: boolean; ai: Any; profile: string | null };
const BUSY = ['busy', 'replying'];
export function ridersOf(snap?: Snap): Rider[] {
  const all = [...(snap?.mainAgent ? [{ ...snap.mainAgent, id: 'main' }] : []), ...(snap?.specialists || [])].filter(agent => !agent.remote) as (Agent & { profile?: string })[];
  const works = (agent: Agent) => BUSY.includes(agent.status?.state || '');
  return all.filter(agent => !agent.shadowOf).map(agent => {
    const ai = aiOf(agent.provider || snap?.config?.provider), model = agent.model || snap?.config?.models?.[ai] || '';
    return { id: agent.id, name: agent.id === 'main' ? agent.name || t('Rex Agent') : agent.name, agent, ai: model.startsWith('local:') ? 'local' as const : ai, profile: agent.profile || null, busy: works(agent) || all.some(copy => copy.shadowOf === agent.id && works(copy)) };
  }).sort((one, other) => Number(other.busy) - Number(one.busy));
}

// ---- One glass: an account with what is left on it ----
export type Limit = { key: string; name: string; level: Level };
export type Seat = { id: string; ai: AiId; item: Profile; name: string; state: 'in' | 'check' | 'same' | 'out'; use: boolean; level: Level | null; limits: Limit[]; at: number; crew: Rider[] };
const RANK = { in: 0, check: 0, same: 1, out: 2 };
const LIMITS = (): [string, string][] => [['five_hour', t('5 hours')], ['seven_day', t('Week')], ['seven_day_opus', t('Week, Opus')], ['seven_day_sonnet', t('Week, Sonnet')]];
export const folderOf = (value?: string) => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const limitsOf = (windows: Record<string, AiWindow> = {}): Limit[] => {
  const known = LIMITS(), rest = Object.keys(windows).filter(key => !known.some(([id]) => id === key)).map((key): [string, string] => [key, windows[key].label || key.replace(/^seven_day_/, `${t('Week')}, `).replace(/_/g, ' ')]);
  return [...known, ...rest].flatMap(([key, name]) => { const level = windows[key] && limitLevel(windows[key]); return level ? [{ key, name, level }] : []; });
};
const stateOf = (item: Profile): Seat['state'] => item.sameAs ? 'same' : item.loggedIn ? 'in' : item.checking ? 'check' : 'out';

export function seatsOf(accounts: Accounts | undefined, snap?: Snap): Seat[] {
  const riders = ridersOf(snap);
  return AIS.flatMap(ai => {
    const list = accounts?.[ai], router = ai === 'openrouter', chosen = folderOf(list?.selected);
    const shown = (list?.profiles || []).filter(item => !router || item.hasKey || item.checking);
    // The number belongs to the account, in the order the desk lists them: a sign-out or a check that ends moves a glass, but never renames it.
    const rows = shown.map((item, index) => ({ item, state: stateOf(item), name: shown.length > 1 ? `${nameOf(ai)} ${index + 1}` : nameOf(ai) })).sort((one, other) => RANK[one.state] - RANK[other.state]);
    return rows.map(({ item, state, name }): Seat => {
      const folder = folderOf(item.profile), here = state === 'in' || state === 'check', use = here && (router || folder === chosen), usage = router ? undefined : usageOf(snap?.usage, ai, item.profile || '');
      return {
        id: `${ai}:${item.profile || ''}`, ai, item, state, use, name, level: !here ? null : router ? creditLevel(item.credit) : levelOf(usage?.windows), limits: here ? limitsOf(usage?.windows) : [],
        at: Date.parse(String(usage?.at || '')) || Number(usage?.at) || 0, crew: !here ? [] : riders.filter(rider => rider.ai === ai && (rider.profile === null ? use : folderOf(rider.profile) === folder)),
      };
    });
  });
}
const big = (text: string) => text && `${text[0].toUpperCase()}${text.slice(1)}`;
export const planOf = ({ ai, state, item }: Seat) => state === 'out' ? ai === 'openrouter' ? '' : t('Not signed in') : state === 'same' ? t('Same account') : ai === 'openrouter' ? item.plan === 'Free tier' ? t('Free tier') : big(t('pay as you go')) : item.plan && item.plan !== 'none' ? big(item.plan) : '';
export const leftText = (seat: Seat) => seat.item.credit ? money(seat.item.credit.left) : seat.level ? `${seat.level.left}%` : '';

// What the head of the page says: an account that just ran empty, and what the agents on it do now.
export function newsOf(seats: Seat[], now = Date.now()) {
  const empty = (seat: Seat) => seat.state === 'in' && seat.level?.left === 0;
  for (const seat of seats) if (empty(seat) && seat.crew.length) return seat.level!.back ? t`${seat.name} is empty. Your agents wait until ${when(seat.level!.back)}, or until you pick another account.` : t`${seat.name} is empty. Your agents wait until you pick another account.`;
  for (const seat of seats) {
    const next = seats.find(item => item.ai === seat.ai && item.use);
    // Seen working within the last hour, and now another one is in use: this is the switch the person just went through.
    if (empty(seat) && !seat.use && next?.crew.length && now - seat.at < 3600_000) return t`${seat.name} is empty. Your agents went on with ${next.name}. Nothing stopped.`;
  }
  return '';
}

// ---- What was used (GET /api/ai-usage) ----
export type Sum = { tokens: number; dollars: number; paid?: number; unpriced?: number };
export type Row = Sum & { id: string; by?: Record<string, Sum> };
export type Day = Sum & { day: string; by: Record<string, Sum> };
export const RANGES = ['today', '7', '30', '90', 'all'] as const;
export type RangeId = typeof RANGES[number];
export const LISTS = ['agents', 'tasks', 'projects', 'models'] as const;
export type ListId = typeof LISTS[number];
export type Range = { from: string; active: number; total: Sum & { by: Record<string, Sum> }; counts: Record<string, number>; days: Day[]; accounts: Row[] } & Record<ListId, Row[]>;
export type Report = { ranges: Record<RangeId, Range>; names: { agents: Record<string, string>; tasks: Record<string, { number?: string; title?: string }>; chats: Record<string, string> }; accounts: Record<string, string[]>; prices: string; state: { on: boolean; running: boolean; at: string; left: number; problems: number } };

export const reportQuery = queryOptions({
  queryKey: ['ai-usage'],
  queryFn: () => api<Report>('/ai-usage', { timeout: 20_000 }),
  staleTime: 60_000,
  // The desk counts only while this page asks. New work is counted in seconds, months of older chats take their time.
  refetchInterval: ({ state: { data } }) => {
    if (!data?.state.on) return false;
    if (!data.state.running) return 600_000;
    return data.state.left ? 15_000 : 4000;
  },
});

const NONE: Sum = { tokens: 0, dollars: 0 };
export const sumOf = (range: Range | undefined, ai: string): Sum => !range ? NONE : ai ? range.total.by[ai] || NONE : range.total;
export const rowsOf = (list: Row[] = [], ai: string): Row[] => (ai ? list.map(row => ({ ...row, ...NONE, unpriced: 0, paid: 0, ...row.by?.[ai] })) : list).filter(row => row.tokens > 0).sort((one, other) => other.dollars - one.dollars || other.tokens - one.tokens);

// The days of a range without a hole: a day on which nothing was used is an empty place, not a missing one.
export function daysOf(report: Report, range: RangeId): Day[] {
  const { days, from } = report.ranges[range === 'today' ? '7' : range], known = new Map(days.map(day => [day.day, day])), last = [days.at(-1)?.day || '', dayKey(new Date())].sort().at(-1)!, out: Day[] = [];
  for (let day = from || days[0]?.day || last; day <= last && out.length < 4000; day = plusOne(day)) out.push(known.get(day) || { day, ...NONE, by: {} });
  return out;
}
const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const plusOne = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);

// ---- Words for numbers and times ----
export const money = (value: number) => value > 0 && value < 0.01 ? '< $0.01' : `$${value >= 100 ? Math.round(value).toLocaleString(locale()) : value.toFixed(2)}`;
export const roundMoney = (value: number) => Number.isInteger(value) ? `$${value.toLocaleString(locale())}` : money(value);
const SHORT = new Map<string, Intl.NumberFormat>();
export function tokensText(value: number) {
  const lang = locale();
  if (!SHORT.has(lang)) SHORT.set(lang, new Intl.NumberFormat(lang, { notation: 'compact' }));
  return SHORT.get(lang)!.format(value);
}
export const dayText = (day: string, long = false) => dateText(new Date(`${day}T00:00:00`), long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' });
// "2:10 AM" within half a day, "Thu 9 AM" this week, "Jan 3" after that: the minutes of another day tell nobody anything. The time stays on one line.
export function when(at: number) {
  const date = new Date(at), away = at - Date.now(), soon = away < 12 * 3600_000;
  const time = language() === 'km' ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : date.toLocaleTimeString(locale(), { hour: 'numeric', ...(soon && date.getMinutes() ? { minute: '2-digit' } : {}) }), clock = time.replace(/\s/g, '\u00a0');
  return soon ? clock : away < 6 * 86400_000 ? `${dateText(date, { weekday: 'short' })} ${clock}` : dateText(date, { month: 'short', day: 'numeric' });
}
// A model as people say it, made from its own id: nothing here knows a model by name.
export const modelText = (id: string) => id.split('/').at(-1)!.replace(/^local:/, '').replace(/^claude-/, '').replace(/-20\d{6}$/, '').replace(/(?<![\d.])(\d{1,2})-(\d{1,2})(?![\w.])/, '$1.$2').replace(/-/g, ' ').replace(/^gpt\b/, 'GPT').replace(/^./, letter => letter.toUpperCase());
