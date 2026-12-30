import { nav } from '../../classic/open';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { billingQuery, openClaim, priced } from '../offer/offer';

// A page that did not come over https (a phone on the home network) has no clipboard: then the person reads the code.
const copied = async (code: string) => { try { await navigator.clipboard.writeText(code); return true; } catch { return false; } };
const tell = (code: string, done: boolean, words: string) => useUi.getState().say(done ? words : t`Your code is ${code}`);

/** The banner's copy button, when the frame itself could not copy. */
export const copyCode = async (code: string) => tell(code, await copied(code), t('Copied.'));

/** "Use this code" in a banner: opens where a plan is bought. It never buys anything. */
export async function withCode(code: string) {
  const offer = priced(queryClient.getQueryData(billingQuery.queryKey)?.offer);
  if (offer?.state === 'open' && offer.code === code) { openClaim(); return; }
  const done = await copied(code);
  nav.open?.('settings', 'plan'); tell(code, done, t`${code} is copied. Paste it on the payment page.`);
}
