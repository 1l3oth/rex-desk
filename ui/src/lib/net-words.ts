import { t } from './i18n';
import type { NetWaiting } from './task-types';

/** A message a stranger should not get an answer to by itself: about a password, money and so on. */
export const isRisky = (item: { reason?: string }) => item.reason === 'risky' || item.reason === 'risky-reply';
/** What a held message is about, as the title of its card. */
export const riskTitle = (about: string) => about === 'password' ? t('Asks about a password') : about === 'secret' ? t('Asks about a key or a secret') : about === 'money' ? t('Asks about money') : about === 'personal' ? t('Asks for personal details') : t('This message looks risky');
export const riskAdvice = (about: string) => about === 'password' ? t('Never give out a password.') : about === 'secret' ? t('Never give out a key.') : about === 'money' ? t('Pay nobody you do not know.') : about === 'personal' ? t('Share only what you want strangers to have.') : t('Answer only if you know them.');

/** One line about what someone online wants, for the pill at the top and the Needs you page. */
export function netWords(item: NetWaiting) {
  const who = item.peer.name, agent = item.agent;
  if (item.kind === 'link') return t`${who} wants to link with ${agent}`;
  if (isRisky(item)) return `${who}: ${riskTitle(item.about)}`;
  if (item.reason === 'reply') return t`${agent} wrote an answer for ${who}. Send it?`;
  if (item.reason === 'agent-asked') return item.question || t`${agent} needs your help with ${who}`;
  if (item.reason === 'failed') return t`${agent} could not answer ${who}`;
  return t`${who} wants to talk with ${agent}`;
}
