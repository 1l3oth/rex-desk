import { useEffect, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { OverlayHost } from '../components/overlay';
import { Frame, Room } from '../features/signin/frame';
import { LocalSignIn } from '../features/signin/local';
import { SignInScreen } from '../features/signin/screens';
import { post, type No } from '../features/signin/calls';
import type { Door } from '../features/signin/steps';
import { useSignIn, type Auth } from '../features/signin/use-signin';
import { t } from '../lib/i18n';
import { forgetDesk } from '../lib/last-desk';
import { WinBar } from './__root';

export const Route = createFileRoute('/signin')({ component: SignIn });

const lastNote = () => { try { const left = sessionStorage.getItem('rex-signout-note') || ''; sessionStorage.removeItem('rex-signout-note'); return left; } catch { return ''; } };

function SignIn() {
  const [auth, setAuth] = useState<(Auth & { current?: unknown }) | null>(null), [down, setDown] = useState(''), [note] = useState(lastNote);
  useEffect(() => {
    void fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()).then(async found => {
      if (found.current && !found.join) return location.replace('/');
      void forgetDesk();
      // A second step or the 3 days that were waiting when the app closed.
      let unreached = ''; const door = found.half && !found.account ? await post<Door>('door/state').catch(error => { unreached = navigator.onLine ? (error as No).reason : ''; return null; }) : null;
      setAuth({ ...found, unreached, ...(door?.state === 'in' ? { account: door } : { door }) });
    }).catch(error => setDown((error as Error).message));
  }, []);
  return <><WinBar bare /><Room>{auth ? auth.requireAccount || auth.waiting ? <AccountSignIn auth={auth} note={note} /> : <LocalSignIn auth={auth} note={note} /> : down ? <Frame title={t('Rex Desk is not answering')} text={down} /> : <Frame text={t('Loading…')} />}</Room><OverlayHost /></>;
}
function AccountSignIn({ auth, note }: { auth: Auth; note: string }) { return <SignInScreen {...useSignIn(auth, note)} />; }
