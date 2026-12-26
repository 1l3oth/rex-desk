import { useMemo } from 'react';
import { t } from '../../lib/i18n';
import { StContext, type St } from './ctx';
import { LockSetup } from './lock-setup';
import '../../styles/lock.css';

/** Over a new desk whose old locked copy was deleted at the sign-in: nothing is written in it before its copy has a lock. There is no way past it. */
export default function LockFirst() {
  // The page is made for the Settings window. Here is none, so its links to other sections lead nowhere.
  const st = useMemo(() => ({ go: () => {}, close: () => {}, open: () => {} }) as unknown as St, []);
  return (
    <div className="dialog-back settings lk-first" role="presentation">
      <form data-feature="lock-first" className="settings-pop st-open" role="dialog" aria-modal="true" aria-label={t('Your new desk needs its own key')} onSubmit={event => event.preventDefault()}>
        <div className="st-body"><div className="st-panel" data-st-panel><StContext.Provider value={st}><LockSetup first /></StContext.Provider></div></div>
      </form>
    </div>
  );
}
