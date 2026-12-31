import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createHashHistory, createRouter } from '@tanstack/react-router';
import { listenForChanges, queryClient } from './lib/query';
import { rememberChat } from './lib/last-chat';
import { showLastDesk } from './lib/last-desk';
import { routeTree } from './routeTree.gen';
import { AppErrorBoundary, PageSkeleton } from './components/views';
import { loadAgent, loadMarket, loadSettings, nav } from './classic/open';
import { wireNameComputer } from './features/pages/name-computer';
import { wireSkins } from './classic/skins';
import { wireXmas } from './classic/xmas';
import { restPageCards } from './lib/page-cards';
import { wireRest } from './lib/rest';
import { loadQuietly } from './lib/warm';
import { wireGlass } from './lib/glass';
import { wireLive } from './classic/live';
import { wireFullHeight } from './lib/full-height';
import { FilesAlone } from './components/files/window';
import './classic/compat.css';
import './styles/glass.css';
import '../../public/layers.js';

wireFullHeight();

// /signin opened by the server (the new look is on) shows the sign-in route.
if (location.pathname === '/signin' && !location.hash) history.replaceState(null, '', '/signin#/signin');

// An address in the classic form (#/main, #/run/<id>, #/task/<id>) still comes from a tapped notice, the phone or the desktop app.
const legacy = () => {
  const match = /^#\/([a-z]+)(?:\/([^?]+))?$/.exec(location.hash); if (!match) return;
  const [, type, id = ''] = match;
  const next = type === 'main' ? '#/chat' : type === 'run' ? `#/chat/${id}` : type === 'work' ? '#/tasks' : ['room', 'chat'].includes(type) || !id ? '' : `#/${type}?id=${id}`;
  if (next && next !== location.hash) location.replace(next);
};
if (location.pathname !== '/files') { legacy(); addEventListener('hashchange', legacy); }

// Hash addresses: the same app works at /, /next, inside the desktop window, the PWA and through the phone relay, with no server routes.
const router = createRouter({
  routeTree,
  history: createHashHistory(),
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  // The page before stays until the next one is ready; only a slow one shows the placeholder, and that never holds a ready page back.
  defaultPendingMs: 400,
  defaultPendingMinMs: 0,
  defaultPendingComponent: () => <PageSkeleton />,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}

if (location.pathname !== '/files' && !location.hash.startsWith('#/signin')) { listenForChanges(queryClient); void showLastDesk(queryClient); if (document.documentElement.classList.contains('walk-in')) void import('./features/signin/walk-in').then(({ walkIn }) => walkIn()).catch(() => document.documentElement.classList.remove('walk-in')); }
router.subscribe('onResolved', ({ toLocation }) => rememberChat(toLocation.pathname));

// Once the desk shows, the pages that were left out of the start file load quietly in the background, so moving to them stays instant.
const warm = () => { void loadQuietly([loadSettings, loadAgent, loadMarket, () => import('./components/tasks/pages'), () => import('./features/new-agent/open').then(module => module.warm()), () => router.preloadRoute({ to: '/$section', params: { section: 'tasks' } })], 3000); };
if (location.pathname !== '/files' && !location.hash.startsWith('#/signin')) addEventListener('load', warm, { once: true });

const alone = location.pathname === '/files';
if (!alone) wireNameComputer((type, id) => nav.open?.(type, id));
wireXmas();
wireRest(); restPageCards();
wireGlass();
wireSkins();
if (!alone && !location.hash.startsWith('#/signin')) wireLive();

// /files is the file window popped out into a window of its own: only that window, no desk around it.
if (location.pathname === '/files') createRoot(document.getElementById('root')!).render(<StrictMode><AppErrorBoundary><QueryClientProvider client={queryClient}><FilesAlone /></QueryClientProvider></AppErrorBoundary></StrictMode>);
else createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
