import { api } from '../../lib/api';

// What Rex Desk itself says to the person (src/news.js): banners and small notes.

const AWAY = 60_000;
const seen = () => document.visibilityState === 'visible' && !(globalThis as { __rexOutOfSight?: boolean }).__rexOutOfSight;
/** bell: the person opened Notifications. The desk decides whether our server is asked again: at most once a minute. */
export const askAgain = (bell = false) => { api('/news/look', { method: 'POST', data: { bell } }).catch(() => { /* asked again by itself within 15 minutes */ }); };

/** A window that opens, is loaded again or comes back after more than a minute gets what is new at once. */
export function askWhenBack() {
  let since = 0;
  const turn = () => {
    if (!seen()) { since ||= Date.now(); return; }
    if (since && Date.now() - since > AWAY) askAgain();
    since = 0;
  };
  askAgain(); addEventListener('rex-sight', turn); document.addEventListener('visibilitychange', turn);
  return () => { removeEventListener('rex-sight', turn); document.removeEventListener('visibilitychange', turn); };
}
