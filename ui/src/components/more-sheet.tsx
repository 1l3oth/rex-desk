import { t } from '../lib/i18n';
import { openAccounts } from '../lib/open-accounts';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { EXP_ICON, FOLDER, PF_ICON, SVG } from '../classic/icons';
import { openStudy } from './study';
import { nav } from '../classic/open';
import { groupDialog } from './groups';
import { showOverlay } from './overlay';

// The phone list's More button: a sheet with what does not fit in the tabs.
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const STOP = <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5" /></svg>;
function Sheet({ close }: { close: () => void }) {
  const go = (job: () => void) => () => { close(); job(); };
  const sync = () => { say(t('Syncing issues…')); void api('/sync', { method: 'POST', data: {} }).then(() => { say(t('Issues synced.')); return queryClient.refetchQueries({ queryKey: ['state'] }); }).catch((error: Error) => say(error.message, true)); };
  const clones = (queryClient.getQueryData<{ specialists?: { shadowOf?: string; status?: { state?: string } }[] }>(['state'])?.specialists || []).filter(item => item.shadowOf && ['busy', 'replying', 'waiting'].includes(item.status?.state || '')).length;
  const stopClones = () => void api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent: '' } }).then(done => { say(done.asked && !done.removed.length ? t('Asked the other computer to stop its clones.') : done.removed.length === 1 ? t('Stopped 1 clone.') : t`Stopped ${done.removed.length} clones.`); return queryClient.refetchQueries({ queryKey: ['state'] }); }).catch((error: Error) => say(error.message, true));
  const items: [React.ReactNode, string, () => void][] = [
    [PF_ICON.learn, t('Learn Rex Desk'), openStudy],
    [SVG.book, t('Knowledge'), () => nav.open?.('person')],
    [SVG.main, t('New meeting room'), () => nav.open?.('room-new')],
    [SVG.person, t('New agent'), () => nav.open?.('agent-new')],
    [FOLDER, t('New group'), () => groupDialog()],
    ...(clones ? [[STOP, clones === 1 ? t('Stop 1 clone') : t`Stop ${clones} clones`, stopClones] as [React.ReactNode, string, () => void]] : []),
    [SVG.usage, t('AI usage'), () => void openAccounts()],
    [SVG.devices, t('Devices'), () => nav.open?.('devices')],
    [SVG.tasks, t('Playbooks'), () => nav.open?.('playbooks')],
    [SVG.monitor, t('Memory'), () => nav.open?.('monitor')],
    [EXP_ICON, t('Experimental'), () => nav.open?.('exp')],
    [SVG.tasks, t('Sync tasks now'), sync],
  ];
  return (
    <div className="dialog-back m-more-sheet" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div data-feature="more-sheet" className="dialog m-sheet" role="dialog" aria-label={t('More')}>
        {items.map(([icon, label, run]) => <button key={label} type="button" className="m-sheet-item" onClick={go(run)}><span className="av sm icon">{icon}</span><span>{label}</span></button>)}
        <button type="button" className="btn m-sheet-close" onClick={close}>{t('Close')}</button>
      </div>
    </div>
  );
}
export const openMoreSheet = () => showOverlay(close => <Sheet close={close} />);
