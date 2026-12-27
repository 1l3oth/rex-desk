/* eslint-disable @typescript-eslint/no-explicit-any */
import { openAccounts } from '../lib/open-accounts';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { PF_CHEV, PF_ICON } from './icons';

import { startTour } from '../features/welcome/store';

// The classic account row and its menu (public/chat.js profileFoot and profileMenu): picture, name, plan,
// the version, and the menu with the account, plan, personalization, AI provider, settings, appearance, about and the tour.
import { askConfirm } from '../../../public/confirm.js';
import { signOutPhone } from '../lib/webpush';
import { forgetDesk, showsLastDesk } from '../lib/last-desk';
import { useUi } from '../lib/ui-store';
import { openStudy, useStudyOut } from '../components/study';
import { modKey, useKeysHelp } from '../lib/keyboard';
import { api } from '../lib/api';
type ThemeApi = { preference?: string; set?: (value: string) => void };
const themeApi = () => (window as unknown as { rexTheme?: ThemeApi }).rexTheme;

function PfAvatar({ who, image, extra = '' }: { who: string; image: string; extra?: string }) {
  const [broken, setBroken] = useState(false);
  return <span className={`pf-av ${extra}`} aria-hidden="true">{(who || '?')[0].toUpperCase()}{image && !broken ? <img src={image} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} /> : null}</span>;
}

export function Profile() {
  const { data } = useSnapshot();
  const snap = (data || {}) as any;
  const go = useNavigate();
  const [open, setOpen] = useState(false);
  const [pref, setPref] = useState(themeApi()?.preference || 'system');
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setPref(themeApi()?.preference || 'system');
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
  const version = snap.update?.current ? `v${snap.update.current}` : 'dev';
  const logOut = async () => {
    setOpen(false);
    // Refused while the last desk shows: said here, before this phone's notices are stopped.
    if (showsLastDesk()) { useUi.getState().say(t('Rex Desk is still opening. Nothing was changed. Try again in a moment.'), true); return; }
    if (!await askConfirm(t('Sign out of Rex Desk on this computer? Running agents of this account stop.'))) return;
    await signOutPhone(api); await api('/auth/logout', { method: 'POST', data: {} }); await forgetDesk(); location.href = '/signin';
  };
  const studyOut = useStudyOut();
  const page = (tab = '') => { setOpen(false); void go({ to: '/$section', params: { section: 'settings' }, search: tab ? { tab } : {} }); };
  const item = (run: () => void, icon: React.ReactNode, label: string, extra: React.ReactNode = null, _same = false) => (
    <button type="button" className="pf-item" role="menuitem" onClick={run}><span>{icon}</span><span className="pf-label">{label}</span>{extra}</button>
  );
  const seg = (value: string, label: string) => <button type="button" className={`pf-seg${pref === value ? ' on' : ''}`} role="menuitemradio" aria-checked={pref === value} onClick={() => { themeApi()?.set?.(value); setPref(value); }}>{label}</button>;

  return (
    <div ref={foot} className="rail-foot">
      <div className="pf-row">
        <button type="button" className="pf-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={t('Your account and settings')}><PfAvatar who={who} image={image} /><span className="pf-meta"><b>{name}</b>{plan ? <small>{plan}</small> : null}</span>{updateNew ? <span className="pf-new" title={t('Update ready')} /> : null}</button>
        <button type="button" className={`pf-rowver${updateNew ? ' new' : ''}`} onClick={() => page('about')} title={t('About Rex Desk: version, storage and what it holds')}>{version}</button>
      </div>
      <div className="pf-menu" id="pf-menu" role="menu" aria-label={t('Account and settings')} hidden={!open}>
        <button type="button" className="pf-item pf-acct" role="menuitem" onClick={() => page('backup')}><PfAvatar who={who} image={image} extra="lg" /><span className="pf-meta"><b>{name}</b>{plan ? <small>{plan}</small> : null}</span><span>{PF_CHEV}</span></button>
        <div className="pf-div" />
        {free ? item(() => page('backup'), PF_ICON.up, t('Upgrade plan'), null, false) : null}
        {item(() => { setOpen(false); void go({ to: '/$section', params: { section: 'person' } }); }, PF_ICON.sliders, t('Personalization'), null, false)}
        {item(() => { setOpen(false); void openAccounts(); }, PF_ICON.chip, t('AI provider'), null, false)}
        {item(() => page(), PF_ICON.gear, t('Settings'), null, false)}
        {item(() => { setOpen(false); useKeysHelp.setState({ open: true }); }, PF_ICON.keys, t('Keyboard shortcuts'), <span className="pf-ver">{modKey()}/</span>, false)}
        <div className="pf-div" />
        <div className="pf-appear" role="group" aria-label={t('Appearance')}><span className="pf-seg-wrap">{seg('light', t('Light'))}{seg('system', t('System'))}{seg('dark', t('Dark'))}</span></div>
        <div className="pf-div" />
        {item(() => page('about'), PF_ICON.info, t('About Rex Desk'), <><span className="pf-ver">{version}</span>{updateNew ? <span className="pf-dot good" title={t('Update ready')} /> : null}</>, false)}
        {item(() => { setOpen(false); openStudy(); }, PF_ICON.learn, t('Learn Rex Desk'), studyOut ? <span className="pf-ver">{t('In its own window')}</span> : null, false)}
        {item(() => { setOpen(false); foot.current?.querySelector<HTMLElement>('.pf-trigger')?.focus(); startTour(); }, PF_ICON.compass, t('Take the tour'), null, false)}
        {signedIn ? <><div className="pf-div" />{item(() => void logOut(), PF_ICON.logout, t('Log out'), null, false)}</> : null}
      </div>
    </div>
  );
}
