import { useEffect, useRef } from 'react';
import { t } from '../../lib/i18n';
import { useStanding, type Standing } from '../../lib/signing';
import { extra, put } from './ctx';
import '../../styles/settings-inner.css';

// How it stands, in one line.
function standing(now?: Standing) {
  if (!now || !(now.on || now.offered.step)) return t('Your keys, and where you are signed in.');
  if (!now.on) return t('Only your email code protects your account.');
  return `${now.code ? t('Code from your phone is on.') : t('Your passkey is asked on new devices.')} ${now.backupLeft === 1 ? t('1 backup code left.') : t`${now.backupLeft} backup codes left.`}`;
}
const alarms = (now: Standing) => now.atStep.filter(item => item.wrong > 0).length + now.waits.filter(item => !item.this && !item.mine).length;

/** The row in Account and backup that opens the page. */
export function SigningRow() {
  const { data } = useStanding(), button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (extra().from === 'signing') { button.current?.focus(); put({ from: '' }); } }, []);
  return <div className="st-account in-row"><span className="in-mark" /><span><b>{t('Signing in')}</b><small>{standing(data)}{data && alarms(data) ? <> <span className="in-warn">{t('Something here needs you.')}</span></> : null}</small></span><button ref={button} type="button" className="btn small" data-do="signing" onClick={() => put({ page: 'signing' })}>{t('Open')}</button></div>;
}
