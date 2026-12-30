import { isOrder } from './detach';

/** An address from outside, or nothing when it is not one for the browser. An order to the window (lib/detach.ts) only looks like one. */
export const parsed = (text: string) => { try { const url = new URL(text); return /^https?:$/.test(url.protocol) && !isOrder(url.href) ? url : null; } catch { return null; } };
/** Where it leads to; empty when it cannot be opened. */
export const hostOf = (text: string) => parsed(text)?.host || '';
/** Opens it in the person's browser. */
export function openAddress(text: string) {
  const url = parsed(text); if (!url) return;
  // oxlint-disable-next-line rex/open-address -- this is the one function the rule asks for: parsed() just looked where it goes
  window.open(url.href, '_blank', 'noopener,noreferrer');
}
