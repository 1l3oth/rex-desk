import { create } from 'zustand';
import { t } from './i18n';
import { api } from './api';
import { queryClient } from './query';
import { useUi } from './ui-store';
import { askConfirm } from '../components/files/confirm';

async function stopNow(agentId = '') {
  const { say } = useUi.getState();
  try {
    const done = await api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent: agentId } });
    say(done.asked && !done.removed.length ? t('Asked the other computer to stop its clones.') : done.removed.length === 1 ? t('Stopped 1 clone.') : t`Stopped ${done.removed.length} clones.`);
    void queryClient.invalidateQueries({ queryKey: ['shadow-view'] }); await queryClient.refetchQueries({ queryKey: ['state'] });
  } catch (error) { say((error as Error).message, true); }
}

// Stop all clones asks here first: of one agent, or of everyone when no agent is given.
export async function stopAllClones(count: number, agent?: { id: string; name: string }) {
  const title = agent ? (count === 1 ? t`Stop 1 clone of ${agent.name}?` : t`Stop ${count} clones of ${agent.name}?`) : count === 1 ? t('Stop 1 clone?') : t`Stop ${count} clones?`;
  if (!await askConfirm(`${title}\n\n${t('Their tasks and files are kept. Their chats are removed.')}`, { ok: t('Stop all clones'), danger: true, holdMs: 700 })) return;
  await stopNow(agent?.id);
}

// In the list on a computer it counts down instead, with Undo beside it: until the count ends no clone was told anything.
// Closing the window in between stops them at once, as the person asked.
const UNDO_SECONDS = 5;
export const useStopping = create<{ left: number }>(() => ({ left: 0 }));
let ticking = 0;
const quiet = () => { clearInterval(ticking); ticking = 0; useStopping.setState({ left: 0 }); };
export function stopSoon() {
  if (ticking) return;
  useStopping.setState({ left: UNDO_SECONDS });
  ticking = window.setInterval(() => { const left = useStopping.getState().left - 1; if (left > 0) return useStopping.setState({ left }); quiet(); void stopNow(); }, 1000);
}
export const keepClones = quiet;
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (ticking) { quiet(); void stopNow(); } });
