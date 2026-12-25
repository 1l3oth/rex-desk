import { t, locale } from '../../../public/i18n.js';

// Phone notifications through the browser (Web Push): what this device can do, the Turn on tap, the test, and the account's phones.
type Win = typeof globalThis & { navigator: Navigator & { standalone?: boolean }; Notification: typeof Notification };
type Api = <T = unknown>(path: string, options?: { method?: string; data?: unknown }) => Promise<T>;
export type WebPushCtx = { api: Api; redraw?: () => void };
export type Env = { phone: boolean; ios: boolean; standalone: boolean; secure: boolean; worker: boolean; push: boolean; notices: boolean; permission: NotificationPermission | string };
export type Phone = { id: string; name: string; created?: string };
const PHONE_KEY = 'rex-webpush-phone', MARK_KEY = 'rex-webpush-mark';
const here = () => globalThis as Win;
const env = (w: Win = here()): Env => {
  const nav = w.navigator || ({} as Win['navigator']), ua = String(nav.userAgent || '');
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
  return {
    phone: ios || /Android|Mobile/.test(ua), ios,
    standalone: Boolean(w.matchMedia?.('(display-mode: standalone)')?.matches || nav.standalone === true),
    secure: w.isSecureContext !== false, worker: 'serviceWorker' in nav, push: 'PushManager' in w, notices: 'Notification' in w,
    permission: 'Notification' in w ? w.Notification.permission : 'default',
  };
};

export function baseState(e: Env, { signedIn = true } = {}) {
  if (!e.phone) return 'computer';
  if (!signedIn) return 'signed-out';
  if (e.ios && !e.standalone) return 'ios-home';
  if (!e.secure) return 'insecure';
  if (!e.worker || !e.push || !e.notices) return e.ios ? 'ios-old' : 'unsupported';
  if (e.permission === 'denied') return 'blocked';
  return 'off';
}

const state = { name: '', note: '', checked: false, key: '', busy: '', mark: '' };
export const webPushState = state;
const list = { phones: null as Phone[] | null, asked: false, signedIn: true, loading: false, error: '', removing: '', note: '', noteBad: false };
export const webPushList = list;
export const thisPhone = (w: Win = here()) => { try { return w.localStorage?.getItem(PHONE_KEY) || ''; } catch { return ''; } };

export async function checkWebPush(ctx: WebPushCtx, w: Win = here()) {
  if (state.checked) return; state.checked = true;
  const e = env(w);
  let info: { signedIn?: boolean; publicKey?: string; mark?: string; error?: string } = { signedIn: true, publicKey: '' };
  if (e.phone) { try { info = await ctx.api('/notices/webpush'); } catch { info = { signedIn: true, publicKey: '' }; } }
  state.key = info.publicKey || ''; state.mark = info.mark || '';
  state.name = baseState(e, { signedIn: info.signedIn !== false });
  if (state.name === 'off' && e.permission === 'granted') {
    try { const reg = await w.navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription(); if (sub && w.localStorage.getItem(PHONE_KEY)) state.name = 'on'; } catch { /* stays off */ }
  }
  // Removed from a computer, or pushed out by an 11th phone: the account no longer has it, so it is off here too.
  if (state.name === 'on') {
    await loadPhones(ctx);
    if (Array.isArray(list.phones) && !list.phones.some(phone => phone.id === w.localStorage.getItem(PHONE_KEY))) {
      w.localStorage.removeItem(PHONE_KEY); state.name = 'off'; state.note = t('This phone was removed from your phones, so it gets no notices. Press Turn on to get them again.');
    }
  }
  // Signed in anew: the address goes with the old sign-in unless it is saved under this one.
  if (state.name === 'on' && state.mark && state.mark !== w.localStorage.getItem(MARK_KEY)) { try { const sub = await subscriptionOf(w); if (sub) await saveSubscription(ctx, sub, e, w); } catch { /* the next page load tries again */ } }
  if (state.name === 'off' && !state.key && info.error) { state.name = 'error'; state.note = info.error; }
  ctx.redraw?.();
}

const keyBytes = (text: string) => { const plain = text.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(plain + '='.repeat((4 - plain.length % 4) % 4)); return Uint8Array.from(bin, ch => ch.charCodeAt(0)); };
const phoneName = (e: Env, w: Win) => (e.ios ? 'iPhone' : /Android/.test(w.navigator?.userAgent || '') ? 'Android phone' : 'Phone');

async function saveSubscription(ctx: WebPushCtx, sub: PushSubscription, e: Env, w: Win) {
  const phone = await ctx.api<{ id: string }>('/notices/webpush/phone', { method: 'POST', data: { subscription: sub.toJSON(), name: phoneName(e, w) } });
  w.localStorage.setItem(PHONE_KEY, phone.id); if (state.mark) w.localStorage.setItem(MARK_KEY, state.mark);
  return phone;
}

// The tap. Asking to allow comes first, straight from the tap, as iPhone requires.
export async function turnOnWebPush(ctx: WebPushCtx, w: Win = here()) {
  const e = env(w), step = (busy: string, note = '') => { state.busy = busy; state.note = note; ctx.redraw?.(); };
  step('allow');
  let permission: string;
  try { permission = await w.Notification.requestPermission(); } catch { permission = w.Notification.permission; }
  if (permission === 'denied') { state.name = 'blocked'; return step(''); }
  if (permission !== 'granted') { state.name = 'off'; return step('', t('Notifications were not allowed. Press Turn on and choose Allow.')); }
  try {
    step('save');
    if (!state.key) { const info = await ctx.api<{ signedIn?: boolean; publicKey?: string; mark?: string }>('/notices/webpush'); if (!info.signedIn) { state.name = 'signed-out'; return step(''); } state.key = info.publicKey || ''; state.mark = info.mark || ''; }
    if (!state.key) throw new Error(t('Rex Desk could not get ready to send notices. Try again in a minute.'));
    const reg = await w.navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.key) });
    const phone = await saveSubscription(ctx, sub, e, w);
    step('test');
    await ctx.api('/notices/webpush/test', { method: 'POST', data: { phone: phone.id } });
    state.name = 'on'; step('', t('Test sent. It should arrive in a few seconds.'));
    void loadPhones(ctx);
  } catch (error) { state.name = 'error'; step('', (error as Error).message || t('Turning on did not work. Try again.')); }
}

export async function testWebPush(ctx: WebPushCtx, w: Win = here()) {
  state.busy = 'test'; state.note = ''; ctx.redraw?.();
  try { await ctx.api('/notices/webpush/test', { method: 'POST', data: { phone: w.localStorage.getItem(PHONE_KEY) || '' } }); state.note = t('Test sent. It should arrive in a few seconds.'); }
  catch (error) { const message = (error as Error).message; state.note = message; if (/no longer turned on/i.test(message)) { w.localStorage.removeItem(PHONE_KEY); state.name = 'off'; } }
  state.busy = ''; ctx.redraw?.();
}

let loading: Promise<void> | null = null;
export function loadPhones(ctx: WebPushCtx) { list.asked = true; loading ??= readPhones(ctx).finally(() => { loading = null; }); return loading; }
async function readPhones(ctx: WebPushCtx) {
  list.loading = true; ctx.redraw?.();
  try {
    const out = await ctx.api<{ signedIn?: boolean; phones?: Phone[]; error?: string }>('/notices/webpush/phones');
    list.signedIn = out?.signedIn !== false; list.phones = Array.isArray(out?.phones) ? out.phones : null;
    list.error = list.phones || !list.signedIn ? '' : (out?.error || t('Rex Desk could not load your phones.'));
  } catch (error) { list.phones = null; list.error = (error as Error).message || t('Rex Desk could not load your phones.'); }
  list.loading = false; ctx.redraw?.();
}

async function subscriptionOf(w: Win) { const reg = await w.navigator?.serviceWorker?.getRegistration?.(); return (await reg?.pushManager?.getSubscription()) || null; }
async function dropSubscription(w: Win) {
  try { const sub = await subscriptionOf(w); if (!sub) return true; return (await sub.unsubscribe()) !== false; } catch { return false; }
}

export async function removePhone(ctx: WebPushCtx, id: string, w: Win = here()) {
  list.removing = id; list.note = ''; ctx.redraw?.();
  try {
    await ctx.api(`/notices/webpush/phones/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (id === thisPhone(w)) { w.localStorage.removeItem(PHONE_KEY); await dropSubscription(w); state.name = 'off'; state.note = t('Turned off for this phone. Press Turn on to get notices again.'); }
    list.removing = ''; list.note = t('Removed. That phone gets no more notices.'); list.noteBad = false;
    await loadPhones(ctx);
  } catch (error) { list.removing = ''; list.note = (error as Error).message || t('The phone was not removed. Try again.'); list.noteBad = true; ctx.redraw?.(); }
}

const within = <T>(promise: Promise<T>, ms: number) => Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
// The phone stops listening even when offline or failing; api is null when the desk already signed this phone out.
export async function signOutPhone(api: Api | null, w: Win = here()) {
  const id = thisPhone(w);
  let sub: PushSubscription | null = null; try { sub = await subscriptionOf(w); } catch { /* none */ }
  if (!id && !sub) return { left: '', removed: true, stopped: true };
  let removed = !id;
  if (id && api) { try { await within(api(`/notices/webpush/phones/${encodeURIComponent(id)}`, { method: 'DELETE' }), 6000); removed = true; } catch { removed = false; } }
  const stopped = await dropSubscription(w);
  try { w.localStorage.removeItem(PHONE_KEY); } catch { /* private mode */ }
  Object.assign(state, { name: '', note: '', checked: false, busy: '' }); list.phones = null;
  const left = stopped && removed ? ''
    : stopped ? t('This phone no longer gets Rex Desk notices. It may still be listed under your phones until the next notice clears it, or remove it in Settings, Notifications on a computer.')
      : t('This phone may still get Rex Desk notices. Remove it in Settings, Notifications on a computer, or turn off notifications for Rex Desk in the phone settings.');
  if (left) { try { w.sessionStorage?.setItem('rex-signout-note', left); } catch { /* private mode */ } }
  return { left, removed, stopped };
}

export const added = (iso?: string) => {
  const at = new Date(iso || ''); if (!iso || Number.isNaN(at.getTime())) return '';
  try { return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(at); } catch { return at.toISOString().slice(0, 10); }
};

// What the Web Push row says and offers, for the Settings tab and the notices panel to draw.
export type WebPushView = { state: string; title: string; help: string; action: { action: string; label: string; primary: boolean } | { busy: string } | null; steps: string[]; note: { text: string; bad: boolean } | null; desk: string };
export function webPushView(deskError = '', w: Win = here(), { seen = true } = {}): WebPushView {
  const s = state.name || 'off', busy = state.busy;
  const lines = ({
    computer: [t('Turn on from your phone'), t('Open Rex Desk on your phone, then Settings, Notifications, and press Turn on.')],
    'signed-out': [t('Sign in to Rex Desk to get phone notifications.'), t('The ntfy app under Other ways still works without signing in.')],
    'ios-home': [t('Add Rex Desk to your Home Screen first'), t('On iPhone, notifications work only in the Rex Desk app on the Home Screen.')],
    insecure: [t('Needs a secure address'), t('Open Rex Desk on this phone through your Rex Desk link (https), then turn this on.')],
    'ios-old': [t('Needs iOS 16.4 or later'), t('Update the iPhone, or use the ntfy app under Other ways.')],
    unsupported: [t('This browser cannot show Rex Desk notifications'), t('Use the ntfy app under Other ways.')],
    blocked: [t('Notifications are blocked for Rex Desk'), env(w).ios ? t('Open iPhone Settings, Notifications, Rex Desk, and turn on Allow Notifications. Then press Check again.') : t('Tap the lock next to the address, then Permissions, Notifications, Allow. In the installed app: hold its icon, App info, Notifications. Then press Check again.')],
    off: [t('Notifications on this phone'), t('Get a notice when an agent replies or needs you. Tap it to open the chat.')],
    on: [t('On for this phone'), t('You get a notice when an agent replies or needs you. Tap it to open the chat.')],
    error: [t('Not turned on'), ''],
  } as Record<string, [string, string]>)[s] || ['', ''];
  const busyLabel = ({ allow: t('Waiting for Allow…'), save: t('Turning on…'), test: t('Sending a test…') } as Record<string, string>)[busy];
  const act = (action: string, label: string) => ({ action, label, primary: action === 'nt-wp-on' });
  const action = busy ? { busy: busyLabel } : s === 'off' ? act('nt-wp-on', t('Turn on')) : s === 'on' ? act('nt-wp-test', t('Send a test')) : s === 'error' ? act('nt-wp-on', t('Try again')) : s === 'blocked' ? act('nt-wp-check', t('Check again')) : null;
  return {
    state: s, title: lines[0], help: lines[1], action,
    steps: s === 'ios-home' ? [t('Tap the Share button in Safari.'), t('Tap Add to Home Screen, then Add.'), t('Open Rex Desk from the Home Screen and come back here.')] : [],
    note: state.note ? { text: t(state.note), bad: s === 'error' } : null,
    desk: deskError && s !== 'signed-out' && (s !== 'computer' || seen) ? t(deskError) : '',
  };
}

// The one-time card on a phone: Turn on, with its steps; put away with Not now (or Done once it works).
const CARD_KEY = 'rex-webpush-card';
// Not now lasts a week: a phone whose notices stopped is asked again instead of staying silent for good.
const CARD_QUIET_MS = 7 * 86400000;
const cardHidden = (w: Win) => { try { const at = Number(w.localStorage?.getItem(CARD_KEY)); return at > 1 && Date.now() - at < CARD_QUIET_MS; } catch { return true; } };
export function hidePhoneCard(w: Win = here()) { try { w.localStorage?.setItem(CARD_KEY, String(Date.now())); } catch { /* private mode */ } }
export const onPhone = (w: Win = here()) => env(w).phone;
export function phoneCardView(w: Win = here()) {
  const s = state.name;
  if (!state.checked || cardHidden(w) || !env(w).phone) return null;
  if (!['off', 'ios-home'].includes(s) && !(state.busy || state.note)) return null;
  return {
    title: env(w).ios ? t('Get notified on this iPhone') : t('Get notified on this phone'),
    steps: s === 'off' ? [t('Press Turn on.'), t('Choose Allow when the phone asks.'), t('A test notice arrives. Tap any notice to open its chat.')] : [],
    row: webPushView('', w), close: s === 'on' ? t('Done') : t('Not now'),
  };
}

// The Settings tab, the notices panel and the phone card all draw this state: each redraws when it changes.
const redraws = new Set<() => void>();
export const onWebPush = (redraw: () => void) => { redraws.add(redraw); return () => { redraws.delete(redraw); }; };
export const webPushCtx = (api: Api): WebPushCtx => ({ api, redraw: () => redraws.forEach(redraw => redraw()) });

// The account's phones, for the list under the row.
export type PhonesView = { kind: 'signed-out' } | { kind: 'loading' } | { kind: 'failed'; error: string } | { kind: 'empty' } | { kind: 'list'; phones: { id: string; name: string; added: string; mine: boolean; busy: boolean }[]; locked: boolean };
export function phonesView(w: Win = here()): (PhonesView & { note: { text: string; bad: boolean } | null }) | null {
  if (state.name === 'signed-out') return null;
  const note = list.note ? { text: t(list.note), bad: list.noteBad } : null;
  if (!list.signedIn) return { kind: 'signed-out', note: null };
  if (!list.phones) return list.error && !list.loading ? { kind: 'failed', error: t(list.error), note } : { kind: 'loading', note };
  if (!list.phones.length) return { kind: 'empty', note };
  const mine = thisPhone(w);
  return { kind: 'list', phones: list.phones.map(phone => ({ id: phone.id, name: phone.name, added: added(phone.created), mine: phone.id === mine, busy: list.removing === phone.id })), locked: Boolean(list.removing), note };
}
