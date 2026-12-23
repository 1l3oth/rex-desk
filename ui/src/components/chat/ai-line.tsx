import { useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { queryClient, stateQuery, useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { EFFORT_LABEL } from './options';
import '../../styles/ai-line.css';

export type AiLogEntry = { id: string; kind: 'task' | 'card'; at: string; by: string; from: AiSetup; to: AiSetup; why: string; title: string; ended: string };
export type AiSetup = { provider: string; model: string; effort: string };

// The reasons Rex Desk gives by itself; a manager's own words show as written.
export function reasonText(why: string) {
  const known: Record<string, string> = {
    'a simple job with a clear pattern': t('a simple job with a clear pattern'), 'many small edits from examples': t('many small edits from examples'), 'a clear plan to build': t('a clear plan to build'),
    'the cause or the plan is not clear yet': t('the cause or the plan is not clear yet'), 'security, money or data is at risk': t('security, money or data is at risk'),
    'a review needs a model at least as strong as the builder': t('a review needs a model at least as strong as the builder'), 'it failed twice for the same reason': t('it failed twice for the same reason'),
  };
  return known[why] || why;
}
export const effortText = (effort: string) => effort ? t`${EFFORT_LABEL[effort] || effort} effort` : '';
export const undoAi = async (agentId: string, id: string) => {
  try { await api(`/specialists/${agentId}/ai-undo`, { method: 'POST', data: { id } }); await queryClient.invalidateQueries({ queryKey: stateQuery.queryKey }); useUi.getState().say(t('Back on its own model.')); }
  catch (error) { useUi.getState().say((error as Error).message, true); }
};

export type AiPickItem = { role: 'ai-pick'; pick: string; agentId: string; by: string; model: string; effort: string; why: string; scope: string; at: string };
export function AiLine({ item, time }: { item: AiPickItem; time: string }) {
  const { data: snap } = useSnapshot(), [busy, setBusy] = useState(false);
  const agent = snap?.specialists?.find(entry => entry.id === item.agentId) as { aiLog?: AiLogEntry[] } | undefined, entry = agent?.aiLog?.find(row => row.id === item.pick);
  const what = [item.model, effortText(item.effort)].filter(Boolean).join(', '), by = item.by || 'Rex Desk', why = item.why ? reasonText(item.why) : '';
  return (
    <div className="note ai-line" data-feature="ai-line">
      <span>{item.scope === 'task' ? t`${by} set ${what} for this task` : t`${by} set ${what}`}{why ? `: ${why}` : ''} · {time}</span>
      {entry && !entry.ended ? <button type="button" className="btn small" disabled={busy} onClick={() => { setBusy(true); void undoAi(item.agentId, item.pick).finally(() => setBusy(false)); }}>{t('Undo')}</button> : null}
    </div>
  );
}
