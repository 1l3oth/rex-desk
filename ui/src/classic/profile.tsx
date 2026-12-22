/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { PF_CHEV, PF_ICON } from './icons';
import { startTour } from './tour';
import { askConfirm } from '../../../public/confirm.js';
import { signOutPhone } from '../lib/webpush';
import { forgetDesk, showsLastDesk } from '../lib/last-desk';
import { useUi } from '../lib/ui-store';
import { openStudy, useStudyOut } from '../components/study';
import { modKey, useKeysHelp } from '../lib/keyboard';
import { api } from '../lib/api';

function PfAvatar({ who, image, extra = '' }: { who: string; image: string; extra?: string }) {
  const [broken, setBroken] = useState(false);
  return <span className={`pf-av ${extra}`} aria-hidden="true">{(who || '?')[0].toUpperCase()}{image && !broken ? <img src={image} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} /> : null}</span>;
}

export function Profile() {
  const { data } = useSnapshot();
  const snap = (data || {}) as any;
  const go = useNavigate();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setHelp(false);
    foot.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent) => { if (!foot.current?.contains(event.target as Node)) setOpen(false); };
    const keys = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); foot.current?.querySelector<HTMLElement>('.pf-trigger')?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', keys);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', keys); };
  }, [open]);

  const account = snap.database?.account, who = account?.name || account?.email || snap.account?.email || '';
  const signedIn = Boolean(who), space = snap.database?.space, paid = space?.paid, free = Boolean(space) && !paid;
  const plan = space ? (paid ? t('Rex Desk Plus') : t('Free')) : '';
  const image = account?.image || '', name = signedIn ? who : t('Sign in to Rex Desk');
  const updateNew = snap.update?.ready || snap.update?.available;
  const logOut = async () => {
    setOpen(false);
    // Refused while the last desk shows: said here, before this phone's notices are stopped.
    if (showsLastDesk()) { useUi.getState().say(t('Rex Desk is still opening. Nothing was changed. Try again in a moment.'), true); return; }
    if (!await askConfirm(t('Sign out of Rex Desk on this computer? Running agents of this account stop.'))) return;
    await signOutPhone(api); await api('/auth/logout', { method: 'POST', data: {} }); await forgetDesk(); location.href = '/signin';
  };
  const studyOut = useStudyOut();
  const page = (tab = '') => { setOpen(false); void go({ to: '/$section', params: { section: 'settings' }, search: tab ? { tab } : {} }); };
  const item = (run: () => void, icon: React.ReactNode, label: string, extra: React.ReactNode = null) => (
    <button type="button" className="pf-item" role="menuitem" onClick={run}><span>{icon}</span><span className="pf-label">{label}</span>{extra}</button>
  );
  const sub = (run: () => void, label: string, extra: React.ReactNode = null) => <button type="button" className="pf-item pf-sub" role="menuitem" onClick={run}><span className="pf-label">{label}</span>{extra}</button>;

  return (
    <div ref={foot} className="rail-foot">
      <button type="button" className="pf-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={t('Your account and settings')}><PfAvatar who={who} image={image} /><span className="pf-meta"><b>{name}</b>{plan ? <small>{plan}</small> : null}</span>{updateNew ? <span className="pf-new" title={t('Update ready')} /> : null}</button>
      <div className="pf-menu" id="pf-menu" role="menu" aria-label={t('Account and settings')} hidden={!open}>
        {signedIn ? <div className="pf-acct" aria-hidden="true"><PfAvatar who={who} image={image} extra="lg" /><span className="pf-meta"><b>{name}</b>{plan ? <small>{plan}</small> : null}</span></div> : null}
        {free ? item(() => page('backup'), PF_ICON.up, t('Upgrade plan')) : null}
        {item(() => page(), PF_ICON.gear, t('Settings'))}
        {item(() => { setOpen(false); useKeysHelp.setState({ open: true }); }, PF_ICON.keys, t('Keyboard shortcuts'), <span className="pf-ver">{modKey()}/</span>)}
        <button type="button" className="pf-item" role="menuitem" aria-expanded={help} onClick={() => setHelp(!help)}><span>{PF_ICON.info}</span><span className="pf-label">{t('Help')}</span>{updateNew ? <span className="pf-dot good" title={t('Update ready')} /> : null}<span className={`pf-fold${help ? ' open' : ''}`}>{PF_CHEV}</span></button>
        {help ? <>
          {sub(() => { setOpen(false); openStudy(); }, t('Learn Rex Desk'), studyOut ? <span className="pf-ver">{t('In its own window')}</span> : null)}
          {sub(() => { setOpen(false); startTour(); }, t('Take the tour'))}
          {sub(() => page('about'), t('About Rex Desk'), updateNew ? <span className="pf-dot good" title={t('Update ready')} /> : null)}
        </> : null}
        <div className="pf-div" />
        {signedIn ? item(() => void logOut(), PF_ICON.logout, t('Log out')) : item(() => page('backup'), PF_ICON.signin, t('Sign in'))}
      </div>
    </div>
  );
}
