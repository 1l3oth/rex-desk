import { ProfilePopHost } from '../features/agents/pop-host';
import { cardState, updateDeferred, updateShow, watchCard } from '../lib/update';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Outlet, createRootRouteWithContext, useRouterState } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { useIsRestoring } from '@tanstack/react-query';
import type { IconName } from '../components/icons';
import { ErrorView, NotFound, PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { workingCount } from '../lib/clones';
import { useSnapshot } from '../lib/query';
import { lookWhenFront } from '../lib/signing';
import { bootMarkup } from '../lib/boot';
import { useUi } from '../lib/ui-store';
import { useTaskUi } from '../lib/task-store';
import '../lib/downloads';
import { ListEdge } from '../classic/edge';
import { Rail } from '../classic/rail';
import { usePaneKeys, usePanes } from '../classic/panes';
import { LeadButtons } from '../classic/stage';
import { useKeyboard } from '../lib/keyboard';
import { WelcomeGate } from '../features/welcome/gate';
import { StarCard } from '../components/star';
import { OverlayHost } from '../components/overlay';
import { ShareHost } from '../features/share/window';
import { Palette } from '../components/palette';
import { KeysHelp } from '../components/keys-help';
import { TerminalWindow } from '../components/terminal/window';
import { terminalsHere } from '../lib/terminals';
import { Study, StudyWindow, studyWindowHere } from '../components/study';
import { SyncNote, UpdateCard } from '../components/update';
import { NoticesHost, openNote, toggleNotices } from '../components/notices';
import { askWhenBack } from '../features/news/data';
import { NewsHost } from '../features/news/host';
import { NewsLine } from '../features/news/line';
import { NewsDot } from '../features/news/list';
import { PhoneDoor } from '../components/phone-door';
import { TopPin } from '../components/chat/head';
import { AwayWords, BarNotes, InNoteSlot, NoteBar, NoteSlot, noteTab } from '../components/desk-note';
import { SolidSlider } from '../components/solid-slider';
import { bringBack, chatKey, chatName, detach, detachedHere, homePath, leavesChat, mainRunOf, openInMain, seeThroughWorks, solidKey, useDetached } from '../lib/detach';
import { dragOnMove } from '../lib/drag';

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
  // Learn Rex Desk in a window of its own: only the courses, no list or chat.
  if (studyWindowHere) return <StudyWindow />;
  return <FirstDesk><SignedIn path={path}>{children}</SignedIn></FirstDesk>;
}

const LockFirst = lazy(() => import('../features/settings/lock-first'));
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
// opening any chat hides it again. A chat in its own window never starts on the list: it has no list to show.
const startsOnList = () => !detachedHere && matchMedia('(max-width:760px)').matches && !/^#\/(chat\/|[a-z])/.test(location.hash.replace(/^#\/chat$/, ''));
function SignedIn({ children, path }: { path: string; children?: React.ReactNode }) {
  const toast = useUi(state => state.toast);
  usePaneKeys();
  const { data: snap } = useSnapshot();
  const detached = useDetached(), chat = chatKey(path, mainRunOf(snap));
  useKeyboard(path, chat);
  useEffect(lookWhenFront, []);
  useEffect(askWhenBack, []);
  const [listFirst] = useState(startsOnList);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } document.querySelector('.chat-shell')?.classList.remove('show-rail'); }, [path]);
  // The address changes first and the page on screen follows once the next one has loaded: until then a chat with its own window must not show its message box here.
  const shown = useRouterState({ select: state => state.matches.at(-1)?.pathname || state.location.pathname });
  const away = detachedHere ? '' : [chat, chatKey(shown, mainRunOf(snap))].find(key => key && detached.has(key)) || '';
  // Anything that still navigates this chat window away (a key, the palette, code) goes to the main window, and this one stays on its chat.
  useEffect(() => {
    if (!leavesChat(path)) return;
    const ask = useTaskUi.getState();
    openInMain(path === '/inbox' && ask.nyOpen && ask.picked ? `${path}?id=${encodeURIComponent(ask.picked)}` : path); location.replace(`#${homePath}`);
  }, [path]);
  return (
    <>
      {detachedHere ? <DetachedFrame chat={chat} /> : <><WinBar /><RailEdge /></>}
      {winBarKind() ? null : <NoteBar />}
      <div className={`chat-shell${listFirst ? ' show-rail' : ''}`}>
        {detachedHere ? null : <aside data-feature="rail" data-spot="list" className="rail" id="rail"><Rail /></aside>}
        {detachedHere ? null : <ListEdge />}
        <NewsLine read={openNote} />
        <main className="stage" id="stage">{away ? <DetachedNote chat={away} name={chatName(snap, away)} /> : children ?? <Outlet />}</main>
      </div>
      <ProfilePopHost />
      <Offline />
      {snap?.lockFirst ? <Suspense fallback={null}><LockFirst /></Suspense> : null}
      <WelcomeGate />
      {document.documentElement.classList.contains('embed') ? null : <StarCard />}
      <OverlayHost />
      <Palette />
      <KeysHelp />
      {terminalsHere() && !detachedHere && !document.documentElement.classList.contains('embed') ? <TerminalWindow path={path} /> : null}
      <Study />
      <UpdateCard />
      {winBarKind() ? null : <SyncNote />}
      <NoticesHost />
      <ShareHost />
      <NewsHost />
      {document.documentElement.classList.contains('embed') ? null : <PhoneDoor />}
      <div id="toast" role="status" aria-live="polite" className={toast ? `on${toast.bad ? ' bad' : ''}${toast.action ? ' has-action' : ''}` : ''}><span>{toast?.text || ''}</span>{toast?.action ? <button type="button" className="toast-act" onClick={() => { const run = toast.action!.run; useUi.setState({ toast: null }); run(); }}>{toast.action.label}</button> : null}</div>
    </>
  );
}

// Inside the desktop app the window has no frame of its own: the top bar moves it, and on Windows it carries the window buttons.
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';
const askWindow = (action: string) => { window.open(`https://rexdesk.window/${action}`, '_blank'); };
if (shell()) document.documentElement.classList.add(`shell-${shell()}`);
function dragWindow(event: React.MouseEvent) {
  if (!shell() || (event.target as Element).closest('button, a, input, [data-solid-box]')) return;
  dragOnMove(event);
}
const winBarKind = () => { const kind = document.documentElement.classList.contains('embed') ? '' : shell(); return kind === 'windows' || kind === 'macos' ? kind : ''; };
// The middle of the window bar: a slot of its own for the Needs you pill and the cloud sync note, so neither covers a button, then a waiting update and the bell.
function WinMiddle() {
  const { data: snap } = useSnapshot();
  const slot = useRef<HTMLSpanElement>(null);
  // The pill is drawn outside React (classic/island.tsx); whichever comes first, it lands in this slot and goes back to the page when the bar goes.
  useLayoutEffect(() => {
    const box = slot.current, dock = document.querySelector('.island-dock');
    if (box && dock) box.append(dock);
    return () => { if (dock && dock.parentNode === box) document.body.append(dock); };
  }, []);
  const unread = snap?.notices?.unread || 0, update = (snap as any)?.update; // eslint-disable-line @typescript-eslint/no-explicit-any
  useSyncExternalStore(watchCard, cardState);
  const deferred = updateDeferred(update);
  const working = workingCount(snap);
  return <>
    <span className="win-slot" ref={slot}><SyncNote /></span><span className="win-fill" />
    <button type="button" className="win-update" onClick={updateShow} hidden={!deferred} title={deferred ? t`Rex Desk ${deferred} is ${update?.ready ? 'ready to install' : 'downloading'}` : ''}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg><span>{t('Update')}</span></button>
    <button type="button" className="win-working" hidden={!working} aria-haspopup="menu" aria-expanded="false" title={t('Agents working right now')}><i /><span>{t`${working} working`}</span></button>
    <button type="button" className="win-bell tile" data-action="nt-panel" onClick={toggleNotices} aria-label={t('Notifications')} title={t('Notifications')}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg><b hidden={!unread}>{unread > 99 ? '99+' : unread}</b>{unread ? null : <NewsDot />}</button>
  </>;
}
// bare: the sign-in page's bar, with no desk to read (the classic win-bar.js default middle).
export function WinBar({ bare = false }: { bare?: boolean }) {
  const kind = winBarKind();
  if (!kind) return null;
  document.documentElement.classList.add('has-win-bar', `shell-${kind}`);
  return (
    <div className={`win-bar ${kind}`} role="toolbar" aria-label={t('Window')} onMouseDown={dragWindow} onDoubleClick={event => { if (!(event.target as Element).closest('button')) askWindow('maximize'); }}>
      <span className="win-brand"><img src="/favicon.svg" alt="" width="20" height="20" /><b className="win-name">{t('Rex Desk')}</b></span>{bare ? <div className="win-notes"><NoteSlot /></div> : <BarNotes />}<span className="win-fill" />
      {bare ? null : <><WinMiddle /><TopPin className="win-btn" /></>}
      {kind === 'windows' ? <>
        <SolidSlider compact />
        <button type="button" className="win-btn" onClick={() => askWindow('minimize')} aria-label={t('Minimize')} title={t('Minimize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6.5h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg></button>
        <button type="button" className="win-btn" onClick={() => askWindow('maximize')} aria-label={t('Maximize or restore')} title={t('Maximize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg></button>
        <button type="button" className="win-btn close" onClick={() => askWindow('close')} aria-label={t('Close')} title={t('Close (Rex Desk keeps running in the tray)')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg></button>
      </> : null}
    </div>
  );
}

// The main window's place for a chat that has a window of its own: one chat shows in one window at a time.
// It keeps the head's list buttons, so the list stays reachable at any width (a narrow window shows only this page).
function DetachedNote({ chat, name }: { chat: string; name: string }) {
  return (
    <div className="stage-main dt-page"><div className="dt-lead"><LeadButtons /></div><div className="dt-note" role="status">
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="3" width="13" height="13" rx="2.5" /><path d="M16 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h3" /></svg>
      <h2>{t`${name} is open in its own window`}</h2>
      <p className="muted">{t('Close that window to bring the chat back here.')}</p>
      <div className="dt-row"><button type="button" className="btn primary" onClick={() => detach(chat)}>{t('Show its window')}</button><button type="button" className="btn" onClick={() => bringBack(chat)}>{t('Bring it back here')}</button></div>
    </div></div>
  );
}

// A chat in its own window has no title bar: the chat's floating head moves the window and holds its menu (chat/head.tsx).
// This keeps the window's name, its see-through keys, and the dimmed edge behind a side panel that slides over as a sheet.
function DetachedFrame({ chat }: { chat: string }) {
  const { data: snap } = useSnapshot();
  const name = chat ? chatName(snap, chat) : t('Rex Desk'), kind = shell(), mac = kind === 'macos';
  const side = usePanes(state => state.side), toggle = usePanes(state => state.toggle);
  useEffect(() => { document.title = `${name} - ${t('Rex Desk')}`; }, [name]);
  useEffect(() => {
    if (!seeThroughWorks()) return;
    const onKey = (event: KeyboardEvent) => { if (solidKey(event, mac)) event.preventDefault(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mac]);
  document.documentElement.classList.add('detached', `shell-${kind || 'web'}`);
  return side ? <div className="dt-scrim" onClick={() => toggle('side')} aria-hidden="true" /> : null;
}

// The list's way back when it is hidden: a thin edge on the left (opens it on hover), and on a phone a swipe in from the left edge.
function RailEdge() {
  const rail = usePanes(state => state.rail), toggle = usePanes(state => state.toggle);
  useEffect(() => {
    let x = -1, y = 0;
    const start = (event: TouchEvent) => { const touch = event.touches[0]; x = touch.clientX < 24 ? touch.clientX : -1; y = touch.clientY; };
    const end = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (x >= 0 && touch.clientX - x > 60 && Math.abs(touch.clientY - y) < 50) document.querySelector('.chat-shell')?.classList.add('show-rail');
      x = -1;
    };
    window.addEventListener('touchstart', start, { passive: true }); window.addEventListener('touchend', end, { passive: true });
    return () => { window.removeEventListener('touchstart', start); window.removeEventListener('touchend', end); };
  }, []);
  // A short rest on the edge opens it, so a mouse on its way to another screen does not.
  const rest = useRef(0);
  useEffect(() => () => clearTimeout(rest.current), []);
  if (rail) return null;
  return <button type="button" className="rail-edge" onPointerEnter={event => { if (event.pointerType === 'mouse') rest.current = window.setTimeout(() => toggle('rail'), 180); }} onPointerLeave={() => clearTimeout(rest.current)} onClick={() => { clearTimeout(rest.current); toggle('rail'); }} aria-label={t('Show the list')} title={t('Show the list (Ctrl+B)')} />;
}

export const presence = (state?: string) => ({ replying: 'busy', busy: 'busy', waiting: 'waiting', offline: 'off' } as Record<string, string>)[state || ''] || '';

// When the computer stops answering, the last desk stays on screen with a quiet line, never a blank page.
// The line comes only after the quiet tries of stateQuery fail (about 11 s), and the desk is asked again every 3 s until it answers.
function Offline() {
  const { isError, data, refetch, errorUpdatedAt } = useSnapshot();
  const restoring = useIsRestoring();
  useEffect(() => {
    if (!isError) return;
    const timer = setTimeout(() => void refetch(), 3000);
    return () => clearTimeout(timer);
  }, [isError, errorUpdatedAt, refetch]);
  if (restoring || !data || !(isError || data.kept)) return null;
  const full = t('Cannot reach your computer. Showing the last desk and trying again.');
  return <InNoteSlot><div data-feature="phone-offline" className="offline" role="status" tabIndex={noteTab()} title={full}><AwayWords full={full} /></div></InNoteSlot>;
}
