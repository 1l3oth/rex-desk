/* eslint-disable @typescript-eslint/no-explicit-any */
import { LanguagePick } from '../components/language-pick';
import { useEffect, useRef, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { t } from '../lib/i18n';
import { forgetDesk } from '../lib/last-desk';
import { Picker } from '../components/picker';
import { WinBar } from './__root';

export const Route = createFileRoute('/signin')({ component: SignIn });

// The sign-in page: the same box, tabs, Google and GitHub buttons and 3D scene as the classic sign-in page.
const ICON = {
  mail: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>,
  google: <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" /><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" /><path fill="#FBBC05" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2z" /><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6z" /></svg>,
  github: <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7c-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" /></svg>,
};

async function post(path: string, data: unknown) {
  const response = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify(data) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ? t(body.error) : t`Request failed (${response.status})`), { reason: body.reason || '' });
  return body;
}
// The server answers in about 20 s with { waiting: true }; ask again, since a Mac webview cuts one long request at about a minute.
async function waitForBrowserSignIn(path: string, waiting: () => boolean) {
  for (let misses = 0; waiting(); ) {
    try { const answer = await post(path, {}); if (!answer.waiting) return answer; misses = 0; }
    catch (error) { if ((error as Error).name !== 'TypeError' || ++misses > 6) throw error; await new Promise(resolve => setTimeout(resolve, 1000)); }
  }
  return null;
}

type State = { tab: string; error: string; email: string; account: '' | 'waiting' | 'found'; unreached: string; switching: boolean; provider: string; authUrl: string; busy: string };
const START: State = { tab: '', error: '', email: '', account: '', unreached: '', switching: false, provider: '', authUrl: '', busy: '' };

const Secret = ({ label, name = 'passphrase', complete = 'current-password', focus = false }: { label: string; name?: string; complete?: string; focus?: boolean }) =>
  <label className="st-field"><span>{label}</span><input name={name} type="password" autoComplete={complete} minLength={8} required autoFocus={focus} /></label>;
const Stay = () => <label className="st-check"><input type="checkbox" name="staySignedIn" defaultChecked /><span><b>{t('Stay signed in on this computer')}</b></span></label>;
const Email = ({ value = '', focus = false }: { value?: string; focus?: boolean }) =>
  <label className="st-field"><span>{t('Email')}</span><input name="email" type="email" autoComplete="username" required defaultValue={value} autoFocus={focus} /></label>;

function SignIn() {
  const [auth, setAuth] = useState<any>(null);
  const [down, setDown] = useState('');
  const [s, setS] = useState<State>(START);
  const live = useRef(s); live.current = s;
  const scene = useRef<any>(null);
  const set = (patch: Partial<State>) => setS(current => ({ ...current, ...patch }));
  const [phoneNote] = useState(() => { try { const left = sessionStorage.getItem('rex-signout-note'); if (left) sessionStorage.removeItem('rex-signout-note'); return left || ''; } catch { return ''; } });

  useEffect(() => {
    document.body.classList.add('signin-body');
    void fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()).then(found => { if (found.current) location.replace('/'); else { void forgetDesk(); setAuth(found); } }).catch(error => setDown((error as Error).message));
    const canvas = document.createElement('canvas'); canvas.className = 'si-scene'; canvas.setAttribute('aria-hidden', 'true'); document.body.prepend(canvas);
    const scenePath = '/login-scene.js'; // the shared scene file, loaded as is, like the classic page
    void import(/* @vite-ignore */ scenePath).then(module => { scene.current = module.mountLoginScene(canvas); }).catch(() => canvas.remove());
    return () => { document.body.classList.remove('signin-body'); canvas.remove(); };
  }, []);

  if (down) return <main data-feature="signin" className="signin" id="signin"><p className="si-error">{t`Rex Desk is not answering: ${down}`}</p></main>;
  if (!auth) return <main data-feature="signin" className="signin" id="signin"><div className="boot">{t('Loading…')}</div></main>;

  const startAccount = (provider: string, form?: HTMLFormElement | null) => {
    const email = (form?.elements.namedItem('email') as HTMLInputElement | null)?.value || s.email;
    set({ provider, authUrl: '', email, account: 'waiting', error: '', unreached: '' });
    void (async () => {
      try {
        const { url } = await post('/auth/account-start', { provider }); set({ authUrl: url }); window.open(url, '_blank', 'noopener');
        const found = await waitForBrowserSignIn('/auth/account-finish', () => live.current.account === 'waiting');
        if (!found) return; // cancelled meanwhile
        if (auth.requireAccount) { setAuth({ ...auth, account: found }); set({ account: '' }); }
        else set({ account: 'found', email: email || found?.email || '' });
      } catch (error) {
        const { message, reason } = error as Error & { reason?: string };
        if (auth.requireAccount && reason) set({ account: '', unreached: reason, error: '' });
        else set({ account: '', error: message });
      }
    })();
  };
  const forget = () => { void post('/auth/account-forget', {}).catch(() => {}); setAuth({ ...auth, account: null }); set({ account: '', error: '' }); };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget, data: Record<string, any> = Object.fromEntries(new FormData(form)), mode = form.dataset.mode || '';
    const next: Partial<State> = { tab: mode, email: String(data.email || '') };
    if (mode === 'cloud' && !data.account) { set({ ...next, error: t('Sign in with Rex Desk first to find your backup.') }); return; }
    if ((mode === 'create' || data.claimId) && data.repeat !== undefined && data.passphrase !== data.repeat) { set({ ...next, error: t('The two passwords are not the same.') }); return; }
    if (mode === 'offline') data.offline = '1';
    set({ ...next, busy: mode === 'cloud' ? t('Restoring your account…') : t('Signing in…') });
    try {
      await post(mode === 'create' ? '/auth/create' : mode === 'cloud' ? '/auth/cloud' : '/auth/login', { ...data, staySignedIn: data.staySignedIn === 'on' });
      await scene.current?.celebrate?.();
      location.href = '/';
    } catch (error) {
      const message = (error as Error).message;
      // No copy of the account here yet: go straight to the restore, with the email kept.
      const tab = mode === 'signin' && !auth.requireAccount && /no account for that email on this computer/i.test(message) ? 'cloud' : mode;
      if (/sign in with rex desk first/i.test(message)) setAuth({ ...auth, account: null });
      set({ ...next, tab, busy: '', error: message });
    }
  };
  const Submit = ({ label }: { label: string }) => <button className="btn primary si-submit" type="submit" disabled={Boolean(s.busy)}>{s.busy || label}</button>;
  const ErrorLine = () => <p className="si-error" role="alert">{s.error}</p>;
  const head = (id: string) => <>
    <div className="si-brand"><img src="/favicon.svg" alt="" width="28" height="28" /><h1 id={id}>{t('Rex Desk')}</h1></div>
    <div className="si-lang"><LanguagePick label={t('Language')} /></div>
    {phoneNote ? <p className="si-note warn" role="status">{phoneNote}</p> : null}
  </>;
  const known = (auth.workspaces || []).filter((item: any) => item.claimed), unclaimed = (auth.workspaces || []).find((item: any) => !item.claimed);
  let card: React.ReactNode;

  if (auth.requireAccount) {
    const account = auth.account;
    let body: React.ReactNode;
    if (!account && s.unreached) {
      // The browser finished the sign-in, so the person is online: only Rex Desk's own connection failed.
      body = <><h2 className="si-title">{t('Rex Desk could not connect')}</h2><p className="si-note">{t('Your browser signed in, but Rex Desk could not reach its account service. Try again first. If it stays like this, a VPN, antivirus or office network on this computer may be blocking Rex Desk.')}</p>
        <button type="button" className="btn primary si-submit" onClick={() => set({ unreached: '', error: '' })}>{t('Try again')}</button>
        {known.length ? <form id="si-form" data-mode="offline" onSubmit={submit}><p className="si-note">{t('A desk already on this computer opens with its password.')}</p><OfflineDesk known={known} /><Secret label={t('Password')} /><Stay /><Submit label={t('Open my desk')} /><ErrorLine /></form> : null}
        <p className="si-foot">{t`If you ask for help, send this code: ${s.unreached}`}</p></>;
    } else if (!account) {
      const waiting = s.account === 'waiting', occupied = auth.occupied && !s.switching;
      const way = (provider: string, icon: React.ReactNode, label: string, primary = false) => <button type="button" className={`btn${primary ? ' primary' : ''} si-way`} data-account data-provider={provider} onClick={() => startAccount(provider)}><span>{icon}</span>{label}</button>;
      const note = occupied ? <p className="si-note">{t`${auth.occupied} is signed in on this computer.`}</p>
        : s.switching ? <p className="si-note warn">{t('Switching accounts will close the current desk and stop its working agents.')}</p>
        : <p className="si-note">{t('A new window will open to finish signing in.')}</p>;
      const choose = occupied
        ? <div className="si-ways si-ways-buttons"><button type="button" className="btn primary si-way" data-account data-provider="" onClick={() => startAccount('')}>{t`Continue as ${auth.occupied}`}</button><button type="button" className="si-link si-center" data-switch-to onClick={() => set({ switching: true, error: '' })}>{t('Use a different account')}</button></div>
        : <div className="si-ways si-ways-buttons" role="group" aria-label={t('Ways to sign in')}>{way('google', ICON.google, t`${''} Continue with Google`.trim())}{way('github', ICON.github, t`${''} Continue with GitHub`.trim())}{way('', ICON.mail, t`${''} Continue with email`.trim(), true)}</div>;
      const waitLabel = s.provider === 'google' ? t('Waiting for Google…') : s.provider === 'github' ? t('Waiting for GitHub…') : t('Waiting for the email window…');
      body = <><h2 className="si-title">{t('Sign in to your desk')}</h2>{note}
        {waiting ? <><p className="si-wait" role="status"><span className="si-wait-dot" aria-hidden="true" />{waitLabel}</p>
          <button type="button" className="si-link si-center" data-reopen onClick={() => { if (s.authUrl) window.open(s.authUrl, '_blank', 'noopener'); }}>{t('Window did not open? Try again')}</button></> : choose}
        {waiting ? <button type="button" className="si-link si-center" data-cancel onClick={forget}>{t('Cancel')}</button> : null}
        <ErrorLine />
        {occupied || waiting ? null : <p className="si-foot">{t('A Rex Desk account is free and keeps your desk, agents and chats. These buttons also make yours.')}</p>}</>;
    } else {
      const steps: Record<string, { title: string; note: string; fields: React.ReactNode; submit: string }> = {
        here: { title: t('Enter your password'), note: t('It opens Rex Desk on this computer.'), fields: <><Secret label={t('Password')} focus /><Stay /></>, submit: t('Open my desk') },
        claim: { title: t('Make this computer’s desk yours'), note: t('This computer has a desk from before Rex Desk accounts. Create a password (8 or more letters or numbers) to lock it with your account. You become the owner of this computer.'), fields: <><input type="hidden" name="claimId" value={unclaimed?.id || ''} /><Secret label={t('New password')} complete="new-password" focus /><Secret label={t('Type it again')} name="repeat" complete="new-password" /><Stay /></>, submit: t('Claim and open') },
        backup: { title: t('Your backup is here'), note: t('Rex Desk found your cloud backup. Enter its password and your agents, chats, pictures and settings come back.'), fields: <><input type="hidden" name="account" value="1" /><Secret label={t('Password')} focus /><Stay /></>, submit: t('Bring back my desk') },
        new: { title: t('Create a password'), note: t`This password opens Rex Desk on this computer and keeps your agents' keys safe. If you forget it, Rex Desk cannot get it back.${known.length ? ' Your desk stays apart from the other accounts on this computer.' : ''}`, fields: <><Secret label={t('Password')} complete="new-password" focus /><Secret label={t('Type it again')} name="repeat" complete="new-password" /><Stay /></>, submit: t('Set up my desk') },
      };
      const step = steps[account.workspace] || steps.new, mode = account.workspace === 'backup' ? 'cloud' : account.workspace === 'new' ? 'create' : 'signin';
      const initial = (account.name || account.email || '?')[0].toUpperCase();
      body = <><div className="si-who"><span className="si-avatar">{account.image ? <img src={account.image} alt="" referrerPolicy="no-referrer" /> : initial}</span><span><b>{account.name || account.email}</b><small>{account.name ? account.email : t('Rex Desk account')}</small></span><button type="button" className="si-link" data-switch onClick={forget}>{t('Not you?')}</button></div>
        <h2 className="si-title">{step.title}</h2><p className="si-note">{step.note}</p>
        <form id="si-form" data-mode={mode} onSubmit={submit} key={mode}>{step.fields}<Submit label={step.submit} /><ErrorLine /></form></>;
    }
    card = <section className="si-card" aria-labelledby="si-brand">{head('si-brand')}{body}</section>;
  } else {
    const tab = s.tab || (unclaimed || known.length ? 'signin' : 'create');
    const tabs: [string, string][] = [['signin', t('Sign in')], ['create', t('New account')], ['cloud', t('From backup')]];
    const emailFirst = !s.email && !(tab === 'signin' && known.length === 1);
    const forms: Record<string, React.ReactNode> = {
      signin: <>
        {unclaimed ? <><p className="si-note warn">{t('This computer has a desk from before accounts. Sign in with your email and a new password (8 or more letters or numbers) to make it yours. The first person to do this becomes the owner of this computer.')}</p><input type="hidden" name="claimId" value={unclaimed.id} /></> : null}
        {known.length ? <div className="si-known">{known.map((item: any) => <button type="button" key={item.email} className="si-account" data-email={item.email} onClick={() => set({ email: item.email })}><span className="si-avatar">{item.email[0].toUpperCase()}</span><span><b>{item.email}</b><small>{item.role === 'superadmin' ? t('Owner') : t('Member')}</small></span></button>)}</div> : null}
        <Email key={`e-${s.email}`} value={s.email || (known.length === 1 ? known[0].email : '')} focus={emailFirst} /><Secret label={t('Password')} focus={!emailFirst} /><Stay /><Submit label={t('Sign in')} /></>,
      create: <><Email value={s.email} focus /><Secret label={t('Password')} complete="new-password" /><Secret label={t('Type it again')} name="repeat" complete="new-password" /><Stay /><p className="si-note">{t('If you forget your password, Rex Desk cannot get it back.')}</p><Submit label={t('Create account')} /></>,
      cloud: <><p className="si-note">{t("Open your account from its cloud backup (Settings, Backup and updates): after a reinstall, after this computer's data was cleared, or on a new computer. Your agents, chats, pictures and settings come back.")}</p>
        {s.account === 'found' ? <><p className="si-note"><b>{t('Found the backup of your Rex Desk account.')}</b> {t('Now enter the email and password you used for it.')}</p><input type="hidden" name="account" value="1" /></>
          : <button type="button" className="btn primary si-submit" data-account disabled={Boolean(s.account)} onClick={event => startAccount('', event.currentTarget.form)}>{s.account ? t('Waiting for you to sign in in the browser…') : t('Sign in with Rex Desk to find my backup')}</button>}
        <Email key={`c-${s.email}`} value={s.email} focus={emailFirst} /><Secret label={t('Password')} focus={!emailFirst} /><Stay /><Submit label={t('Open my account')} /></>,
    };
    card = <section className="si-card" aria-labelledby="si-title">{head('si-title')}
      {auth.occupied ? <p className="si-note warn">{t`${auth.occupied} is signed in on this computer. Signing in to another account closes that desk and stops its working agents.`}</p> : null}
      <div className="si-tabs" role="tablist">{tabs.map(([key, label]) => <button type="button" role="tab" key={key} aria-selected={key === tab} className={key === tab ? 'on' : ''} data-tab={key} onClick={() => set({ tab: key, error: '' })}>{label}</button>)}</div>
      <form id="si-form" data-mode={tab} key={tab} onSubmit={submit}>{forms[tab]}<ErrorLine /></form></section>;
  }
  return <><WinBar bare /><main data-feature="signin" className="signin" id="signin">{card}</main></>;
}

// The offline desk choice: the app's own picker (never a native select), its value sent as the form's email.
function OfflineDesk({ known }: { known: any[] }) {
  const [email, setEmail] = useState(known[0]?.email || '');
  return <label className="st-field"><span>{t('Desk')}</span><Picker label={t('Desk')} value={email} items={known.map(item => ({ value: item.email, label: item.email }))} onChange={setEmail} /><input type="hidden" name="email" value={email} /></label>;
}
