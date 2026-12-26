import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { KEY_SIGNS, signs } from '../../lib/lock';
import { post, waitForBrowser, type No } from './calls';
import { useRoom } from './room';
import type { Does, Kind, Shown } from './screens';
import { brandOf } from './parts';
import { atLock, doorOf, firstDesk, screenOf, type Account, type Coming, type Desk, type Door, type Facts, type Join, type Prove, type Screen, type View, type Way } from './steps';

export interface Auth { workspaces?: Desk[]; occupied?: string | false; requireAccount?: boolean; account?: Account | null; half?: boolean; door?: Door | null; unreached?: string; join?: boolean; waiting?: Coming | null; who?: Coming['who'] }
type Whole = Account & { found?: boolean; state?: string };
interface State {
  picked: string; view: View; account: Account | null; door: Door; ended: boolean; empty: string; browser: boolean; way: string; authUrl: string; unreached: string;
  pause: { on: Screen; until: number } | null; email: string; trust: boolean; ways: { google?: boolean; github?: boolean; passkey?: boolean }; busy: boolean; restoring: boolean; bad: string; note: string;
  join: Join | null; coming: Coming | null; knocked: boolean; prove: Prove | null;
}
const OUT: Door = { state: 'out' };
// The screens with a field, where a mistake is said beside it; everywhere else it is said under the title.
const FIELDS = new Set<Screen>(['first', 'mail', 'code', 'backup', 'back', 'offline', 'new', 'claim', 'cloud', 'mykey', 'prove']);
// How often a screen asks again. Nothing is asked while no answer is awaited.
const EVERY: Partial<Record<Screen, number>> = { ask: 3000, wait3: 60000, many: 1000, locked: 3000, coming: 3000 };
const AWAY = () => t('The cloud does not answer. Try again in a moment.');
// The page is left or loaded anew, so whoever waits for this does nothing more.
const gone = () => new Promise<never>(() => {});

// Everything the sign-in page knows and does. What it shows is decided by steps.ts and drawn by screens.tsx.
export function useSignIn(auth: Auth, firstNote: string): { shown: Shown; does: Does } {
  const all = auth.workspaces || [], desks = all.filter(item => item.claimed && !item.aside), occupied = auth.occupied || '';
  const [s, setS] = useState<State>(() => ({ picked: auth.account ? '' : firstDesk(desks, occupied), view: '', account: auth.account || null, door: auth.door ? doorOf(auth.door, Date.now()) : OUT, ended: false, empty: '', browser: false, way: '', authUrl: '', unreached: auth.unreached || '', pause: null, email: '', trust: false, ways: {}, busy: false, restoring: false, bad: '', note: firstNote, join: null, coming: auth.waiting ? { ...auth.waiting, who: auth.who } : null, knocked: Boolean(auth.join), prove: null }));
  const { walkIn } = useRoom(), [offline, setOffline] = useState(() => !navigator.onLine), [now, setNow] = useState(Date.now);
  const live = useRef(s); live.current = s;
  // The look that is on its way: one at a time, and once a button overtook it its answer no longer counts.
  const looking = useRef<object | null>(null);
  // The password someone just typed, kept only until the account sign-in it waits for is done, so it is typed once.
  const kept = useRef<{ email: string; data: Record<string, unknown> } | null>(null);
  // The browser page of a passkey that is still waited for.
  const proving = useRef<object | null>(null);
  const set = useCallback((patch: Partial<State>) => setS(current => ({ ...current, ...patch })), []);

  const factsOf = (state: State): Facts => ({ desks, picked: state.picked, ended: state.ended, empty: Boolean(state.empty) && (!state.account || state.account.email === state.empty), account: state.account, door: state.door, view: state.view, browser: state.browser, unreached: state.unreached, offline, pause: state.pause, now: Date.now(), join: state.join, coming: state.coming, knocked: state.knocked });
  const screen = screenOf(factsOf(s));

  const refuse = (error: unknown) => {
    const { code = '', left, retryAfter = 60, reason = '', message } = error as No, on = screenOf(factsOf(live.current)), password = on === 'back' || on === 'offline' || on === 'cloud';
    if (on === 'prove' && (code === 'wrong' || code === 'wait')) return set({ bad: code === 'wait' ? t`Try again in ${Math.ceil(retryAfter / 60)} min` : `${t('That code is not right.')}${left ? ` ${left === 1 ? t('1 try left.') : t`${left} tries left.`}` : ''}` });
    if (atLock(factsOf(live.current)) && code !== 'wait') return code === 'signed_out' ? void over().then(set) : on === 'new' && !reason && code !== 'unreached' ? set({ bad: message }) : set(FIELDS.has(on) ? { bad: AWAY() } : { note: AWAY() });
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
  const inside = () => { walkIn(); location.href = '/'; return gone(); };
  const enter = async (kind: Kind, data: Record<string, unknown>): Promise<Partial<State>> => {
    const { waiting, who } = await post<{ waiting?: Coming; who?: Coming['who'] }>(kind === 'join' ? 'join/open' : kind, data); kept.current = null;
    return waiting ? { coming: { ...waiting, who }, join: null, account: null, view: '' } : inside();
  };
  // Is the desk there? It is open, still on its way, or somebody closed it from another window.
  const arriving = async (): Promise<Partial<State>> => {
    const found = await fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()) as Auth & { current?: unknown };
    if (found.current) return inside();
    if (!found.waiting) { location.reload(); return gone(); }
    return { coming: { ...found.waiting, who: found.who }, join: null, ...(live.current.coming?.is === found.waiting.is ? {} : { view: '' }) };
  };
  const signOut = async (note: string) => { try { sessionStorage.setItem('rex-signout-note', note); } catch { /* the page then says nothing */ } await post('logout').catch(() => {}); location.reload(); return gone(); };
  // The sign-in in front of the lock ended.
  const over = async (): Promise<Partial<State>> => {
    const { knocked, coming, picked } = live.current, note = t('Your sign-in ended. Sign in again.');
    if (knocked) { location.href = '/'; return gone(); }
    return coming ? signOut(note) : { account: null, join: null, door: OUT, view: '', ended: Boolean(picked), note: picked ? '' : note };
  };
  // One answer of the lock (src/join-calls.js).
  const heard = async (join: Join): Promise<Partial<State>> => {
    if (join.step === 'out') return over();
    if (join.step === 'done' || (join.step === 'open' && !live.current.account)) return arriving();
    // The account does not say "locked" any more: what stands there now is looked up once more.
    if (join.step === 'open') { const answer = await post<Door & Partial<Account>>('door/state'); return answer.state === 'in' ? { ...await met(answer), join: null } : over(); }
    return { join, ...(join.said ? { note: join.said === 'stopped' ? t('Good. Nothing was taken over.') : t('That did not work, so nothing was taken over. Try again.') } : {}) };
  };
  // An answer of the door: half signed in, whole, or out.
  const met = async (answer: Door & Partial<Account>): Promise<Partial<State>> => {
    if (answer.state !== 'in') return { door: doorOf(answer, Date.now()), view: '', ...(answer.state === 'out' && live.current.door.state === 'step' ? { note: t('Your sign-in ended. Sign in again.') } : {}) };
    return arrived(answer as unknown as Whole);
  };
  const arrived = async (account: Whole): Promise<Partial<State>> => {
    const wait = kept.current; kept.current = null;
    const next: Partial<State> = { account, door: OUT, view: '', ended: false, browser: false };
    if (wait && !live.current.empty && account.workspace === 'here' && account.email === wait.email) { set(next); return enter('login', wait.data); }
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
  // The number, the yes from the other computer, and the desk that is on its way.
  const lookThere = async () => {
    if (looking.current) return; const mine = looking.current = {}, coming = screen === 'coming';
    try {
      const join = coming ? null : await post<Join>('join/look'); if (looking.current !== mine) return;
      const next = join ? await heard(join) : await arriving(); if (looking.current === mine) set(next);
    } catch (error) { if (looking.current !== mine || coming) return; if ((error as No).code === 'signed_out') refuse(error); else set({ join: { ...(live.current.join || { step: 'ask' }), offline: true } }); }
    finally { if (looking.current === mine) looking.current = null; }
  };
  const lookNow = useRef(look); lookNow.current = screen === 'locked' || screen === 'coming' ? lookThere : look;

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

  const unasked = () => { if (proving.current) void post('join/confirmStop').catch(() => {}); proving.current = null; };
  // A code that went out already still works, so a second look at that page sends none.
  const ask = async (prove: Prove, again = false): Promise<Partial<State>> => {
    if (prove.way !== 'email' || (prove.email && !again)) return { prove, view: 'prove' };
    set({ prove, view: 'prove' }); const { email } = await post<{ email: string }>('join/confirmMail'); return { prove: { ...prove, email }, view: 'prove' };
  };
  // Deletes the locked copy. The account wants to know first that it is really this person.
  const erase = async (): Promise<Partial<State>> => {
    try {
      const answer = await post<Whole & { step?: 'open' }>('join/empty'); if (answer.step) return { prove: null, view: '', ...await heard({ step: 'open' }) };
      return { account: answer, join: null, coming: null, prove: null, view: '' };
    } catch (error) {
      const { code, by = [] } = error as No; if (code !== 'confirm_needed' || !by.length) throw error;
      const { prove } = live.current; return ask({ by: by as Way[], way: prove?.way || (by[0] as Way), email: prove?.email || '', url: '' });
    }
  };
  const leave = (note = '') => {
    const locked = atLock(factsOf(live.current)), { knocked, coming } = live.current; kept.current = null; looking.current = null; unasked();
    // Its question on the other computer goes away with it.
    const away = locked ? post('join/leave').catch(() => {}) : Promise.resolve();
    if (knocked) { void away.then(() => { location.href = '/'; }); return; }
    if (coming) { void away.then(() => signOut('')); return; }
    void away.then(() => post('account-forget')).catch(() => {}); set({ join: null, prove: null, picked: '', view: desks.length > 1 ? 'who' : 'first', account: null, door: OUT, browser: false, ended: false, empty: '', pause: null, unreached: '', email: '', bad: '', note, way: '' });
  };
  // The way back from the browser is the screen they came from, so a second step that is half done stays.
  const cancel = () => { void post('account-forget', { keepHalf: true }).catch(() => {}); set({ browser: false, bad: '', note: '' }); };
  const does: Does = {
    leave, cancel, stranger: () => { kept.current = null; set({ picked: '', view: 'first', ended: false, bad: '', note: '' }); },
    go: view => { unasked(); set({ view, bad: '', note: '' }); },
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
    same: yes => { void run(async () => heard(await post('join/same', { yes }))); },
    mailAgain: () => { const { prove } = live.current; if (prove) void run(async () => ({ ...await ask(prove, true), note: t('A new code is on its way.') })); },
    askAgain: () => { void run(async () => heard(await post('join/again'))); },
    myKey: key => { void run(async () => { if (signs(key).length < KEY_SIGNS) return { bad: t('This key is too short. It has 32 letters and numbers.') }; const answer = await post<Join & { why?: string }>('join/key', { key }); return answer.why ? { bad: answer.why === 'typing' ? t('This key has a typing mistake. Check it again.') : t('This key does not open your desk. A newer one may have replaced it.') } : heard(answer); }); },
    erase: () => { void run(erase); },
    prove: (way, typed) => {
      if (way !== 'passkey') return void run(async () => { await post('join/confirm', { [way === 'email' ? 'mail' : way]: typed }); return erase(); });
      const mine = proving.current = {}, still = () => proving.current === mine; let opened = false;
      void run(async () => {
        const { url } = await post<{ url: string }>('join/confirmBrowser'), { prove } = live.current; if (!still() || !prove) return;
        opened = true; window.open(url, '_blank', 'noopener'); return { prove: { ...prove, url } };
      }).then(async () => {
        if (!opened) return;
        try { if (await waitForBrowser(still, 'join/confirmWait') && still()) await run(erase); }
        catch (error) { const { prove } = live.current; if (!still()) return; if (prove) set({ prove: { ...prove, url: '' } }); refuse(error); }
      });
    },
    proveBy: way => { const { prove } = live.current; unasked(); if (prove) void run(() => ask({ ...prove, way, url: '' })); },
    startEmpty: () => set({ empty: live.current.account?.email || live.current.picked, view: '', bad: '', note: '' }),
    open: (kind, form) => {
      const typed: Record<string, unknown> = Object.fromEntries(new FormData(form)), email = live.current.account?.email || live.current.picked;
      if (typed.repeat !== undefined && typed.passphrase !== typed.repeat) return set({ bad: t('The two passwords are not the same.') });
      const data = { ...typed, email, staySignedIn: typed.staySignedIn === 'on', ...(kind === 'create' && live.current.empty === email ? { aside: true } : {}) };
      void run(async () => { set({ restoring: kind === 'cloud' }); try { return await enter(kind, data); } catch (error) { if ((error as No).code === 'signed_out') kept.current = { email, data }; throw error; } });
    },
  };
  const facts = factsOf(s), desk = desks.find(item => item.email === s.picked) || null, switching = Boolean(occupied) && (s.account?.email || s.picked) !== occupied;
  return { does, shown: { screen, now, busy: s.busy, restoring: s.restoring, bad: s.bad, note: s.note || (switching ? t('Switching accounts will close the current desk and stop its working agents.') : ''), pauseUntil: s.pause && s.pause.on === screenOf({ ...facts, pause: null }) ? s.pause.until : (atLock(facts) ? s.join?.until : s.door.retryAt) || 0, desk, desks, unclaimed: all.find(item => !item.claimed)?.id || '', account: s.account, door: s.door, empty: facts.empty, ended: s.ended, email: s.email, ways: s.ways, trust: s.trust, way: s.way, unreached: s.unreached, locked: atLock(facts), join: s.join, coming: s.coming, prove: s.prove, offline } };
}
