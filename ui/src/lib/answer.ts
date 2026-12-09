import { api } from './api';
import { t } from './i18n';
import { queryClient } from './query';
import { useUi } from './ui-store';
import type { Snapshot } from './types';

type Item = NonNullable<Snapshot['interactions']>[number];

// Answer an agent's question or approval at once: the card leaves the screen on the click, the server call runs behind it,
// and only a failure puts that one card back (never the whole snapshot from before, so a newer change is not lost).
export function answerNow(item: Pick<Item, 'id'>, decision: string, content: Record<string, unknown> = {}) {
  const always = decision === 'always';
  const set = (state: string) => queryClient.setQueryData<Snapshot>(['state'], snap => snap?.interactions ? { ...snap, interactions: snap.interactions.map(entry => entry.id === item.id ? { ...entry, state } : entry) } : snap);
  const before = queryClient.getQueryData<Snapshot>(['state'])?.interactions?.find(entry => entry.id === item.id)?.state || 'pending';
  void queryClient.cancelQueries({ queryKey: ['state'] });
  set('answered');
  useUi.getState().say(decision === 'decline' ? t('Declined.') : t('Sent to the agent.'));
  return api(`/interactions/${encodeURIComponent(item.id)}/answer`, { method: 'POST', data: { action: always ? 'accept' : decision, content: always ? { ...content, always: true } : content } })
    .then(() => true, (error: Error) => { set(before); useUi.getState().say(error.message, true); return false; });
}
