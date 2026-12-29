import { api } from '../lib/api';
import { WORKING } from '../lib/chat';
import { t } from '../lib/i18n';
import { freshen, queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import type { BoardSnap } from './types';

export const sayNo = (error: unknown) => useUi.getState().say((error instanceof Error && error.message) || t('That did not work. Try again.'), true);

/** A message for this agent that a button writes, part of it not in the person's own words. False: it did not go out, and the person knows it. */
export async function tellAgent(runId: string, text: string) {
  const run = queryClient.getQueryData<BoardSnap>(['state'])?.runs?.find(one => one.id === runId), working = Boolean(run && WORKING.includes(run.state));
  try { await api(`/runs/${encodeURIComponent(runId)}/${working ? 'say' : 'resume'}`, { method: 'POST', data: { ...(working ? { text } : { prompt: text }), pressed: true } }); }
  catch (error) { sayNo(error); return false; }
  void freshen(queryClient, ['state']); void freshen(queryClient, ['messages', runId]);
  return true;
}
