import { useEffect, useRef, useState } from 'react';
import { Outlet, createRootRouteWithContext, useRouterState } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { useIsRestoring } from '@tanstack/react-query';
import type { IconName } from '../components/icons';
import { ErrorView, NotFound, PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { Rail } from '../classic/rail';
import { usePaneKeys } from '../classic/panes';
import { TourGate } from '../classic/tour';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Shell,
  errorComponent: ({ error, reset }) => <Shell><ErrorView error={error} reset={reset} /></Shell>,
  notFoundComponent: NotFound,
  pendingComponent: () => <PageSkeleton />,
});

// The sections of the app. A section not ported yet opens its page in the classic look.
export const SECTIONS: { to: string; icon: IconName; label: () => string; short?: () => string; phone?: boolean; inList?: boolean }[] = [
  { to: '/', icon: 'desk', label: () => t('Desk'), phone: true },
  { to: '/chat', icon: 'chat', label: () => t('Chats') },
  { to: '/agents', icon: 'agents', label: () => t('Agents'), inList: true },
  { to: '/tasks', icon: 'tasks', label: () => t('Tasks'), phone: true },
  { to: '/rooms', icon: 'rooms', label: () => t('Group chats'), inList: true },
  { to: '/market', icon: 'market', label: () => t('Market') },
  { to: '/files', icon: 'files', label: () => t('Files') },
  { to: '/settings', icon: 'settings', label: () => t('Settings'), phone: true },
];

function Shell({ children }: { children?: React.ReactNode }) {
  const path = useRouterState({ select: state => state.location.pathname });
  // Pages for someone not signed in yet stand alone: no sidebar, and nothing that asks for the desk.
  if (path === '/signin') return <>{children ?? <Outlet />}</>;
  return <SignedIn path={path}>{children}</SignedIn>;
}

// The classic look's frame (public/chat.js): the list on the left and the stage on the right, same markup and classes,
// so the classic styles draw it exactly as before. In the desktop app the classic window bar sits on top.
// On a phone the list fills the screen when the app opens with no chat in the address, like the classic page;
// opening any chat hides it again.
const startsOnList = () => matchMedia('(max-width:760px)').matches && !/^#\/(chat\/|[a-z])/.test(location.hash.replace(/^#\/chat$/, ''));
function SignedIn({ children, path }: { path: string; children?: React.ReactNode }) {
  const toast = useUi(state => state.toast);
  usePaneKeys();
  const [listFirst] = useState(startsOnList);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } document.querySelector('.chat-shell')?.classList.remove('show-rail'); }, [path]);
  return (
    <>
      <WinBar />
      <div className={`chat-shell${listFirst ? ' show-rail' : ''}`}>
        <aside className="rail" id="rail"><Rail /></aside>
        <main className="stage" id="stage">{children ?? <Outlet />}</main>
      </div>
      <Offline />
      <TourGate />
      <div id="toast" role="status" aria-live="polite" className={toast ? `on${toast.bad ? ' bad' : ''}` : ''}>{toast?.text || ''}</div>
    </>
  );
}

// Inside the desktop app the window has no frame of its own: the top bar moves it, and on Windows it carries the window buttons.
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';
const askWindow = (action: string) => { window.open(`https://rexdesk.window/${action}`, '_blank'); };
if (shell()) document.documentElement.classList.add(`shell-${shell()}`);
function dragWindow(event: React.MouseEvent) {
  if (!shell() || event.button !== 0 || event.detail !== 1 || (event.target as Element).closest('button, a, input, [data-solid-box]')) return;
  askWindow('drag');
}
function WinBar() {
  const kind = (document.documentElement.classList.contains('embed') ? '' : shell());
  if (kind !== 'windows' && kind !== 'macos') return null;
  document.documentElement.classList.add('has-win-bar', `shell-${kind}`);
  return (
    <div className={`win-bar ${kind}`} role="toolbar" aria-label={t('Window')} onMouseDown={dragWindow} onDoubleClick={event => { if (!(event.target as Element).closest('button')) askWindow('maximize'); }}>
      <span className="win-brand"><img src="/favicon.svg" alt="" width="20" height="20" /><b>{t('Rex Desk')}</b></span><span className="win-fill" />
      {kind === 'windows' ? <>
        <button type="button" className="win-btn" onClick={() => askWindow('minimize')} aria-label={t('Minimize')} title={t('Minimize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6.5h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg></button>
        <button type="button" className="win-btn" onClick={() => askWindow('maximize')} aria-label={t('Maximize or restore')} title={t('Maximize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg></button>
        <button type="button" className="win-btn close" onClick={() => askWindow('close')} aria-label={t('Close')} title={t('Close (Rex Desk keeps running in the tray)')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg></button>
      </> : null}
    </div>
  );
}

export const presence = (state?: string) => ({ replying: 'busy', busy: 'busy', waiting: 'waiting', offline: 'off' } as Record<string, string>)[state || ''] || '';

// When the computer stops answering, the last desk stays on screen with a quiet line, never a blank page.
function Offline() {
  const { isError, data } = useSnapshot();
  const restoring = useIsRestoring();
  if (restoring || !isError || !data) return null;
  return <p className="offline" role="status">{t('Cannot reach your computer. Showing the last desk and trying again.')}</p>;
}
