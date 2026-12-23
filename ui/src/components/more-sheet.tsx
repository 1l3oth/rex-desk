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
import { ICONS } from './chat/head';
import { showFiles, useHiddenFiles } from './files/window';

// The phone list's More button: a sheet with what does not fit in the tabs.
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
function Sheet({ close }: { close: () => void }) {
  const files = useHiddenFiles();
  const go = (job: () => void) => () => { close(); job(); };
  const sync = () => { say(t('Syncing issues…')); void api('/sync', { method: 'POST', data: {} }).then(() => { say(t('Issues synced.')); return queryClient.refetchQueries({ queryKey: ['state'] }); }).catch((error: Error) => say(error.message, true)); };
  const items: [React.ReactNode, string, () => void][] = [
    ...(files ? [[ICONS.file, `${t('Files')} ${files}`, showFiles] as [React.ReactNode, string, () => void]] : []),
    [PF_ICON.learn, t('Learn Rex Desk'), openStudy],
    [SVG.main, t('New meeting room'), () => nav.open?.('room-new')],
    [SVG.person, t('New agent'), () => nav.open?.('agent-new')],
    [FOLDER, t('New group'), () => groupDialog()],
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
