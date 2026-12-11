import { ProfilePopHost } from '../features/agents/pop-host';
import { cardState, updateDeferred, updateShow, watchCard } from '../lib/update';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Outlet, createRootRouteWithContext, useRouterState } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { useIsRestoring } from '@tanstack/react-query';
import type { IconName } from '../components/icons';
import { ErrorView, NotFound, PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { bootMarkup } from '../lib/boot';
import { useUi } from '../lib/ui-store';
import { Rail } from '../classic/rail';
import { usePaneKeys } from '../classic/panes';
import { useKeyboard } from '../lib/keyboard';
import { TourGate } from '../classic/tour';
import { StarCard } from '../components/star';
import { OverlayHost } from '../components/overlay';
import { Palette } from '../components/palette';
import { KeysHelp } from '../components/keys-help';
import { SyncNote, UpdateCard } from '../components/update';
import { NoticesHost, toggleNotices } from '../components/notices';
import { SolidSlider } from '../components/solid-slider';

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
  return <FirstDesk><SignedIn path={path}>{children}</SignedIn></FirstDesk>;
}

// Until the desk answers once (a slow start after an update can take a while), the start screen stays: never an empty desk or an error.
function FirstDesk({ children }: { children: React.ReactNode }) {
  const { data, isError, refetch } = useSnapshot();
  useEffect(() => {
    if (data || !isError) return;
    const timer = setTimeout(() => void refetch(), 2000);
    return () => clearTimeout(timer);
  }, [data, isError, refetch]);
  if (data) return <>{children}</>;
  // data-started: boot-watch.js keeps its stage line updated here and does not call the page broken.
  return <><WinBar bare /><div className="boot" data-started="1" aria-busy="true" dangerouslySetInnerHTML={{ __html: bootMarkup || '<i class="boot-bar"></i>' }} /></>;
}

// The classic look's frame (public/chat.js): the list on the left and the stage on the right, same markup and classes,
// so the classic styles draw it exactly as before. In the desktop app the classic window bar sits on top.
// On a phone the list fills the screen when the app opens with no chat in the address, like the classic page;
// opening any chat hides it again.
const startsOnList = () => matchMedia('(max-width:760px)').matches && !/^#\/(chat\/|[a-z])/.test(location.hash.replace(/^#\/chat$/, ''));
function SignedIn({ children, path }: { path: string; children?: React.ReactNode }) {
  const toast = useUi(state => state.toast);
  usePaneKeys();
  useKeyboard(path);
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
      <ProfilePopHost />
      <Offline />
      <TourGate />
      {document.documentElement.classList.contains('embed') ? null : <StarCard />}
      <OverlayHost />
      <Palette />
      <KeysHelp />
      <UpdateCard />
      <SyncNote />
      <NoticesHost />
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
// The middle of the window bar, as in the classic app (public/chat-glass.js): search (Ctrl K), a waiting update, and the bell.
function WinMiddle({ mac }: { mac: boolean }) {
  const { data: snap } = useSnapshot();
  const key = mac ? '⌘ K' : t('Ctrl K'), unread = snap?.notices?.unread || 0, update = (snap as any)?.update; // eslint-disable-line @typescript-eslint/no-explicit-any
  useSyncExternalStore(watchCard, cardState);
  const deferred = updateDeferred(update);
  const working = (snap?.specialists || []).filter(agent => ['busy', 'replying'].includes(agent.status?.state || '')).length + ((snap?.runs || []).some(run => run.role === 'coordinator' && run.main && ['starting', 'running', 'queued', 'verifying'].includes(run.state)) ? 1 : 0);
  return <>
    <button type="button" className="win-search" data-palette-open title={t`Search or jump to anything (${key})`}><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><span>{t('Search or jump to a chat, agent or task')}</span><kbd>{key}</kbd></button><span className="win-fill" />
    <button type="button" className="win-update" onClick={updateShow} hidden={!deferred} title={deferred ? t`Rex Desk ${deferred} is ${update?.ready ? 'ready to install' : 'downloading'}` : ''}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg><span>{t('Update')}</span></button>
    <button type="button" className="win-working" hidden={!working} aria-haspopup="menu" aria-expanded="false" title={t('Agents working right now')}><i /><span>{t`${working} working`}</span></button>
    <button type="button" className="win-bell tile" data-action="nt-panel" onClick={toggleNotices} aria-label={t('Notifications')} title={t('Notifications')}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg><b hidden={!unread}>{unread > 99 ? '99+' : unread}</b></button>
  </>;
}
// bare: the sign-in page's bar, with no desk to read (the classic win-bar.js default middle).
export function WinBar({ bare = false }: { bare?: boolean }) {
  const kind = (document.documentElement.classList.contains('embed') ? '' : shell());
  if (kind !== 'windows' && kind !== 'macos') return null;
  document.documentElement.classList.add('has-win-bar', `shell-${kind}`);
  return (
    <div className={`win-bar ${kind}`} role="toolbar" aria-label={t('Window')} onMouseDown={dragWindow} onDoubleClick={event => { if (!(event.target as Element).closest('button')) askWindow('maximize'); }}>
      <span className="win-brand"><img src="/favicon.svg" alt="" width="20" height="20" /><b>{t('Rex Desk')}</b></span><span className="win-fill" />
      {bare ? null : <WinMiddle mac={kind === 'macos'} />}
      {kind === 'windows' ? <>
        <SolidSlider compact />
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
