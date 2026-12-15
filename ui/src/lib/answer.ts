import { api } from './api';
import { t } from './i18n';
import { queryClient } from './query';
import { useUi } from './ui-store';
import type { Snapshot } from './types';

type Item = NonNullable<Snapshot['interactions']>[number];

// Answer an agent's question or approval at once: the card leaves the screen on the click, the server call runs behind it,
// and only a failure puts that one card back (never the whole snapshot from before, so a newer change is not lost).
// shown: the place that was clicked says Sent itself (the island), so no toast says it a second time.
export function answerNow(item: Pick<Item, 'id'>, decision: string, content: Record<string, unknown> = {}, { shown = false } = {}) {
  const always = decision === 'always';
  type Keys = Pick<Item, 'state' | 'answer' | 'answeredAt'>;
  const set = (keys: Partial<Keys>) => queryClient.setQueryData<Snapshot>(['state'], snap => snap?.interactions ? { ...snap, interactions: snap.interactions.map(entry => entry.id === item.id ? { ...entry, ...keys } : entry) } : snap);
  const old = queryClient.getQueryData<Snapshot>(['state'])?.interactions?.find(entry => entry.id === item.id);
  const before: Partial<Keys> = { state: old?.state || 'pending', answer: old?.answer, answeredAt: old?.answeredAt };
  const data = { action: always ? 'accept' : decision, content: always ? { ...content, always: true } : content };
  void queryClient.cancelQueries({ queryKey: ['state'] });
  // The chat shows the answer from the card at once (Approved, Declined or the typed words), so it never reads as declined while the call runs.
  set({ state: 'answered', answer: data as Item['answer'], answeredAt: new Date().toISOString() });
  if (!shown) useUi.getState().say(decision === 'decline' && !content.feedback && !content.files ? t('Declined.') : t('Sent to the agent.'));
  return api(`/interactions/${encodeURIComponent(item.id)}/answer`, { method: 'POST', data })
    .then(() => true, (error: Error) => { set(before); useUi.getState().say(error.message, true); return false; });
}

// Words and files from the message box on a Needs you card (L660). An approval with feedback is "not this way, here is what I want";
// a question with no option picked takes the words as its answer when it asks for one piece of text.
export function answerWithFeedback(item: { id: string; kind?: string; request?: unknown }, text: string, files: string[], values: Record<string, unknown> = {}, options: { shown?: boolean } = {}) {
  const words = text.trim(), request = (item.request || {}) as { requestedSchema?: { properties?: Record<string, { type?: string }>; required?: string[] }; questions?: unknown[] };
  const properties = request.requestedSchema?.properties || {}, keys = Object.keys(properties), required = request.requestedSchema?.required || [];
  const content: Record<string, unknown> = { ...values };
  const picked = Object.values(values).some(value => value !== undefined && value !== '');
  let action = 'decline';
  if (item.kind === 'review') { action = 'accept'; content.change = [words, files.length ? `Attached: ${files.join(', ')}` : ''].filter(Boolean).join('\n') || 'See the attached files.'; }
  else if (item.kind !== 'approval') {
    const single = !picked && !request.questions?.length && keys.length === 1 && (properties[keys[0]].type || 'string') === 'string' && words;
    if (single) { content[keys[0]] = words; action = 'accept'; }
    else if (picked && required.every(key => content[key] !== undefined && content[key] !== '')) action = 'accept';
  }
  if (words && content[keys[0]] !== words && item.kind !== 'review') content.feedback = words;
  if (files.length) content.files = files;
  return answerNow(item, action, content, options);
}
