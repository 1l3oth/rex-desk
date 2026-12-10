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
  type Keys = Pick<Item, 'state' | 'answer' | 'answeredAt'>;
  const set = (keys: Partial<Keys>) => queryClient.setQueryData<Snapshot>(['state'], snap => snap?.interactions ? { ...snap, interactions: snap.interactions.map(entry => entry.id === item.id ? { ...entry, ...keys } : entry) } : snap);
  const old = queryClient.getQueryData<Snapshot>(['state'])?.interactions?.find(entry => entry.id === item.id);
  const before: Partial<Keys> = { state: old?.state || 'pending', answer: old?.answer, answeredAt: old?.answeredAt };
  const data = { action: always ? 'accept' : decision, content: always ? { ...content, always: true } : content };
  void queryClient.cancelQueries({ queryKey: ['state'] });
  // The chat shows the answer from the card at once (Approved, Declined or the typed words), so it never reads as declined while the call runs.
  set({ state: 'answered', answer: data as Item['answer'], answeredAt: new Date().toISOString() });
  useUi.getState().say(decision === 'decline' ? t('Declined.') : t('Sent to the agent.'));
  return api(`/interactions/${encodeURIComponent(item.id)}/answer`, { method: 'POST', data })
    .then(() => true, (error: Error) => { set(before); useUi.getState().say(error.message, true); return false; });
}
