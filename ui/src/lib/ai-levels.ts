// How full each AI still is, from the limits the desk last saw. Used by the page "Your AIs" and the small logo in the left bar.
export const AIS = ['claude', 'codex', 'gemini', 'openrouter'] as const;
export type AiId = typeof AIS[number];
export type AiWindow = { used: number | null; resetsAt?: number; label?: string; status?: string };
export type AiUsage = { provider: string; profile?: string; id?: string; at?: number; windows?: Record<string, AiWindow> };
export type Level = { left: number; back: number };

// An account that was just refused is empty, also when its last number says less than 100 or nothing.
const refused = (window: AiWindow, now: number) => window.status === 'rejected' && (window.resetsAt || 0) > now;
const leftIn = (window: AiWindow, now: number): Level => window.resetsAt && window.resetsAt <= now ? { left: 100, back: 0 } : { left: refused(window, now) ? 0 : Math.min(100, Math.max(0, Math.round(100 - (window.used ?? 0)))), back: window.resetsAt || 0 };
// The limit that ends first decides; of two that are as empty, the one that comes back last. Nothing known yet is null, never empty or full.
export function levelOf(windows: Record<string, AiWindow> | undefined, now = Date.now()): Level | null {
  const known = Object.values(windows || {}).filter(window => refused(window, now) || window.used !== null && window.used !== undefined).map(window => leftIn(window, now));
  return known.sort((one, other) => one.left - other.left || other.back - one.back)[0] || null;
}
export const creditLevel = (credit?: { left: number; of: number } | null): Level | null => credit && credit.of > 0 ? { left: Math.min(100, Math.max(0, Math.round(credit.left / credit.of * 100))), back: 0 } : null;
export const usageOf = (list: AiUsage[] | undefined, provider: string, profile = '') => list?.find(item => item.provider === provider && (item.profile || '') === profile) || list?.find(item => item.id === `${provider}:${profile || 'default'}`);

type Desk = { usage?: AiUsage[]; config?: { agentProfiles?: Record<string, string | null> } };
type Accounts = Record<string, { selected?: string; profiles?: { profile?: string; credit?: { left: number; of: number } | null }[] } | undefined>;
// The account in use of each AI. accounts: the list of AI accounts when the page has read it; only it knows the credit at OpenRouter.
export function levelsNow(desk: Desk | undefined, accounts?: Accounts, now = Date.now()): Record<AiId, Level | null> {
  const level = (ai: AiId) => ai === 'openrouter' ? creditLevel(accounts?.openrouter?.profiles?.[0]?.credit) : levelOf(usageOf(desk?.usage, ai, accounts?.[ai]?.selected ?? desk?.config?.agentProfiles?.[ai] ?? '')?.windows, now);
  return Object.fromEntries(AIS.map(ai => [ai, level(ai)])) as Record<AiId, Level | null>;
}
