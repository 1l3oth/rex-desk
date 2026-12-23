import { t } from './i18n';
import { api } from './api';
import { queryClient } from './query';
import { useUi } from './ui-store';
import { askConfirm } from '../components/files/confirm';

// Every Stop all clones button asks here first: of one agent, or of everyone when no agent is given.
export async function stopAllClones(agent?: { id: string; name: string }) {
  const { say } = useUi.getState();
  const title = agent ? t`Stop all clones of ${agent.name}?` : t('Stop all clones?');
  if (!await askConfirm(`${title}\n\n${t('Their tasks and files are kept. Their chats are removed.')}`, { ok: t('Stop all clones'), danger: true, holdMs: 700 })) return;
  try {
    const done = await api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent: agent?.id || '' } });
    say(done.asked && !done.removed.length ? t('Asked the other computer to stop its clones.') : done.removed.length === 1 ? t('Stopped 1 clone.') : t`Stopped ${done.removed.length} clones.`);
    void queryClient.invalidateQueries({ queryKey: ['shadow-view'] }); await queryClient.refetchQueries({ queryKey: ['state'] });
  } catch (error) { say((error as Error).message, true); }
}
