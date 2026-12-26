// Which sign-in screen is shown. Nothing here touches the page or the network, so test/signin-steps.test.js covers every screen.
export interface Desk { id: string; email: string; name?: string; way?: string; aside?: boolean; claimed?: boolean }
// first: nobody has a desk with this account yet. offered: which second steps the account server offers.
export interface Account { workspace: string; email?: string; name?: string; image?: string; first?: boolean; offered?: { step?: boolean; passkey?: boolean } }
export interface Ask { number: string; until: string; answer: 'waiting' | 'no' }
export interface Wait { since: string; until: string }
export interface Door { state: 'out' | 'step' | 'in'; user?: { email?: string; name?: string }; ways?: { passkey?: boolean; code?: boolean; backup?: boolean; computer?: boolean }; ask?: Ask | null; wait?: Wait | null; retryAfter?: number; retryAt?: number; canTrust?: boolean; notMine?: boolean }
export type View = '' | 'first' | 'who' | 'mail' | 'forgot' | 'code' | 'backup' | 'lost' | 'ask' | 'sent';
export type Screen = 'first' | 'who' | 'back' | 'again' | 'mail' | 'browser' | 'unreached' | 'offline' | 'nonet' | 'code' | 'backup' | 'key' | 'ask' | 'denied' | 'lost' | 'sent' | 'wait3' | 'many' | 'forgot' | 'new' | 'claim' | 'cloud' | 'visit';
export interface Facts {
  desks: Desk[]; picked: string; ended: boolean; empty: boolean;
  account: Account | null; door: Door; view: View;
  browser: boolean; unreached: string; offline: boolean;
  pause: { on: Screen; until: number } | null; now: number;
}

function stepScreen({ door, view }: Facts): Screen {
  const { ways = {}, ask, wait } = door;
  if (view === 'lost' || view === 'sent') return view;
  if (wait) return 'wait3';
  // The server ends a request nobody answered. The clock of this device may be wrong.
  if (view === 'ask') return ask?.answer === 'no' ? 'denied' : ask ? 'ask' : 'lost';
  if (view === 'backup' && ways.backup) return 'backup';
  return ways.code ? 'code' : ways.passkey ? 'key' : ways.backup ? 'backup' : 'lost';
}
function plainScreen(facts: Facts): Screen {
  const { account, door, view, picked, desks } = facts;
  if (facts.browser) return 'browser';
  if (facts.unreached) return 'unreached';
  if (!account && door.state === 'step') return stepScreen(facts);
  if (account && (facts.empty || account.workspace !== 'here')) return account.workspace === 'claim' ? 'claim' : account.workspace === 'backup' && !facts.empty ? 'cloud' : account.first && !facts.empty ? 'visit' : 'new';
  if (view === 'forgot') return 'forgot';
  if (account) return 'back';
  if (view === 'mail') return view;
  if (view === 'who' && desks.length) return 'who';
  if (facts.offline) return picked ? 'offline' : 'nonet';
  if (picked) return facts.ended || facts.empty ? 'again' : 'back';
  return 'first';
}
export function screenOf(facts: Facts): Screen {
  const screen = plainScreen(facts), { pause, door, now } = facts;
  if (pause && pause.on === screen && pause.until > now) return 'many';
  return (screen === 'code' || screen === 'backup') && (door.retryAt || 0) > now ? 'many' : screen;
}
// The server says how long to wait; the page keeps until when, so it can count down.
export const doorOf = (answer: Door, now: number): Door => ({ ...answer, retryAt: answer.retryAfter ? now + answer.retryAfter * 1000 : 0 });

// The desk the page starts with: the one that is open in another window, else the one opened last.
export const firstDesk = (desks: Desk[], occupied = '') => (desks.find(item => item.email === occupied && !item.aside) || desks.find(item => !item.aside))?.email || '';
// The letter on the logo's fourth square: of the person who is in, or who has a desk on this computer. A half sign-in gives none, since that would tell that the account exists.
export const firstLetter = (name = '') => [...name.trim()][0]?.toUpperCase() || '';
const STRANGER = new Set<Screen>(['first', 'who', 'mail', 'browser', 'nonet', 'unreached']);
export function letterOf(screen: Screen, { account, desk, door }: { account?: Account | null; desk?: Desk | null; door?: Door }) {
  const who = STRANGER.has(screen) ? null : account || (door?.state === 'step' && door.user?.email !== desk?.email ? null : desk);
  return firstLetter(who?.name || who?.email);
}
// Rounded up, so the last try is never offered too early.
export const waitLeft = (until: number, now: number) => { const seconds = Math.max(1, Math.ceil((until - now) / 1000)); return seconds > 90 ? { minutes: Math.ceil(seconds / 60) } : { seconds }; };
export const waitDone = (wait: Wait, now: number) => { const since = Date.parse(wait.since), until = Date.parse(wait.until); return until > since ? Math.min(1, Math.max(0, (now - since) / (until - since))) : 0; };

// The door of a screen: how far it stands open, 0 to 84, and how bright the person's own square is, 0 to 1. Each digit of a code makes it brighter.
const OPEN: Partial<Record<Screen, number>> = { new: 26, claim: 26, cloud: 26 };
export const lightOf = (digits: number) => Math.min(6, digits) / 6 * .92;
export function openOf(screen: Screen, { door, now, restoring = false }: { door: Door; now: number; restoring?: boolean }): [number, number] {
  if (screen === 'wait3') return [0, waitDone(door.wait!, now) * .92];
  const angle = restoring && screen === 'cloud' ? 54 : OPEN[screen] || 0; return [angle, angle ? 1 : 0];
}
