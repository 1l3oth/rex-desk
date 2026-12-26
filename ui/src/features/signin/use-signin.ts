import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { post, waitForBrowser, type No } from './calls';
import { useRoom } from './room';
import type { Does, Shown } from './screens';
import { brandOf } from './parts';
import { doorOf, firstDesk, screenOf, type Account, type Desk, type Door, type Facts, type Screen, type View } from './steps';

export interface Auth { workspaces?: Desk[]; occupied?: string | false; requireAccount?: boolean; account?: Account | null; half?: boolean; door?: Door | null; unreached?: string }
type Whole = Account & { found?: boolean; state?: string };
interface State {
  picked: string; view: View; account: Account | null; door: Door; ended: boolean; empty: string; browser: boolean; way: string; authUrl: string; unreached: string;
  pause: { on: Screen; until: number } | null; email: string; trust: boolean; ways: { google?: boolean; github?: boolean; passkey?: boolean }; busy: boolean; restoring: boolean; bad: string; note: string;
}
const OUT: Door = { state: 'out' };
// The screens with a field, where a mistake is said beside it; everywhere else it is said under the title.
const FIELDS = new Set<Screen>(['first', 'mail', 'code', 'backup', 'back', 'offline', 'new', 'claim', 'cloud']);
// How often a screen asks again. Nothing is asked while no answer is awaited.
const EVERY: Partial<Record<Screen, number>> = { ask: 3000, wait3: 60000, many: 1000 };

// Everything the sign-in page knows and does. What it shows is decided by steps.ts and drawn by screens.tsx.
export function useSignIn(auth: Auth, firstNote: string): { shown: Shown; does: Does } {
  const all = auth.workspaces || [], desks = all.filter(item => item.claimed && !item.aside), occupied = auth.occupied || '';
  const [s, setS] = useState<State>(() => ({ picked: auth.account ? '' : firstDesk(desks, occupied), view: '', account: auth.account || null, door: auth.door ? doorOf(auth.door, Date.now()) : OUT, ended: false, empty: '', browser: false, way: '', authUrl: '', unreached: auth.unreached || '', pause: null, email: '', trust: false, ways: {}, busy: false, restoring: false, bad: '', note: firstNote }));
  const { walkIn } = useRoom(), [offline, setOffline] = useState(() => !navigator.onLine), [now, setNow] = useState(Date.now);
  const live = useRef(s); live.current = s;
  // The look that is on its way: one at a time, and once a button overtook it its answer no longer counts.
  const looking = useRef<object | null>(null);
  // The password someone just typed, kept only until the account sign-in it waits for is done, so it is typed once.
  const kept = useRef<{ email: string; data: Record<string, unknown> } | null>(null);
  const set = useCallback((patch: Partial<State>) => setS(current => ({ ...current, ...patch })), []);

  const factsOf = (state: State): Facts => ({ desks, picked: state.picked, ended: state.ended, empty: Boolean(state.empty) && (!state.account || state.account.email === state.empty), account: state.account, door: state.door, view: state.view, browser: state.browser, unreached: state.unreached, offline, pause: state.pause, now: Date.now() });
  const screen = screenOf(factsOf(s));

  const refuse = (error: unknown) => {
    const { code = '', left, retryAfter = 60, reason = '', message } = error as No, on = screenOf(factsOf(live.current)), password = on === 'back' || on === 'offline' || on === 'cloud';
    if (reason || code === 'unreached') return set(navigator.onLine ? { unreached: reason || 'UNKNOWN' } : { note: t('No internet right now') });
    // With no code to type there is nothing to hold up: the other ways stay in sight.
    if (code === 'wait' && (on === 'lost' || on === 'denied')) return set({ note: t`Try again in ${Math.ceil(retryAfter / 60)} min` });
    if (code === 'wait') return set({ pause: { on, until: Date.now() + retryAfter * 1000 } });
    if (code === 'signed_out') return set({ door: OUT, view: '', ended: Boolean(live.current.picked), note: live.current.picked ? '' : t('Your sign-in ended. Sign in again.') });
    if (code === 'wrong') { const text = password ? t('That is not the right password.') : t('That code is not right.'); return set({ bad: !left ? text : `${text} ${left === 1 ? t('1 try left.') : t`${left} tries left.`}` }); }
    if (code === 'old' || code === 'spent') return set({ bad: t('That code is too old. Send a new one.') });
    if (code === 'not_now') return set({ note: t('No other computer is signed in right now.') });
    if (code === 'no_mail') return set({ note: t('Our mail did not go out. Try again in a minute.') });
    set(code === 'failed' ? { note: t('That did not work. Try again in a minute.') } : FIELDS.has(on) ? { bad: message } : { note: message });
  };
  const run = async (work: () => Promise<Partial<State> | void>) => {
    if (live.current.busy) return;
    looking.current = null; set({ busy: true, bad: '', note: '' });
    try { set(await work() || {}); } catch (error) { refuse(error); } finally { set({ busy: false, restoring: false }); }
  };
  const enter = async (kind: 'login' | 'create' | 'cloud', data: Record<string, unknown>) => { await post(kind, data); kept.current = null; walkIn(); location.href = '/'; await new Promise(() => {}); };
  // An answer of the door: half signed in, whole, or out.
  const met = async (answer: Door & Partial<Account>): Promise<Partial<State>> => {
    if (answer.state !== 'in') return { door: doorOf(answer, Date.now()), view: '', ...(answer.state === 'out' && live.current.door.state === 'step' ? { note: t('Your sign-in ended. Sign in again.') } : {}) };
    return arrived(answer as unknown as Whole);
  };
  const arrived = async (account: Whole): Promise<Partial<State>> => {
    const wait = kept.current; kept.current = null;
    const next: Partial<State> = { account, door: OUT, view: '', ended: false, browser: false };
    if (wait && !live.current.empty && account.workspace === 'here' && account.email === wait.email) { set(next); await enter('login', wait.data); }
    return next;
  };
  const look = async () => {
    if (looking.current) return;
    const mine = looking.current = {}, asked = live.current.view === 'ask' && live.current.door.ask?.answer === 'waiting';
    try {
      const answer = await post<Door & Partial<Account>>('door/state');
      if (looking.current !== mine || (answer.state === 'out' && live.current.door.state === 'out')) return;
      const next = { ...live.current, ...await met(answer), view: answer.state === 'step' ? live.current.view : '' as View };
      if (asked && screenOf(factsOf(next)) === 'lost') Object.assign(next, { view: 'lost', note: t('Nobody answered in time. Ask again or use another way.') });
      set({ account: next.account, door: next.door, ended: next.ended, view: next.view, note: next.note, unreached: '' });
    } catch (error) { if (looking.current === mine && (error as No).code !== 'unreached') refuse(error); }
    finally { if (looking.current === mine) looking.current = null; }
  };
  const lookNow = useRef(look); lookNow.current = look;

  // Which ways are open. A sign-in that waits is looked at again when the internet is back.
  const half = Boolean(auth.half) && !auth.account;
  useEffect(() => {
    void post<State['ways']>('door/ways').then(ways => set({ ways })).catch(() => {});
    const line = () => { setOffline(!navigator.onLine); const { door, view, account } = live.current; if (half && navigator.onLine && door.state === 'out' && !view && !account) void lookNow.current(); };
    addEventListener('online', line); addEventListener('offline', line);
    return () => { removeEventListener('online', line); removeEventListener('offline', line); };
  }, [half, set]);
  const every = EVERY[screen] || 0;
  useEffect(() => {
    if (!every) return;
    const tick = () => { if (document.hidden) return; setNow(Date.now()); if (every > 1000) void lookNow.current(); };
    tick(); const timer = setInterval(tick, every); document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [every]);

  const leave = (note = '') => { kept.current = null; looking.current = null; void post('account-forget').catch(() => {}); set({ picked: '', view: desks.length > 1 ? 'who' : 'first', account: null, door: OUT, browser: false, ended: false, empty: '', pause: null, unreached: '', email: '', bad: '', note, way: '' }); };
  // The way back from the browser is the screen they came from, so a second step that is half done stays.
  const cancel = () => { void post('account-forget', { keepHalf: true }).catch(() => {}); set({ browser: false, bad: '', note: '' }); };
  const does: Does = {
    leave, cancel, stranger: () => { kept.current = null; set({ picked: '', view: 'first', ended: false, bad: '', note: '' }); },
    go: view => set({ view, bad: '', note: '' }),
    pick: email => set({ picked: email, view: '', ended: false, unreached: '', bad: '', note: '' }),
    // The server may have said yes before the line dropped.
    again: () => {
      setOffline(!navigator.onLine); if (!live.current.unreached || live.current.account) return set({ unreached: '', bad: '', note: '' });
      void run(async () => {
        const answer = await post<Door & Partial<Account>>('door/state'); if (answer.state === 'out' && live.current.door.state === 'out') return { unreached: '' };
        return { ...await met(answer), unreached: '', ...(answer.state === 'step' ? { view: live.current.view } : {}) };
      });
    },
    trust: trust => set({ trust }),
    mail: given => {
      const email = given.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return set({ email: given, bad: t('Check the email address.') });
      if (live.current.view !== 'mail' && !live.current.picked && desks.some(item => item.email === email)) return set({ email, picked: email, view: '', bad: '' });
      const again = live.current.view === 'mail'; void run(async () => { set({ email }); await post('door/mail', { email }); return { view: 'mail', note: again ? t('A new code is on its way.') : '' }; });
    },
    code: otp => { void run(async () => met(await post('door/code', { email: live.current.email, otp }))); },
    step: (way, code) => { void run(async () => { try { return await met(await post('door/step', { way, code, trust: live.current.trust })); } catch (error) { if ((error as No).left === 0) void lookNow.current(); throw error; } }); },
    ask: () => { void run(async () => ({ door: doorOf(await post('door/ask'), Date.now()), view: 'ask' })); },
    lost: () => { void run(async () => ({ door: doorOf(await post('door/lost'), Date.now()), view: '' })); },
    stop: () => { void run(async () => met(await post('door/stop'))); },
    disown: () => { void run(async () => {
      try { await post('door/disown'); return { view: 'sent' }; }
      catch (error) { if ((error as No).code !== 'not_now') throw error; return { door: { ...live.current.door, notMine: false }, note: t('That is not possible any more. Choose another way.') }; }
    }); },
    reopen: () => { if (live.current.authUrl) window.open(live.current.authUrl, '_blank', 'noopener'); },
    browser: provider => {
      set({ browser: true, way: provider, authUrl: '', unreached: '', bad: '', note: '' });
      void (async () => {
        try {
          const { url } = await post<{ url: string }>('account-start', { provider }); set({ authUrl: url }); window.open(url, '_blank', 'noopener');
          const found = await waitForBrowser<Whole>(() => live.current.browser); if (found) await run(() => arrived(found));
        } catch (error) {
          const { reason, message } = error as No; if (!live.current.browser) return;
          set({ browser: false, ...(reason ? { unreached: reason } : { note: brandOf(provider) ? t`${brandOf(provider)!.name} did not sign you in. Try again or use another way.` : message }) });
        }
      })();
    },
    startEmpty: () => set({ empty: live.current.account?.email || live.current.picked, view: '', bad: '', note: '' }),
    open: (kind, form) => {
      const typed: Record<string, unknown> = Object.fromEntries(new FormData(form)), email = live.current.account?.email || live.current.picked;
      if (typed.repeat !== undefined && typed.passphrase !== typed.repeat) return set({ bad: t('The two passwords are not the same.') });
      const data = { ...typed, email, staySignedIn: typed.staySignedIn === 'on', ...(kind === 'create' && live.current.empty === email ? { aside: true } : {}) };
      void run(async () => { set({ restoring: kind === 'cloud' }); try { await enter(kind, data); } catch (error) { if ((error as No).code === 'signed_out') kept.current = { email, data }; throw error; } });
    },
  };
  const desk = desks.find(item => item.email === s.picked) || null, switching = Boolean(occupied) && (s.account?.email || s.picked) !== occupied;
  return { does, shown: { screen, now, busy: s.busy, restoring: s.restoring, bad: s.bad, note: s.note || (switching ? t('Switching accounts will close the current desk and stop its working agents.') : ''), pauseUntil: s.pause && s.pause.on === screenOf({ ...factsOf(s), pause: null }) ? s.pause.until : s.door.retryAt || 0, desk, desks, unclaimed: all.find(item => !item.claimed)?.id || '', account: s.account, door: s.door, empty: factsOf(s).empty, ended: s.ended, email: s.email, ways: s.ways, trust: s.trust, way: s.way, unreached: s.unreached } };
}
