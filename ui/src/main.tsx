import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createHashHistory, createRouter } from '@tanstack/react-router';
import { listenForChanges, queryClient } from './lib/query';
import { routeTree } from './routeTree.gen';
import { AppErrorBoundary, PageSkeleton } from './components/views';
import { loadAgent, loadMarket, loadSettings, nav } from './classic/open';
import { wireNameComputer } from './features/pages/name-computer';
import { wireSkins } from './classic/skins';
import './classic/compat.css';

// /signin opened by the server (the new look is on) shows the sign-in route.
if (location.pathname === '/signin' && !location.hash) history.replaceState(null, '', '/signin#/signin');

// Hash addresses: the same app works at /, /next, inside the desktop window, the PWA and through the phone relay, with no server routes.
const router = createRouter({
  routeTree,
  history: createHashHistory(),
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  defaultPendingMs: 150,
  defaultPendingComponent: () => <PageSkeleton />,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}

if (!location.hash.startsWith('#/signin')) listenForChanges(queryClient);

// Once the desk shows, the pages that were left out of the start file load quietly in the background, so moving to them stays instant.
const warm = () => { void loadSettings(); void loadAgent(); void loadMarket(); void import('./components/tasks/pages'); void router.preloadRoute({ to: '/$section', params: { section: 'tasks' } }).catch(() => {}); };
if (!location.hash.startsWith('#/signin')) addEventListener('load', () => setTimeout(() => (window.requestIdleCallback || ((run: () => void) => setTimeout(run, 0)))(warm), 3000), { once: true });

wireNameComputer((type, id) => nav.open?.(type, id));
wireSkins();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
