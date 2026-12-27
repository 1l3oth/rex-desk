import { language, t } from '../../../public/i18n.js';

// The update card's words and its small state (kept outside React, so a card redraw every few seconds never loses it).
export type Failed = { version: string; helper?: string; stopped?: string; manual?: string; why?: string; reason?: string; installer?: boolean; inTheWay?: { name: string; close: boolean } };
export type Update = {
  supported?: boolean; current?: string; ready?: boolean; problem?: string; busy?: string[]; whenIdle?: boolean; stage?: string;
  available?: { version: string; notes?: string }; downloading?: { version: string; received?: number; total?: number }; installFailed?: Failed;
};
type Api = <T = unknown>(path: string, options?: { method?: string; data?: unknown; timeout?: number }) => Promise<T>;
const LATER = 'rex-desk-update-later';

export function noteItems(text: unknown) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  const items = lines.length > 1 ? lines : lines.flatMap(line => line.split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/));
  return items.map(item => item.replace(/[.;]\s*$/, '').trim()).filter(Boolean);
}

// The Mac and Linux helpers write these fixed reasons in English; shown in the person's language, any other as written.
const helperReason = (text: string) => ({ 'Rex Desk cannot write in the folder it is in.': t('Rex Desk cannot write in the folder it is in.'), 'The new version could not replace the old one.': t('The new version could not replace the old one.'), 'The downloaded update could not be unpacked or moved into place.': t('The downloaded update could not be unpacked or moved into place.'), 'The new AppImage could not replace the old one.': t('The new AppImage could not replace the old one.') } as Record<string, string>)[text] || text;
export function failedText(failed: Partial<Failed>) {
  if (failed.helper) return failed.stopped ? t`The update stopped: ${helperReason(failed.stopped)}` : failed.manual ? t('The update did not install. Press Install manually to download it and install it yourself.') : t('The update did not install. Check for updates to try again.');
  if (failed.why === 'gone') return t('The downloaded installer is gone, so the update could not run. Check for updates to download it again.');
  if (failed.why === 'blocked') return t("This computer's security stopped the installer, so Rex Desk was not updated.");
  if (failed.why === 'not-started') return t('The installer did not start. Press Install manually to run it yourself.');
  if (failed.inTheWay) {
    const { name, close } = failed.inTheWay;
    return !name ? t('A file of Rex Desk was still open in another program, so the update stopped. Restart the computer, then try again.')
      : close ? t`A file of Rex Desk was still open in ${name}, so the update stopped. Close ${name}, then try again.` : t`A file of Rex Desk was still open in ${name}, so the update stopped. Restart the computer, then try again.`;
  }
  if (failed.stopped) return t`The installer stopped: ${failed.stopped}`;
  if (failed.why === 'not-installed') return t('The update did not install. Press Install manually to run the installer yourself.');
  return failed.reason || '';
}
export const manualHint = (failed?: Failed) => !failed?.manual ? '' : failed.helper === 'mac' ? t('Download the disk image, open it, and drag Rex Desk into Applications.') : t('Download the new AppImage and use it in place of the old one.');
export const MOVE_APP = 'Rex Desk is running from the disk image or a temporary copy, so it cannot update itself. Move Rex Desk into your Applications folder, open it from there, then update.';
export const who = (names: string[]) => names.length === 1 ? names[0] : names.length === 2 ? t`${names[0]} and ${names[1]}` : t`${names[0]}, ${names[1]} and ${names.length - 2} more`;

// Later: the card stays away for a day for this version.
const laterChoice = (): { version?: string; until?: number } => { try { return JSON.parse(localStorage.getItem(LATER) || '{}'); } catch { return {}; } };
export const putOff = (version: string) => laterChoice().version === version && (laterChoice().until || 0) > Date.now();
export function updateDeferred(update?: Update) {
  const version = update?.ready ? update.available?.version : update?.downloading?.version || '';
  return version && putOff(version) ? version : '';
}

type CardState = { reveal: { version: string; text: string } | null; error: string; hint: string; installing: boolean; manual: boolean; restarting: boolean; shown: number };
let state: CardState = { reveal: null, error: '', hint: '', installing: false, manual: false, restarting: false, shown: 0 };
const listeners = new Set<() => void>();
export const cardState = () => state;
export const watchCard = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const set = (patch: Partial<CardState>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };

// A card refresh must not take the installer folder path away while the person reads it.
export const revealNote = (version: string) => state.reveal?.version === version ? state.reveal.text : '';
export function updateLater(version: string) {
  try { localStorage.setItem(LATER, JSON.stringify({ version, until: Date.now() + 24 * 3600000 })); } catch { /* private window */ }
  set({ reveal: null, error: '', hint: '' });
}
export function updateShow() { try { localStorage.removeItem(LATER); } catch { /* private window */ } set({ shown: state.shown + 1 }); }

// When the server did not answer (a restart can hold it up), ask again for a few seconds and show the reason it gives.
export async function whyUnreachable(api: Api, failure: unknown, { tries = 4, pause = 2500 } = {}) {
  const message = (failure as Error | undefined)?.message;
  if (message !== t('Cannot reach your computer. Trying again.') && message !== t('Your computer answered too slowly. Trying again.')) return message || '';
  for (let index = 0; index < tries; index++) {
    await new Promise(resolve => setTimeout(resolve, pause));
    try { const now = await api<{ update?: Update }>('/state', { timeout: 5000 }); return now?.update?.problem || t('Rex Desk was busy for a moment. Press Update now again.'); } catch { /* still not answering */ }
  }
  return t('Rex Desk is not answering. The drive may be full, or the old Rex Desk is still closing. Close Rex Desk, open it again, then press Update now.');
}

// Install manually: Mac and Linux download the disk image or AppImage; Windows shows the installer in its folder.
export async function revealInstaller(api: Api, { version, failed }: { version: string; failed?: Failed | null }) {
  if (failed?.helper && /^https:\/\//.test(failed.manual || '')) { window.open(failed.manual, '_blank', 'noopener'); return; }
  try {
    const shown = await api<{ opened?: boolean; folder?: string }>('/update/reveal', { method: 'POST' });
    if (shown?.opened === false) { const text = t`Rex Desk could not open the folder. Open it yourself: ${shown.folder}`; set({ reveal: { version, text }, error: text }); return; }
    set({ reveal: null, error: '', hint: `${t('The installer is selected in the window that opened. Double-click it to run it.')} ${t('Running the installer closes Rex Desk, so let working agents finish first.')}` });
  } catch (failure) { set({ error: (failure as Error).message }); }
}

// Gives back what went wrong (empty once the restart is under way), so a button outside the card can say it too.
export async function installUpdate(api: Api): Promise<string> {
  set({ installing: true, error: '' });
  try { await api('/update/install', { method: 'POST', data: { language: language() } }); }
  catch (failure) {
    const message = (failure as Error).message;
    set({ installing: false, manual: state.manual || /installer did not start/i.test(message), error: message === MOVE_APP ? t('Rex Desk is running from the disk image or a temporary copy, so it cannot update itself. Move Rex Desk into your Applications folder, open it from there, then update.') : await whyUnreachable(api, failure) });
    return state.error || message;
  }
  set({ restarting: true });
  // The desk normally restarts and reloads this page; the installer may wait two minutes for a program that still has a file open.
  setTimeout(() => { if (state.restarting) set({ restarting: false, installing: false, error: t('Rex Desk did not restart to update. Press Update now again, or close Rex Desk and open it again.') }); }, 300_000);
  return '';
}
export async function updateWhenIdle(api: Api, wait = true) {
  set({ error: '' });
  try { await api('/update/install', { method: 'POST', data: wait ? { whenIdle: true, language: language() } : { cancel: true } }); }
  catch (failure) { set({ error: (failure as Error).message }); }
}

let watching = false, askedAt = Date.now();
export function watchForUpdates(api: Api) {
  if (watching) return; watching = true;
  const ask = () => { if (document.visibilityState !== 'visible' || Date.now() - askedAt < 120000) return; askedAt = Date.now(); void api('/update/check', { method: 'POST' }).catch(() => {}); };
  document.addEventListener('visibilitychange', ask); addEventListener('focus', ask);
}
