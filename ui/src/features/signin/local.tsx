import { useRef, useState, type FormEvent } from 'react';
import { t } from '../../lib/i18n';
import { post, waitForBrowser } from './calls';
import { Frame } from './frame';
import { Act, Bad, Button, Field, NewPassword, Rows, Small, Stay } from './parts';
import { useRoom } from './room';
import type { Auth } from './use-signin';

type Tab = 'signin' | 'create' | 'cloud';
const CALLS = { signin: 'login', create: 'create', cloud: 'cloud' };

// A checkout or a test server, where a desk opens with an email and a password and needs no Rex Desk account.
export function LocalSignIn({ auth, note }: { auth: Auth; note: string }) {
  const known = (auth.workspaces || []).filter(item => item.claimed), unclaimed = (auth.workspaces || []).find(item => !item.claimed)?.id || '';
  const [tab, setTab] = useState<Tab>(known.length || unclaimed ? 'signin' : 'create'), [email, setEmail] = useState(known.length === 1 ? known[0].email : ''), [backup, setBackup] = useState<'' | 'waiting' | 'found'>('');
  const { walkIn } = useRoom(), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), form = useRef<HTMLFormElement>(null);
  const typed = () => String(new FormData(form.current || undefined).get('email') || '');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
    if (data.repeat !== undefined && data.passphrase !== data.repeat) return setBad(t('The two passwords are not the same.'));
    if (tab === 'cloud' && backup !== 'found') return setBad(t('Sign in with Rex Desk first to find your backup.'));
    setBusy(true); setBad('');
    try { await post(CALLS[tab], { ...data, staySignedIn: data.staySignedIn === 'on' }); walkIn(); location.href = '/'; } catch (error) { setBad((error as Error).message); setBusy(false); }
  };
  const find = async () => {
    setBackup('waiting'); setBad('');
    try { const { url } = await post<{ url: string }>('account-start'); window.open(url, '_blank', 'noopener'); const found = await waitForBrowser<{ email?: string }>(() => true); setBackup('found'); setEmail(typed() || found?.email || ''); } catch (error) { setBackup(''); setBad((error as Error).message); }
  };
  const tabs: [Tab, string][] = [['signin', t('Sign in')], ['create', t('New account')], ['cloud', t('From backup')]], go = { signin: t('Sign in'), create: t('Create account'), cloud: t('Open my account') }[tab];
  const old = tab === 'signin' && unclaimed, fresh = tab === 'create' || old;
  return (
    <Frame title={t('Sign in to your desk')} note={note || (auth.occupied ? t`${auth.occupied} is signed in on this computer. Signing in to another account closes that desk and stops its working agents.` : '')}>
      <div className="signin-tabs" role="tablist">{tabs.map(([key, label]) => <button type="button" role="tab" key={key} aria-selected={key === tab} className="signin-tab" data-tab={key} onClick={() => { setEmail(typed()); setTab(key); setBad(''); }}>{label}</button>)}</div>
      {old ? <Small>{t('This computer has a desk from before accounts. Sign in with your email and a new password (8 or more letters or numbers) to make it yours. The first person to do this becomes the owner of this computer.')}</Small> : null}
      {tab === 'signin' && known.length > 1 ? <Rows rows={known.map(item => ({ id: `desk-${item.email}`, line: 'computer', title: item.email, text: t('A desk on this computer'), onClick: () => setEmail(item.email) }))} /> : null}
      <form ref={form} id="si-form" data-mode={tab} key={`${tab} ${email}`} onSubmit={submit}>
        {tab === 'cloud' ? <><Act><Button id="find" onClick={() => void find()} disabled={Boolean(backup)}>{backup === 'found' ? t('Found the backup of your Rex Desk account.') : backup ? t('Waiting for you to sign in in the browser…') : t('Sign in with Rex Desk to find my backup')}</Button></Act><input type="hidden" name="account" value="1" /></> : null}
        {old ? <input type="hidden" name="claimId" value={unclaimed} /> : null}
        <Field label={t('Email')} name="email" type="email" value={email} complete="username" focus={!email} />
        {fresh ? <NewPassword focus={Boolean(email)} /> : <Field label={t('Password')} name="passphrase" type="password" complete="current-password" focus={Boolean(email)} />}
        <Bad text={bad} /><Stay /><Act><Button disabled={busy}>{busy ? t('Signing in…') : go}</Button></Act>
      </form>
    </Frame>
  );
}
