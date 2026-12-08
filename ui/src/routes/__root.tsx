import { Link, Outlet, createRootRouteWithContext, useRouterState } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { useIsRestoring } from '@tanstack/react-query';
import { Icon, Mark, type IconName } from '../components/icons';
import { Avatar, ErrorView, NotFound, PageSkeleton } from '../components/views';
import { t, language, setLanguage } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { agentLink } from '../lib/links';
import { QuickSwitch, openSwitch, useSwitchKey } from '../components/switch';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Shell,
  errorComponent: ({ error, reset }) => <Shell><ErrorView error={error} reset={reset} /></Shell>,
  notFoundComponent: NotFound,
  pendingComponent: () => <PageSkeleton />,
});

// The sections of the app. A section not ported yet opens its page in the classic look.
export const SECTIONS: { to: string; icon: IconName; label: () => string; phone?: boolean }[] = [
  { to: '/', icon: 'desk', label: () => t('Desk'), phone: true },
  { to: '/chat', icon: 'chat', label: () => t('Chat'), phone: true },
  { to: '/agents', icon: 'agents', label: () => t('Agents') },
  { to: '/tasks', icon: 'tasks', label: () => t('Tasks'), phone: true },
  { to: '/rooms', icon: 'rooms', label: () => t('Group chats'), phone: true },
  { to: '/market', icon: 'market', label: () => t('Market') },
  { to: '/files', icon: 'files', label: () => t('Files') },
  { to: '/settings', icon: 'settings', label: () => t('Settings'), phone: true },
];

function titleFor(path: string) {
  const match = SECTIONS.filter(item => item.to === '/' ? path === '/' : path.startsWith(item.to)).at(-1);
  return match ? match.label() : t('Rex Desk');
}

function Shell({ children }: { children?: React.ReactNode }) {
  const path = useRouterState({ select: state => state.location.pathname });
  // Pages for someone not signed in yet stand alone: no sidebar, and nothing that asks for the desk.
  if (path === '/signin') return <>{children ?? <Outlet />}</>;
  return <SignedIn path={path}>{children}</SignedIn>;
}

function SignedIn({ path, children }: { path: string; children?: React.ReactNode }) {
  const { theme, setTheme, toast } = useUi();
  const dark = document.documentElement.dataset.theme === 'dark';
  useSwitchKey();
  return (
    <div className="shell">
      <aside className="side" aria-label={t('Rex Desk')}>
        <Link to="/" className="brand"><Mark /><span>Rex Desk</span></Link>
        <button type="button" className="side-search" onClick={openSwitch} title={t('Find an agent, chat or task')}><Icon name="search" /><span>{t('Search')}</span><kbd>Ctrl K</kbd></button>
        <nav className="nav" aria-label={t('Pages')}>
          {SECTIONS.map(item => <Link key={item.to} to={item.to} activeOptions={{ exact: item.to === '/' }}><Icon name={item.icon} />{item.label()}</Link>)}
        </nav>
        <SideAgents />
        <div className="side-foot">
          <button type="button" className="btn quiet" onClick={() => setLanguage(language() === 'km' ? 'en' : 'km')}>{language() === 'km' ? 'English' : 'ខ្មែរ'}</button>
          <a className="btn quiet" href="/?classic=1" title={t('Opens in the classic look')}>{t('Classic look')} ↗</a>
        </div>
      </aside>
      <div className="main">
        <header className="topbar" onMouseDown={dragWindow}>
          <h1>{titleFor(path)}</h1>
          <div className="top-slot" id="top-slot" />
          <span className="phone-only top-extra">
            <button type="button" className="btn quiet small" onClick={() => setLanguage(language() === 'km' ? 'en' : 'km')}>{language() === 'km' ? 'EN' : 'ខ្មែរ'}</button>
            <a className="btn quiet small" href="/?classic=1" title={t('Opens in the classic look')}>{t('Classic look')} ↗</a>
          </span>
          <button type="button" className="btn quiet icon" aria-label={dark ? t('Light mode') : t('Dark mode')} title={dark ? t('Light mode') : t('Dark mode')} onClick={() => setTheme(dark ? 'light' : 'dark')} data-theme-pref={theme}>
            <Icon name={dark ? 'sun' : 'moon'} />
          </button>
          <WindowButtons />
        </header>
        <Offline />
        <main className="page" id="page">{children ?? <Outlet />}</main>
      </div>
      <nav className="tabbar" aria-label={t('Pages')}>
        {SECTIONS.filter(item => item.phone).map(item => <Link key={item.to} to={item.to} activeOptions={{ exact: item.to === '/' }}><Icon name={item.icon} /><span>{item.label()}</span></Link>)}
      </nav>
      <QuickSwitch />
      {toast ? <div className={`toast${toast.bad ? ' bad' : ''}`} role="status">{toast.text}</div> : null}
    </div>
  );
}

function SideAgents() {
  const { data } = useSnapshot();
  // Each agent once; its clones working on tasks sit nested under it, never as agents of their own.
  const all = data?.specialists?.filter(agent => agent.kind !== 'main') || [];
  const agents = all.filter(agent => !agent.shadowOf).slice(0, 12);
  if (!agents.length) return null;
  return (
    <div className="side-agents">
      <p className="side-label">{t('Agents')}</p>
      {agents.map(agent => (
        <div key={agent.id} className="side-agent-group">
          <Link {...agentLink(agent)} className="side-agent"><Avatar agent={agent} size="sm" state={presence(agent.status?.state)} /><span className="row-title">{agent.name}</span></Link>
          {all.filter(clone => clone.shadowOf === agent.id).map(clone => <Link key={clone.id} {...agentLink(clone)} className="side-agent side-clone" title={t('A copy working on its own task')}><span className={`presence-dot ${presence(clone.status?.state)}`} aria-hidden="true" /><span className="row-sub">{clone.status?.label ? t(clone.status.label) : t('Copy')}</span></Link>)}
        </div>
      ))}
    </div>
  );
}

// Inside the desktop app the window has no frame of its own: the top bar moves it, and on Windows it carries the window buttons.
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';
const askWindow = (action: string) => { window.open(`https://rexdesk.window/${action}`, '_blank'); };
if (shell()) document.documentElement.classList.add(`shell-${shell()}`);
function dragWindow(event: React.MouseEvent) {
  if (!shell() || event.button !== 0 || event.detail !== 1 || (event.target as Element).closest('button, a, input')) return;
  askWindow('drag');
}
function WindowButtons() {
  if (shell() !== 'windows') return null;
  return (
    <span className="win-ctl">
      <button type="button" aria-label={t('Minimize')} title={t('Minimize')} onClick={() => askWindow('minimize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6.5h8" stroke="currentColor" strokeWidth="1.2" /></svg></button>
      <button type="button" aria-label={t('Maximize or restore')} title={t('Maximize')} onClick={() => askWindow('maximize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg></button>
      <button type="button" className="close" aria-label={t('Close')} title={t('Close (Rex Desk keeps running in the tray)')} onClick={() => askWindow('close')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.2" /></svg></button>
    </span>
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
